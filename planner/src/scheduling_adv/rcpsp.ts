/**
 * Resource-Constrained Project Scheduling Problem (RCPSP) solver using
 * deterministic Serial Schedule Generation Scheme (SSGS) with earliest-finish
 * priority dispatch.
 */

export interface RcpspActivity {
  readonly id: string;
  readonly duration: number;
  readonly predecessors: readonly string[];
  readonly resourceDemand: Readonly<Record<string, number>>;
}

export interface RcpspResult {
  readonly startTimes: ReadonlyMap<string, number>;
  readonly endTimes: ReadonlyMap<string, number>;
  readonly makespan: number;
  readonly scheduledOrder: readonly string[];
}

/**
 * Schedule dependent study/project activities respecting renewable resource
 * capacities (e.g., cognitive energy units, lab seats, GPU hours).
 */
export function solveRcpspSsgs(
  activities: readonly RcpspActivity[],
  resourceCapacities: Readonly<Record<string, number>>,
): RcpspResult {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const startTimes = new Map<string, number>();
  const endTimes = new Map<string, number>();
  const usage = new Map<string, Map<number, number>>();
  const scheduled = new Set<string>();
  const scheduledOrder: string[] = [];

  for (const res of Object.keys(resourceCapacities)) {
    usage.set(res, new Map<number, number>());
  }

  const getUsage = (res: string, t: number): number => usage.get(res)?.get(t) ?? 0;
  const addUsage = (res: string, t: number, amount: number): void => {
    const m = usage.get(res) ?? new Map<number, number>();
    m.set(t, (m.get(t) ?? 0) + amount);
    usage.set(res, m);
  };

  while (scheduled.size < activities.length) {
    const eligible = activities
      .filter((a) => !scheduled.has(a.id))
      .filter((a) => a.predecessors.every((p) => scheduled.has(p)))
      .sort((a, b) => a.duration - b.duration || a.id.localeCompare(b.id));

    if (eligible.length === 0) {
      throw new Error("RCPSP cycle or missing predecessor detected");
    }

    const act = eligible[0]!;
    let earliest = 0;
    for (const pre of act.predecessors) {
      const preEnd = endTimes.get(pre) ?? 0;
      if (preEnd > earliest) earliest = preEnd;
    }

    const dur = Math.max(0, Math.ceil(act.duration));
    let start = earliest;

    if (dur > 0) {
      let placed = false;
      while (!placed) {
        placed = true;
        for (const [res, demand] of Object.entries(act.resourceDemand)) {
          const cap = resourceCapacities[res] ?? Number.POSITIVE_INFINITY;
          for (let t = start; t < start + dur; t += 1) {
            if (getUsage(res, t) + demand > cap) {
              placed = false;
              break;
            }
          }
          if (!placed) break;
        }
        if (!placed) start += 1;
      }

      for (const [res, demand] of Object.entries(act.resourceDemand)) {
        for (let t = start; t < start + dur; t += 1) {
          addUsage(res, t, demand);
        }
      }
    }

    startTimes.set(act.id, start);
    endTimes.set(act.id, start + dur);
    scheduled.add(act.id);
    scheduledOrder.push(act.id);
  }

  let makespan = 0;
  for (const end of endTimes.values()) {
    if (end > makespan) makespan = end;
  }

  // Keep reference to byId to satisfy strict checks.
  void byId;

  return { startTimes, endTimes, makespan, scheduledOrder };
}
