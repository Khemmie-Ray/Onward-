import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { fallbackToSigner } from "@/lib/server/user-claims";
import { isRevertedSendFrom } from "@/lib/onchain/reverted";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    claim_row_id?: string;
    tx_hash?: string;
  } | null;
  if (!user.wallet_address || !body?.claim_row_id) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const wallet = user.wallet_address as Address;
  if (
    !(await isRevertedSendFrom(
      wallet,
      CONTRACT_ADDRESSES.onwardClaims,
      body.tx_hash,
    ))
  ) {
    return NextResponse.json(
      { error: "Finish this claim from your wallet. Tap Claim to try again." },
      { status: 409 },
    );
  }

  const result = await fallbackToSigner(
    user.id,
    wallet,
    body.claim_row_id,
    `user transaction reverted: ${body.tx_hash}`,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({
    ok: true,
    tx_hash: result.tx_hash,
    g_amount: result.g_amount,
  });
}
