import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAddress, type Address } from "viem";
import { computeLiveStreak } from "@/lib/streak-data";
import { isStale, reconcileStreakClaim } from "@/lib/server/streak-claims";
import { getReserveGCached } from "@/lib/onchain/reserve-cache";
import type { DbStreakRewardClaim } from "@/lib/supabase/types";

const MILESTONE_DAYS = [7, 14, 30, 60];

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const isVerified = user.is_verified === true;

  const currentStreak = await computeLiveStreak(user.id as string);

  const { data: claims } = await supabaseAdmin
    .from("streak_reward_claims")
    .select("*")
    .eq("user_id", user.id);

  const stuck = ((claims ?? []) as DbStreakRewardClaim[]).filter(
    (c) => c.status === "pending" && isStale(c),
  );
  if (stuck.length && user.wallet_address) {
    const wallet = getAddress(user.wallet_address.split(":").pop()!) as Address;
    for (const c of stuck) {
      c.status = await reconcileStreakClaim(
        c,
        wallet,
        "stuck pending, not paid on-chain",
      );
    }
  }

  const { data: cached } = await supabaseAdmin
    .from("streak_reward_cache")
    .select("milestone_day, amount_g")
    .in("milestone_day", MILESTONE_DAYS);
  const amountByDay = new Map(
    (cached ?? []).map((c) => [c.milestone_day as number, Number(c.amount_g)]),
  );

  const byDay = new Map(
    (claims ?? []).map((c) => [c.milestone_day as number, c]),
  );

  const reserveG = await getReserveGCached();

  const milestones = MILESTONE_DAYS.map((day) => {
    const claim = byDay.get(day);
    let state: "locked" | "claimable" | "claimed" | "pending";
    if (claim?.status === "paid") state = "claimed";
    else if (claim?.status === "pending" && claim.tx_hash) state = "pending";
    else if (currentStreak >= day) state = "claimable";
    else state = "locked";

    const amount = amountByDay.get(day) ?? 0;
    return {
      day,
      amount_g: amount,
      funded: reserveG === null || reserveG >= amount,
      state,
      tx_hash: claim?.tx_hash ?? null,
      claimed_at:
        state === "claimed"
          ? (claim?.paid_at ?? claim?.claimed_at ?? null)
          : null,
    };
  });

  return NextResponse.json({
    current_streak: currentStreak,
    is_verified: isVerified,
    milestones,
  });
}
