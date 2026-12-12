import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { ensureGas, type GasPrepResult } from "@/lib/onchain/faucet";
import {
  logGasTopup,
  parseGasPurpose,
  type GasPurpose,
} from "@/lib/server/gas-log";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import {
  FLOW_EPOCHS,
  FLOW_EPOCHS_END,
  epochsStartedSoFar,
  flowVotesEnabled,
  readFlowVoteHistory,
  readFlowVoteStatuses,
} from "@/lib/onchain/flow-votes";
import {
  backupGasEnabled,
  decideBackup,
  topUpFromGasWallet,
  type TopupHistoryRow,
} from "@/lib/onchain/gas-wallet";

const SPONSORED: GasPurpose[] = ["claim", "welcome", "badge", "streak", "vote"];

async function hasOpenVote(wallet: Address) {
  if (!flowVotesEnabled) return false;
  const now = Date.now();
  const epoch = epochsStartedSoFar(now);
  if (epoch === 0 || now >= Date.parse(FLOW_EPOCHS_END)) return false;
  const w = wallet.toLowerCase();
  try {
    const [statuses, history] = await Promise.all([
      readFlowVoteStatuses([w]),
      readFlowVoteHistory([w], FLOW_EPOCHS[epoch - 1]),
    ]);
    const status = statuses.get(w) ?? "unknown";
    if (status === "not_voted" || status === "not_joined") return true;
    if (status === "unknown") return false;
    return history ? (history.get(w)?.times ?? 0) === 0 : false;
  } catch {
    return false;
  }
}

async function hasOpenAction(
  userId: string,
  purpose: GasPurpose,
  wallet: Address,
) {
  if (purpose === "vote") return hasOpenVote(wallet);
  const nowIso = new Date().toISOString();
  if (purpose === "claim") {
    const { data } = await supabaseAdmin
      .from("point_claims")
      .select("id")
      .eq("user_id", userId)
      .eq("mode", "user")
      .eq("status", "pending")
      .gt("voucher_deadline", nowIso)
      .limit(1);
    return Boolean(data?.length);
  }
  if (purpose === "welcome") {
    const { data } = await supabaseAdmin
      .from("welcome_rewards")
      .select("user_id")
      .eq("user_id", userId)
      .eq("status", "offered")
      .gt("expires_at", nowIso)
      .limit(1);
    return Boolean(data?.length);
  }
  if (purpose === "badge") {
    const { data: section } = await supabaseAdmin
      .from("section_completions")
      .select("id")
      .eq("user_id", userId)
      .is("badge_token_id", null)
      .limit(1);
    if (section?.length) return true;
    const { data: legacy } = await supabaseAdmin
      .from("learn_completions")
      .select("id")
      .eq("user_id", userId)
      .is("badge_token_id", null)
      .limit(1);
    return Boolean(legacy?.length);
  }
  if (purpose === "streak") {
    const { data } = await supabaseAdmin
      .from("streak_reward_claims")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "pending")
      .limit(1);
    return Boolean(data?.length);
  }
  return false;
}

async function backupTopUp(
  userId: string,
  wallet: Address,
  purpose: GasPurpose,
  balance: bigint,
): Promise<GasPrepResult | null> {
  if (!backupGasEnabled() || !SPONSORED.includes(purpose)) return null;

  const refuse = async (reason: string) => {
    await logGasTopup({
      userId,
      wallet,
      purpose,
      result: {
        ready: false,
        topped: false,
        txHash: null,
        balance,
        reason: "backup_failed",
        balanceBefore: balance,
        detail: `refused: ${reason}`,
      },
    });
    return null;
  };

  if (!(await isVerifiedCached(userId, wallet, { recheckUnverified: true })))
    return refuse("not verified");
  if (!(await hasOpenAction(userId, purpose, wallet)))
    return refuse(`no open ${purpose} to pay for`);

  const { data: history } = await supabaseAdmin
    .from("gas_topups")
    .select("outcome, detail, balance_before, balance_after, created_at")
    .or(`user_id.eq.${userId},wallet.eq.${wallet.toLowerCase()}`)
    .in("outcome", ["backup_topped", "backup_failed"])
    .order("created_at", { ascending: false })
    .limit(200);

  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { data: today } = await supabaseAdmin
    .from("gas_topups")
    .select("balance_before, balance_after")
    .eq("outcome", "backup_topped")
    .gte("created_at", midnight.toISOString())
    .limit(1000);
  const todaySent = (today ?? []).reduce((s, r) => {
    const d = BigInt(r.balance_after ?? "0") - BigInt(r.balance_before ?? "0");
    return d > 0n ? s + d : s;
  }, 0n);

  const decision = await decideBackup({
    wallet,
    balance,
    history: (history ?? []) as TopupHistoryRow[],
    todaySent,
  });
  if (!decision.allowed) return refuse(decision.reason);

  const result = await topUpFromGasWallet(wallet, balance, decision.nonce);
  await logGasTopup({ userId, wallet, purpose, result });
  return result;
}

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  if (!user.wallet_address) {
    return NextResponse.json({ error: "No wallet on file" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as {
    purpose?: unknown;
  } | null;
  const purpose = parseGasPurpose(body?.purpose);
  const wallet = user.wallet_address as Address;

  try {
    const result = await ensureGas(wallet);
    await logGasTopup({ userId: user.id, wallet, purpose, result });

    if (!result.ready) {
      const backup = await backupTopUp(
        user.id,
        wallet,
        purpose,
        result.balance,
      );
      if (backup?.ready) {
        return NextResponse.json({
          ready: true,
          topped: true,
          reason: backup.reason,
          tx_hash: backup.txHash,
          balance: backup.balance.toString(),
        });
      }
    }

    return NextResponse.json({
      ready: result.ready,
      topped: result.topped,
      reason: result.reason,
      tx_hash: result.txHash,
      balance: result.balance.toString(),
    });
  } catch (err) {
    console.error("[gas/prepare] failed", err);
    await logGasTopup({
      userId: user.id,
      wallet,
      purpose,
      result: null,
      error: err instanceof Error ? err.message : String(err),
    });

    return NextResponse.json(
      {
        ready: false,
        topped: false,
        reason: "faucet_failed",
        tx_hash: null,
        balance: "0",
      },
      { status: 200 },
    );
  }
}
