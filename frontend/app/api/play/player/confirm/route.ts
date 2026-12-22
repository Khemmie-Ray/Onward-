import { NextResponse } from "next/server";
import { isHex, type Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { confirmPlayer } from "@/lib/server/players";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    tx_hash?: string;
  } | null;
  if (!user.wallet_address || !isHex(body?.tx_hash)) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const result = await confirmPlayer(
    user.id,
    user.wallet_address as Address,
    body.tx_hash,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json(
    {
      ok: true,
      state: result.state,
      pending: result.state === "pending",
      points_paid: result.points_paid ?? 0,
    },
    { status: result.state === "pending" ? 202 : 200 },
  );
}
