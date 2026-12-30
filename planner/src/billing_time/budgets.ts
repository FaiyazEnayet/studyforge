/**
 * Weekly time budget / cap alerts and grant/scholarship hour tracking with
 * burn-rate projections.
 */

export interface TimeBudgetCap {
  readonly id: string;
  readonly label: string;
  readonly maxHoursPerWeek: number;
  readonly warningThresholdRatio: number; // e.g., 0.85
}

export interface BudgetAlert {
  readonly budgetId: string;
  readonly label: string;
  readonly hoursUsed: number;
  readonly maxHoursPerWeek: number;
  readonly utilizationRatio: number;
  readonly status: "ok" | "warning" | "exceeded";
}

export interface GrantHourProjection {
  readonly requiredHours: number;
  readonly loggedHours: number;
  readonly remainingHours: number;
  readonly weeksRemaining: number;
  readonly requiredHoursPerWeek: number;
  readonly onTrack: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function evaluateWeeklyBudget(
  cap: TimeBudgetCap,
  loggedMinutes: number,
): BudgetAlert {
  const hoursUsed = Math.max(0, loggedMinutes) / 60;
  const maxH = Math.max(0.01, cap.maxHoursPerWeek);
  const ratio = hoursUsed / maxH;
  let status: BudgetAlert["status"] = "ok";
  if (ratio > 1) status = "exceeded";
  else if (ratio >= cap.warningThresholdRatio) status = "warning";

  return {
    budgetId: cap.id,
    label: cap.label,
    hoursUsed: round2(hoursUsed),
    maxHoursPerWeek: cap.maxHoursPerWeek,
    utilizationRatio: Math.round(ratio * 10000) / 10000,
    status,
  };
}

export function projectGrantHours(
  requiredHours: number,
  loggedHours: number,
  weeksRemaining: number,
  currentWeeklyPace: number,
): GrantHourProjection {
  const remainingHours = Math.max(0, requiredHours - loggedHours);
  const weeks = Math.max(0, weeksRemaining);
  const requiredHoursPerWeek = weeks > 0 ? remainingHours / weeks : remainingHours;
  return {
    requiredHours: round2(requiredHours),
    loggedHours: round2(loggedHours),
    remainingHours: round2(remainingHours),
    weeksRemaining: round2(weeks),
    requiredHoursPerWeek: round2(requiredHoursPerWeek),
    onTrack: remainingHours === 0 || currentWeeklyPace >= requiredHoursPerWeek,
  };
}
