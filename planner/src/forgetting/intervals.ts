/**
 * Optimal spaced-repetition interval generators (expanding, uniform, Leitner, SM-2).
 */

import { clamp } from "../core/stats.js";

/**
 * Generate expanding spacing review day offsets up to `deadlineDay`.
 */
export function expandingIntervals(
  deadlineDay: number,
  targetSessions: number,
  growthFactor = 1.65,
): number[] {
  if (deadlineDay <= 0 || targetSessions <= 0) return [];
  if (targetSessions === 1) return [Math.max(0, deadlineDay - 1)];

  const maxDay = Math.max(0, deadlineDay - 1);
  const rawGaps: number[] = [];
  let g = 1;
  for (let i = 0; i < targetSessions - 1; i += 1) {
    rawGaps.push(g);
    g *= growthFactor;
  }
  const totalRaw = rawGaps.reduce((a, b) => a + b, 0);
  const scale = totalRaw > 0 ? maxDay / totalRaw : 0;

  const days = new Set<number>([0]);
  let cursor = 0;
  for (const rg of rawGaps) {
    cursor += Math.max(1, Math.round(rg * scale));
    days.add(clamp(cursor, 0, maxDay));
  }
  return [...days].sort((a, b) => a - b);
}

/**
 * Generate evenly spaced review day offsets up to `deadlineDay - 1`.
 */
export function uniformIntervals(deadlineDay: number, targetSessions: number): number[] {
  if (deadlineDay <= 0 || targetSessions <= 0) return [];
  const maxDay = Math.max(0, deadlineDay - 1);
  if (targetSessions === 1) return [maxDay];

  const days: number[] = [];
  for (let i = 0; i < targetSessions; i += 1) {
    days.push(Math.round((maxDay * i) / (targetSessions - 1)));
  }
  return [...new Set(days)].sort((a, b) => a - b);
}

/**
 * Generate Leitner box schedule intervals (1, 2, 4, 8, 16 days capped at deadline).
 */
export function leitnerIntervals(deadlineDay: number, boxLimit = 5): number[] {
  if (deadlineDay <= 0) return [];
  const maxDay = Math.max(0, deadlineDay - 1);
  const days: number[] = [0];
  let step = 1;
  for (let i = 0; i < boxLimit; i += 1) {
    const next = (days[days.length - 1] ?? 0) + step;
    if (next > maxDay) break;
    days.push(next);
    step *= 2;
  }
  return days;
}

/**
 * SM-2 adapted next review interval in days.
 */
export function sm2NextInterval(
  repetition: number,
  easeFactor: number,
  previousIntervalDays: number,
  quality: number,
): { nextIntervalDays: number; nextEaseFactor: number; nextRepetition: number } {
  const q = clamp(Math.round(quality), 0, 5);
  let ef = easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ef = Math.max(1.3, ef);

  if (q < 3) {
    return { nextIntervalDays: 1, nextEaseFactor: ef, nextRepetition: 0 };
  }

  let interval: number;
  if (repetition === 0) {
    interval = 1;
  } else if (repetition === 1) {
    interval = 6;
  } else {
    interval = Math.max(1, Math.round(previousIntervalDays * ef));
  }

  return {
    nextIntervalDays: interval,
    nextEaseFactor: ef,
    nextRepetition: repetition + 1,
  };
}
