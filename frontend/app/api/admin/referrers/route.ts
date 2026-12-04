import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/admin-guard";
import { parseSeasonKey, seasonBounds } from "@/lib/season";

export const dynamic = "force-dynamic";

export type ReferrerRow = {
  referrer_id: string;
  referrer_name: string;
  referrer_wallet: string;
  total_invited: number;
  quality_referrals: number; 
  onward_verified: number; 
  referral_points: number;
};

export type ReferrerTotals = {
  total_referred: number;
  total_quality: number;
  total_onward_verified: number;
  conversion_rate: number;
  active_referrers: number;
};

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const key = parseSeasonKey(new URL(request.url).searchParams.get("season"));
  const { data, error } = await supabaseAdmin.rpc(
    "admin_referrer_overview",
    seasonBounds(key),
  );
  if (error) {
    console.error("[admin/referrers] failed", error);
    return NextResponse.json(
      { error: "Couldn't load referrers." },
      { status: 500 },
    );
  }

  const referrers: ReferrerRow[] = (data ?? []).map((r) => ({
    referrer_id: r.referrer_id,
    referrer_name: r.referrer_name,
    referrer_wallet: r.referrer_wallet ?? "",
    total_invited: Number(r.total_invited),
    quality_referrals: Number(r.quality_referrals),
    onward_verified: Number(r.onward_verified),
    referral_points: Number(r.referral_points),
  }));

  const total = referrers.reduce((a, r) => a + r.total_invited, 0);
  const quality = referrers.reduce((a, r) => a + r.quality_referrals, 0);
  const totals: ReferrerTotals = {
    total_referred: total,
    total_quality: quality,
    total_onward_verified: referrers.reduce((a, r) => a + r.onward_verified, 0),
    conversion_rate: total > 0 ? Math.round((quality / total) * 100) : 0,
    active_referrers: referrers.filter((r) => r.quality_referrals > 0).length,
  };

  return NextResponse.json({ referrers, totals });
}
