import type { Address, Hex } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { awardPoints } from "@/lib/server/point";
import {
  checkClaimsTx,
  isClaimSettled,
  makeClaimId,
  settleClaim,
  signClaimVoucher,
} from "@/lib/onchain/claims";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import type { DbPointClaim } from "@/lib/supabase/types";

export const CLAIM_TIERS = [100, 200, 500] as const;
const VOUCHER_TTL_SECONDS = 15 * 60;
const EXPIRY_GRACE_MS = 2 * 60 * 1000;

type Fail = { ok: false; status: number; error: string };

export function friendlyClaimError(message: string): string {
  if (message.includes("ExceedsUserDailyCap"))
    return "You've hit today's claim limit. Try again tomorrow.";
  if (message.includes("ExceedsUserWeeklyCap"))
    return "You've hit this week's claim limit.";
  if (message.includes("ExceedsGlobalDailyCap"))
    return "Claims are maxed out for today. Come back tomorrow.";
  if (message.includes("NotVerified"))
    return "You need to verify with GoodDollar before claiming G$.";
  if (message.includes("InsufficientReserve"))
    return "The claim pool is temporarily empty. Try again soon.";
  return "Claim couldn't be completed. Your points are safe.";
}

export async function refundClaim(row: DbPointClaim, reason: string) {
  await awardPoints({
    userId: row.user_id,
    delta: row.points_claimed,
    source: "claim_refund",
    referenceId: `${row.claim_id}:refund`,
    metadata: { claim_row_id: row.id, reason },
  });
  await supabaseAdmin
    .from("point_claims")
    .update({ status: "failed", error_message: reason.slice(0, 300) })
    .eq("id", row.id);
}

async function markConfirmed(
  row: DbPointClaim,
  txHash: string | null,
  extra: Partial<DbPointClaim> = {},
) {
  const { data: updated } = await supabaseAdmin
    .from("point_claims")
    .update({
      status: "confirmed",
      tx_hash: txHash,
      confirmed_at: new Date().toISOString(),
      error_message: null,
      ...extra,
    })
    .eq("id", row.id)
    .neq("status", "confirmed")
    .select("id");
  
  if (!updated?.length) return;
  const { data: u } = await supabaseAdmin
    .from("users")
    .select("total_g_earned")
    .eq("id", row.user_id)
    .single();
  await supabaseAdmin
    .from("users")
    .update({ total_g_earned: (Number(u?.total_g_earned) || 0) + row.g_amount })
    .eq("id", row.user_id);
}

export async function sweepExpiredVouchers(userId?: string) {
  let q = supabaseAdmin
    .from("point_claims")
    .select("*")
    .eq("mode", "user")
    .in("status", ["pending", "submitted"])
    .lt(
      "voucher_deadline",
      new Date(Date.now() - EXPIRY_GRACE_MS).toISOString(),
    )
    .limit(100);
  if (userId) q = q.eq("user_id", userId);
  const { data: rows } = await q;

  let confirmed = 0;
  let refunded = 0;
  for (const row of (rows ?? []) as DbPointClaim[]) {
    try {
      if (await isClaimSettled(row.claim_id as Hex)) {
        await markConfirmed(row, row.tx_hash);
        confirmed++;
      } else {
        await refundClaim(row, "voucher expired, points refunded");
        refunded++;
      }
    } catch (err) {
      console.error("[user-claims] sweep failed for", row.id, err);
    }
  }
  return { checked: rows?.length ?? 0, confirmed, refunded };
}

export type IssuedVoucher = {
  claim_row_id: string;
  contract: Address;
  points: number;
  claim_id: Hex;
  deadline: number;
  signature: Hex;
};

export async function issueClaimVoucher(
  userId: string,
  wallet: Address,
  points: number,
): Promise<{ ok: true; voucher: IssuedVoucher } | Fail> {
  if (!CLAIM_TIERS.includes(points as (typeof CLAIM_TIERS)[number])) {
    return {
      ok: false,
      status: 400,
      error: "Choose a valid claim amount (100, 200, or 500 points)",
    };
  }

  await sweepExpiredVouchers(userId);

  const { data: open } = await supabaseAdmin
    .from("point_claims")
    .select("id")
    .eq("user_id", userId)
    .eq("mode", "user")
    .in("status", ["pending", "submitted"])
    .limit(1);
  if (open?.length) {
    return {
      ok: false,
      status: 409,
      error: "You have a claim in progress. Give it a minute, then try again.",
    };
  }

  const { data: balanceRow } = await supabaseAdmin
    .from("user_points")
    .select("balance")
    .eq("user_id", userId)
    .single();
  if ((balanceRow?.balance ?? 0) < points) {
    return {
      ok: false,
      status: 400,
      error: "You don't have enough points for this claim",
    };
  }

  const claimId = makeClaimId(wallet, `${Date.now()}`);
  const deadline = Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS;

  const { data: row, error: insErr } = await supabaseAdmin
    .from("point_claims")
    .insert({
      user_id: userId,
      points_claimed: points,
      g_amount: points,
      status: "pending",
      claim_id: claimId,
      mode: "user",
      voucher_deadline: new Date(deadline * 1000).toISOString(),
    })
    .select("*")
    .single();
  if (insErr || !row) {
    console.error("[user-claims] insert failed", insErr);
    return { ok: false, status: 500, error: "Could not start the claim" };
  }

  try {
    await awardPoints({
      userId,
      delta: -points,
      source: "claim_redemption",
      referenceId: claimId,
      metadata: { claim_row_id: row.id, g_amount: points, mode: "user" },
    });
  } catch (err) {
    console.error("[user-claims] point deduction failed", err);
    await supabaseAdmin
      .from("point_claims")
      .update({ status: "failed", error_message: "point deduction failed" })
      .eq("id", row.id);
    return {
      ok: false,
      status: 500,
      error: "Could not reserve your points. Try again.",
    };
  }

  try {
    const signature = await signClaimVoucher({
      userWallet: wallet,
      points,
      claimId,
      deadline,
    });
    return {
      ok: true,
      voucher: {
        claim_row_id: row.id,
        contract: CONTRACT_ADDRESSES.onwardClaims,
        points,
        claim_id: claimId,
        deadline,
        signature,
      },
    };
  } catch (err) {
    console.error("[user-claims] signing failed", err);
    await refundClaim(row as DbPointClaim, "voucher signing failed");
    return {
      ok: false,
      status: 502,
      error: "Claim couldn't be started. Your points are safe.",
    };
  }
}

async function loadOwnRow(userId: string, rowId: string) {
  const { data } = await supabaseAdmin
    .from("point_claims")
    .select("*")
    .eq("id", rowId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as DbPointClaim | null) ?? null;
}


export async function confirmUserClaim(
  userId: string,
  wallet: Address,
  rowId: string,
  txHash: Hex,
): Promise<
  { ok: true; state: "confirmed" | "pending"; g_amount: number } | Fail
> {
  const row = await loadOwnRow(userId, rowId);
  if (!row) return { ok: false, status: 404, error: "Claim not found" };
  if (row.status === "confirmed")
    return { ok: true, state: "confirmed", g_amount: row.g_amount };
  if (row.status === "failed")
    return {
      ok: false,
      status: 409,
      error: "This claim was already closed. Your points were returned.",
    };

  const check = await checkClaimsTx({
    txHash,
    event: "Claimed",
    userWallet: wallet,
    claimId: row.claim_id as Hex,
  });

  if (check === "confirmed") {
    await markConfirmed(row, txHash);
    return { ok: true, state: "confirmed", g_amount: row.g_amount };
  }
  if (check === "pending") {
    await supabaseAdmin
      .from("point_claims")
      .update({ status: "submitted", tx_hash: txHash })
      .eq("id", row.id)
      .eq("status", "pending");
    return { ok: true, state: "pending", g_amount: row.g_amount };
  }
  
  return {
    ok: false,
    status: 409,
    error: "That transaction didn't complete the claim.",
  };
}

export async function fallbackToSigner(
  userId: string,
  wallet: Address,
  rowId: string,
  reason: string,
): Promise<{ ok: true; tx_hash: string | null; g_amount: number } | Fail> {
  const row = await loadOwnRow(userId, rowId);
  if (!row) return { ok: false, status: 404, error: "Claim not found" };
  if (row.status === "confirmed")
    return { ok: true, tx_hash: row.tx_hash, g_amount: row.g_amount };
  if (row.status === "failed")
    return {
      ok: false,
      status: 409,
      error: "This claim was already closed. Your points were returned.",
    };

  try {
    const { txHash } = await settleClaim({
      userWallet: wallet,
      points: row.points_claimed,
      claimId: row.claim_id as Hex,
    });
    await markConfirmed(row, txHash, {
      mode: "signer",
      fallback_reason: reason.slice(0, 300),
    });
    return { ok: true, tx_hash: txHash, g_amount: row.g_amount };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // The user's own transaction may have landed after all.
    if (
      message.includes("AlreadySettled") ||
      (await isClaimSettled(row.claim_id as Hex).catch(() => false))
    ) {
      await markConfirmed(row, row.tx_hash);
      return { ok: true, tx_hash: row.tx_hash, g_amount: row.g_amount };
    }
    console.error("[user-claims] fallback settle failed", err);
    try {
      await refundClaim(row, `fallback failed: ${message}`);
    } catch (refundErr) {
      console.error(
        "[user-claims] REFUND FAILED, reconcile by hand",
        row.id,
        refundErr,
      );
      return {
        ok: false,
        status: 500,
        error: "Claim failed. Our team will restore your points shortly.",
      };
    }
    return { ok: false, status: 400, error: friendlyClaimError(message) };
  }
}
