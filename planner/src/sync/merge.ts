/**
 * Three-way merge and delta log generator for scheduled study blocks.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface MergeConflict {
  readonly blockId: string;
  readonly field: string;
  readonly baseValue: unknown;
  readonly leftValue: unknown;
  readonly rightValue: unknown;
  readonly resolution: "left" | "right";
}

export interface ThreeWayMergeResult {
  readonly merged: readonly ScheduledBlock[];
  readonly addedIds: readonly string[];
  readonly removedIds: readonly string[];
  readonly conflicts: readonly MergeConflict[];
}

function blockEquals(a: ScheduledBlock, b: ScheduledBlock): boolean {
  return (
    a.topicId === b.topicId &&
    a.dayIndex === b.dayIndex &&
    a.startMinute === b.startMinute &&
    a.endMinute === b.endMinute &&
    (a.deadlineDay ?? null) === (b.deadlineDay ?? null) &&
    (a.label ?? "") === (b.label ?? "") &&
    (a.completed ?? false) === (b.completed ?? false) &&
    (a.locked ?? false) === (b.locked ?? false) &&
    (a.kind ?? "") === (b.kind ?? "")
  );
}

/**
 * Perform a deterministic three-way merge between `left` and `right` schedules
 * relative to their common `base` ancestor.
 */
export function mergeSchedulesThreeWay(
  base: readonly ScheduledBlock[],
  left: readonly ScheduledBlock[],
  right: readonly ScheduledBlock[],
  prefer: "left" | "right" = "right",
): ThreeWayMergeResult {
  const baseMap = new Map(base.map((b) => [b.blockId, b]));
  const leftMap = new Map(left.map((b) => [b.blockId, b]));
  const rightMap = new Map(right.map((b) => [b.blockId, b]));
  const allIds = new Set<string>([...baseMap.keys(), ...leftMap.keys(), ...rightMap.keys()]);

  const merged: ScheduledBlock[] = [];
  const addedIds: string[] = [];
  const removedIds: string[] = [];
  const conflicts: MergeConflict[] = [];

  for (const id of [...allIds].sort()) {
    const b = baseMap.get(id);
    const l = leftMap.get(id);
    const r = rightMap.get(id);

    if (!b && l && !r) {
      merged.push(l);
      addedIds.push(id);
    } else if (!b && !l && r) {
      merged.push(r);
      addedIds.push(id);
    } else if (!b && l && r) {
      if (blockEquals(l, r)) {
        merged.push(l);
      } else {
        merged.push(prefer === "left" ? l : r);
        conflicts.push({
          blockId: id,
          field: "*",
          baseValue: undefined,
          leftValue: l,
          rightValue: r,
          resolution: prefer,
        });
      }
      addedIds.push(id);
    } else if (b && !l && r) {
      if (blockEquals(b, r)) {
        removedIds.push(id);
      } else {
        merged.push(prefer === "left" ? b : r);
        conflicts.push({
          blockId: id,
          field: "deleted",
          baseValue: b,
          leftValue: undefined,
          rightValue: r,
          resolution: prefer,
        });
      }
    } else if (b && l && !r) {
      if (blockEquals(b, l)) {
        removedIds.push(id);
      } else {
        merged.push(prefer === "right" ? b : l);
        conflicts.push({
          blockId: id,
          field: "deleted",
          baseValue: b,
          leftValue: l,
          rightValue: undefined,
          resolution: prefer,
        });
      }
    } else if (b && !l && !r) {
      removedIds.push(id);
    } else if (b && l && r) {
      const leftChanged = !blockEquals(b, l);
      const rightChanged = !blockEquals(b, r);
      if (leftChanged && !rightChanged) {
        merged.push(l);
      } else if (!leftChanged && rightChanged) {
        merged.push(r);
      } else if (!leftChanged && !rightChanged) {
        merged.push(b);
      } else if (blockEquals(l, r)) {
        merged.push(l);
      } else {
        merged.push(prefer === "left" ? l : r);
        conflicts.push({
          blockId: id,
          field: "*",
          baseValue: b,
          leftValue: l,
          rightValue: r,
          resolution: prefer,
        });
      }
    }
  }

  merged.sort(
    (a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute || a.blockId.localeCompare(b.blockId),
  );

  return { merged, addedIds, removedIds, conflicts };
}

export interface ScheduleDeltaOp {
  readonly op: "add" | "update" | "remove";
  readonly blockId: string;
  readonly block?: ScheduledBlock;
}

/**
 * Compute minimal patch operations transforming `before` into `after`.
 */
export function diffScheduleDeltas(
  before: readonly ScheduledBlock[],
  after: readonly ScheduledBlock[],
): ScheduleDeltaOp[] {
  const beforeMap = new Map(before.map((b) => [b.blockId, b]));
  const afterMap = new Map(after.map((b) => [b.blockId, b]));
  const ops: ScheduleDeltaOp[] = [];

  for (const [id, b] of beforeMap.entries()) {
    const next = afterMap.get(id);
    if (!next) {
      ops.push({ op: "remove", blockId: id });
    } else if (!blockEquals(b, next)) {
      ops.push({ op: "update", blockId: id, block: next });
    }
  }

  for (const [id, next] of afterMap.entries()) {
    if (!beforeMap.has(id)) {
      ops.push({ op: "add", blockId: id, block: next });
    }
  }

  return ops.sort((a, b) => a.blockId.localeCompare(b.blockId));
}

/**
 * Apply delta operations cleanly onto a schedule snapshot.
 */
export function applyScheduleDeltas(
  base: readonly ScheduledBlock[],
  ops: readonly ScheduleDeltaOp[],
): ScheduledBlock[] {
  const map = new Map(base.map((b) => [b.blockId, b]));
  for (const op of ops) {
    if (op.op === "remove") {
      map.delete(op.blockId);
    } else if (op.block) {
      map.set(op.blockId, op.block);
    }
  }
  return [...map.values()].sort(
    (a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute || a.blockId.localeCompare(b.blockId),
  );
}
