import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  REFERRAL_CLAIM_WINDOW_HOURS,
  attributeReferral,
  logIneligibleReferral,
} from "@/lib/server/referral";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    code?: string;
  } | null;
  if (!body?.code?.trim()) {
    return NextResponse.json(
      { error: "Enter the code of the person who invited you." },
      { status: 400 },
    );
  }

  const { data: me } = await supabaseAdmin
    .from("users")
    .select("created_at, referred_by_user_id")
    .eq("id", user.id)
    .single();

  if (me?.referred_by_user_id) {
    return NextResponse.json(
      { error: "You already have an inviter on your account." },
      { status: 409 },
    );
  }

  const joined = me?.created_at ? Date.parse(me.created_at) : 0;
  const deadline = joined + REFERRAL_CLAIM_WINDOW_HOURS * 60 * 60 * 1000;
  if (!joined || Date.now() > deadline) {
    await logIneligibleReferral(
      user.id,
      body.code,
      "claim",
      "after the claim window",
    );
    return NextResponse.json(
      {
        error: `Invites can only be added within ${REFERRAL_CLAIM_WINDOW_HOURS / 24} days of joining.`,
      },
      { status: 403 },
    );
  }

  const result = await attributeReferral(user.id, body.code, "claim");
  if (!result.attributed) {
    const message: Record<string, string> = {
      unknown_code:
        "We can't find that code. Check it with the person who invited you.",
      self: "That's your own code.",
      already_referred: "You already have an inviter on your account.",
      not_eligible: "That code can't be used for your account.",
      error: "Something went wrong. Please try again.",
    };
    return NextResponse.json(
      { error: message[result.outcome] ?? message.error },
      { status: result.outcome === "error" ? 500 : 400 },
    );
  }
  return NextResponse.json({ ok: true, referred_by: result.referrerName });
}
