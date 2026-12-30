/**
 * Multi-campus travel-time buffer planner and office-hours matching engine.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface CampusLocationBlock {
  readonly block: ScheduledBlock;
  readonly locationId: string;
}

export interface TravelConflict {
  readonly dayIndex: number;
  readonly fromBlockId: string;
  readonly toBlockId: string;
  readonly fromLocation: string;
  readonly toLocation: string;
  readonly requiredMinutes: number;
  readonly availableMinutes: number;
  readonly shortfallMinutes: number;
}

/**
 * Audit consecutive blocks on the same day for sufficient transit time across
 * campus locations.
 */
export function auditCampusTravelBuffers(
  entries: readonly CampusLocationBlock[],
  travelMatrixMinutes: Readonly<Record<string, Readonly<Record<string, number>>>>,
  defaultTransitMinutes = 10,
): TravelConflict[] {
  const byDay = new Map<number, CampusLocationBlock[]>();
  for (const entry of entries) {
    const list = byDay.get(entry.block.dayIndex) ?? [];
    list.push(entry);
    byDay.set(entry.block.dayIndex, list);
  }

  const conflicts: TravelConflict[] = [];
  for (const [dayIndex, list] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.block.startMinute - b.block.startMinute);
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]!;
      const curr = list[i]!;
      if (prev.locationId === curr.locationId) continue;

      const required =
        travelMatrixMinutes[prev.locationId]?.[curr.locationId] ??
        travelMatrixMinutes[curr.locationId]?.[prev.locationId] ??
        defaultTransitMinutes;
      const available = curr.block.startMinute - prev.block.endMinute;
      if (available < required) {
        conflicts.push({
          dayIndex,
          fromBlockId: prev.block.blockId,
          toBlockId: curr.block.blockId,
          fromLocation: prev.locationId,
          toLocation: curr.locationId,
          requiredMinutes: required,
          availableMinutes: available,
          shortfallMinutes: required - available,
        });
      }
    }
  }

  return conflicts;
}

export interface OfficeHoursSlot {
  readonly id: string;
  readonly instructor: string;
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly topicTags: readonly string[];
}

/**
 * Match available office-hours slots that do not overlap a student's schedule
 * and optionally match desired topic tags.
 */
export function matchOfficeHours(
  studentBlocks: readonly ScheduledBlock[],
  officeHours: readonly OfficeHoursSlot[],
  desiredTopicTag?: string,
): OfficeHoursSlot[] {
  const desired = desiredTopicTag?.toLowerCase();
  return officeHours
    .filter((slot) => {
      if (desired && !slot.topicTags.some((t) => t.toLowerCase() === desired)) return false;
      return !studentBlocks.some(
        (b) =>
          b.dayIndex === slot.dayIndex &&
          b.kind !== "break" &&
          b.startMinute < slot.endMinute &&
          slot.startMinute < b.endMinute,
      );
    })
    .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute);
}
