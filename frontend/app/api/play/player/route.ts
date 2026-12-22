import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { getPlayerState } from "@/lib/server/players";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;
  if (!user.wallet_address) {
    return NextResponse.json({ error: "No wallet on file" }, { status: 400 });
  }

  try {
    const state = await getPlayerState(user.id, user.wallet_address as Address);
    return NextResponse.json(state, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[play/player] state failed", err);
    return NextResponse.json({ enabled: false, listed: false, points_held: 0 });
  }
}
