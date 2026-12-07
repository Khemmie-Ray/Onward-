import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/admin-guard";
import {
  getSeason,
  parseSeasonKey,
  seasonBounds,
  type SeasonKey,
} from "@/lib/season";

export const dynamic = "force-dynamic";

export type AdminOverviewResponse = {
  season: {
    key: SeasonKey;
    label: string;
    start: string | null;
    end: string | null;
  };
  totals: {
    newUsers: number;
    newVerified: number;
    newOnwardVerified: number;
    roundsPlayed: number;
    players: number;
    lessonsCompleted: number;
    learners: number;
    pointsEarned: number;
    transactions: number;
    gdTransfers: number;
    gdVolume: number;
  };
};

/** Platform totals for one season (?season=s5|s4|all). */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const key = parseSeasonKey(new URL(request.url).searchParams.get("season"));
  const { data, error } = await supabaseAdmin.rpc(
    "admin_season_overview",
    seasonBounds(key),
  );
  if (error) {
    console.error("[admin/overview] failed", error);
    return NextResponse.json(
      { error: "Couldn't load the overview." },
      { status: 500 },
    );
  }

  const r = data?.[0];
  const n = (v: number | string | null | undefined) => Number(v ?? 0);
  const s = getSeason(key);
  const body: AdminOverviewResponse = {
    season: { key, label: s.label, start: s.start, end: s.end },
    totals: {
      newUsers: n(r?.new_users),
      newVerified: n(r?.new_verified),
      newOnwardVerified: n(r?.new_onward_verified),
      roundsPlayed: n(r?.rounds_played),
      players: n(r?.players),
      lessonsCompleted: n(r?.lessons_completed),
      learners: n(r?.learners),
      pointsEarned: n(r?.points_earned),
      transactions: n(r?.transactions),
      gdTransfers: n(r?.gd_transfers),
      gdVolume: n(r?.gd_volume),
    },
  };
  return NextResponse.json(body);
}
