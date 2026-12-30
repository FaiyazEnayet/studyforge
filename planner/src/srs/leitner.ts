/**
 * Configurable Leitner box spaced-repetition scheduler.
 */

import { clamp } from "../core/stats.js";
import type {
  CardPhase,
  LeitnerState,
  ReviewRating,
  SchedulingPreview,
  SrsCard,
  SrsReviewLog,
} from "./types.js";

/** Default Leitner box intervals in days (index 0 unused; boxes are 1-based). */
export const DEFAULT_LEITNER_INTERVALS: readonly number[] = [0, 1, 2, 4, 8, 16, 32, 64];

/**
 * Create initial Leitner state starting in box 1.
 */
export function createInitialLeitnerState(maxBoxes = 5): LeitnerState {
  return {
    box: 1,
    maxBoxes: clamp(maxBoxes, 2, 7),
    streak: 0,
    lapses: 0,
  };
}

/**
 * Return the scheduled day interval for a given Leitner box number.
 */
export function leitnerBoxInterval(box: number, intervals: readonly number[] = DEFAULT_LEITNER_INTERVALS): number {
  const idx = clamp(Math.round(box), 1, intervals.length - 1);
  return intervals[idx] ?? 1;
}

/**
 * Advance or reset a card's Leitner box based on review rating.
 */
export function reviewCardLeitner(
  card: SrsCard,
  rating: ReviewRating,
  reviewDay: number,
  intervals: readonly number[] = DEFAULT_LEITNER_INTERVALS,
  meta?: { readonly responseTimeMs?: number; readonly reviewHour?: number },
): SchedulingPreview {
  const labelMap: Record<ReviewRating, SchedulingPreview["label"]> = {
    1: "Again",
    2: "Hard",
    3: "Good",
    4: "Easy",
  };

  const prev = card.leitner;
  const elapsedDays = card.lastReviewDay === null ? 0 : Math.max(0, reviewDay - card.lastReviewDay);

  let nextBox = prev.box;
  let nextStreak = prev.streak;
  let nextLapses = prev.lapses;
  let nextPhase: CardPhase = card.phase;

  if (rating === 1) {
    nextBox = 1;
    nextStreak = 0;
    nextLapses += card.phase === "new" ? 0 : 1;
    nextPhase = card.phase === "new" ? "learning" : "relearning";
  } else if (rating === 2) {
    nextBox = prev.box;
    nextStreak += 1;
    nextPhase = "review";
  } else if (rating === 3) {
    nextBox = Math.min(prev.maxBoxes, prev.box + 1);
    nextStreak += 1;
    nextPhase = "review";
  } else {
    nextBox = Math.min(prev.maxBoxes, prev.box + 2);
    nextStreak += 1;
    nextPhase = "review";
  }

  const intervalDays = leitnerBoxInterval(nextBox, intervals);
  const prevInterval = leitnerBoxInterval(prev.box, intervals);

  const nextCard: SrsCard = {
    ...card,
    phase: nextPhase,
    dueDay: reviewDay + intervalDays,
    lastReviewDay: reviewDay,
    leitner: {
      ...prev,
      box: nextBox,
      streak: nextStreak,
      lapses: nextLapses,
    },
  };

  const log: SrsReviewLog = {
    logId: `${card.id}@leitner@${reviewDay}@${nextStreak + nextLapses}`,
    cardId: card.id,
    deckId: card.deckId,
    topicId: card.topicId,
    algorithm: "leitner",
    rating,
    reviewDay,
    elapsedDays,
    scheduledDays: intervalDays,
    previousPhase: card.phase,
    nextPhase,
    previousStability: prevInterval,
    nextStability: intervalDays,
    previousDifficulty: 5,
    nextDifficulty: 5,
    responseTimeMs: meta?.responseTimeMs ?? 3800,
    reviewHour: meta?.reviewHour,
  };

  return {
    rating,
    label: labelMap[rating],
    card: nextCard,
    log,
    intervalDays,
    retrievability: prevInterval > 0 ? Math.min(1, Math.exp(-elapsedDays / (prevInterval * 1.5))) : 0,
  };
}

/**
 * Compute histogram counts of cards across Leitner boxes.
 */
export function leitnerBoxDistribution(cards: readonly SrsCard[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const card of cards) {
    const b = card.leitner.box;
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  return counts;
}
