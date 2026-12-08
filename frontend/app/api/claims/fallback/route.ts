import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { fallbackToSigner } from "@/lib/server/user-claims";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    claim_row_id?: string;
    reason?: string;
  } | null;
  if (!user.wallet_address || !body?.claim_row_id) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const result = await fallbackToSigner(
    user.id,
    user.wallet_address as Address,
    body.claim_row_id,
    body.reason?.trim() || "user wallet could not send",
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
