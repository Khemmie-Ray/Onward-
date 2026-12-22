export type PlayMode = "free" | "premium";

export const SCORING = {
  freeReward: 0,
  premiumBonus: 50,

  free: {
    minPrecision: 0.6,
    minCorrect: 7,
    minRecall: 0.5,
  },
  premium: {
    minPrecision: 0.6,
    minCorrect: 12,
    minRecall: 0.7,
  },

  maxTotalWhacks: 200,
  maxListPasses: 3,
  maxSpawnedScamsReported: 100,

  maxLevel: 100,
} as const;

export type GradeInput = {
  mode: PlayMode;
  correctWhacks: number;
  wrongWhacks: number;
  missedScams: number;
  overrides?: {
    minPrecision?: number | null;
    minCorrect?: number | null;
    minRecall?: number | null;
  };
};

export type GradeResult = {
  score: number;
  precision: number;
  precisionPercent: number;
  recall: number;
  recallPercent: number;
  passed: boolean;
  rewardAmount: number;
  threshold: {
    minPrecision: number;
    minPrecisionPercent: number;
    minCorrect: number;
    minRecall: number;
    minRecallPercent: number;
  };
};

export function gradeRound(input: GradeInput): GradeResult {
  const { mode, correctWhacks, wrongWhacks, missedScams } = input;
  const totalWhacks = correctWhacks + wrongWhacks;
  const precision = totalWhacks > 0 ? correctWhacks / totalWhacks : 0;

  const totalScams = correctWhacks + missedScams;
  const recall = totalScams > 0 ? correctWhacks / totalScams : 0;

  const base = mode === "premium" ? SCORING.premium : SCORING.free;
  const o = input.overrides;
  const minPrecision = Math.max(base.minPrecision, o?.minPrecision ?? 0);
  const minCorrect = Math.max(base.minCorrect, o?.minCorrect ?? 0);
  const minRecall = Math.max(base.minRecall, o?.minRecall ?? 0);

  const passed =
    precision >= minPrecision &&
    correctWhacks >= minCorrect &&
    recall >= minRecall;

  const score = Math.max(0, correctWhacks - wrongWhacks);
  const rewardAmount = passed
    ? mode === "free"
      ? SCORING.freeReward
      : SCORING.premiumBonus
    : 0;

  return {
    score,
    precision,
    precisionPercent: Math.round(precision * 100),
    recall,
    recallPercent: Math.round(recall * 100),
    passed,
    rewardAmount,
    threshold: {
      minPrecision,
      minPrecisionPercent: Math.round(minPrecision * 100),
      minCorrect,
      minRecall,
      minRecallPercent: Math.round(minRecall * 100),
    },
  };
}

export function nextLevel(current: number, passed: boolean): number {
  if (!passed) return current;
  return Math.min(current + 1, SCORING.maxLevel);
}

export function passThresholdText(mode: PlayMode): string {
  const c = mode === "premium" ? SCORING.premium : SCORING.free;
  return `${Math.round(c.minPrecision * 100)}% accuracy, catch ${Math.round(
    c.minRecall * 100,
  )}% of scams, ${c.minCorrect}+ correct`;
}

export function rewardText(mode: PlayMode): string {
  const points = mode === "premium" ? 50 : 25;
  return `${points} points`;
}

export const ROUND_TIMING = {
  browserRoundSeconds: 60,
  earlySlackMs: 3_000,
  lateLimitMs: 30 * 60_000,
} as const;

export type RoundFlag = "too_fast" | "too_late" | "over_ceiling";

export function maxScamsPossible(args: {
  roundSeconds: number;
  baseSpawnDelayMs: number;
  listLength: number;
  scamsInList: number;
}): number {
  const { roundSeconds, baseSpawnDelayMs, listLength, scamsInList } = args;
  if (listLength <= 0 || baseSpawnDelayMs <= 0) return 0;
  const maxSpawns = Math.floor((roundSeconds * 1000) / baseSpawnDelayMs) + 1;
  const fullPasses = Math.floor(maxSpawns / listLength);
  const leftover = maxSpawns % listLength;
  return fullPasses * scamsInList + Math.min(leftover, scamsInList);
}

export function roundFlag(args: {
  beganAt: string;
  submittedAt: number;
  roundSeconds: number;
  correctWhacks: number;
  maxScams: number;
}): RoundFlag | null {
  const began = Date.parse(args.beganAt);
  if (!Number.isNaN(began)) {
    const elapsed = args.submittedAt - began;
    if (elapsed < args.roundSeconds * 1000 - ROUND_TIMING.earlySlackMs) {
      return "too_fast";
    }
    if (elapsed > ROUND_TIMING.lateLimitMs) return "too_late";
  }
  if (args.correctWhacks > args.maxScams) return "over_ceiling";
  return null;
}
