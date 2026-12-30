/**
 * Circadian chronotype estimator mapping midpoint-of-sleep preferences to
 * recommended peak deep-work windows.
 */

export type Chronotype = "early_lark" | "intermediate" | "evening_owl";

export interface ChronotypeProfile {
  readonly type: Chronotype;
  readonly sleepMidpointHour: number;
  readonly peakStartMinute: number;
  readonly peakEndMinute: number;
  readonly afternoonDipStartMinute: number;
  readonly afternoonDipEndMinute: number;
}

export function estimateChronotype(
  typicalBedtimeHour: number, // e.g., 23.5 for 23:30
  typicalWakeHour: number, // e.g., 7.5 for 07:30
): ChronotypeProfile {
  const sleepDur = ((typicalWakeHour - typicalBedtimeHour) + 24) % 24 || 8;
  const midpoint = (typicalBedtimeHour + sleepDur / 2) % 24;

  let type: Chronotype = "intermediate";
  if (midpoint < 3.0) type = "early_lark";
  else if (midpoint > 4.75) type = "evening_owl";

  if (type === "early_lark") {
    return {
      type,
      sleepMidpointHour: Math.round(midpoint * 100) / 100,
      peakStartMinute: 480, // 08:00
      peakEndMinute: 690, // 11:30
      afternoonDipStartMinute: 810, // 13:30
      afternoonDipEndMinute: 900, // 15:00
    };
  }
  if (type === "evening_owl") {
    return {
      type,
      sleepMidpointHour: Math.round(midpoint * 100) / 100,
      peakStartMinute: 960, // 16:00
      peakEndMinute: 1200, // 20:00
      afternoonDipStartMinute: 780, // 13:00
      afternoonDipEndMinute: 870, // 14:30
    };
  }
  return {
    type,
    sleepMidpointHour: Math.round(midpoint * 100) / 100,
    peakStartMinute: 570, // 09:30
    peakEndMinute: 750, // 12:30
    afternoonDipStartMinute: 840, // 14:00
    afternoonDipEndMinute: 930, // 15:30
  };
}
