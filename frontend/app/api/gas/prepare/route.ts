import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { ensureGas } from "@/lib/onchain/faucet";
import { logGasTopup, parseGasPurpose } from "@/lib/server/gas-log";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  BACKUP_MIN_CELO,
  backupGasEnabled,
  topUpFromGasWallet,
} from "@/lib/onchain/gas-wallet";

const BACKUP_COOLDOWN_MS = 24 * 60 * 60 * 1000;

async function backupForWelcome(
  userId: string,
  wallet: Address,
  balance: bigint,
) {
  if (!backupGasEnabled()) return null;
  if (balance >= BACKUP_MIN_CELO) {
    return { ready: true, balance };
  }
  const { data: offer } = await supabaseAdmin
    .from("welcome_rewards")
    .select("status, expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (offer?.status !== "offered" || Date.parse(offer.expires_at) <= Date.now())
    return null;

  const { data: recent } = await supabaseAdmin
    .from("gas_topups")
    .select("id")
    .eq("user_id", userId)
    .eq("outcome", "backup_topped")
    .gt("created_at", new Date(Date.now() - BACKUP_COOLDOWN_MS).toISOString())
    .limit(1);
  if (recent?.length) return null;

  const result = await topUpFromGasWallet(wallet, balance);
  await logGasTopup({ userId, wallet, purpose: "welcome", result });
  return {
    ready: result.ready,
    balance: result.balance,
    txHash: result.txHash,
    reason: result.reason,
  };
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

    if (!result.ready && purpose === "welcome") {
      const backup = await backupForWelcome(user.id, wallet, result.balance);
      if (backup?.ready) {
        return NextResponse.json({
          ready: true,
          topped: Boolean(backup.txHash),
          reason: backup.reason ?? "already_sufficient",
          tx_hash: backup.txHash ?? null,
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
