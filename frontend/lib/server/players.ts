import type { Address, Hex } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import { awardPoints } from "@/lib/server/point";
import { evaluateQuests } from "@/lib/server/quest";
import { triggerReferralOnFirstActivity } from "@/lib/referral/trigger";
import {
  checkClaimsTx,
  isPlayerOnchain,
  signPlayerVoucher,
} from "@/lib/onchain/claims";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

export const FREE_ROUND_POINTS = 25;

const VOUCHER_TTL_SECONDS = 15 * 60;

type Fail = { ok: false; status: number; error: string };

export const playersOnchainEnabled = () => process.env.PLAYERS_ONCHAIN === "on";

export async function isListedPlayer(
  userId: string,
  wallet: Address,
): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("onchain_players")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (data) return true;
  try {
    if (await isPlayerOnchain(wallet)) {
      await recordPlayer(userId, wallet, null);
      return true;
    }
  } catch (err) {
    console.error("[players] isPlayer read failed", err);
  }
  return false;
}

async function recordPlayer(
  userId: string,
  wallet: Address,
  txHash: Hex | null,
) {
  const { error } = await supabaseAdmin.from("onchain_players").upsert(
    {
      user_id: userId,
      wallet: wallet.toLowerCase(),
      ...(txHash ? { tx_hash: txHash } : {}),
    },
    { onConflict: "user_id", ignoreDuplicates: !txHash },
  );
  if (error) console.error("[players] could not record player", error.message);
}

export async function heldRoundPoints(userId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from("game_sessions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("points_held", true);
  return (count ?? 0) * FREE_ROUND_POINTS;
}

async function releaseHeldRounds(userId: string): Promise<number> {
  const { data: rounds } = await supabaseAdmin
    .from("game_sessions")
    .select("id, score, correct_whacks, wrong_whacks")
    .eq("user_id", userId)
    .eq("points_held", true)
    .limit(200);

  let paid = 0;
  for (const r of rounds ?? []) {
    try {
      const result = await awardPoints({
        userId,
        delta: FREE_ROUND_POINTS,
        source: "free_round_pass",
        referenceId: r.id,
        metadata: {
          score: r.score,
          correctWhacks: r.correct_whacks,
          wrongWhacks: r.wrong_whacks,
          flow: "player_join",
        },
      });
      if (result.wasNew) paid += FREE_ROUND_POINTS;
      await supabaseAdmin
        .from("game_sessions")
        .update({ points_held: false })
        .eq("id", r.id)
        .eq("points_held", true);
    } catch (err) {
      console.error("[players] releasing round failed", r.id, err);
    }
  }
  if (paid > 0) await evaluateQuests(userId);
  return paid;
}

export async function getPlayerState(userId: string, wallet: Address) {
  const enabled = playersOnchainEnabled();
  const listed = enabled ? await isListedPlayer(userId, wallet) : false;
  return {
    enabled,
    listed,
    points_held: enabled && !listed ? await heldRoundPoints(userId) : 0,
  };
}

export async function issuePlayerVoucher(
  userId: string,
  wallet: Address,
): Promise<
  | { ok: true; joined: true; points_paid: number }
  | {
      ok: true;
      joined: false;
      voucher: { contract: Address; deadline: number; signature: Hex };
    }
  | Fail
> {
  if (!playersOnchainEnabled())
    return { ok: false, status: 409, error: "This isn't open yet." };
  if (!(await isVerifiedCached(userId, wallet, { recheckUnverified: true })))
    return {
      ok: false,
      status: 403,
      error: "Verify your face first to claim these points.",
    };

  if (await isListedPlayer(userId, wallet)) {
    const paid = await releaseHeldRounds(userId);
    await triggerReferralOnFirstActivity(userId);
    return { ok: true, joined: true, points_paid: paid };
  }
  if ((await heldRoundPoints(userId)) === 0)
    return {
      ok: false,
      status: 409,
      error: "Pass a free round first to claim your points.",
    };

  const deadline = Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS;
  try {
    const signature = await signPlayerVoucher({ userWallet: wallet, deadline });
    return {
      ok: true,
      joined: false,
      voucher: {
        contract: CONTRACT_ADDRESSES.onwardClaims,
        deadline,
        signature,
      },
    };
  } catch (err) {
    console.error("[players] signing failed", err);
    return { ok: false, status: 502, error: "Network busy, try again." };
  }
}

export async function confirmPlayer(
  userId: string,
  wallet: Address,
  txHash: Hex,
): Promise<
  { ok: true; state: "joined" | "pending"; points_paid?: number } | Fail
> {
  const check = await checkClaimsTx({
    txHash,
    event: "PlayerJoined",
    userWallet: wallet,
  });
  if (check === "pending") return { ok: true, state: "pending" };
  if (check !== "confirmed") {
    return {
      ok: false,
      status: 409,
      error: "That transaction didn't add you to the player list.",
    };
  }

  await recordPlayer(userId, wallet, txHash);
  const paid = await releaseHeldRounds(userId);
  await triggerReferralOnFirstActivity(userId);
  return { ok: true, state: "joined", points_paid: paid };
}
