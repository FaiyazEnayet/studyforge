/**
 * Sleep-debt tracker and exam-week recovery planner balancing cognitive load
 * against restorative sleep windows.
 */

export interface SleepNightRecord {
  readonly dayIndex: number;
  readonly hoursSlept: number;
}

export interface SleepDebtSummary {
  readonly nightsTracked: number;
  readonly avgHoursPerNight: number;
  readonly cumulativeDebtHours: number;
  readonly status: "rested" | "mild_debt" | "elevated_debt";
  readonly recommendedExtraMinutesPerNight: number;
}

export function analyzeSleepDebt(
  nights: readonly SleepNightRecord[],
  targetHoursPerNight = 8,
): SleepDebtSummary {
  if (nights.length === 0) {
    return {
      nightsTracked: 0,
      avgHoursPerNight: 0,
      cumulativeDebtHours: 0,
      status: "rested",
      recommendedExtraMinutesPerNight: 0,
    };
  }
  const sum = nights.reduce((s, n) => s + Math.max(0, n.hoursSlept), 0);
  const avg = sum / nights.length;
  let debt = 0;
  for (const n of nights) {
    debt = Math.max(0, debt + (targetHoursPerNight - Math.max(0, n.hoursSlept)));
  }

  let status: SleepDebtSummary["status"] = "rested";
  if (debt >= 5) status = "elevated_debt";
  else if (debt >= 2) status = "mild_debt";

  const recommendedExtraMinutesPerNight =
    debt > 0 ? Math.min(90, Math.round((debt / 4) * 60)) : 0;

  return {
    nightsTracked: nights.length,
    avgHoursPerNight: Math.round(avg * 100) / 100,
    cumulativeDebtHours: Math.round(debt * 100) / 100,
    status,
    recommendedExtraMinutesPerNight,
  };
}
