/**
 * Timeline coordinate snapping, collision preview, and keyboard move helpers.
 */

import type { BusyWindow, ScheduledBlock } from "../core/types.js";
import { blocksOverlap } from "../core/validation.js";

export interface TimelineGeometry {
  readonly plotLeft: number;
  readonly plotTop: number;
  readonly plotWidth: number;
  readonly plotHeight: number;
  readonly dayStart: number;
  readonly dayCount: number;
  readonly minMinute: number;
  readonly maxMinute: number;
  readonly snapMinutes: number;
}

export interface SnapDropPreview {
  readonly valid: boolean;
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly collidingBlockIds: readonly string[];
  readonly collidingBusyIds: readonly string[];
}

/**
 * Snap a raw minute offset to the nearest grid increment (e.g., 5 or 15 min).
 */
export function snapToGrid(minute: number, snapMinutes = 5): number {
  const step = Math.max(1, snapMinutes);
  return Math.round(minute / step) * step;
}

/**
 * Convert pointer (x, y) inside a timeline grid into snapped (dayIndex, startMinute).
 */
export function pointerToTimelineSlot(
  x: number,
  y: number,
  geom: TimelineGeometry,
): { dayIndex: number; startMinute: number } {
  const colW = geom.plotWidth / Math.max(1, geom.dayCount);
  const rawCol = Math.floor((x - geom.plotLeft) / colW);
  const clampedCol = Math.max(0, Math.min(geom.dayCount - 1, rawCol));
  const dayIndex = geom.dayStart + clampedCol;

  const minSpan = Math.max(1, geom.maxMinute - geom.minMinute);
  const yFrac = Math.max(0, Math.min(1, (y - geom.plotTop) / Math.max(1, geom.plotHeight)));
  const rawMinute = geom.minMinute + yFrac * minSpan;
  const startMinute = Math.max(0, Math.min(1435, snapToGrid(rawMinute, geom.snapMinutes)));

  return { dayIndex, startMinute };
}

/**
 * Compute collision preview for dragging a block to a target day and start minute.
 */
export function previewBlockDrop(
  block: ScheduledBlock,
  targetDay: number,
  targetStartMinute: number,
  allBlocks: readonly ScheduledBlock[],
  busyWindows: readonly BusyWindow[] = [],
  snapMinutes = 5,
): SnapDropPreview {
  const duration = block.endMinute - block.startMinute;
  const snappedStart = Math.max(0, Math.min(1440 - duration, snapToGrid(targetStartMinute, snapMinutes)));
  const candidate: ScheduledBlock = {
    ...block,
    dayIndex: Math.max(0, targetDay),
    startMinute: snappedStart,
    endMinute: snappedStart + duration,
  };

  const collidingBlockIds: string[] = [];
  for (const other of allBlocks) {
    if (other.blockId === block.blockId) continue;
    if (blocksOverlap(candidate, other)) {
      collidingBlockIds.push(other.blockId);
    }
  }

  const collidingBusyIds: string[] = [];
  for (const win of busyWindows) {
    if (win.dayIndex !== candidate.dayIndex) continue;
    if (candidate.startMinute < win.endMinute && win.startMinute < candidate.endMinute) {
      collidingBusyIds.push(win.id);
    }
  }

  const deadlineOk =
    block.deadlineDay === undefined ||
    block.deadlineDay === null ||
    candidate.dayIndex <= block.deadlineDay;

  return {
    valid: collidingBlockIds.length === 0 && collidingBusyIds.length === 0 && deadlineOk,
    dayIndex: candidate.dayIndex,
    startMinute: candidate.startMinute,
    endMinute: candidate.endMinute,
    collidingBlockIds,
    collidingBusyIds,
  };
}

/**
 * Compute keyboard-accessible nudged position for ArrowUp/Down/Left/Right.
 */
export function keyboardNudge(
  block: ScheduledBlock,
  key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
  stepMinutes = 15,
): { dayIndex: number; startMinute: number } {
  const duration = block.endMinute - block.startMinute;
  switch (key) {
    case "ArrowUp":
      return {
        dayIndex: block.dayIndex,
        startMinute: Math.max(0, block.startMinute - stepMinutes),
      };
    case "ArrowDown":
      return {
        dayIndex: block.dayIndex,
        startMinute: Math.min(1440 - duration, block.startMinute + stepMinutes),
      };
    case "ArrowLeft":
      return {
        dayIndex: Math.max(0, block.dayIndex - 1),
        startMinute: block.startMinute,
      };
    case "ArrowRight":
      return {
        dayIndex: block.dayIndex + 1,
        startMinute: block.startMinute,
      };
  }
}
