import { NextResponse } from "next/server";
import { getAddress, isHex } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { confirmBadge } from "@/lib/server/badge-collect";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    slug?: string;
    tx_hash?: string;
  } | null;
  if (!user.wallet_address || !body?.slug || !isHex(body.tx_hash)) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }
  const wallet = getAddress(user.wallet_address.split(":").pop()!);
  const result = await confirmBadge(user.id, wallet, body.slug, body.tx_hash);
  if (!result.ok)
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  return NextResponse.json(result, {
    status: result.state === "pending" ? 202 : 200,
  });
}
