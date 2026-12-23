import { getAddress, type Address, type Hex } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import {
  checkClaimsTx,
  getReserveBalance,
  getWelcomeReward,
  hasClaimedWelcome,
  signWelcomeVoucher,
} from "@/lib/onchain/claims";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import type { DbWelcomeReward } from "@/lib/supabase/types";

export const WELCOME_MILESTONE_ID = "verified";

export const WELCOME_WINDOW_HOURS = 24;

const WELCOME_MIN_LEFT_MS = 60 * 60 * 1000;
const WINDOW_MS = WELCOME_WINDOW_HOURS * 3600 * 1000;

function offerExpiry(verifiedAt: string | null): string {
  const now = Date.now();
  const fromVerified = verifiedAt
    ? Date.parse(verifiedAt) + WINDOW_MS
    : now + WINDOW_MS;
  const closes = Math.max(fromVerified, now + WELCOME_MIN_LEFT_MS);
  return new Date(closes).toISOString();
}

const STARTS_AT = Date.parse(
  process.env.WELCOME_REWARD_STARTS_AT ?? "2026-12-08T00:00:00Z",
);
const VOUCHER_TTL_SECONDS = 15 * 60;

export type WelcomeState = {
  state: "none" | "offered" | "claimed" | "expired";
  amount_g: number | null;
  expires_at: string | null;
  reserve_low?: boolean;
};

type Fail = { ok: false; status: number; error: string };

const toState = (row: DbWelcomeReward | null): WelcomeState =>
  row
    ? {
        state: row.status,
        amount_g: Number(row.amount_g),
        expires_at: row.expires_at,
      }
    : { state: "none", amount_g: null, expires_at: null };

const plainWallet = (raw: string): Address =>
  getAddress(raw.split(":").pop()!.trim());

let rewardCache: { value: bigint; at: number } | null = null;
async function currentReward(): Promise<bigint> {
  if (rewardCache && Date.now() - rewardCache.at < 5 * 60 * 1000)
    return rewardCache.value;
  const value = await getWelcomeReward();
  rewardCache = { value, at: Date.now() };
  return value;
}

/** The welcome reward counts as the "Verified human" milestone, paid in G$. */
async function markMilestoneDone(userId: string) {
  const now = new Date().toISOString();
  await supabaseAdmin.from("user_milestones").upsert(
    {
      user_id: userId,
      milestone_id: WELCOME_MILESTONE_ID,
      points_awarded: 0,
      claimed_at: null,
    },
    { onConflict: "user_id,milestone_id", ignoreDuplicates: true },
  );
  await supabaseAdmin
    .from("user_milestones")
    .update({ claimed_at: now, points_awarded: 0 })
    .eq("user_id", userId)
    .eq("milestone_id", WELCOME_MILESTONE_ID)
    .is("claimed_at", null);
}

async function finishOffer(row: DbWelcomeReward): Promise<DbWelcomeReward> {
  let claimed = false;
  try {
    claimed = await hasClaimedWelcome(plainWallet(row.wallet));
  } catch {
    return row;
  }
  const status = claimed ? "claimed" : "expired";
  const { data } = await supabaseAdmin
    .from("welcome_rewards")
    .update({
      status,
      claimed_at: claimed ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", row.user_id)
    .eq("status", "offered")
    .select("*")
    .maybeSingle();
  if (claimed) await markMilestoneDone(row.user_id);
  return (data as DbWelcomeReward | null) ?? { ...row, status };
}

async function eligible(userId: string, wallet: Address, joinedAt: string) {
  const { data: milestone } = await supabaseAdmin
    .from("user_milestones")
    .select("achieved_at, claimed_at")
    .eq("user_id", userId)
    .eq("milestone_id", WELCOME_MILESTONE_ID)
    .maybeSingle();
  if (milestone?.claimed_at) return null;
  if (milestone && Date.parse(milestone.achieved_at) < STARTS_AT) return null;

  const { data: firstEvent } = await supabaseAdmin
    .from("chain_whitelist_events")
    .select("block_time")
    .eq("address", wallet.toLowerCase())
    .order("block_time", { ascending: true })
    .limit(1)
    .maybeSingle();
  const verifiedAt = firstEvent?.block_time ?? null;
  if (verifiedAt) {
    const t = Date.parse(verifiedAt);
    if (t < Date.parse(joinedAt) || t < STARTS_AT) return null;
  }

  if (!(await isVerifiedCached(userId, wallet, { recheckUnverified: true })))
    return null;
  if ((await currentReward()) === 0n) return null;
  if (await hasClaimedWelcome(wallet)) return null;
  return { verifiedAt };
}

export async function getWelcomeState(
  userId: string,
  opts: { strict?: boolean } = {},
): Promise<WelcomeState> {
  const { data: existing } = await supabaseAdmin
    .from("welcome_rewards")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  let row = existing as DbWelcomeReward | null;
  if (row?.status === "offered" && Date.parse(row.expires_at) <= Date.now()) {
    row = await finishOffer(row);
  }
  if (row?.status === "offered") {
   
    const live = await currentReward().catch(() => null);
    const reserve = await getReserveBalance().catch(() => null);
    if (live !== null)
      return {
        ...toState(row),
        amount_g: Number(live / 10n ** 18n),
        reserve_low: reserve !== null && reserve < live,
      };
  }
  if (row) return toState(row);

  const { data: user } = await supabaseAdmin
    .from("users")
    .select("wallet_address, created_at")
    .eq("id", userId)
    .single();
  if (!user?.wallet_address) return toState(null);

  let wallet: Address;
  try {
    wallet = plainWallet(user.wallet_address);
  } catch {
    return toState(null);
  }

  let ok: Awaited<ReturnType<typeof eligible>> = null;
  try {
    ok = await eligible(userId, wallet, user.created_at);
  } catch (err) {
    console.error("[welcome] eligibility check failed", err);
    if (opts.strict) throw err;
    return toState(null);
  }
  if (!ok) return toState(null);

  const amount = await currentReward();
  const { data: created } = await supabaseAdmin
    .from("welcome_rewards")
    .upsert(
      {
        user_id: userId,
        wallet: wallet.toLowerCase(),
        amount_g: Number(amount / 10n ** 18n),
        expires_at: offerExpiry(ok.verifiedAt),
        verified_at: ok.verifiedAt,
      },
      { onConflict: "user_id", ignoreDuplicates: true },
    )
    .select("*")
    .maybeSingle();

  if (created) return toState(created as DbWelcomeReward);
  const { data: again } = await supabaseAdmin
    .from("welcome_rewards")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return toState((again as DbWelcomeReward | null) ?? null);
}

export async function welcomeBlocksMilestone(
  userId: string,
): Promise<WelcomeState | null> {
  try {
    const state = await getWelcomeState(userId, { strict: true });
    return state.state === "offered" ? state : null;
  } catch {
    return { state: "none", amount_g: null, expires_at: null };
  }
}

export async function issueWelcomeVoucher(
  userId: string,
  wallet: Address,
): Promise<
  | {
      ok: true;
      voucher: {
        contract: Address;
        deadline: number;
        signature: Hex;
        amount_g: number;
      };
    }
  | Fail
> {
  const state = await getWelcomeState(userId);
  if (state.state === "claimed")
    return {
      ok: false,
      status: 409,
      error: "You've already claimed your welcome reward.",
    };
  if (state.state !== "offered" || !state.expires_at) {
    return {
      ok: false,
      status: 409,
      error: "There's no welcome reward to claim.",
    };
  }

  const expires = Math.floor(Date.parse(state.expires_at) / 1000);
  const deadline = Math.min(
    Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS,
    expires,
  );
  try {
    const signature = await signWelcomeVoucher({
      userWallet: wallet,
      deadline,
    });
    return {
      ok: true,
      voucher: {
        contract: CONTRACT_ADDRESSES.onwardClaims,
        deadline,
        signature,
        amount_g: Number((await currentReward()) / 10n ** 18n),
      },
    };
  } catch (err) {
    console.error("[welcome] signing failed", err);
    return {
      ok: false,
      status: 502,
      error: "Couldn't prepare your reward. Please try again.",
    };
  }
}

export async function confirmWelcome(
  userId: string,
  wallet: Address,
  txHash: Hex,
): Promise<{ ok: true; state: "claimed" | "pending" } | Fail> {
  const check = await checkClaimsTx({
    txHash,
    event: "WelcomeClaimed",
    userWallet: wallet,
  });
  if (check === "pending") return { ok: true, state: "pending" };
  if (check !== "confirmed") {
    return {
      ok: false,
      status: 409,
      error: "That transaction didn't claim the welcome reward.",
    };
  }

  await supabaseAdmin
    .from("welcome_rewards")
    .update({
      status: "claimed",
      tx_hash: txHash,
      claimed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .neq("status", "claimed");
  await markMilestoneDone(userId);
  return { ok: true, state: "claimed" };
}

export async function sweepExpiredWelcomes() {
  const { data: rows } = await supabaseAdmin
    .from("welcome_rewards")
    .select("*")
    .eq("status", "offered")
    .lt("expires_at", new Date().toISOString())
    .limit(200);
  let claimed = 0;
  let expired = 0;
  for (const row of (rows ?? []) as DbWelcomeReward[]) {
    const done = await finishOffer(row);
    if (done.status === "claimed") claimed++;
    if (done.status === "expired") expired++;
  }
  return { checked: rows?.length ?? 0, claimed, expired };
}
