/**
 * XP and level progression curves with burnout-safe daily diminishing returns,
 * prestige tiers, and session XP calculation.
 */

export type XpCurveKind = "linear" | "quadratic" | "exponential" | "hybrid";

export interface XpAwardInput {
  readonly minutesStudied: number;
  readonly completedPriorMinutesToday: number;
  readonly focusQuality?: number; // 0..1
  readonly spacedReviewCount?: number;
  readonly tookRestDayBonus?: boolean;
}

export interface XpAwardBreakdown {
  readonly baseXp: number;
  readonly reviewBonusXp: number;
  readonly restBonusXp: number;
  readonly fatigueMultiplier: number;
  readonly totalXp: number;
}

export interface LevelProgressState {
  readonly totalXp: number;
  readonly level: number;
  readonly prestigeTier: number;
  readonly xpIntoLevel: number;
  readonly xpForNextLevel: number;
  readonly progressRatio: number;
}

/**
 * Total cumulative XP required to reach `level` (1-indexed).
 */
export function xpRequiredForLevel(
  level: number,
  kind: XpCurveKind = "hybrid",
): number {
  const lv = Math.max(1, Math.floor(level));
  if (lv === 1) return 0;
  const k = lv - 1;
  if (kind === "linear") return k * 250;
  if (kind === "quadratic") return Math.round(100 * k * k);
  if (kind === "exponential") return Math.round(200 * (Math.pow(1.22, k) - 1) / 0.22);
  return Math.round(150 * k + 55 * k * k);
}

/**
 * Compute level, prestige tier, and progress ratio from cumulative XP.
 */
export function computeLevelProgress(
  totalXp: number,
  kind: XpCurveKind = "hybrid",
  prestigeEveryLevels = 25,
): LevelProgressState {
  const xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < 200 && xpRequiredForLevel(level + 1, kind) <= xp) {
    level++;
  }
  const curThreshold = xpRequiredForLevel(level, kind);
  const nextThreshold = xpRequiredForLevel(level + 1, kind);
  const xpIntoLevel = xp - curThreshold;
  const xpForNextLevel = Math.max(1, nextThreshold - curThreshold);

  return {
    totalXp: xp,
    level,
    prestigeTier: Math.floor((level - 1) / Math.max(1, prestigeEveryLevels)),
    xpIntoLevel,
    xpForNextLevel,
    progressRatio: Math.round((xpIntoLevel / xpForNextLevel) * 10000) / 10000,
  };
}

/**
 * Calculate session XP with gentle diminishing returns past 180 minutes/day
 * to discourage unsustainable cramming.
 */
export function calculateSessionXp(input: XpAwardInput): XpAwardBreakdown {
  const mins = Math.max(0, input.minutesStudied);
  const quality = Math.max(0.5, Math.min(1.25, input.focusQuality ?? 1.0));
  const prior = Math.max(0, input.completedPriorMinutesToday);

  let fatigueMultiplier = 1.0;
  if (prior >= 300) fatigueMultiplier = 0.35;
  else if (prior >= 180) fatigueMultiplier = 0.65;

  const baseXp = Math.round(mins * 2 * quality * fatigueMultiplier);
  const reviewBonusXp = Math.min(80, Math.max(0, Math.floor(input.spacedReviewCount ?? 0)) * 4);
  const restBonusXp = input.tookRestDayBonus ? 45 : 0;

  return {
    baseXp,
    reviewBonusXp,
    restBonusXp,
    fatigueMultiplier,
    totalXp: baseXp + reviewBonusXp + restBonusXp,
  };
}
