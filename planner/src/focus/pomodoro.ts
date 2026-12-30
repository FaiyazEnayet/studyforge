/**
 * Pomodoro, extended focus, and ultradian block packing utilities.
 */

import type { FocusProtocol, PackedFocusSession } from "../core/types.js";

export const FOCUS_PROTOCOLS: Readonly<Record<string, FocusProtocol>> = {
  pomodoro: {
    id: "pomodoro",
    name: "Classic Pomodoro (25/5)",
    workMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    cyclesBeforeLongBreak: 4,
    description: "Four 25-minute sprints separated by 5-minute breaks, then a 15-minute reset.",
  },
  extended: {
    id: "extended",
    name: "Extended Focus (50/10)",
    workMinutes: 50,
    shortBreakMinutes: 10,
    longBreakMinutes: 25,
    cyclesBeforeLongBreak: 3,
    description: "Three 50-minute deep problem-solving blocks with 10-minute recovery breaks.",
  },
  ultradian: {
    id: "ultradian",
    name: "Ultradian Deep Work (90/20)",
    workMinutes: 90,
    shortBreakMinutes: 20,
    longBreakMinutes: 35,
    cyclesBeforeLongBreak: 2,
    description: "Two 90-minute focus waves aligned with natural ultradian alertness cycles.",
  },
  micro: {
    id: "micro",
    name: "Quick Drill (15/3)",
    workMinutes: 15,
    shortBreakMinutes: 3,
    longBreakMinutes: 10,
    cyclesBeforeLongBreak: 4,
    description: "Short retrieval-practice bursts suited for flashcards and review drills.",
  },
};

/**
 * Retrieve a named focus protocol, defaulting to classic Pomodoro.
 */
export function getFocusProtocol(id: string): FocusProtocol {
  return FOCUS_PROTOCOLS[id] ?? FOCUS_PROTOCOLS.pomodoro!;
}

/**
 * Pack a target study minute budget on a given day into work + break segments.
 */
export function packFocusSessions(
  dayIndex: number,
  startMinute: number,
  targetStudyMinutes: number,
  protocolId = "pomodoro",
): {
  readonly protocol: FocusProtocol;
  readonly sessions: readonly PackedFocusSession[];
  readonly totalWorkMinutes: number;
  readonly totalBreakMinutes: number;
  readonly endMinute: number;
} {
  const protocol = getFocusProtocol(protocolId);
  const sessions: PackedFocusSession[] = [];

  let remaining = Math.max(0, Math.round(targetStudyMinutes));
  let cursor = startMinute;
  let cycle = 1;
  let totalWork = 0;
  let totalBreak = 0;
  let idx = 0;

  while (remaining > 0) {
    const workDur = Math.min(protocol.workMinutes, remaining);
    sessions.push({
      index: idx,
      dayIndex,
      startMinute: cursor,
      endMinute: cursor + workDur,
      durationMinutes: workDur,
      type: "work",
      cycle,
    });
    idx += 1;
    cursor += workDur;
    totalWork += workDur;
    remaining -= workDur;

    if (remaining > 0) {
      const isLong = cycle % protocol.cyclesBeforeLongBreak === 0;
      const breakDur = isLong ? protocol.longBreakMinutes : protocol.shortBreakMinutes;
      sessions.push({
        index: idx,
        dayIndex,
        startMinute: cursor,
        endMinute: cursor + breakDur,
        durationMinutes: breakDur,
        type: isLong ? "long_break" : "short_break",
        cycle,
      });
      idx += 1;
      cursor += breakDur;
      totalBreak += breakDur;
      cycle += 1;
    }
  }

  return {
    protocol,
    sessions,
    totalWorkMinutes: totalWork,
    totalBreakMinutes: totalBreak,
    endMinute: cursor,
  };
}

/**
 * Compute efficiency ratio (work / total wall time) for a focus protocol over a target duration.
 */
export function protocolEfficiency(targetStudyMinutes: number, protocolId = "pomodoro"): number {
  const packed = packFocusSessions(0, 540, targetStudyMinutes, protocolId);
  const wall = packed.totalWorkMinutes + packed.totalBreakMinutes;
  return wall > 0 ? packed.totalWorkMinutes / wall : 1;
}
