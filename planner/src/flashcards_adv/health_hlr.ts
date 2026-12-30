/**
 * Deck health diagnostics (leech risk, ease drift, interval distribution) and
 * Half-Life Regression (HLR) + SM-18 style hybrid memory simulator.
 */

export interface DeckCardMetric {
  readonly cardId: string;
  readonly easeFactor: number;
  readonly intervalDays: number;
  readonly lapses: number;
  readonly reviews: number;
  readonly lastRecallProbability?: number;
}

export interface DeckHealthReport {
  readonly totalCards: number;
  readonly leechCardIds: readonly string[];
  readonly lowEaseCardIds: readonly string[];
  readonly matureCount: number;
  readonly youngCount: number;
  readonly meanEase: number;
  readonly medianIntervalDays: number;
  readonly healthScore: number;
  readonly recommendations: readonly string[];
}

export interface HlrWeights {
  readonly intercept: number;
  readonly logReviews: number;
  readonly successes: number;
  readonly failures: number;
  readonly difficultyPenalty: number;
}

export interface HybridMemoryState {
  readonly halfLifeDays: number;
  readonly totalReviews: number;
  readonly successes: number;
  readonly failures: number;
  readonly difficulty: number;
}

export const DEFAULT_HLR_WEIGHTS: HlrWeights = {
  intercept: 0.4,
  logReviews: 0.35,
  successes: 0.55,
  failures: -0.45,
  difficultyPenalty: -0.6,
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Predict recall probability using Half-Life Regression: p = 2^(-deltaDays / h).
 */
export function predictHlrRecall(deltaDays: number, halfLifeDays: number): number {
  const h = Math.max(0.05, halfLifeDays);
  const dt = Math.max(0, deltaDays);
  return round4(Math.pow(2, -dt / h));
}

/**
 * Compute updated memory half-life (in days) from linear weights in log space.
 */
export function computeHlrHalfLife(
  state: HybridMemoryState,
  weights: HlrWeights = DEFAULT_HLR_WEIGHTS,
): number {
  const z =
    weights.intercept +
    weights.logReviews * Math.log1p(Math.max(0, state.totalReviews)) +
    weights.successes * Math.max(0, state.successes) +
    weights.failures * Math.max(0, state.failures) +
    weights.difficultyPenalty * Math.max(0, Math.min(1, state.difficulty));
  const clamped = Math.max(-4, Math.min(9, z));
  return round4(Math.pow(2, clamped));
}

/**
 * Update hybrid HLR + SM-18 memory state after a single review outcome.
 */
export function updateHybridMemoryState(
  prev: HybridMemoryState,
  recalled: boolean,
  elapsedDays: number,
  targetRetention = 0.9,
): {
  readonly nextState: HybridMemoryState;
  readonly recallProbabilityBefore: number;
  readonly nextIntervalDays: number;
} {
  const pBefore = predictHlrRecall(elapsedDays, prev.halfLifeDays);
  const diffDelta = recalled ? -0.04 * pBefore : 0.12;
  const nextDifficulty = Math.max(0.05, Math.min(0.95, prev.difficulty + diffDelta));

  const nextStateBase: HybridMemoryState = {
    halfLifeDays: prev.halfLifeDays,
    totalReviews: prev.totalReviews + 1,
    successes: prev.successes + (recalled ? 1 : 0),
    failures: prev.failures + (recalled ? 0 : 1),
    difficulty: round4(nextDifficulty),
  };

  const rawH = computeHlrHalfLife(nextStateBase);
  const surpriseBoost = recalled ? 1 + (1 - pBefore) * 0.45 : 0.45;
  const halfLifeDays = round4(Math.max(0.25, Math.min(730, rawH * surpriseBoost)));

  const r = Math.max(0.5, Math.min(0.99, targetRetention));
  const nextIntervalDays = round4(Math.max(0.25, -halfLifeDays * Math.log2(r)));

  return {
    nextState: { ...nextStateBase, halfLifeDays },
    recallProbabilityBefore: pBefore,
    nextIntervalDays,
  };
}

/**
 * Diagnose flashcard deck health: leech count, ease drift, maturity ratio,
 * and concrete maintenance recommendations.
 */
export function diagnoseDeckHealth(
  cards: readonly DeckCardMetric[],
  leechLapseThreshold = 5,
  lowEaseThreshold = 1.6,
): DeckHealthReport {
  if (cards.length === 0) {
    return {
      totalCards: 0,
      leechCardIds: [],
      lowEaseCardIds: [],
      matureCount: 0,
      youngCount: 0,
      meanEase: 0,
      medianIntervalDays: 0,
      healthScore: 100,
      recommendations: ["Add cards to start tracking deck health."],
    };
  }

  const leechCardIds = cards
    .filter((c) => c.lapses >= leechLapseThreshold)
    .map((c) => c.cardId);
  const lowEaseCardIds = cards
    .filter((c) => c.easeFactor < lowEaseThreshold)
    .map((c) => c.cardId);
  const matureCount = cards.filter((c) => c.intervalDays >= 21).length;
  const youngCount = cards.length - matureCount;

  const meanEase = round4(cards.reduce((s, c) => s + c.easeFactor, 0) / cards.length);
  const sortedIntervals = [...cards].map((c) => c.intervalDays).sort((a, b) => a - b);
  const mid = Math.floor(sortedIntervals.length / 2);
  const medianIntervalDays =
    sortedIntervals.length % 2 === 1
      ? sortedIntervals[mid]!
      : round4((sortedIntervals[mid - 1]! + sortedIntervals[mid]!) / 2);

  const leechRatio = leechCardIds.length / cards.length;
  const lowEaseRatio = lowEaseCardIds.length / cards.length;
  const healthScore = Math.max(
    0,
    Math.min(100, Math.round(100 - leechRatio * 55 - lowEaseRatio * 35)),
  );

  const recommendations: string[] = [];
  if (leechCardIds.length > 0) {
    recommendations.push(
      `Rewrite or split ${leechCardIds.length} leech card(s) with >= ${leechLapseThreshold} lapses.`,
    );
  }
  if (lowEaseCardIds.length > 0) {
    recommendations.push(
      `Reset or simplify ${lowEaseCardIds.length} card(s) experiencing ease drift below ${lowEaseThreshold}.`,
    );
  }
  if (matureCount / cards.length < 0.25 && cards.length >= 20) {
    recommendations.push("Pause new card intake until mature ratio rises above 25%.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Deck health is balanced; maintain current daily review cap.");
  }

  return {
    totalCards: cards.length,
    leechCardIds,
    lowEaseCardIds,
    matureCount,
    youngCount,
    meanEase,
    medianIntervalDays,
    healthScore,
    recommendations,
  };
}
