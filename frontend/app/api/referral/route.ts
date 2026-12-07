import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { REFERRAL_CLAIM_WINDOW_HOURS } from "@/lib/server/referral";

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const { data: me } = await supabaseAdmin
    .from("users")
    .select("referral_code, created_at, referred_by_user_id")
    .eq("id", user.id)
    .single();

  let invitedBy: string | null = null;
  let claimUntil: string | null = null;
  if (me?.referred_by_user_id) {
    const { data: inviter } = await supabaseAdmin
      .from("users")
      .select("display_name")
      .eq("id", me.referred_by_user_id)
      .maybeSingle();
    invitedBy = inviter?.display_name ?? "an Onward user";
  } else if (me?.created_at) {
    const deadline =
      Date.parse(me.created_at) + REFERRAL_CLAIM_WINDOW_HOURS * 60 * 60 * 1000;
    if (Date.now() < deadline) claimUntil = new Date(deadline).toISOString();
  }

  const { count: totalReferred } = await supabaseAdmin
    .from("users")
    .select("id", { count: "exact", head: true })
    .eq("referred_by_user_id", user.id);

  const { data: rewardedRows } = await supabaseAdmin
    .from("point_transactions")
    .select("delta")
    .eq("user_id", user.id)
    .eq("source", "referral");

  const referralPointsEarned = (rewardedRows ?? []).reduce(
    (sum, r) => sum + (r.delta ?? 0),
    0,
  );
  const qualifiedReferrals = (rewardedRows ?? []).length;

  return NextResponse.json({
    referral_code: me?.referral_code ?? null,
    total_referred: totalReferred ?? 0,
    qualified_referrals: qualifiedReferrals,
    referral_points_earned: referralPointsEarned,
    invited_by: invitedBy,
    claim_until: claimUntil,
  });
}
