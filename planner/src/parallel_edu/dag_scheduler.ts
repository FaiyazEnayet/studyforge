/**
 * Work-stealing and DAG task scheduler with Brent's theorem bounds.
 *
 * Models fork-join computations as directed acyclic graphs (DAGs), computes
 * total work (T1), critical-path span (Tinf), parallelism (T1 / Tinf),
 * Brent upper/lower bounds for P workers, greedy list scheduling, and a
 * randomized work-stealing deque simulator with steal telemetry.
 */

import { SeededRng } from "../core/prng.js";

export interface ParDagTask {
  readonly id: string;
  readonly work: number;
  readonly deps: readonly string[];
  readonly label?: string;
}

export interface ParDagMetrics {
  readonly taskCount: number;
  readonly workT1: number;
  readonly spanTinf: number;
  readonly parallelism: number;
  readonly criticalPath: readonly string[];
  readonly earliestStart: Readonly<Record<string, number>>;
  readonly earliestFinish: Readonly<Record<string, number>>;
  readonly latestStart: Readonly<Record<string, number>>;
  readonly slack: Readonly<Record<string, number>>;
  readonly topologicalOrder: readonly string[];
}

export interface BrentBounds {
  readonly workers: number;
  readonly workT1: number;
  readonly spanTinf: number;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly idealSpeedup: number;
  readonly maxAchievableSpeedup: number;
}

export interface ScheduledTaskSlot {
  readonly taskId: string;
  readonly workerId: number;
  readonly start: number;
  readonly end: number;
  readonly stolen: boolean;
}

export interface ScheduleSimulationResult {
  readonly policy: "list" | "work_stealing";
  readonly workers: number;
  readonly makespan: number;
  readonly totalBusyTime: number;
  readonly utilization: number;
  readonly speedup: number;
  readonly efficiency: number;
  readonly steals: number;
  readonly stealAttempts: number;
  readonly slots: readonly ScheduledTaskSlot[];
  readonly brentBounds: BrentBounds;
}

/**
 * Validate DAG structure and return topological ordering via Kahn's algorithm.
 */
export function topologicalSortParDag(tasks: readonly ParDagTask[]): string[] {
  const taskMap = new Map<string, ParDagTask>();
  for (const task of tasks) {
    if (taskMap.has(task.id)) {
      throw new Error(`Duplicate task ID: ${task.id}`);
    }
    if (!Number.isFinite(task.work) || task.work <= 0) {
      throw new Error(`Task ${task.id} must have positive finite work`);
    }
    taskMap.set(task.id, task);
  }

  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const task of tasks) {
    inDegree.set(task.id, 0);
    children.set(task.id, []);
  }

  for (const task of tasks) {
    const uniqueDeps = new Set(task.deps);
    for (const dep of uniqueDeps) {
      if (!taskMap.has(dep)) {
        throw new Error(`Task ${task.id} references unknown dependency: ${dep}`);
      }
      inDegree.set(task.id, (inDegree.get(task.id) ?? 0) + 1);
      children.get(dep)?.push(task.id);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  queue.sort();

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    const nexts = children.get(current) ?? [];
    for (const nxt of nexts) {
      const nextDeg = (inDegree.get(nxt) ?? 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) {
        queue.push(nxt);
        queue.sort();
      }
    }
  }

  if (order.length !== tasks.length) {
    throw new Error("Task DAG contains a cycle");
  }
  return order;
}

/**
 * Compute T1 work, Tinf span, parallelism, critical path, and slack for a DAG.
 */
export function analyzeParDag(tasks: readonly ParDagTask[]): ParDagMetrics {
  const order = topologicalSortParDag(tasks);
  const taskMap = new Map<string, ParDagTask>();
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
    children.set(t.id, []);
  }
  for (const t of tasks) {
    for (const d of new Set(t.deps)) {
      children.get(d)?.push(t.id);
    }
  }

  const earliestStart: Record<string, number> = {};
  const earliestFinish: Record<string, number> = {};
  const predecessorOnCritical = new Map<string, string | null>();
  let workT1 = 0;

  for (const id of order) {
    const task = taskMap.get(id)!;
    workT1 += task.work;
    let bestStart = 0;
    let bestPred: string | null = null;
    for (const dep of new Set(task.deps)) {
      const depFinish = earliestFinish[dep] ?? 0;
      if (depFinish > bestStart) {
        bestStart = depFinish;
        bestPred = dep;
      }
    }
    earliestStart[id] = bestStart;
    earliestFinish[id] = bestStart + task.work;
    predecessorOnCritical.set(id, bestPred);
  }

  let spanTinf = 0;
  let endNode: string | null = null;
  for (const id of order) {
    const fin = earliestFinish[id] ?? 0;
    if (fin > spanTinf) {
      spanTinf = fin;
      endNode = id;
    }
  }

  const criticalPath: string[] = [];
  let cursor = endNode;
  while (cursor !== null) {
    criticalPath.push(cursor);
    cursor = predecessorOnCritical.get(cursor) ?? null;
  }
  criticalPath.reverse();

  const latestStart: Record<string, number> = {};
  const slack: Record<string, number> = {};
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    const task = taskMap.get(id)!;
    const outs = children.get(id) ?? [];
    let latestFinish = spanTinf;
    for (const outId of outs) {
      const ls = latestStart[outId] ?? spanTinf;
      if (ls < latestFinish) latestFinish = ls;
    }
    const lsVal = latestFinish - task.work;
    latestStart[id] = lsVal;
    slack[id] = Math.max(0, lsVal - (earliestStart[id] ?? 0));
  }

  const parallelism = spanTinf > 0 ? workT1 / spanTinf : 0;
  return {
    taskCount: tasks.length,
    workT1,
    spanTinf,
    parallelism,
    criticalPath,
    earliestStart,
    earliestFinish,
    latestStart,
    slack,
    topologicalOrder: order,
  };
}

/**
 * Compute Brent's theorem bounds:
 *   max(T1 / P, Tinf) <= Tp <= (T1 - Tinf) / P + Tinf
 */
export function computeBrentBounds(metrics: ParDagMetrics, workers: number): BrentBounds {
  if (!Number.isInteger(workers) || workers < 1) {
    throw new Error("Worker count must be a positive integer");
  }
  const { workT1, spanTinf } = metrics;
  const lowerBound = Math.max(workT1 / workers, spanTinf);
  const upperBound = (workT1 - spanTinf) / workers + spanTinf;
  return {
    workers,
    workT1,
    spanTinf,
    lowerBound,
    upperBound,
    idealSpeedup: lowerBound > 0 ? workT1 / lowerBound : 0,
    maxAchievableSpeedup: spanTinf > 0 ? workT1 / spanTinf : 0,
  };
}

/**
 * Simulate greedy list scheduling on P identical workers prioritizing
 * tasks with smallest slack (critical-path-first heuristic).
 */
export function simulateListSchedule(
  tasks: readonly ParDagTask[],
  workers: number
): ScheduleSimulationResult {
  if (!Number.isInteger(workers) || workers < 1) {
    throw new Error("Worker count must be a positive integer");
  }
  const metrics = analyzeParDag(tasks);
  const brentBounds = computeBrentBounds(metrics, workers);
  if (tasks.length === 0) {
    return {
      policy: "list",
      workers,
      makespan: 0,
      totalBusyTime: 0,
      utilization: 0,
      speedup: 0,
      efficiency: 0,
      steals: 0,
      stealAttempts: 0,
      slots: [],
      brentBounds,
    };
  }

  const taskMap = new Map<string, ParDagTask>();
  const children = new Map<string, string[]>();
  const remainingDeps = new Map<string, number>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
    children.set(t.id, []);
    remainingDeps.set(t.id, new Set(t.deps).size);
  }
  for (const t of tasks) {
    for (const d of new Set(t.deps)) {
      children.get(d)?.push(t.id);
    }
  }

  const workerFreeAt = new Array<number>(workers).fill(0);
  const running = new Map<string, { workerId: number; start: number; end: number }>();
  const completed = new Set<string>();
  const ready: string[] = [];
  for (const [id, deg] of remainingDeps.entries()) {
    if (deg === 0) ready.push(id);
  }

  const sortReady = (): void => {
    ready.sort((a, b) => {
      const sa = metrics.slack[a] ?? 0;
      const sb = metrics.slack[b] ?? 0;
      if (sa !== sb) return sa - sb;
      const wa = taskMap.get(a)?.work ?? 0;
      const wb = taskMap.get(b)?.work ?? 0;
      if (wb !== wa) return wb - wa;
      return a.localeCompare(b);
    });
  };

  const slots: ScheduledTaskSlot[] = [];
  let currentTime = 0;

  while (completed.size < tasks.length) {
    sortReady();
    for (let w = 0; w < workers; w++) {
      if ((workerFreeAt[w] ?? 0) <= currentTime && ready.length > 0) {
        const nextId = ready.shift()!;
        const task = taskMap.get(nextId)!;
        const start = currentTime;
        const end = start + task.work;
        workerFreeAt[w] = end;
        running.set(nextId, { workerId: w, start, end });
        slots.push({ taskId: nextId, workerId: w, start, end, stolen: false });
      }
    }

    if (running.size === 0) {
      throw new Error("Scheduler deadlocked with unfinished tasks");
    }

    let nextEvent = Number.POSITIVE_INFINITY;
    for (const info of running.values()) {
      if (info.end < nextEvent) nextEvent = info.end;
    }
    currentTime = nextEvent;

    for (const [id, info] of Array.from(running.entries())) {
      if (info.end <= currentTime) {
        running.delete(id);
        completed.add(id);
        for (const childId of children.get(id) ?? []) {
          const deg = (remainingDeps.get(childId) ?? 0) - 1;
          remainingDeps.set(childId, deg);
          if (deg === 0) ready.push(childId);
        }
      }
    }
  }

  const makespan = currentTime;
  const totalBusyTime = metrics.workT1;
  const utilization = makespan > 0 ? totalBusyTime / (makespan * workers) : 0;
  const speedup = makespan > 0 ? totalBusyTime / makespan : 0;
  const efficiency = speedup / workers;

  return {
    policy: "list",
    workers,
    makespan,
    totalBusyTime,
    utilization,
    speedup,
    efficiency,
    steals: 0,
    stealAttempts: 0,
    slots,
    brentBounds,
  };
}

/**
 * Simulate a Chase-Lev style randomized work-stealing scheduler.
 * Owners push and pop from the bottom of their local deque (LIFO),
 * while idle thieves steal from the top of a randomly chosen victim deque (FIFO).
 */
export function simulateWorkStealing(
  tasks: readonly ParDagTask[],
  workers: number,
  seed = 42
): ScheduleSimulationResult {
  if (!Number.isInteger(workers) || workers < 1) {
    throw new Error("Worker count must be a positive integer");
  }
  const metrics = analyzeParDag(tasks);
  const brentBounds = computeBrentBounds(metrics, workers);
  if (tasks.length === 0) {
    return {
      policy: "work_stealing",
      workers,
      makespan: 0,
      totalBusyTime: 0,
      utilization: 0,
      speedup: 0,
      efficiency: 0,
      steals: 0,
      stealAttempts: 0,
      slots: [],
      brentBounds,
    };
  }

  const rng = new SeededRng(seed);
  const taskMap = new Map<string, ParDagTask>();
  const children = new Map<string, string[]>();
  const remainingDeps = new Map<string, number>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
    children.set(t.id, []);
    remainingDeps.set(t.id, new Set(t.deps).size);
  }
  for (const t of tasks) {
    for (const d of new Set(t.deps)) {
      children.get(d)?.push(t.id);
    }
  }

  const deques: string[][] = Array.from({ length: workers }, () => []);
  const workerFreeAt = new Array<number>(workers).fill(0);
  const running = new Map<string, { workerId: number; start: number; end: number }>();
  const completed = new Set<string>();
  const slots: ScheduledTaskSlot[] = [];

  const initialRoots = tasks
    .filter((t) => new Set(t.deps).size === 0)
    .map((t) => t.id)
    .sort();
  for (const rootId of initialRoots) {
    deques[0]!.push(rootId);
  }

  let steals = 0;
  let stealAttempts = 0;
  let currentTime = 0;

  while (completed.size < tasks.length) {
    for (let w = 0; w < workers; w++) {
      if ((workerFreeAt[w] ?? 0) > currentTime) continue;

      let picked: string | undefined;
      let stolen = false;
      const ownDeque = deques[w]!;
      if (ownDeque.length > 0) {
        picked = ownDeque.pop();
      } else if (workers > 1) {
        for (let attempt = 0; attempt < workers; attempt++) {
          let victim = rng.nextInt(0, workers - 1);
          if (victim === w) victim = (victim + 1) % workers;
          stealAttempts++;
          const victimDeque = deques[victim]!;
          if (victimDeque.length > 0) {
            picked = victimDeque.shift();
            stolen = true;
            steals++;
            break;
          }
        }
      }

      if (picked !== undefined) {
        const task = taskMap.get(picked)!;
        const start = currentTime;
        const end = start + task.work;
        workerFreeAt[w] = end;
        running.set(picked, { workerId: w, start, end });
        slots.push({ taskId: picked, workerId: w, start, end, stolen });
      }
    }

    if (running.size === 0) {
      throw new Error("Work-stealing scheduler stalled with pending tasks");
    }

    let nextEvent = Number.POSITIVE_INFINITY;
    for (const info of running.values()) {
      if (info.end < nextEvent) nextEvent = info.end;
    }
    currentTime = nextEvent;

    for (const [id, info] of Array.from(running.entries())) {
      if (info.end <= currentTime) {
        running.delete(id);
        completed.add(id);
        for (const childId of children.get(id) ?? []) {
          const deg = (remainingDeps.get(childId) ?? 0) - 1;
          remainingDeps.set(childId, deg);
          if (deg === 0) {
            deques[info.workerId]!.push(childId);
          }
        }
      }
    }
  }

  const makespan = currentTime;
  const totalBusyTime = metrics.workT1;
  const utilization = makespan > 0 ? totalBusyTime / (makespan * workers) : 0;
  const speedup = makespan > 0 ? totalBusyTime / makespan : 0;
  const efficiency = speedup / workers;

  return {
    policy: "work_stealing",
    workers,
    makespan,
    totalBusyTime,
    utilization,
    speedup,
    efficiency,
    steals,
    stealAttempts,
    slots,
    brentBounds,
  };
}

/**
 * Generate a balanced binary fork-join DAG of specified depth for benchmarking.
 */
export function buildForkJoinDag(depth: number, leafWork = 4): ParDagTask[] {
  if (!Number.isInteger(depth) || depth < 1) {
    throw new Error("Depth must be a positive integer");
  }
  const tasks: ParDagTask[] = [];

  function build(nodeId: string, level: number, parentDep: string | null): string {
    const forkId = `${nodeId}_fork`;
    tasks.push({
      id: forkId,
      work: 1,
      deps: parentDep ? [parentDep] : [],
      label: `fork(${nodeId})`,
    });

    if (level >= depth) {
      const workId = `${nodeId}_leaf`;
      tasks.push({
        id: workId,
        work: leafWork,
        deps: [forkId],
        label: `leaf(${nodeId})`,
      });
      return workId;
    }

    const leftEnd = build(`${nodeId}L`, level + 1, forkId);
    const rightEnd = build(`${nodeId}R`, level + 1, forkId);
    const joinId = `${nodeId}_join`;
    tasks.push({
      id: joinId,
      work: 1,
      deps: [leftEnd, rightEnd],
      label: `join(${nodeId})`,
    });
    return joinId;
  }

  build("R", 1, null);
  return tasks;
}
