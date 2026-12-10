import { NextResponse } from "next/server";
import { getAddress } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { issueBadgeVoucher } from "@/lib/server/badge-collect";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    slug?: string;
  } | null;
  if (!user.wallet_address || !body?.slug) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }
  const wallet = getAddress(user.wallet_address.split(":").pop()!);
  const result = await issueBadgeVoucher(user.id, wallet, body.slug);
  if (!result.ok)
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  return NextResponse.json(result);
}
