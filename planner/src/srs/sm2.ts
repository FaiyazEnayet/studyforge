/**
 * Classic SuperMemo-2 (SM-2) spaced-repetition scheduler with leech detection.
 */

import { clamp, roundTo } from "../core/stats.js";
import type {
  CardPhase,
  ReviewRating,
  SchedulingPreview,
  Sm2State,
  SrsCard,
  SrsReviewLog,
} from "./types.js";

export interface Sm2Options {
  readonly startingEase?: number;
  readonly minEase?: number;
  readonly easyBonus?: number;
  readonly hardMultiplier?: number;
  readonly lapseIntervalFactor?: number;
  readonly maxIntervalDays?: number;
}

const DEFAULT_SM2: Required<Sm2Options> = {
  startingEase: 2.5,
  minEase: 1.3,
  easyBonus: 1.3,
  hardMultiplier: 1.2,
  lapseIntervalFactor: 0.25,
  maxIntervalDays: 3650,
};

/**
 * Create a fresh initial SM-2 state.
 */
export function createInitialSm2State(startingEase = 2.5): Sm2State {
  return {
    repetitions: 0,
    easeFactor: startingEase,
    intervalDays: 0,
    lapses: 0,
    stepIndex: 0,
  };
}

/**
 * Map a 1-4 rating scale to SM-2's 0-5 quality scale.
 */
function toSm2Quality(rating: ReviewRating): number {
  switch (rating) {
    case 1:
      return 1;
    case 2:
      return 3;
    case 3:
      return 4;
    case 4:
      return 5;
  }
}

/**
 * Schedule a single card review using SM-2 rules.
 */
export function reviewCardSm2(
  card: SrsCard,
  rating: ReviewRating,
  reviewDay: number,
  options?: Sm2Options,
  meta?: { readonly responseTimeMs?: number; readonly reviewHour?: number },
): SchedulingPreview {
  const cfg = { ...DEFAULT_SM2, ...options };
  const labelMap: Record<ReviewRating, SchedulingPreview["label"]> = {
    1: "Again",
    2: "Hard",
    3: "Good",
    4: "Easy",
  };

  const prev = card.sm2;
  const elapsedDays = card.lastReviewDay === null ? 0 : Math.max(0, reviewDay - card.lastReviewDay);
  const q = toSm2Quality(rating);

  let ef = prev.easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ef = Math.max(cfg.minEase, roundTo(ef, 4));

  let reps = prev.repetitions;
  let lapses = prev.lapses;
  let intervalDays = prev.intervalDays;
  let nextPhase: CardPhase = card.phase;

  if (rating === 1) {
    reps = 0;
    lapses = card.phase === "new" ? prev.lapses : prev.lapses + 1;
    intervalDays = Math.max(1, Math.round(Math.max(1, prev.intervalDays) * cfg.lapseIntervalFactor));
    nextPhase = card.phase === "new" ? "learning" : "relearning";
  } else {
    if (reps === 0) {
      intervalDays = rating === 4 ? 4 : 1;
    } else if (reps === 1) {
      intervalDays = rating === 2 ? 3 : rating === 4 ? 8 : 6;
    } else {
      const base = Math.max(1, prev.intervalDays);
      if (rating === 2) {
        intervalDays = Math.max(base + 1, Math.round(base * cfg.hardMultiplier));
      } else if (rating === 4) {
        intervalDays = Math.round(base * ef * cfg.easyBonus);
      } else {
        intervalDays = Math.round(base * ef);
      }
    }
    reps += 1;
    nextPhase = "review";
  }

  intervalDays = clamp(intervalDays, 1, cfg.maxIntervalDays);
  const estRetrievability =
    prev.intervalDays > 0 ? clamp(Math.exp(-elapsedDays / Math.max(1, prev.intervalDays * 1.4)), 0, 1) : 0;

  const nextCard: SrsCard = {
    ...card,
    phase: nextPhase,
    dueDay: reviewDay + intervalDays,
    lastReviewDay: reviewDay,
    sm2: {
      repetitions: reps,
      easeFactor: ef,
      intervalDays,
      lapses,
      stepIndex: 0,
    },
  };

  const log: SrsReviewLog = {
    logId: `${card.id}@sm2@${reviewDay}@${reps + lapses}`,
    cardId: card.id,
    deckId: card.deckId,
    topicId: card.topicId,
    algorithm: "sm2",
    rating,
    reviewDay,
    elapsedDays,
    scheduledDays: intervalDays,
    previousPhase: card.phase,
    nextPhase,
    previousStability: prev.intervalDays,
    nextStability: intervalDays,
    previousDifficulty: roundTo(clamp(10 - (prev.easeFactor - 1.3) * 4, 1, 10), 2),
    nextDifficulty: roundTo(clamp(10 - (ef - 1.3) * 4, 1, 10), 2),
    responseTimeMs: meta?.responseTimeMs ?? 4500,
    reviewHour: meta?.reviewHour,
  };

  return {
    rating,
    label: labelMap[rating],
    card: nextCard,
    log,
    intervalDays,
    retrievability: roundTo(estRetrievability, 4),
  };
}

/**
 * Preview all four rating buttons under SM-2.
 */
export function previewSm2Ratings(
  card: SrsCard,
  reviewDay: number,
  options?: Sm2Options,
): readonly SchedulingPreview[] {
  return ([1, 2, 3, 4] as const).map((rating) =>
    reviewCardSm2(card, rating, reviewDay, options),
  );
}
