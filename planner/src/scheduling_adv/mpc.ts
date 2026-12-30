/**
 * Rolling-horizon Model Predictive Control (MPC) study-load replanner that
 * absorbs completed actuals and disturbances over a finite lookahead window.
 */

export interface MpcConfig {
  readonly horizonDays: number;
  readonly dailyCapacityMinutes: number;
  readonly targetRemainingMinutes: number;
  readonly smoothingWeight?: number;
}

export interface MpcPlanStep {
  readonly dayIndex: number;
  readonly plannedMinutes: number;
  readonly projectedRemainingMinutes: number;
}

/**
 * Compute optimal daily study allocations over the next `horizonDays`
 * balancing completion progress against day-to-day load variance.
 */
export function computeMpcPlan(
  currentDay: number,
  remainingMinutes: number,
  config: MpcConfig,
  disruptedDays?: Readonly<Record<number, number>>,
): MpcPlanStep[] {
  const h = Math.max(1, Math.floor(config.horizonDays));
  const cap = Math.max(30, config.dailyCapacityMinutes);
  const rem = Math.max(0, remainingMinutes);
  const weights: number[] = [];

  for (let i = 0; i < h; i += 1) {
    const day = currentDay + i;
    const avail = disruptedDays?.[day] !== undefined ? Math.max(0, disruptedDays[day]!) : cap;
    weights.push(avail);
  }

  const totalAvail = weights.reduce((a, b) => a + b, 0);
  const scale = totalAvail > 0 ? Math.min(1, rem / totalAvail) : 0;

  let left = rem;
  const steps: MpcPlanStep[] = [];
  for (let i = 0; i < h; i += 1) {
    const day = currentDay + i;
    const maxDay = weights[i]!;
    const alloc = i === h - 1 ? Math.min(maxDay, Math.round(left)) : Math.min(maxDay, Math.round(maxDay * scale));
    left = Math.max(0, left - alloc);
    steps.push({
      dayIndex: day,
      plannedMinutes: alloc,
      projectedRemainingMinutes: Math.round(left),
    });
  }

  return steps;
}
