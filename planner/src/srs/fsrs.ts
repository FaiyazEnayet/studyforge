/**
 * FSRS-4.5 spaced-repetition scheduler implementation in pure TypeScript.
 *
 * Implements power-law forgetting curves, initial stability/difficulty estimation,
 * recall and lapse stability transitions, difficulty mean reversion, interval
 * computation for target retention, and deterministic seeded fuzzing.
 */

import { SeededRng } from "../core/prng.js";
import { clamp, roundTo } from "../core/stats.js";
import type {
  CardPhase,
  FsrsParams,
  FsrsState,
  ReviewRating,
  SchedulingPreview,
  SrsCard,
  SrsReviewLog,
} from "./types.js";

/** Standard FSRS-4.5 decay factor and exponent constants. */
const FSRS_DECAY = -0.5;
const FSRS_FACTOR = Math.pow(0.9, 1 / FSRS_DECAY) - 1; // 19 / 81

/**
 * Default FSRS-4.5 weights matching the published baseline vector.
 */
export const DEFAULT_FSRS_WEIGHTS: readonly number[] = [
  0.4872, 1.4003, 3.7145, 13.8206,
  5.1618, 1.2298, 0.8975, 0.031,
  1.6474, 0.1367, 1.0461, 2.1072,
  0.0793, 0.3246, 1.587, 0.2272,
  2.8755,
];

/**
 * Default FSRS scheduler parameters.
 */
export const DEFAULT_FSRS_PARAMS: FsrsParams = {
  requestRetention: 0.9,
  maximumIntervalDays: 36500,
  enableFuzz: false,
  weights: DEFAULT_FSRS_WEIGHTS,
  learningStepsMinutes: [1, 10],
  relearningStepsMinutes: [10],
};

function w(params: FsrsParams, idx: number): number {
  return params.weights[idx] ?? DEFAULT_FSRS_WEIGHTS[idx] ?? 1.0;
}

/**
 * Create a fresh zeroed FSRS memory state for a new card.
 */
export function createInitialFsrsState(): FsrsState {
  return {
    stabilityDays: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    stepIndex: 0,
  };
}

/**
 * Compute FSRS power-law retrievability R(t, S) in [0, 1].
 */
export function fsrsRetrievability(elapsedDays: number, stabilityDays: number): number {
  if (stabilityDays <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  return clamp(Math.pow(1 + (FSRS_FACTOR * t) / stabilityDays, FSRS_DECAY), 0, 1);
}

/**
 * Compute initial stability (days) after the very first rating.
 */
export function fsrsInitialStability(rating: ReviewRating, params: FsrsParams = DEFAULT_FSRS_PARAMS): number {
  return Math.max(0.1, w(params, rating - 1));
}

/**
 * Compute initial difficulty in [1, 10] after the very first rating.
 */
export function fsrsInitialDifficulty(rating: ReviewRating, params: FsrsParams = DEFAULT_FSRS_PARAMS): number {
  const raw = w(params, 4) - (rating - 3) * w(params, 5);
  return clamp(raw, 1, 10);
}

/**
 * Update difficulty with linear delta and mean reversion toward initial Good difficulty.
 */
export function fsrsNextDifficulty(
  currentDifficulty: number,
  rating: ReviewRating,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
): number {
  const nextD = currentDifficulty - w(params, 6) * (rating - 3);
  const targetD = fsrsInitialDifficulty(3, params);
  const reverted = w(params, 7) * targetD + (1 - w(params, 7)) * nextD;
  return clamp(reverted, 1, 10);
}

/**
 * Compute post-recall stability after rating Hard (2), Good (3), or Easy (4).
 */
export function fsrsNextRecallStability(
  difficulty: number,
  stability: number,
  retrievability: number,
  rating: ReviewRating,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
): number {
  const hardPenalty = rating === 2 ? w(params, 15) : 1;
  const easyBonus = rating === 4 ? w(params, 16) : 1;
  const factor =
    Math.exp(w(params, 8)) *
    (11 - difficulty) *
    Math.pow(Math.max(0.1, stability), -w(params, 9)) *
    (Math.exp((1 - retrievability) * w(params, 10)) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, stability * (1 + factor));
}

/**
 * Compute post-lapse stability after rating Again (1).
 */
export function fsrsNextForgetStability(
  difficulty: number,
  stability: number,
  retrievability: number,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
): number {
  const raw =
    w(params, 11) *
    Math.pow(difficulty, -w(params, 12)) *
    (Math.pow(Math.max(0.1, stability) + 1, w(params, 13)) - 1) *
    Math.exp((1 - retrievability) * w(params, 14));
  return clamp(raw, 0.1, Math.max(0.1, stability));
}

/**
 * Convert stability and requested retention into an integer day interval.
 */
export function fsrsNextInterval(
  stability: number,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
  seed?: number,
): number {
  const ret = clamp(params.requestRetention, 0.5, 0.99);
  const rawDays = (stability / FSRS_FACTOR) * (Math.pow(ret, 1 / FSRS_DECAY) - 1);
  let interval = Math.round(rawDays);

  if (params.enableFuzz && interval >= 3) {
    const rng = new SeededRng(seed ?? Math.round(stability * 1000));
    const delta = interval < 7 ? 1 : Math.max(1, Math.round(interval * 0.05));
    interval += rng.nextInt(-delta, delta);
  }

  return clamp(interval, 1, params.maximumIntervalDays);
}

/**
 * Review a card under FSRS-4.5 returning the updated card, log entry, and interval.
 */
export function reviewCardFsrs(
  card: SrsCard,
  rating: ReviewRating,
  reviewDay: number,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
  options?: { readonly responseTimeMs?: number; readonly reviewHour?: number; readonly seed?: number },
): SchedulingPreview {
  const labelMap: Record<ReviewRating, SchedulingPreview["label"]> = {
    1: "Again",
    2: "Hard",
    3: "Good",
    4: "Easy",
  };

  const prev = card.fsrs;
  const elapsedDays = card.lastReviewDay === null ? 0 : Math.max(0, reviewDay - card.lastReviewDay);
  const retrievability =
    card.phase === "new" ? 0 : fsrsRetrievability(elapsedDays, prev.stabilityDays);

  let nextStability = prev.stabilityDays;
  let nextDifficulty = prev.difficulty;
  let nextPhase: CardPhase = card.phase;
  let nextLapses = prev.lapses;
  let nextStep = prev.stepIndex;
  let intervalDays = 1;

  if (card.phase === "new") {
    nextStability = fsrsInitialStability(rating, params);
    nextDifficulty = fsrsInitialDifficulty(rating, params);
    if (rating === 1) {
      nextPhase = "learning";
      nextStep = 0;
      intervalDays = 0;
    } else if (rating === 2) {
      nextPhase = "learning";
      nextStep = 0;
      intervalDays = 1;
    } else if (rating === 3) {
      nextPhase = "review";
      nextStep = 0;
      intervalDays = fsrsNextInterval(nextStability, params, options?.seed);
    } else {
      nextPhase = "review";
      nextStep = 0;
      intervalDays = Math.max(2, fsrsNextInterval(nextStability, params, options?.seed));
    }
  } else if (card.phase === "learning" || card.phase === "relearning") {
    const r = Math.max(0.1, retrievability);
    nextDifficulty = fsrsNextDifficulty(prev.difficulty || fsrsInitialDifficulty(3, params), rating, params);
    if (rating === 1) {
      nextStability = fsrsNextForgetStability(nextDifficulty, Math.max(0.5, prev.stabilityDays), r, params);
      nextStep = 0;
      intervalDays = 0;
    } else {
      nextStability = fsrsNextRecallStability(nextDifficulty, Math.max(0.5, prev.stabilityDays), r, rating, params);
      if (rating === 2 && nextStep === 0) {
        intervalDays = 1;
      } else {
        nextPhase = "review";
        nextStep = 0;
        intervalDays = fsrsNextInterval(nextStability, params, options?.seed);
      }
    }
  } else {
    nextDifficulty = fsrsNextDifficulty(prev.difficulty, rating, params);
    if (rating === 1) {
      nextStability = fsrsNextForgetStability(nextDifficulty, prev.stabilityDays, retrievability, params);
      nextLapses += 1;
      nextPhase = "relearning";
      nextStep = 0;
      intervalDays = 1;
    } else {
      nextStability = fsrsNextRecallStability(nextDifficulty, prev.stabilityDays, retrievability, rating, params);
      nextPhase = "review";
      nextStep = 0;
      intervalDays = fsrsNextInterval(nextStability, params, options?.seed);
    }
  }

  const nextCard: SrsCard = {
    ...card,
    phase: nextPhase,
    dueDay: reviewDay + intervalDays,
    lastReviewDay: reviewDay,
    fsrs: {
      stabilityDays: roundTo(nextStability, 4),
      difficulty: roundTo(nextDifficulty, 4),
      elapsedDays,
      scheduledDays: intervalDays,
      reps: prev.reps + 1,
      lapses: nextLapses,
      stepIndex: nextStep,
    },
  };

  const log: SrsReviewLog = {
    logId: `${card.id}@${reviewDay}@${prev.reps + 1}`,
    cardId: card.id,
    deckId: card.deckId,
    topicId: card.topicId,
    algorithm: "fsrs",
    rating,
    reviewDay,
    elapsedDays,
    scheduledDays: intervalDays,
    previousPhase: card.phase,
    nextPhase,
    previousStability: roundTo(prev.stabilityDays, 4),
    nextStability: roundTo(nextStability, 4),
    previousDifficulty: roundTo(prev.difficulty, 4),
    nextDifficulty: roundTo(nextDifficulty, 4),
    responseTimeMs: options?.responseTimeMs ?? 4500,
    reviewHour: options?.reviewHour,
  };

  return {
    rating,
    label: labelMap[rating],
    card: nextCard,
    log,
    intervalDays,
    retrievability: roundTo(retrievability, 4),
  };
}

/**
 * Preview all four rating buttons (Again, Hard, Good, Easy) for a card.
 */
export function previewFsrsRatings(
  card: SrsCard,
  reviewDay: number,
  params: FsrsParams = DEFAULT_FSRS_PARAMS,
): readonly SchedulingPreview[] {
  return ([1, 2, 3, 4] as const).map((rating) =>
    reviewCardFsrs(card, rating, reviewDay, params),
  );
}
