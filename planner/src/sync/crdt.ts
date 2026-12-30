/**
 * Last-Write-Wins Element Set (LWW-Element-Set) CRDT for schedule blocks and
 * flashcard collections supporting offline edits and commutative merges.
 */

import { compareLamport, type LamportTimestamp } from "./vector_clock.js";

export interface LwwEntry<T> {
  readonly id: string;
  readonly value: T;
  readonly timestamp: LamportTimestamp;
  readonly deleted: boolean;
}

export interface LwwMapState<T> {
  readonly actorId: string;
  readonly clock: LamportTimestamp;
  readonly entries: Readonly<Record<string, LwwEntry<T>>>;
}

/**
 * Create an empty LWW map replica for a given actor id.
 */
export function createLwwMap<T>(actorId: string): LwwMapState<T> {
  return {
    actorId,
    clock: { counter: 0, actorId },
    entries: {},
  };
}

/**
 * Insert or update an element on the local replica.
 */
export function lwwSet<T>(state: LwwMapState<T>, id: string, value: T): LwwMapState<T> {
  const nextClock: LamportTimestamp = { counter: state.clock.counter + 1, actorId: state.actorId };
  const entry: LwwEntry<T> = {
    id,
    value,
    timestamp: nextClock,
    deleted: false,
  };
  return {
    actorId: state.actorId,
    clock: nextClock,
    entries: { ...state.entries, [id]: entry },
  };
}

/**
 * Tombstone-delete an element on the local replica.
 */
export function lwwDelete<T>(state: LwwMapState<T>, id: string): LwwMapState<T> {
  const existing = state.entries[id];
  if (!existing) return state;
  const nextClock: LamportTimestamp = { counter: state.clock.counter + 1, actorId: state.actorId };
  const entry: LwwEntry<T> = {
    id,
    value: existing.value,
    timestamp: nextClock,
    deleted: true,
  };
  return {
    actorId: state.actorId,
    clock: nextClock,
    entries: { ...state.entries, [id]: entry },
  };
}

/**
 * Return all live (non-deleted) values sorted by id.
 */
export function lwwValues<T>(state: LwwMapState<T>): T[] {
  return Object.keys(state.entries)
    .sort()
    .map((id) => state.entries[id]!)
    .filter((e) => !e.deleted)
    .map((e) => e.value);
}

/**
 * Commutative, associative, idempotent merge of two LWW map replicas.
 */
export function lwwMerge<T>(local: LwwMapState<T>, remote: LwwMapState<T>): LwwMapState<T> {
  const ids = new Set<string>([...Object.keys(local.entries), ...Object.keys(remote.entries)]);
  const merged: Record<string, LwwEntry<T>> = {};

  for (const id of ids) {
    const a = local.entries[id];
    const b = remote.entries[id];
    if (a && !b) {
      merged[id] = a;
    } else if (b && !a) {
      merged[id] = b;
    } else if (a && b) {
      const cmp = compareLamport(a.timestamp, b.timestamp);
      if (cmp > 0) {
        merged[id] = a;
      } else if (cmp < 0) {
        merged[id] = b;
      } else {
        merged[id] = a.deleted ? a : b;
      }
    }
  }

  return {
    actorId: local.actorId,
    clock: {
      counter: Math.max(local.clock.counter, remote.clock.counter) + 1,
      actorId: local.actorId,
    },
    entries: merged,
  };
}

/**
 * Garbage-collect tombstones older than or equal to `minCounter`.
 */
export function compactTombstones<T>(state: LwwMapState<T>, minCounter: number): LwwMapState<T> {
  const entries: Record<string, LwwEntry<T>> = {};
  for (const [id, entry] of Object.entries(state.entries)) {
    if (entry.deleted && entry.timestamp.counter <= minCounter) continue;
    entries[id] = entry;
  }
  return { ...state, entries };
}
