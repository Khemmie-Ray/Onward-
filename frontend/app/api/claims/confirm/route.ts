import { NextResponse } from "next/server";
import { isHex, type Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { confirmUserClaim } from "@/lib/server/user-claims";
import { triggerReferralOnFirstActivity } from "@/lib/referral/trigger";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    claim_row_id?: string;
    tx_hash?: string;
  } | null;
  if (!user.wallet_address || !body?.claim_row_id || !isHex(body.tx_hash)) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const result = await confirmUserClaim(
    user.id,
    user.wallet_address as Address,
    body.claim_row_id,
    body.tx_hash,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  // Claiming from their own wallet is an on-chain claim referrals count.
  if (result.state === "confirmed" && result.by_user)
    await triggerReferralOnFirstActivity(user.id);
  return NextResponse.json(
    {
      ok: true,
      state: result.state,
      g_amount: result.g_amount,
      pending: result.state === "pending",
    },
    { status: result.state === "pending" ? 202 : 200 },
  );
}
