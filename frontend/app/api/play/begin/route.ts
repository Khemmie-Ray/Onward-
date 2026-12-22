import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type BeginBody = {
  preview_id?: string;
};

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as BeginBody | null;
  if (!body?.preview_id) {
    return NextResponse.json({ error: "Missing preview_id" }, { status: 400 });
  }

  const { data: session } = await supabaseAdmin
    .from("game_sessions")
    .update({ status: "active", began_at: new Date().toISOString() })
    .eq("id", body.preview_id)
    .eq("user_id", user.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (session) {
    return NextResponse.json({ round_id: session.id });
  }

  const { data: existing } = await supabaseAdmin
    .from("game_sessions")
    .select("id, status")
    .eq("id", body.preview_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing?.status === "active") {
    return NextResponse.json({ round_id: existing.id });
  }

  return NextResponse.json(
    { error: "Round not found or already finished" },
    { status: 404 },
  );
}
