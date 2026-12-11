import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAddress, type Address } from "viem";
import {
  isVerifiedOnchain,
  streakRewardFor,
  hasClaimedOnchain,
  streakClaimOnchain,
} from "@/lib/onchain/streak";
import { computeLiveStreak } from "@/lib/streak-data";
import {
  friendlyStreakError,
  isStale,
  reconcileStreakClaim,
} from "@/lib/server/streak-claims";
import { getReserveBalance, signStreakVoucher } from "@/lib/onchain/claims";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import { isRevertedSendFrom } from "@/lib/onchain/reverted";
import type { DbStreakRewardClaim } from "@/lib/supabase/types";

const MILESTONES = new Set([7, 14, 30, 60]);

const bare = (w: string) => w.split(":").pop()!.toLowerCase();

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  let body: {
    day?: number;
    self?: boolean;
    fallback?: boolean;
    tx_hash?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const day = Number(body.day);
  if (!MILESTONES.has(day)) {
    return NextResponse.json({ error: "Unknown milestone" }, { status: 400 });
  }

  const wallet = getAddress(bare(user.wallet_address as string)) as Address;

  if (
    body.fallback &&
    !(await isRevertedSendFrom(
      wallet,
      CONTRACT_ADDRESSES.onwardClaims,
      body.tx_hash,
    ))
  ) {
    return NextResponse.json(
      { error: "Claim this reward from your wallet. Tap Claim to try again." },
      { status: 409 },
    );
  }
  if (!body.self && !body.fallback) {
    return NextResponse.json(
      { error: "Refresh the page, then claim from your wallet." },
      { status: 400 },
    );
  }

  const currentStreak = await computeLiveStreak(user.id as string);
  if (currentStreak < day) {
    return NextResponse.json(
      {
        error: `Your current streak (${currentStreak}) hasn't reached ${day} days.`,
      },
      { status: 400 },
    );
  }

  let verified = false;
  try {
    verified = await isVerifiedOnchain(wallet);
  } catch (e) {
    console.error("[streak claim] verify read failed", e);
    return NextResponse.json(
      { error: "Couldn't verify right now, try again." },
      { status: 502 },
    );
  }
  if (!verified) {
    return NextResponse.json(
      { error: "This wallet isn't verified (or is a linked wallet)." },
      { status: 403 },
    );
  }

  let rewardWholeG = 0;
  try {
    const reward = await streakRewardFor(day);
    if (reward === 0n) {
      return NextResponse.json(
        { error: "This milestone isn't active yet." },
        { status: 400 },
      );
    }
    rewardWholeG = Number(reward / 10n ** 18n); // whole G$ for the DB record
    if ((await getReserveBalance()) < reward) {
      return NextResponse.json(
        { error: "The reward pool is being topped up. Please try again soon." },
        { status: 503 },
      );
    }
    if (await hasClaimedOnchain(wallet, day)) {
      // Paid on-chain: make sure our record says so too.
      await supabaseAdmin
        .from("streak_reward_claims")
        .update({
          status: "paid",
          paid_at: new Date().toISOString(),
          error_message: null,
        })
        .eq("user_id", user.id)
        .eq("milestone_day", day)
        .neq("status", "paid");
      return NextResponse.json({ error: "Already claimed." }, { status: 409 });
    }
  } catch (e) {
    console.error("[streak claim] onchain pre-read failed", e);
    return NextResponse.json(
      { error: "Network busy, try again." },
      { status: 502 },
    );
  }

  const { data: existing } = await supabaseAdmin
    .from("streak_reward_claims")
    .select("*")
    .eq("user_id", user.id)
    .eq("milestone_day", day)
    .maybeSingle();
  let row = existing as DbStreakRewardClaim | null;

  if (row?.status === "paid") {
    return NextResponse.json({ error: "Already claimed." }, { status: 409 });
  }
  if (
    row?.status === "pending" &&
    !isStale(row) &&
    !body.self &&
    !body.fallback
  ) {
    return NextResponse.json(
      { error: "Your reward is on its way. Give it a minute." },
      { status: 409 },
    );
  }
  if (row && (await reconcileStreakClaim(row, wallet)) === "paid") {
    return NextResponse.json({
      ok: true,
      day,
      amount_g: rewardWholeG,
      tx_hash: row.tx_hash,
    });
  }

  if (row) {
    const { data: reused } = await supabaseAdmin
      .from("streak_reward_claims")
      .update({
        status: "pending",
        amount_g: rewardWholeG,
        claimed_at: new Date().toISOString(),
        tx_hash: null,
        error_message: null,
      })
      .eq("id", row.id)
      .eq("status", "failed")
      .select("*")
      .maybeSingle();
    if (!reused) {
      return NextResponse.json(
        { error: "Already claimed or in progress." },
        { status: 409 },
      );
    }
    row = reused as DbStreakRewardClaim;
  } else {
    const { data: inserted, error: insErr } = await supabaseAdmin
      .from("streak_reward_claims")
      .insert({
        user_id: user.id,
        milestone_day: day,
        amount_g: rewardWholeG,
        status: "pending",
      })
      .select("*")
      .single();
    if (insErr || !inserted) {
      return NextResponse.json(
        { error: "Already claimed or in progress." },
        { status: 409 },
      );
    }
    row = inserted as DbStreakRewardClaim;
  }

  if (body.self) {
    try {
      const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
      const signature = await signStreakVoucher({
        userWallet: wallet,
        day,
        deadline,
      });
      return NextResponse.json({
        voucher: {
          contract: CONTRACT_ADDRESSES.onwardClaims,
          day,
          deadline,
          signature,
        },
        amount_g: rewardWholeG,
      });
    } catch (e) {
      console.error("[streak claim] voucher signing failed", e);
      await reconcileStreakClaim(row, wallet, "voucher signing failed");
      return NextResponse.json(
        { error: "Network busy, try again." },
        { status: 502 },
      );
    }
  }

  let txHash: `0x${string}`;
  try {
    txHash = await streakClaimOnchain(wallet, day);
  } catch (e) {
    console.error("[streak claim] payment errored", e);
    const message = e instanceof Error ? e.message : String(e);

    const outcome = await reconcileStreakClaim(row, wallet, message);
    if (outcome === "paid") {
      return NextResponse.json({
        ok: true,
        day,
        amount_g: rewardWholeG,
        tx_hash: null,
      });
    }
    if (outcome === "pending") {
      return NextResponse.json(
        {
          error:
            "We couldn't confirm the payment yet. Check back in a few minutes. You can't be paid twice.",
          pending: true,
        },
        { status: 202 },
      );
    }
    return NextResponse.json(
      { error: friendlyStreakError(message) },
      { status: 502 },
    );
  }

  await supabaseAdmin
    .from("streak_reward_claims")
    .update({
      status: "paid",
      tx_hash: txHash,
      paid_at: new Date().toISOString(),
      error_message: null,
    })
    .eq("id", row.id);

  return NextResponse.json({
    ok: true,
    day,
    amount_g: rewardWholeG,
    tx_hash: txHash,
  });
}
