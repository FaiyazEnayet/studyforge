/**
 * SLA deadline watcher and priority batch scheduler for study tasks and
 * automated planning jobs.
 */

export interface SlaTask {
  readonly id: string;
  readonly dueDay: number;
  readonly estimatedMinutes: number;
  readonly completedMinutes: number;
  readonly priority: number;
}

export interface SlaStatus {
  readonly taskId: string;
  readonly remainingMinutes: number;
  readonly daysRemaining: number;
  readonly requiredMinutesPerDay: number;
  readonly riskLevel: "on_track" | "at_risk" | "breached";
}

/**
 * Evaluate SLA deadline risk for tasks given the current day and daily capacity.
 */
export function evaluateTaskSlas(
  tasks: readonly SlaTask[],
  currentDay: number,
  dailyCapacityMinutes = 240,
): SlaStatus[] {
  const cap = Math.max(30, dailyCapacityMinutes);
  return tasks
    .map((t) => {
      const remainingMinutes = Math.max(0, t.estimatedMinutes - t.completedMinutes);
      const daysRemaining = t.dueDay - currentDay;
      const requiredPerDay =
        remainingMinutes === 0
          ? 0
          : daysRemaining <= 0
            ? remainingMinutes
            : remainingMinutes / daysRemaining;

      let riskLevel: SlaStatus["riskLevel"] = "on_track";
      if (remainingMinutes > 0 && daysRemaining < 0) riskLevel = "breached";
      else if (remainingMinutes > 0 && requiredPerDay > cap * 0.75) riskLevel = "at_risk";

      return {
        taskId: t.id,
        remainingMinutes,
        daysRemaining,
        requiredMinutesPerDay: Math.round(requiredPerDay * 100) / 100,
        riskLevel,
      };
    })
    .sort((a, b) => a.daysRemaining - b.daysRemaining || b.requiredMinutesPerDay - a.requiredMinutesPerDay);
}

/**
 * Partition tasks into capacity-bounded execution batches ordered by priority
 * and earliest deadline.
 */
export function packTaskBatches(
  tasks: readonly SlaTask[],
  batchCapacityMinutes: number,
): SlaTask[][] {
  const cap = Math.max(15, batchCapacityMinutes);
  const sorted = [...tasks]
    .filter((t) => t.estimatedMinutes > t.completedMinutes)
    .sort((a, b) => a.dueDay - b.dueDay || b.priority - a.priority || a.id.localeCompare(b.id));

  const batches: SlaTask[][] = [];
  let current: SlaTask[] = [];
  let used = 0;

  for (const task of sorted) {
    const need = Math.max(1, task.estimatedMinutes - task.completedMinutes);
    if (current.length > 0 && used + need > cap) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(task);
    used += need;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
