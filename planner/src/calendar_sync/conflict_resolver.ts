/**
 * Multi-calendar priority-weighted conflict resolver that preserves locked or
 * higher-priority events and shifts, shortens, or flags flexible blocks.
 */

export interface PrioritizedCalendarEvent {
  readonly id: string;
  readonly calendarId: string;
  readonly priority: number; // higher wins
  readonly locked: boolean;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly dayIndex: number;
  readonly minDurationMinutes?: number;
}

export interface ConflictResolutionAction {
  readonly eventId: string;
  readonly action: "kept" | "shifted" | "shortened" | "flagged";
  readonly originalStartMinute: number;
  readonly originalEndMinute: number;
  readonly finalStartMinute: number;
  readonly finalEndMinute: number;
  readonly collidedWithId?: string;
}

export interface MultiCalendarResolutionReport {
  readonly resolvedEvents: readonly PrioritizedCalendarEvent[];
  readonly actions: readonly ConflictResolutionAction[];
  readonly unresolvedCount: number;
}

function overlaps(a: PrioritizedCalendarEvent, b: PrioritizedCalendarEvent): boolean {
  return (
    a.dayIndex === b.dayIndex &&
    a.startMinute < b.endMinute &&
    b.startMinute < a.endMinute
  );
}

/**
 * Resolve overlaps across multiple calendars by placing locked and highest-priority
 * events first, then shifting or shortening movable events within `[dayStart, dayEnd]`.
 */
export function resolveMultiCalendarConflicts(
  events: readonly PrioritizedCalendarEvent[],
  dayStartMinute = 360,
  dayEndMinute = 1380,
): MultiCalendarResolutionReport {
  const ordered = [...events].sort((a, b) => {
    if (a.locked !== b.locked) return a.locked ? -1 : 1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (a.dayIndex !== b.dayIndex) return a.dayIndex - b.dayIndex;
    return a.startMinute - b.startMinute || a.id.localeCompare(b.id);
  });

  const placed: PrioritizedCalendarEvent[] = [];
  const actions: ConflictResolutionAction[] = [];
  let unresolvedCount = 0;

  for (const ev of ordered) {
    const collider = placed.find((p) => overlaps(p, ev));
    if (!collider) {
      placed.push(ev);
      actions.push({
        eventId: ev.id,
        action: "kept",
        originalStartMinute: ev.startMinute,
        originalEndMinute: ev.endMinute,
        finalStartMinute: ev.startMinute,
        finalEndMinute: ev.endMinute,
      });
      continue;
    }

    if (ev.locked) {
      placed.push(ev);
      unresolvedCount++;
      actions.push({
        eventId: ev.id,
        action: "flagged",
        originalStartMinute: ev.startMinute,
        originalEndMinute: ev.endMinute,
        finalStartMinute: ev.startMinute,
        finalEndMinute: ev.endMinute,
        collidedWithId: collider.id,
      });
      continue;
    }

    const dur = ev.endMinute - ev.startMinute;
    const minDur = Math.max(15, ev.minDurationMinutes ?? Math.min(30, dur));
    const dayBusy = placed
      .filter((p) => p.dayIndex === ev.dayIndex)
      .sort((a, b) => a.startMinute - b.startMinute);

    let shifted: PrioritizedCalendarEvent | null = null;
    let cursor = Math.max(dayStartMinute, collider.endMinute);
    for (const b of dayBusy) {
      if (b.endMinute <= cursor) continue;
      if (b.startMinute - cursor >= dur && cursor + dur <= dayEndMinute) {
        shifted = { ...ev, startMinute: cursor, endMinute: cursor + dur };
        break;
      }
      cursor = Math.max(cursor, b.endMinute);
    }
    if (!shifted && cursor + dur <= dayEndMinute) {
      shifted = { ...ev, startMinute: cursor, endMinute: cursor + dur };
    }

    if (shifted) {
      placed.push(shifted);
      actions.push({
        eventId: ev.id,
        action: "shifted",
        originalStartMinute: ev.startMinute,
        originalEndMinute: ev.endMinute,
        finalStartMinute: shifted.startMinute,
        finalEndMinute: shifted.endMinute,
        collidedWithId: collider.id,
      });
      continue;
    }

    const clippedEnd = Math.min(ev.endMinute, collider.startMinute);
    if (clippedEnd - ev.startMinute >= minDur) {
      const shortened: PrioritizedCalendarEvent = { ...ev, endMinute: clippedEnd };
      placed.push(shortened);
      actions.push({
        eventId: ev.id,
        action: "shortened",
        originalStartMinute: ev.startMinute,
        originalEndMinute: ev.endMinute,
        finalStartMinute: shortened.startMinute,
        finalEndMinute: shortened.endMinute,
        collidedWithId: collider.id,
      });
      continue;
    }

    unresolvedCount++;
    actions.push({
      eventId: ev.id,
      action: "flagged",
      originalStartMinute: ev.startMinute,
      originalEndMinute: ev.endMinute,
      finalStartMinute: ev.startMinute,
      finalEndMinute: ev.endMinute,
      collidedWithId: collider.id,
    });
  }

  return { resolvedEvents: placed, actions, unresolvedCount };
}
