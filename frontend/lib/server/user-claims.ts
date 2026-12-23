import type { Address, Hex } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import { awardPoints } from "@/lib/server/point";
import {
  SentButUnconfirmedError,
  checkClaimsTx,
  getClaimableNow,
  getReserveBalance,
  isClaimSettled,
  makeClaimId,
  settleClaim,
  signClaimVoucher,
} from "@/lib/onchain/claims";
import { publicClient } from "@/lib/onchain/badges";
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
  const { data: deducted } = await supabaseAdmin
    .from("point_transactions")
    .select("id")
    .eq("user_id", row.user_id)
    .eq("source", "claim_redemption")
    .eq("reference_id", row.claim_id ?? "")
    .limit(1);
  if (deducted?.length) {
    await awardPoints({
      userId: row.user_id,
      delta: row.points_claimed,
      source: "claim_refund",
      referenceId: `${row.claim_id}:refund`,
      metadata: { claim_row_id: row.id, reason },
    });
  }
  await supabaseAdmin
    .from("point_claims")
    .update({
      status: "failed",
      error_message: (deducted?.length
        ? reason
        : `${reason} (no points had been taken)`
      ).slice(0, 300),
    })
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

const SIGNER_WAIT_MS = 30 * 60 * 1000;
const NO_HASH_WAIT_MS = 2 * 60 * 60 * 1000;

async function txState(hash: Hex): Promise<"mined" | "pending" | "unknown"> {
  try {
    await publicClient.getTransactionReceipt({ hash });
    return "mined";
  } catch {
    // not mined yet, or never existed
  }
  try {
    await publicClient.getTransaction({ hash });
    return "pending";
  } catch {
    return "unknown";
  }
}

export async function sweepExpiredVouchers(userId?: string) {
  const now = Date.now();
  let q = supabaseAdmin
    .from("point_claims")
    .select("*")
    .in("status", ["pending", "submitted"])
    .lt("created_at", new Date(now - EXPIRY_GRACE_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(100);
  if (userId) q = q.eq("user_id", userId);
  const { data: rows } = await q;

  let confirmed = 0;
  let refunded = 0;
  let waiting = 0;
  for (const row of (rows ?? []) as DbPointClaim[]) {
    try {
      const age = now - Date.parse(row.created_at);
      if (row.mode === "user" && row.voucher_deadline) {
        if (Date.parse(row.voucher_deadline) > now - EXPIRY_GRACE_MS) continue;
      }

      const signerSent = row.mode === "signer";
      if (
        signerSent &&
        age < (row.tx_hash ? SIGNER_WAIT_MS : NO_HASH_WAIT_MS)
      ) {
        waiting++;
        continue;
      }
      if (!row.claim_id) continue;

      if (await isClaimSettled(row.claim_id as Hex)) {
        await markConfirmed(row, row.tx_hash);
        confirmed++;
        continue;
      }
      if (row.tx_hash && (await txState(row.tx_hash as Hex)) === "pending") {
        waiting++;
        continue;
      }
      await refundClaim(
        row,
        row.mode === "user"
          ? "voucher expired, points refunded"
          : "not paid on-chain, points refunded",
      );
      refunded++;
    } catch (err) {
      console.error("[user-claims] sweep failed for", row.id, err);
    }
  }
  return { checked: rows?.length ?? 0, confirmed, refunded, waiting };
}

export type IssuedVoucher = {
  claim_row_id: string;
  contract: Address;
  points: number;
  claim_id: Hex;
  deadline: number;
  signature: Hex;
  resumed?: boolean;
};

const RESUME_MIN_LEFT_MS = 90 * 1000;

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
    .select("*")
    .eq("user_id", userId)
    .eq("mode", "user")
    .in("status", ["pending", "submitted"])
    .order("created_at", { ascending: false })
    .limit(1);
  const openRow = (open?.[0] as DbPointClaim | undefined) ?? null;
  if (openRow) {
    const left = openRow.voucher_deadline
      ? Date.parse(openRow.voucher_deadline) - Date.now()
      : 0;
    if (
      openRow.status === "pending" &&
      !openRow.tx_hash &&
      openRow.claim_id &&
      left > RESUME_MIN_LEFT_MS
    ) {
      const deadline = Math.floor(
        Date.parse(openRow.voucher_deadline as string) / 1000,
      );
      try {
        if (await isClaimSettled(openRow.claim_id as Hex)) {
          await markConfirmed(openRow, openRow.tx_hash);
          return {
            ok: false,
            status: 409,
            error: "Your last claim already went through. Check your wallet.",
          };
        }
        const signature = await signClaimVoucher({
          userWallet: wallet,
          points: openRow.points_claimed,
          claimId: openRow.claim_id as Hex,
          deadline,
        });
        return {
          ok: true,
          voucher: {
            claim_row_id: openRow.id,
            contract: CONTRACT_ADDRESSES.onwardClaims,
            points: openRow.points_claimed,
            claim_id: openRow.claim_id as Hex,
            deadline,
            signature,
            resumed: true,
          },
        };
      } catch (err) {
        console.error("[user-claims] re-signing failed", err);
        return { ok: false, status: 502, error: "Network busy, try again." };
      }
    }
    return {
      ok: false,
      status: 409,
      error:
        openRow.status === "submitted"
          ? "Your last claim is still confirming. Give it a minute."
          : "Your last claim is closing. Try again in 2 minutes. Your points are safe.",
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

  try {
    const claimable = await getClaimableNow(wallet);
    if (claimable < BigInt(points) * 10n ** 18n) {
      const reserve = await getReserveBalance();
      return {
        ok: false,
        status: 400,
        error:
          reserve < BigInt(points) * 10n ** 18n
            ? "The G$ pool is being topped up. Your points are safe, try again soon."
            : `You can claim up to ${claimable / 10n ** 18n} G$ right now because of the daily and weekly limits.`,
      };
    }
  } catch (err) {
    console.error("[user-claims] claimable check failed", err);
    return { ok: false, status: 502, error: "Network busy, try again." };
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
  | {
      ok: true;
      state: "confirmed" | "pending";
      g_amount: number;
      by_user: boolean;
    }
  | Fail
> {
  const row = await loadOwnRow(userId, rowId);
  if (!row) return { ok: false, status: 404, error: "Claim not found" };
  if (row.status === "confirmed")
    return {
      ok: true,
      state: "confirmed",
      g_amount: row.g_amount,
      by_user: row.mode !== "signer",
    };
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
    return {
      ok: true,
      state: "confirmed",
      g_amount: row.g_amount,
      by_user: true,
    };
  }
  if (check === "pending") {
    await supabaseAdmin
      .from("point_claims")
      .update({ status: "submitted", tx_hash: txHash })
      .eq("id", row.id)
      .eq("status", "pending");
    return {
      ok: true,
      state: "pending",
      g_amount: row.g_amount,
      by_user: false,
    };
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
): Promise<
  | { ok: true; tx_hash: string | null; g_amount: number; pending?: boolean }
  | Fail
> {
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
 
  if (await isVerifiedCached(userId, wallet))
    return {
      ok: false,
      status: 409,
      error:
        "Tap Finish claim to send it from your wallet. Your points are safe.",
    };

  await supabaseAdmin
    .from("point_claims")
    .update({ fallback_reason: reason.slice(0, 300) })
    .eq("id", row.id);

  try {
    const { txHash } = await settleClaim({
      userWallet: wallet,
      points: row.points_claimed,
      claimId: row.claim_id as Hex,
    });
    await markConfirmed(row, txHash, { mode: "signer" });
    return { ok: true, tx_hash: txHash, g_amount: row.g_amount };
  } catch (err) {
    if (err instanceof SentButUnconfirmedError) {
      await supabaseAdmin
        .from("point_claims")
        .update({ status: "submitted", tx_hash: err.txHash, mode: "signer" })
        .eq("id", row.id);
      return {
        ok: true,
        tx_hash: err.txHash,
        g_amount: row.g_amount,
        pending: true,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes("AlreadySettled") ||
      (await isClaimSettled(row.claim_id as Hex).catch(() => false))
    ) {
      await markConfirmed(row, row.tx_hash);
      return { ok: true, tx_hash: row.tx_hash, g_amount: row.g_amount };
    }
    console.error("[user-claims] fallback settle failed", err);
    await supabaseAdmin
      .from("point_claims")
      .update({ error_message: `fallback failed: ${message}`.slice(0, 300) })
      .eq("id", row.id);

    if (row.voucher_deadline && Date.parse(row.voucher_deadline) > Date.now()) {
      return {
        ok: false,
        status: 400,
        error: `${friendlyClaimError(message)} If it doesn't go through, your points come back automatically in about 20 minutes.`,
      };
    }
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
