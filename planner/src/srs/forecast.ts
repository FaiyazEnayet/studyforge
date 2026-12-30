/**
 * Multi-day SRS workload and retention forecaster.
 */

import { mean, roundTo } from "../core/stats.js";
import { buildDueQueue, reviewCard } from "./deck.js";
import { fsrsRetrievability } from "./fsrs.js";
import type { ReviewRating, SrsCard, SrsDeck, SrsForecastPoint } from "./types.js";

export interface ForecastOptions {
  readonly startDay: number;
  readonly horizonDays?: number;
  readonly secondsPerCard?: number;
  readonly assumedPassRate?: number;
}

/**
 * Forecast daily due workload and projected retention across `horizonDays`
 * by simulating reviews forward under a deterministic assumed pass rate.
 */
export function forecastDeckWorkload(
  initialCards: readonly SrsCard[],
  deck: SrsDeck,
  options: ForecastOptions,
): SrsForecastPoint[] {
  const horizon = Math.max(1, options.horizonDays ?? 30);
  const secondsPerCard = Math.max(2, options.secondsPerCard ?? 10);
  const passRate = options.assumedPassRate ?? 0.9;
  const lapseEvery = passRate >= 0.999 ? 99999 : Math.max(2, Math.round(1 / (1 - passRate)));

  let cards = initialCards.map((c) => ({ ...c }));
  const points: SrsForecastPoint[] = [];
  let reviewSeq = 0;

  for (let offset = 0; offset < horizon; offset += 1) {
    const day = options.startDay + offset;
    const queue = buildDueQueue(cards, deck, day);

    let dueNew = 0;
    let dueLearning = 0;
    let dueReview = 0;
    const retentions: number[] = [];

    const byId = new Map<string, SrsCard>();
    for (const c of cards) byId.set(c.id, c);

    for (const card of queue) {
      if (card.phase === "new") dueNew += 1;
      else if (card.phase === "learning" || card.phase === "relearning") dueLearning += 1;
      else dueReview += 1;

      if (card.lastReviewDay !== null && card.fsrs.stabilityDays > 0) {
        retentions.push(fsrsRetrievability(Math.max(0, day - card.lastReviewDay), card.fsrs.stabilityDays));
      }

      reviewSeq += 1;
      const rating: ReviewRating = reviewSeq % lapseEvery === 0 ? 1 : 3;
      const res = reviewCard(card, rating, day, { seed: reviewSeq });
      byId.set(card.id, res.card);
    }

    cards = [...byId.values()];
    const totalDue = queue.length;
    const estimatedMinutes = roundTo((totalDue * secondsPerCard) / 60, 1);

    points.push({
      dayOffset: offset,
      dueNew,
      dueLearning,
      dueReview,
      totalDue,
      estimatedMinutes,
      projectedRetention: roundTo(retentions.length > 0 ? mean(retentions) : 1, 4),
    });
  }

  return points;
}

/**
 * Compute peak daily load and cumulative review minutes from a forecast.
 */
export function summarizeForecast(points: readonly SrsForecastPoint[]): {
  readonly totalReviews: number;
  readonly totalMinutes: number;
  readonly peakDueCount: number;
  readonly peakDayOffset: number;
  readonly meanDailyReviews: number;
  readonly minProjectedRetention: number;
} {
  if (points.length === 0) {
    return {
      totalReviews: 0,
      totalMinutes: 0,
      peakDueCount: 0,
      peakDayOffset: 0,
      meanDailyReviews: 0,
      minProjectedRetention: 1,
    };
  }
  let totalReviews = 0;
  let totalMinutes = 0;
  let peakDueCount = 0;
  let peakDayOffset = 0;
  let minRet = 1;

  for (const pt of points) {
    totalReviews += pt.totalDue;
    totalMinutes += pt.estimatedMinutes;
    if (pt.totalDue > peakDueCount) {
      peakDueCount = pt.totalDue;
      peakDayOffset = pt.dayOffset;
    }
    if (pt.projectedRetention < minRet) {
      minRet = pt.projectedRetention;
    }
  }

  return {
    totalReviews,
    totalMinutes: roundTo(totalMinutes, 1),
    peakDueCount,
    peakDayOffset,
    meanDailyReviews: roundTo(totalReviews / points.length, 1),
    minProjectedRetention: roundTo(minRet, 4),
  };
}
