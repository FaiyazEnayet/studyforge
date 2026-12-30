/**
 * Logical Lamport timestamps and vector clocks for deterministic offline
 * synchronization across devices editing study plans and SRS decks.
 */

export type VectorClock = Readonly<Record<string, number>>;

export interface LamportTimestamp {
  readonly counter: number;
  readonly actorId: string;
}

export type ClockRelation = "before" | "after" | "equal" | "concurrent";

/**
 * Increment a Lamport timestamp for a local event.
 */
export function tickLamport(current: LamportTimestamp, actorId: string): LamportTimestamp {
  return { counter: current.counter + 1, actorId };
}

/**
 * Merge an incoming Lamport timestamp with the local clock.
 */
export function mergeLamport(
  local: LamportTimestamp,
  remote: LamportTimestamp,
  actorId: string,
): LamportTimestamp {
  return { counter: Math.max(local.counter, remote.counter) + 1, actorId };
}

/**
 * Totally order two Lamport timestamps breaking ties by lexicographic actor id.
 */
export function compareLamport(a: LamportTimestamp, b: LamportTimestamp): number {
  if (a.counter !== b.counter) return a.counter - b.counter;
  return a.actorId.localeCompare(b.actorId);
}

/**
 * Increment a device's component in a vector clock.
 */
export function incrementVectorClock(clock: VectorClock, actorId: string): VectorClock {
  return { ...clock, [actorId]: (clock[actorId] ?? 0) + 1 };
}

/**
 * Compute component-wise maximum of two vector clocks.
 */
export function mergeVectorClocks(a: VectorClock, b: VectorClock): VectorClock {
  const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
  const merged: Record<string, number> = {};
  for (const key of [...keys].sort()) {
    merged[key] = Math.max(a[key] ?? 0, b[key] ?? 0);
  }
  return merged;
}

/**
 * Determine causal ordering between two vector clocks.
 */
export function compareVectorClocks(a: VectorClock, b: VectorClock): ClockRelation {
  const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
  let aLess = false;
  let bLess = false;

  for (const key of keys) {
    const va = a[key] ?? 0;
    const vb = b[key] ?? 0;
    if (va < vb) aLess = true;
    if (vb < va) bLess = true;
    if (aLess && bLess) return "concurrent";
  }

  if (aLess) return "before";
  if (bLess) return "after";
  return "equal";
}
