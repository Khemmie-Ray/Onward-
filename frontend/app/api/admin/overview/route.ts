import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GAS_WALLET_LOW_CELO, gasWalletStatus } from "@/lib/onchain/gas-wallet";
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

  gasWallet: {
    address: string;
    balanceCelo: number;
    sentTodayCelo: number;
    low: boolean;
  } | null;
};

async function loadGasWallet(): Promise<AdminOverviewResponse["gasWallet"]> {
  try {
    const status = await gasWalletStatus();
    if (!status) return null;
    const midnight = new Date();
    midnight.setUTCHours(0, 0, 0, 0);
    const { data: today } = await supabaseAdmin
      .from("gas_topups")
      .select("balance_before, balance_after")
      .eq("outcome", "backup_topped")
      .gte("created_at", midnight.toISOString())
      .limit(1000);
    const sentToday = (today ?? []).reduce((s, r) => {
      const d =
        BigInt(r.balance_after ?? "0") - BigInt(r.balance_before ?? "0");
      return d > 0n ? s + d : s;
    }, 0n);
    return {
      address: status.address,
      balanceCelo: Number(formatEther(status.balance)),
      sentTodayCelo: Number(formatEther(sentToday)),
      low: status.balance < GAS_WALLET_LOW_CELO,
    };
  } catch (err) {
    console.error("[admin/overview] gas wallet read failed", err);
    return null;
  }
}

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
    gasWallet: await loadGasWallet(),
  };
  return NextResponse.json(body);
}
