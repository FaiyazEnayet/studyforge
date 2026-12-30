/**
 * Study-group collaboration models: member availability intersection, peer
 * review session scheduling, and shared accountability progress tracking.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface GroupMember {
  readonly memberId: string;
  readonly displayName: string;
  readonly timeZone: string;
  readonly blocks: readonly ScheduledBlock[];
  readonly targetDailyMinutes: number;
}

export interface MutualFreeSlot {
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly durationMinutes: number;
  readonly participantIds: readonly string[];
}

export interface MemberProgressSummary {
  readonly memberId: string;
  readonly displayName: string;
  readonly totalMinutes: number;
  readonly completedMinutes: number;
  readonly completionRate: number;
  readonly adherenceToGoal: number;
}

/**
 * Find mutual free time intervals on `dayIndex` where every group member is
 * available simultaneously for at least `minSlotMinutes`.
 */
export function findMutualStudySlots(
  members: readonly GroupMember[],
  dayIndex: number,
  dayStartMinute = 9 * 60,
  dayEndMinute = 21 * 60,
  minSlotMinutes = 45,
): MutualFreeSlot[] {
  if (members.length === 0) return [];
  const combinedBusy: Array<{ start: number; end: number }> = [];

  for (const member of members) {
    for (const b of member.blocks) {
      if (b.dayIndex !== dayIndex || b.kind === "break") continue;
      const start = Math.max(dayStartMinute, b.startMinute);
      const end = Math.min(dayEndMinute, b.endMinute);
      if (end > start) combinedBusy.push({ start, end });
    }
  }

  combinedBusy.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of combinedBusy) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end;
    } else {
      merged.push({ start: interval.start, end: interval.end });
    }
  }

  const participantIds = members.map((m) => m.memberId);
  const slots: MutualFreeSlot[] = [];
  let cursor = dayStartMinute;

  for (const busy of merged) {
    const gap = busy.start - cursor;
    if (gap >= minSlotMinutes) {
      slots.push({
        dayIndex,
        startMinute: cursor,
        endMinute: busy.start,
        durationMinutes: gap,
        participantIds,
      });
    }
    cursor = Math.max(cursor, busy.end);
  }

  const tail = dayEndMinute - cursor;
  if (tail >= minSlotMinutes) {
    slots.push({
      dayIndex,
      startMinute: cursor,
      endMinute: dayEndMinute,
      durationMinutes: tail,
      participantIds,
    });
  }

  return slots;
}

/**
 * Summarize accountability completion and goal adherence for each group member.
 */
export function summarizeGroupProgress(
  members: readonly GroupMember[],
  activeDaysWindow = 7,
): MemberProgressSummary[] {
  const days = Math.max(1, activeDaysWindow);
  return members
    .map((m) => {
      let totalMinutes = 0;
      let completedMinutes = 0;
      for (const b of m.blocks) {
        if (b.kind === "break") continue;
        const dur = Math.max(0, b.endMinute - b.startMinute);
        totalMinutes += dur;
        if (b.completed) completedMinutes += dur;
      }
      const targetTotal = Math.max(1, m.targetDailyMinutes * days);
      return {
        memberId: m.memberId,
        displayName: m.displayName,
        totalMinutes,
        completedMinutes,
        completionRate: totalMinutes > 0 ? Math.round((completedMinutes / totalMinutes) * 1000) / 1000 : 0,
        adherenceToGoal: Math.round(Math.min(1, completedMinutes / targetTotal) * 1000) / 1000,
      };
    })
    .sort((a, b) => b.completionRate - a.completionRate || a.memberId.localeCompare(b.memberId));
}
