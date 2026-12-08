import type { Address } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hasClaimedOnchain } from "@/lib/onchain/streak";
import type { DbStreakRewardClaim } from "@/lib/supabase/types";

export const STREAK_PENDING_STALE_MS = 5 * 60 * 1000;

export const isStale = (row: Pick<DbStreakRewardClaim, "claimed_at">) =>
  Date.now() - Date.parse(row.claimed_at) > STREAK_PENDING_STALE_MS;

export function friendlyStreakError(message: string): string {
  if (message.includes("InsufficientReserve"))
    return "The reward pool is being topped up. Please try again later.";
  if (message.includes("NotVerified"))
    return "This wallet isn't verified (or is a linked wallet).";
  if (message.includes("MilestoneNotConfigured"))
    return "This milestone isn't active yet.";
  if (message.includes("StreakAlreadyClaimed")) return "Already claimed.";
  return "We couldn't send your reward just now. Please try again.";
}

export async function reconcileStreakClaim(
  row: DbStreakRewardClaim,
  wallet: Address,
  note?: string,
): Promise<"paid" | "failed" | "pending"> {
  let paid: boolean;
  try {
    paid = await hasClaimedOnchain(wallet, row.milestone_day);
  } catch {
    return row.status === "paid" ? "paid" : "pending";
  }

  if (paid) {
    await supabaseAdmin
      .from("streak_reward_claims")
      .update({
        status: "paid",
        paid_at: row.paid_at ?? new Date().toISOString(),
        error_message: null,
      })
      .eq("id", row.id);
    return "paid";
  }

  await supabaseAdmin
    .from("streak_reward_claims")
    .update({
      status: "failed",
      error_message: (note ?? row.error_message ?? "not paid on-chain").slice(
        0,
        300,
      ),
    })
    .eq("id", row.id)
    .neq("status", "paid");
  return "failed";
}
