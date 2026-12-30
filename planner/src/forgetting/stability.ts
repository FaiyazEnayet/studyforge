/**
 * Memory stability update rules modeling the spacing effect.
 */

import { clamp } from "../core/stats.js";

/**
 * Compute initial stability in days from topic difficulty (1 = easy, 5 = hard).
 */
export function initialStabilityFromDifficulty(difficulty: number): number {
  const d = clamp(difficulty, 0.5, 5);
  return clamp(5.2 - 0.72 * d, 0.9, 6.5);
}

/**
 * Update stability after a study/review session given spacing gap and duration.
 *
 * Longer gaps that still retain partial memory produce stronger spacing gains
 * than massed cramming on the same day.
 */
export function updateStabilityAfterReview(
  currentStabilityDays: number,
  elapsedDaysSinceLastReview: number,
  sessionMinutes: number,
  difficulty: number,
  quality = 0.85,
): number {
  const s = Math.max(0.2, currentStabilityDays);
  const gap = Math.max(0, elapsedDaysSinceLastReview);
  const d = clamp(difficulty, 0.5, 5);
  const q = clamp(quality, 0.1, 1.0);

  const durationScale = clamp(Math.sqrt(Math.max(5, sessionMinutes) / 25), 0.65, 1.6);
  const spacingRatio = gap / s;
  // Peak spacing bonus occurs when review happens near R ~ 0.5-0.8 (ratio 0.25-1.2).
  const spacingBonus = 1 + 0.55 * Math.min(1.4, Math.sqrt(Math.max(0.02, spacingRatio)));
  const difficultyDamping = clamp(1.3 - 0.12 * d, 0.65, 1.25);

  const multiplier = 1 + (spacingBonus * durationScale * difficultyDamping * q - 0.45) * 0.65;
  return clamp(s * Math.max(1.08, multiplier), 0.2, 180);
}

/**
 * Simulate stability progression across a sorted list of review day indices.
 */
export function simulateTopicStability(
  reviewDays: readonly number[],
  sessionMinutesList: readonly number[],
  difficulty: number,
  initialStabilityDays?: number,
): { finalStability: number; history: readonly { day: number; stability: number }[] } {
  let stability = initialStabilityDays ?? initialStabilityFromDifficulty(difficulty);
  const history: { day: number; stability: number }[] = [];

  if (reviewDays.length === 0) {
    return { finalStability: stability, history };
  }

  let prevDay: number | null = null;
  for (let i = 0; i < reviewDays.length; i += 1) {
    const day = reviewDays[i] ?? 0;
    const mins = sessionMinutesList[i] ?? 25;
    if (prevDay === null) {
      stability = Math.max(stability, initialStabilityFromDifficulty(difficulty) * clamp(mins / 25, 0.8, 1.4));
    } else {
      const gap = Math.max(0, day - prevDay);
      stability = updateStabilityAfterReview(stability, gap, mins, difficulty);
    }
    history.push({ day, stability });
    prevDay = day;
  }

  return { finalStability: stability, history };
}

/**
 * Estimate marginal stability gain from adding one extra review on `candidateDay`.
 */
export function marginalStabilityGain(
  existingDays: readonly number[],
  candidateDay: number,
  sessionMinutes: number,
  difficulty: number,
  initialStabilityDays?: number,
): number {
  const before = [...existingDays].sort((a, b) => a - b);
  const beforeMins = before.map(() => sessionMinutes);
  const after = [...before, candidateDay].sort((a, b) => a - b);
  const afterMins = after.map(() => sessionMinutes);

  const sBefore = simulateTopicStability(before, beforeMins, difficulty, initialStabilityDays).finalStability;
  const sAfter = simulateTopicStability(after, afterMins, difficulty, initialStabilityDays).finalStability;
  return sAfter - sBefore;
}
