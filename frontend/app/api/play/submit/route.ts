import { NextResponse, after } from "next/server";
import { type Address } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { resolveRoundOnchain } from "@/lib/onchain/play";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import {
  gradeRound,
  maxScamsPossible,
  nextLevel,
  roundFlag,
  ROUND_TIMING,
  SCORING,
  type PlayMode,
  type RoundFlag,
} from "@/lib/scoring";
import { loadTier, type TierKey } from "@/lib/scam/difficulty";
import { awardPoints } from "@/lib/server/point";
import { triggerReferralOnFirstActivity } from "@/lib/referral/trigger";
import { evaluateQuests } from "@/lib/server/quest";
import { markStreakDay } from "@/lib/streak-data";
import {
  FREE_ROUND_POINTS,
  isListedPlayer,
  playersOnchainEnabled,
} from "@/lib/server/players";

type SubmitBody = {
  round_id?: string;
  whacks?: string[];
  missed_scams?: number;
};

const POINTS_PER_ROUND = {
  free: FREE_ROUND_POINTS,
} as const;

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as SubmitBody | null;
  if (!body?.round_id) {
    return NextResponse.json({ error: "Missing round_id" }, { status: 400 });
  }
  if (!Array.isArray(body.whacks)) {
    return NextResponse.json(
      { error: "Invalid whacks array" },
      { status: 400 },
    );
  }

  const isVerified = await isVerifiedCached(
    user.id,
    user.wallet_address as Address,
  );

  const { data: session } = await supabaseAdmin
    .from("game_sessions")
    .select("*")
    .eq("id", body.round_id)
    .eq("user_id", user.id)
    .single();

  if (!session) {
    return NextResponse.json({ error: "Round not found" }, { status: 404 });
  }
  if (session.status !== "active") {
    return NextResponse.json(
      { error: "Round not active (already submitted or not begun)" },
      { status: 409 },
    );
  }

  const mode = (session.mode ?? "free") as PlayMode;

  const whacks = body.whacks
    .filter((pid): pid is string => typeof pid === "string")
    .slice(0, SCORING.maxTotalWhacks);

  const items = session.items as Array<{
    pattern_id: string;
    is_scam: boolean;
  }>;
  const patternMap = new Map<string, boolean>();
  const occurrences = new Map<string, number>();
  for (const item of items) {
    patternMap.set(item.pattern_id, item.is_scam);
    occurrences.set(
      item.pattern_id,
      (occurrences.get(item.pattern_id) ?? 0) + 1,
    );
  }

  let correctWhacks = 0;
  let wrongWhacks = 0;
  let ignoredWhacks = 0;
  const counted = new Map<string, number>();
  for (const pid of whacks) {
    const isScam = patternMap.get(pid);
    const limit = (occurrences.get(pid) ?? 0) * SCORING.maxListPasses;
    const c = counted.get(pid) ?? 0;
    if (isScam === undefined || c >= limit) {
      ignoredWhacks++;
      continue;
    }
    counted.set(pid, c + 1);
    if (isScam) correctWhacks++;
    else wrongWhacks++;
  }
  if (ignoredWhacks > 0 || whacks.length < body.whacks.length) {
    console.warn("[submit] whacks trimmed", {
      round_id: session.id,
      ignored: ignoredWhacks,
      submitted: body.whacks.length,
    });
  }

  const reportedMissed = Math.max(
    0,
    Math.floor(Number(body.missed_scams) || 0),
  );
  const missedScams = Math.min(reportedMissed, SCORING.maxSpawnedScamsReported);
  const appearedScams = correctWhacks + missedScams;

  const tier = await loadTier((session.difficulty as TierKey) ?? "easy");

  const roundSeconds = Math.min(
    Number(session.total_seconds) || ROUND_TIMING.browserRoundSeconds,
    ROUND_TIMING.browserRoundSeconds,
  );
  const flag = roundFlag({
    beganAt: session.began_at ?? session.started_at,
    submittedAt: Date.now(),
    roundSeconds,
    correctWhacks,
    maxScams: maxScamsPossible({
      roundSeconds,
      baseSpawnDelayMs: tier.baseSpawnDelay,
      listLength: items.length,
      scamsInList: items.filter((i) => i.is_scam).length,
    }),
  });
  if (flag) {
    return finishFlaggedRound({
      sessionId: session.id,
      userId: user.id,
      wallet: user.wallet_address as Address,
      mode,
      isVerified,
      level: user.current_level,
      flag,
      correctWhacks,
      wrongWhacks,
      missedScams,
    });
  }

  const grade = gradeRound({
    mode,
    correctWhacks,
    wrongWhacks,
    missedScams,
    overrides: {
      minPrecision: tier.minPrecision,
      minCorrect: tier.minCorrect,
      minRecall: tier.minRecall,
    },
  });

  const levelBefore = user.current_level;
  const levelAfter = nextLevel(levelBefore, grade.passed);
  const rewardAmount = grade.rewardAmount;

  const { error: sessionUpdateErr } = await supabaseAdmin
    .from("game_sessions")
    .update({
      status: "submitted",
      completed_at: new Date().toISOString(),
      score: grade.score,
      correct_whacks: correctWhacks,
      wrong_whacks: wrongWhacks,
      missed_scams: missedScams,
      appeared_scams: appearedScams,
      passed: grade.passed,
      reward_g_amount: rewardAmount,
      level_after: levelAfter,
    })
    .eq("id", session.id);

  if (sessionUpdateErr) {
    console.error("[submit] session update failed", sessionUpdateErr);
    return NextResponse.json(
      { error: "Could not save your round. Please try again." },
      { status: 500 },
    );
  }

  try {
    await markStreakDay(user.id);
  } catch (err) {
    console.error("[submit] streak credit failed", err);
  }

  if (mode === "premium") await triggerReferralOnFirstActivity(user.id);

  if (grade.passed) {
    const userUpdate: { current_level: number; total_g_earned?: number } = {
      current_level: levelAfter,
    };

    if (mode === "free") {
      if (isVerified) {
        userUpdate.total_g_earned = Number(user.total_g_earned) + rewardAmount;
      }
    } else {
      userUpdate.total_g_earned =
        Number(user.total_g_earned) + SCORING.premiumBonus;
    }

    await supabaseAdmin.from("users").update(userUpdate).eq("id", user.id);
  }

  let pointsAwarded = 0;
  let pointsHeld = 0;
  let newPointsBalance: number | null = null;

  const holdPoints =
    grade.passed &&
    mode === "free" &&
    isVerified &&
    playersOnchainEnabled() &&
    !(await isListedPlayer(user.id, user.wallet_address as Address));
  if (holdPoints) {
    const { error: holdErr } = await supabaseAdmin
      .from("game_sessions")
      .update({ points_held: true })
      .eq("id", session.id);
    if (holdErr) console.error("[submit] could not hold points", holdErr);
    else pointsHeld = POINTS_PER_ROUND.free;
  }

  if (grade.passed && mode === "free" && pointsHeld === 0) {
    const pointsDelta = POINTS_PER_ROUND.free;
    try {
      const result = await awardPoints({
        userId: user.id,
        delta: pointsDelta,
        source: "free_round_pass",
        referenceId: session.id,
        metadata: {
          score: grade.score,
          correctWhacks,
          wrongWhacks,
        },
      });
      pointsAwarded = pointsDelta;
      newPointsBalance = result.newBalance;
    } catch (err) {
      console.error("[submit route points award failed]", err);
    }
  }

  after(() => evaluateQuests(user.id));

  let onchain = {
    rewardTxHash: null as string | null,
    stakeResolveTxHash: null as string | null,
    levelBadgeTxHash: null as string | null,
    levelBadgeTokenId: null as string | null,
    wasPaidDirect: false,
    wasAccrued: false,
    onchainError: null as string | null,
  };

  try {
    const r = await resolveRoundOnchain({
      userWallet: user.wallet_address as Address,
      roundId: session.id,
      mode,
      passed: grade.passed,
      rewardAmountG: rewardAmount,
      isVerified,
      levelBefore,
      levelAfter,
    });
    onchain = {
      rewardTxHash: r.rewardTxHash,
      stakeResolveTxHash: r.stakeResolveTxHash,
      levelBadgeTxHash: r.levelBadgeTxHash,
      levelBadgeTokenId: r.levelBadgeTokenId?.toString() ?? null,
      wasPaidDirect: r.wasPaidDirect,
      wasAccrued: r.wasAccrued,
      onchainError: null,
    };
    await supabaseAdmin
      .from("game_sessions")
      .update({
        reward_tx_hash: r.rewardTxHash ?? r.stakeResolveTxHash,
        stake_resolve_tx_hash: r.stakeResolveTxHash,
        level_badge_tx_hash: r.levelBadgeTxHash,
      })
      .eq("id", session.id);
  } catch (err) {
    console.error("[onchain resolveRoundOnchain]", err);
    onchain.onchainError =
      err instanceof Error ? err.message : "Unknown onchain error";
  }

  return NextResponse.json({
    mode,
    passed: grade.passed,
    score: grade.score,
    correct_whacks: correctWhacks,
    wrong_whacks: wrongWhacks,
    missed_scams: missedScams,
    total_scams: appearedScams,
    precision_percent: grade.precisionPercent,
    recall_percent: grade.recallPercent,
    reward_g_amount: rewardAmount,
    points_awarded: pointsAwarded,
    points_held: pointsHeld,
    new_points_balance: newPointsBalance,
    level_before: levelBefore,
    level_after: levelAfter,
    threshold: grade.threshold,
    onchain,
  });
}

async function finishFlaggedRound(args: {
  sessionId: string;
  userId: string;
  wallet: Address;
  mode: PlayMode;
  isVerified: boolean;
  level: number;
  flag: RoundFlag;
  correctWhacks: number;
  wrongWhacks: number;
  missedScams: number;
}) {
  console.warn("[submit] round flagged", {
    round_id: args.sessionId,
    user_id: args.userId,
    reason: args.flag,
    correct_whacks: args.correctWhacks,
  });

  const { error } = await supabaseAdmin
    .from("game_sessions")
    .update({
      status: "flagged",
      flag_reason: args.flag,
      completed_at: new Date().toISOString(),
      score: 0,
      correct_whacks: args.correctWhacks,
      wrong_whacks: args.wrongWhacks,
      missed_scams: args.missedScams,
      appeared_scams: args.correctWhacks + args.missedScams,
      passed: false,
      reward_g_amount: 0,
      level_after: args.level,
    })
    .eq("id", args.sessionId)
    .eq("status", "active");

  if (error) {
    console.error("[submit] flagged round update failed", error);
    return NextResponse.json(
      { error: "Could not save your round. Please try again." },
      { status: 500 },
    );
  }

  let stakeResolveTxHash: string | null = null;
  let onchainError: string | null = null;
  if (args.mode === "premium") {
    try {
      const r = await resolveRoundOnchain({
        userWallet: args.wallet,
        roundId: args.sessionId,
        mode: "premium",
        passed: false,
        rewardAmountG: 0,
        isVerified: args.isVerified,
        levelBefore: args.level,
        levelAfter: args.level,
      });
      stakeResolveTxHash = r.stakeResolveTxHash;
      await supabaseAdmin
        .from("game_sessions")
        .update({ stake_resolve_tx_hash: r.stakeResolveTxHash })
        .eq("id", args.sessionId);
    } catch (err) {
      console.error("[submit] flagged stake resolve failed", err);
      onchainError =
        err instanceof Error ? err.message : "Unknown onchain error";
    }
  }

  return NextResponse.json({
    mode: args.mode,
    passed: false,
    flagged: true,
    score: 0,
    correct_whacks: args.correctWhacks,
    wrong_whacks: args.wrongWhacks,
    missed_scams: args.missedScams,
    total_scams: args.correctWhacks + args.missedScams,
    precision_percent: 0,
    recall_percent: 0,
    reward_g_amount: 0,
    points_awarded: 0,
    new_points_balance: null,
    level_before: args.level,
    level_after: args.level,
    threshold: null,
    onchain: {
      rewardTxHash: null,
      stakeResolveTxHash,
      levelBadgeTxHash: null,
      levelBadgeTokenId: null,
      wasPaidDirect: false,
      wasAccrued: false,
      onchainError,
    },
  });
}
