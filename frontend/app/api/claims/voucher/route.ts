import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { issueClaimVoucher } from "@/lib/server/user-claims";

/** Reserves the points and returns a voucher the user's wallet sends to claim(). */
export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  if (!user.wallet_address) {
    return NextResponse.json({ error: "No wallet on file" }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as {
    points?: number;
  } | null;

  const result = await issueClaimVoucher(
    user.id,
    user.wallet_address as Address,
    Number(body?.points),
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json(result.voucher);
}
