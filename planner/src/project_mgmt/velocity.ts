/**
 * Sprint burndown/burnup velocity forecaster and completion date estimator.
 */

export interface SprintDayPoint {
  readonly dayIndex: number;
  readonly remainingPoints: number;
  readonly completedPoints: number;
}

export interface VelocityForecast {
  readonly averageDailyVelocity: number;
  readonly remainingPoints: number;
  readonly estimatedDaysToFinish: number | null;
  readonly onScheduleForDeadline: boolean;
}

export function forecastSprintVelocity(
  points: readonly SprintDayPoint[],
  deadlineDayIndex: number,
): VelocityForecast {
  if (points.length === 0) {
    return {
      averageDailyVelocity: 0,
      remainingPoints: 0,
      estimatedDaysToFinish: 0,
      onScheduleForDeadline: true,
    };
  }
  const ordered = [...points].sort((a, b) => a.dayIndex - b.dayIndex);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;
  const elapsedDays = Math.max(1, last.dayIndex - first.dayIndex + 1);
  const velocity = Math.max(0, last.completedPoints) / elapsedDays;
  const remaining = Math.max(0, last.remainingPoints);

  if (remaining === 0) {
    return {
      averageDailyVelocity: Math.round(velocity * 100) / 100,
      remainingPoints: 0,
      estimatedDaysToFinish: 0,
      onScheduleForDeadline: true,
    };
  }
  if (velocity < 1e-6) {
    return {
      averageDailyVelocity: 0,
      remainingPoints: remaining,
      estimatedDaysToFinish: null,
      onScheduleForDeadline: false,
    };
  }
  const daysNeeded = remaining / velocity;
  return {
    averageDailyVelocity: Math.round(velocity * 100) / 100,
    remainingPoints: remaining,
    estimatedDaysToFinish: Math.round(daysNeeded * 100) / 100,
    onScheduleForDeadline: last.dayIndex + daysNeeded <= deadlineDayIndex,
  };
}
