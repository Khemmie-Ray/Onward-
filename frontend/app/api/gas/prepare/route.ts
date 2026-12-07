import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { ensureGas } from "@/lib/onchain/faucet";
import { logGasTopup, parseGasPurpose } from "@/lib/server/gas-log";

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
