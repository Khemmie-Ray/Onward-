import { NextResponse } from "next/server";
import type { Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getClaimableNow, getReserveG } from "@/lib/onchain/claims";
import { sweepExpiredVouchers } from "@/lib/server/user-claims";

const MIN_TIER_G = 100;

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  await sweepExpiredVouchers(user.id).catch((err) =>
    console.error("[claims/status] sweep failed", err),
  );

  const { data: balanceRow } = await supabaseAdmin
    .from("user_points")
    .select("balance")
    .eq("user_id", user.id)
    .single();

  const pointsBalance = balanceRow?.balance ?? 0;

  let claimableG = 0;
  if (user.wallet_address) {
    try {
      const wei = await getClaimableNow(user.wallet_address as Address);
      claimableG = Number(wei / 1_000_000_000_000_000_000n);
    } catch (err) {
      console.error("[claims/status] claimableNow failed", err);
    }
  }

  const reserveG = await getReserveG();

  // A claim they cancelled or never sent, still open to finish from their wallet.
  const { data: open } = await supabaseAdmin
    .from("point_claims")
    .select("points_claimed, voucher_deadline")
    .eq("user_id", user.id)
    .eq("mode", "user")
    .eq("status", "pending")
    .is("tx_hash", null)
    .gt("voucher_deadline", new Date(Date.now() + 90_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const openClaim = open?.[0]
    ? {
        points: open[0].points_claimed,
        expires_at: open[0].voucher_deadline,
      }
    : null;

  return NextResponse.json({
    points_balance: pointsBalance,
    reserve_low: reserveG !== null && reserveG < MIN_TIER_G,
    claimable_g: claimableG,
    open_claim: openClaim,
  });
}
