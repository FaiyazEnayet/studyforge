/**
 * Multi-deck SRS card manager: factory, due-queue builder, leech detection,
 * suspend/bury controls, and unified algorithm dispatch.
 */

import { mean, roundTo } from "../core/stats.js";
import { createInitialFsrsState, DEFAULT_FSRS_PARAMS, reviewCardFsrs } from "./fsrs.js";
import { createInitialLeitnerState, reviewCardLeitner } from "./leitner.js";
import { createInitialSm2State, reviewCardSm2 } from "./sm2.js";
import type {
  DeckHealthSummary,
  FsrsParams,
  ReviewRating,
  SchedulingPreview,
  SrsAlgorithm,
  SrsCard,
  SrsDeck,
} from "./types.js";

/**
 * Create a new SRS card initialized for FSRS, SM-2, and Leitner states.
 */
export function createSrsCard(input: {
  readonly id: string;
  readonly deckId: string;
  readonly topicId: string;
  readonly front: string;
  readonly back: string;
  readonly tags?: readonly string[];
  readonly algorithm?: SrsAlgorithm;
  readonly createdDay?: number;
  readonly maxBoxes?: number;
  readonly isCloze?: boolean;
  readonly notes?: string;
}): SrsCard {
  const createdDay = input.createdDay ?? 0;
  return {
    id: input.id,
    deckId: input.deckId,
    topicId: input.topicId,
    front: input.front,
    back: input.back,
    tags: input.tags ? [...input.tags] : [],
    phase: "new",
    dueDay: createdDay,
    lastReviewDay: null,
    createdDay,
    suspended: false,
    buriedUntilDay: null,
    algorithm: input.algorithm ?? "fsrs",
    fsrs: createInitialFsrsState(),
    sm2: createInitialSm2State(),
    leitner: createInitialLeitnerState(input.maxBoxes ?? 5),
    isCloze: input.isCloze ?? input.front.includes("{{c"),
    notes: input.notes,
  };
}

/**
 * Review a card using its configured scheduling algorithm.
 */
export function reviewCard(
  card: SrsCard,
  rating: ReviewRating,
  reviewDay: number,
  options?: {
    readonly fsrsParams?: FsrsParams;
    readonly responseTimeMs?: number;
    readonly reviewHour?: number;
    readonly seed?: number;
  },
): SchedulingPreview {
  if (card.algorithm === "sm2") {
    return reviewCardSm2(card, rating, reviewDay, undefined, {
      responseTimeMs: options?.responseTimeMs,
      reviewHour: options?.reviewHour,
    });
  }
  if (card.algorithm === "leitner") {
    return reviewCardLeitner(card, rating, reviewDay, undefined, {
      responseTimeMs: options?.responseTimeMs,
      reviewHour: options?.reviewHour,
    });
  }
  return reviewCardFsrs(card, rating, reviewDay, options?.fsrsParams ?? DEFAULT_FSRS_PARAMS, {
    responseTimeMs: options?.responseTimeMs,
    reviewHour: options?.reviewHour,
    seed: options?.seed,
  });
}

/**
 * Return true if a card is active (neither suspended nor buried on `day`).
 */
export function isCardActive(card: SrsCard, day: number): boolean {
  if (card.suspended) return false;
  if (card.buriedUntilDay !== null && card.buriedUntilDay >= day) return false;
  return true;
}

/**
 * Build an ordered due queue for a deck on `currentDay` honoring daily caps.
 */
export function buildDueQueue(
  cards: readonly SrsCard[],
  deck: SrsDeck,
  currentDay: number,
  options?: { readonly tagFilter?: string; readonly topicFilter?: string },
): SrsCard[] {
  const eligible = cards.filter((card) => {
    if (card.deckId !== deck.id) return false;
    if (!isCardActive(card, currentDay)) return false;
    if (options?.tagFilter && !card.tags.includes(options.tagFilter)) return false;
    if (options?.topicFilter && card.topicId !== options.topicFilter) return false;
    return card.phase === "new" || card.dueDay <= currentDay;
  });

  const learning: SrsCard[] = [];
  const reviews: SrsCard[] = [];
  const news: SrsCard[] = [];

  for (const c of eligible) {
    if (c.phase === "learning" || c.phase === "relearning") {
      learning.push(c);
    } else if (c.phase === "review") {
      reviews.push(c);
    } else {
      news.push(c);
    }
  }

  learning.sort((a, b) => a.dueDay - b.dueDay || a.id.localeCompare(b.id));
  reviews.sort((a, b) => a.dueDay - b.dueDay || b.fsrs.difficulty - a.fsrs.difficulty);
  news.sort((a, b) => a.createdDay - b.createdDay || a.id.localeCompare(b.id));

  return [
    ...learning,
    ...reviews.slice(0, Math.max(0, deck.maxReviewsPerDay)),
    ...news.slice(0, Math.max(0, deck.newCardsPerDay)),
  ];
}

/**
 * Return lapse count for whichever algorithm owns the card.
 */
export function cardLapseCount(card: SrsCard): number {
  if (card.algorithm === "sm2") return card.sm2.lapses;
  if (card.algorithm === "leitner") return card.leitner.lapses;
  return card.fsrs.lapses;
}

/**
 * Identify leech cards exceeding the deck's lapse threshold.
 */
export function findLeeches(cards: readonly SrsCard[], leechThreshold = 6): SrsCard[] {
  return cards.filter((c) => cardLapseCount(c) >= leechThreshold);
}

/**
 * Suspend a card by returning an updated copy.
 */
export function suspendCard(card: SrsCard): SrsCard {
  return { ...card, suspended: true };
}

/**
 * Unsuspend a card by returning an updated copy.
 */
export function unsuspendCard(card: SrsCard): SrsCard {
  return { ...card, suspended: false };
}

/**
 * Bury a card through `untilDay` inclusive.
 */
export function buryCard(card: SrsCard, untilDay: number): SrsCard {
  return { ...card, buriedUntilDay: untilDay };
}

/**
 * Unbury a card immediately.
 */
export function unburyCard(card: SrsCard): SrsCard {
  return { ...card, buriedUntilDay: null };
}

/**
 * Summarize deck maturity, due backlog, leeches, and average memory state.
 */
export function summarizeDeckHealth(
  cards: readonly SrsCard[],
  deck: SrsDeck,
  currentDay: number,
): DeckHealthSummary {
  const deckCards = cards.filter((c) => c.deckId === deck.id);
  let newCount = 0;
  let learningCount = 0;
  let youngCount = 0;
  let matureCount = 0;
  let suspendedCount = 0;
  let leechCount = 0;
  let dueNowCount = 0;

  const stabilities: number[] = [];
  const difficulties: number[] = [];
  const eases: number[] = [];

  for (const c of deckCards) {
    if (c.suspended) suspendedCount += 1;
    if (cardLapseCount(c) >= deck.leechThreshold) leechCount += 1;
    if (isCardActive(c, currentDay) && (c.phase === "new" || c.dueDay <= currentDay)) {
      dueNowCount += 1;
    }

    if (c.phase === "new") {
      newCount += 1;
    } else if (c.phase === "learning" || c.phase === "relearning") {
      learningCount += 1;
    } else {
      const ivl =
        c.algorithm === "sm2"
          ? c.sm2.intervalDays
          : c.algorithm === "leitner"
            ? c.leitner.box * 4
            : c.fsrs.scheduledDays;
      if (ivl >= 21) matureCount += 1;
      else youngCount += 1;
    }

    if (c.fsrs.stabilityDays > 0) stabilities.push(c.fsrs.stabilityDays);
    if (c.fsrs.difficulty > 0) difficulties.push(c.fsrs.difficulty);
    eases.push(c.sm2.easeFactor);
  }

  return {
    deckId: deck.id,
    totalCards: deckCards.length,
    newCount,
    learningCount,
    youngCount,
    matureCount,
    suspendedCount,
    leechCount,
    averageStabilityDays: roundTo(mean(stabilities), 2),
    averageDifficulty: roundTo(mean(difficulties), 2),
    averageEaseFactor: roundTo(mean(eases), 3),
    dueNowCount,
  };
}
