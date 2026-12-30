/**
 * Register allocation algorithms:
 * - Chaitin-Briggs graph coloring with simplify/potential-spill stack and optimistic coloring
 * - Poletto-Sarkar linear scan register allocation over live intervals
 * - Interference graph builder from live intervals
 */

export interface LiveInterval {
  readonly variable: string;
  readonly start: number;
  readonly end: number; // inclusive
  readonly spillCost?: number;
}

export interface RegAllocResult {
  readonly algorithm: "graph-coloring" | "linear-scan";
  readonly numRegisters: number;
  readonly assignments: Readonly<Record<string, number>>; // variable -> register index (0..K-1)
  readonly spilled: readonly string[];
  readonly maxSimultaneousLive: number;
  readonly spillCount: number;
  readonly registersUsed: number;
}

/**
 * Checks whether two inclusive live intervals overlap.
 */
export function intervalsOverlap(a: LiveInterval, b: LiveInterval): boolean {
  return a.start <= b.end && b.start <= a.end;
}

/**
 * Builds an undirected interference graph from live intervals.
 */
export function buildInterferenceGraph(
  intervals: readonly LiveInterval[],
): Record<string, string[]> {
  const adj: Record<string, string[]> = {};
  for (const iv of intervals) adj[iv.variable] = [];
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      const a = intervals[i]!;
      const b = intervals[j]!;
      if (intervalsOverlap(a, b)) {
        adj[a.variable]!.push(b.variable);
        adj[b.variable]!.push(a.variable);
      }
    }
  }
  return adj;
}

/**
 * Computes the peak number of simultaneously live intervals (chromatic lower bound).
 */
export function computeMaxLivePressure(intervals: readonly LiveInterval[]): number {
  const events: Array<{ pos: number; delta: number }> = [];
  for (const iv of intervals) {
    events.push({ pos: iv.start, delta: 1 });
    events.push({ pos: iv.end + 1, delta: -1 });
  }
  events.sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.delta - b.delta));
  let cur = 0;
  let peak = 0;
  for (const ev of events) {
    cur += ev.delta;
    if (cur > peak) peak = cur;
  }
  return peak;
}

/**
 * Chaitin-Briggs graph coloring register allocator for `numRegisters` physical registers.
 */
export function allocateRegistersGraphColoring(
  intervals: readonly LiveInterval[],
  numRegisters: number,
): RegAllocResult {
  if (numRegisters < 1) throw new RangeError("numRegisters must be >= 1.");
  const adj = buildInterferenceGraph(intervals);
  const costMap = new Map<string, number>();
  for (const iv of intervals) costMap.set(iv.variable, iv.spillCost ?? 1);

  const remaining = new Set<string>(intervals.map((i) => i.variable));
  const stack: string[] = [];

  // Simplify phase
  while (remaining.size > 0) {
    let picked: string | null = null;
    for (const v of remaining) {
      const deg = (adj[v] ?? []).filter((n) => remaining.has(n)).length;
      if (deg < numRegisters) {
        picked = v;
        break;
      }
    }
    if (picked === null) {
      // Potential spill: pick lowest (spillCost / degree) ratio
      let bestScore = Number.POSITIVE_INFINITY;
      for (const v of remaining) {
        const deg = Math.max(1, (adj[v] ?? []).filter((n) => remaining.has(n)).length);
        const score = (costMap.get(v) ?? 1) / deg;
        if (score < bestScore) {
          bestScore = score;
          picked = v;
        }
      }
    }
    remaining.delete(picked!);
    stack.push(picked!);
  }

  // Select / optimistic coloring phase
  const assignments: Record<string, number> = {};
  const spilled: string[] = [];
  const usedRegs = new Set<number>();

  while (stack.length > 0) {
    const v = stack.pop()!;
    const forbidden = new Set<number>();
    for (const n of adj[v] ?? []) {
      const reg = assignments[n];
      if (reg !== undefined) forbidden.add(reg);
    }
    let chosen = -1;
    for (let r = 0; r < numRegisters; r++) {
      if (!forbidden.has(r)) {
        chosen = r;
        break;
      }
    }
    if (chosen === -1) {
      spilled.push(v);
    } else {
      assignments[v] = chosen;
      usedRegs.add(chosen);
    }
  }

  return {
    algorithm: "graph-coloring",
    numRegisters,
    assignments,
    spilled: spilled.sort(),
    maxSimultaneousLive: computeMaxLivePressure(intervals),
    spillCount: spilled.length,
    registersUsed: usedRegs.size,
  };
}

/**
 * Poletto-Sarkar Linear Scan register allocator running in O(N log N).
 */
export function allocateRegistersLinearScan(
  intervals: readonly LiveInterval[],
  numRegisters: number,
): RegAllocResult {
  if (numRegisters < 1) throw new RangeError("numRegisters must be >= 1.");
  const sorted = [...intervals].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.end - b.end,
  );
  const freeRegs: number[] = Array.from({ length: numRegisters }, (_, i) => numRegisters - 1 - i);
  const active: LiveInterval[] = [];
  const assignments: Record<string, number> = {};
  const spilled: string[] = [];
  const usedRegs = new Set<number>();

  for (const iv of sorted) {
    // Expire old intervals
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i]!.end < iv.start) {
        const exp = active[i]!;
        const reg = assignments[exp.variable]!;
        freeRegs.push(reg);
        active.splice(i, 1);
      }
    }

    if (active.length === numRegisters) {
      // Spill interval with furthest end point
      active.sort((a, b) => a.end - b.end);
      const last = active[active.length - 1]!;
      if (last.end > iv.end) {
        const reg = assignments[last.variable]!;
        delete assignments[last.variable];
        spilled.push(last.variable);
        active.pop();
        assignments[iv.variable] = reg;
        active.push(iv);
      } else {
        spilled.push(iv.variable);
      }
    } else {
      const reg = freeRegs.pop()!;
      assignments[iv.variable] = reg;
      usedRegs.add(reg);
      active.push(iv);
    }
  }

  return {
    algorithm: "linear-scan",
    numRegisters,
    assignments,
    spilled: spilled.sort(),
    maxSimultaneousLive: computeMaxLivePressure(intervals),
    spillCount: spilled.length,
    registersUsed: usedRegs.size,
  };
}
