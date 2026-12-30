/**
 * Domain invariant checker for schedules, probability distributions, directed
 * acyclic graphs, and monotonic time-series records.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface InvariantViolation {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly entityId?: string;
}

/**
 * Assert basic structural invariants on a list of scheduled study blocks.
 */
export function checkScheduleInvariants(
  blocks: readonly ScheduledBlock[],
): readonly InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const seenIds = new Set<string>();

  for (const b of blocks) {
    if (seenIds.has(b.blockId)) {
      violations.push({
        code: "DUPLICATE_BLOCK_ID",
        severity: "error",
        message: `Duplicate blockId '${b.blockId}'`,
        entityId: b.blockId,
      });
    }
    seenIds.add(b.blockId);

    if (!Number.isInteger(b.dayIndex) || b.dayIndex < 0) {
      violations.push({
        code: "INVALID_DAY_INDEX",
        severity: "error",
        message: `dayIndex must be a non-negative integer, got ${b.dayIndex}`,
        entityId: b.blockId,
      });
    }
    if (b.endMinute <= b.startMinute) {
      violations.push({
        code: "NON_POSITIVE_DURATION",
        severity: "error",
        message: `endMinute (${b.endMinute}) must exceed startMinute (${b.startMinute})`,
        entityId: b.blockId,
      });
    }
    if (b.startMinute < 0 || b.endMinute > 1440) {
      violations.push({
        code: "MINUTE_OUT_OF_RANGE",
        severity: "error",
        message: `Block window [${b.startMinute}, ${b.endMinute}] exceeds [0, 1440]`,
        entityId: b.blockId,
      });
    }
  }
  return violations;
}

/**
 * Check that every value in a vector is a finite probability in [0, 1] and
 * optionally sums to 1 within tolerance.
 */
export function checkProbabilityInvariants(
  probs: readonly number[],
  options?: { readonly requireUnitSum?: boolean; readonly tolerance?: number },
): readonly InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const tol = options?.tolerance ?? 1e-4;
  let sum = 0;

  probs.forEach((p, idx) => {
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      violations.push({
        code: "INVALID_PROBABILITY",
        severity: "error",
        message: `Probability at index ${idx} out of [0, 1]: ${p}`,
      });
    } else {
      sum += p;
    }
  });

  if (options?.requireUnitSum && Math.abs(sum - 1) > tol) {
    violations.push({
      code: "PROBABILITY_SUM_MISMATCH",
      severity: "error",
      message: `Probabilities sum to ${sum.toFixed(6)}, expected 1`,
    });
  }
  return violations;
}

/**
 * Check that an adjacency list defines an acyclic directed graph (DAG).
 */
export function checkDagAcyclic(
  nodes: readonly string[],
  edges: readonly (readonly [string, string])[],
): readonly InvariantViolation[] {
  const adj = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n, []);
    indeg.set(n, 0);
  }
  for (const [u, v] of edges) {
    if (!adj.has(u) || !adj.has(v)) continue;
    adj.get(u)!.push(v);
    indeg.set(v, (indeg.get(v) ?? 0) + 1);
  }
  const queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([n]) => n);
  let visited = 0;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited++;
    for (const nxt of adj.get(cur) ?? []) {
      const nd = (indeg.get(nxt) ?? 0) - 1;
      indeg.set(nxt, nd);
      if (nd === 0) queue.push(nxt);
    }
  }
  if (visited !== nodes.length) {
    return [
      {
        code: "CYCLE_DETECTED",
        severity: "error",
        message: `Graph contains a cycle (${nodes.length - visited} node(s) unreachable in topological order)`,
      },
    ];
  }
  return [];
}

/**
 * Verify that timestamps are monotonically non-decreasing (or strictly increasing).
 */
export function checkMonotonicTimestamps(
  timestamps: readonly number[],
  strict = false,
): readonly InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    const prev = timestamps[i - 1]!;
    const curr = timestamps[i]!;
    if (strict ? curr <= prev : curr < prev) {
      violations.push({
        code: "NON_MONOTONIC_TIMESTAMP",
        severity: "error",
        message: `Timestamp at index ${i} (${curr}) violates monotonicity after ${prev}`,
      });
    }
  }
  return violations;
}
