import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { getWelcomeState } from "@/lib/server/welcome";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;

  try {
    const state = await getWelcomeState(auth.user.id);
    return NextResponse.json(state, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[welcome] state failed", err);
    return NextResponse.json({
      state: "none",
      amount_g: null,
      expires_at: null,
    });
  }
}
