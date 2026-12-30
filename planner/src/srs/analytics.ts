/**
 * Spaced-repetition review history analytics: streaks, pass rates, interval
 * buckets, time-of-day retention, and difficulty distribution.
 */

import { mean, roundTo } from "../core/stats.js";
import type { ReviewRating, SrsAnalyticsReport, SrsReviewLog } from "./types.js";

function intervalBucketLabel(days: number): string {
  if (days <= 0) return "0d";
  if (days === 1) return "1d";
  if (days <= 3) return "2-3d";
  if (days <= 7) return "4-7d";
  if (days <= 21) return "8-21d";
  if (days <= 60) return "22-60d";
  return "61d+";
}

function difficultyBucketLabel(d: number): string {
  if (d < 3) return "1-3 (Easy)";
  if (d < 5) return "3-5 (Moderate)";
  if (d < 7) return "5-7 (Challenging)";
  if (d < 9) return "7-9 (Hard)";
  return "9-10 (Very Hard)";
}

/**
 * Compute current and longest consecutive study streaks from day indices.
 */
export function computeReviewStreaks(
  reviewDays: readonly number[],
  today?: number,
): { currentStreakDays: number; longestStreakDays: number } {
  const unique = [...new Set(reviewDays)].sort((a, b) => a - b);
  if (unique.length === 0) {
    return { currentStreakDays: 0, longestStreakDays: 0 };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i += 1) {
    if ((unique[i] ?? 0) === (unique[i - 1] ?? 0) + 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  const lastDay = unique[unique.length - 1] ?? 0;
  if (today !== undefined && today - lastDay > 1) {
    return { currentStreakDays: 0, longestStreakDays: longest };
  }

  let current = 1;
  for (let i = unique.length - 2; i >= 0; i -= 1) {
    if ((unique[i + 1] ?? 0) === (unique[i] ?? 0) + 1) {
      current += 1;
    } else {
      break;
    }
  }

  return { currentStreakDays: current, longestStreakDays: longest };
}

/**
 * Analyze review log history into a structured `SrsAnalyticsReport`.
 */
export function analyzeReviewLogs(
  logs: readonly SrsReviewLog[],
  today?: number,
): SrsAnalyticsReport {
  const ratingCounts: Record<ReviewRating, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  if (logs.length === 0) {
    return {
      totalReviews: 0,
      uniqueCardsReviewed: 0,
      passRate: 0,
      lapseRate: 0,
      ratingCounts,
      currentStreakDays: 0,
      longestStreakDays: 0,
      averageResponseTimeMs: 0,
      totalReviewMinutes: 0,
      retentionByIntervalBucket: [],
      retentionByHour: [],
      difficultyHistogram: [],
    };
  }

  const uniqueCards = new Set<string>();
  const days: number[] = [];
  const responseTimes: number[] = [];
  let passes = 0;

  const byBucket = new Map<string, { total: number; pass: number }>();
  const byHour = new Map<number, { total: number; pass: number }>();
  const byDiff = new Map<string, number>();

  for (const log of logs) {
    ratingCounts[log.rating] += 1;
    uniqueCards.add(log.cardId);
    days.push(log.reviewDay);
    responseTimes.push(Math.max(0, log.responseTimeMs));
    const passed = log.rating >= 2;
    if (passed) passes += 1;

    const bucket = intervalBucketLabel(log.elapsedDays);
    const bEntry = byBucket.get(bucket) ?? { total: 0, pass: 0 };
    bEntry.total += 1;
    if (passed) bEntry.pass += 1;
    byBucket.set(bucket, bEntry);

    if (log.reviewHour !== undefined && log.reviewHour >= 0 && log.reviewHour <= 23) {
      const hEntry = byHour.get(log.reviewHour) ?? { total: 0, pass: 0 };
      hEntry.total += 1;
      if (passed) hEntry.pass += 1;
      byHour.set(log.reviewHour, hEntry);
    }

    const dLabel = difficultyBucketLabel(log.nextDifficulty);
    byDiff.set(dLabel, (byDiff.get(dLabel) ?? 0) + 1);
  }

  const streaks = computeReviewStreaks(days, today);
  const totalMs = responseTimes.reduce((a, b) => a + b, 0);

  const bucketOrder = ["0d", "1d", "2-3d", "4-7d", "8-21d", "22-60d", "61d+"];
  const retentionByIntervalBucket = bucketOrder
    .filter((b) => byBucket.has(b))
    .map((b) => {
      const e = byBucket.get(b)!;
      return { bucket: b, count: e.total, passRate: roundTo(e.pass / e.total, 4) };
    });

  const retentionByHour = [...byHour.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, e]) => ({
      hour,
      count: e.total,
      passRate: roundTo(e.pass / e.total, 4),
    }));

  const diffOrder = [
    "1-3 (Easy)",
    "3-5 (Moderate)",
    "5-7 (Challenging)",
    "7-9 (Hard)",
    "9-10 (Very Hard)",
  ];
  const difficultyHistogram = diffOrder
    .filter((d) => byDiff.has(d))
    .map((d) => ({ bucket: d, count: byDiff.get(d) ?? 0 }));

  const passRate = passes / logs.length;

  return {
    totalReviews: logs.length,
    uniqueCardsReviewed: uniqueCards.size,
    passRate: roundTo(passRate, 4),
    lapseRate: roundTo(1 - passRate, 4),
    ratingCounts,
    currentStreakDays: streaks.currentStreakDays,
    longestStreakDays: streaks.longestStreakDays,
    averageResponseTimeMs: Math.round(mean(responseTimes)),
    totalReviewMinutes: roundTo(totalMs / 60_000, 2),
    retentionByIntervalBucket,
    retentionByHour,
    difficultyHistogram,
  };
}
