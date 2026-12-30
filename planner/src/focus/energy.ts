/**
 * Circadian energy profiles and topic-to-timeslot affinity scoring.
 */

import { clamp, roundTo } from "../core/stats.js";
import type { EnergyLevel, EnergyProfile, EnergyProfileId, ScheduledBlock } from "../core/types.js";

export const ENERGY_PROFILES: Readonly<Record<EnergyProfileId, EnergyProfile>> = {
  morning_lark: {
    id: "morning_lark",
    name: "Morning Lark",
    description: "Peak cognitive focus between 07:00 and 11:30 with gradual afternoon decline.",
    peakWindow: [7, 11],
    hourlyScores: [
      0.1, 0.08, 0.05, 0.05, 0.1, 0.35, 0.65, 0.9, 0.98, 1.0, 0.95, 0.85,
      0.7, 0.62, 0.58, 0.55, 0.5, 0.45, 0.38, 0.3, 0.22, 0.15, 0.12, 0.1,
    ],
  },
  balanced: {
    id: "balanced",
    name: "Balanced",
    description: "Two reliable focus windows: mid-morning (09:00-12:00) and late afternoon (15:00-18:00).",
    peakWindow: [9, 12],
    hourlyScores: [
      0.1, 0.08, 0.05, 0.05, 0.08, 0.18, 0.4, 0.65, 0.82, 0.96, 1.0, 0.94,
      0.72, 0.6, 0.72, 0.86, 0.88, 0.8, 0.68, 0.55, 0.4, 0.28, 0.18, 0.12,
    ],
  },
  night_owl: {
    id: "night_owl",
    name: "Night Owl",
    description: "Slow mornings with strongest analytical stamina from 17:00 through 23:00.",
    peakWindow: [17, 23],
    hourlyScores: [
      0.65, 0.4, 0.2, 0.1, 0.05, 0.05, 0.1, 0.2, 0.35, 0.5, 0.6, 0.68,
      0.72, 0.7, 0.72, 0.78, 0.86, 0.94, 0.98, 1.0, 0.96, 0.92, 0.85, 0.75,
    ],
  },
  split_shift: {
    id: "split_shift",
    name: "Split Shift",
    description: "Focused morning block (08:00-11:00) plus refreshed evening wave (18:00-21:00).",
    peakWindow: [8, 11],
    hourlyScores: [
      0.15, 0.1, 0.05, 0.05, 0.08, 0.2, 0.45, 0.75, 0.95, 0.98, 0.92, 0.75,
      0.5, 0.42, 0.45, 0.55, 0.68, 0.82, 0.94, 0.96, 0.88, 0.68, 0.4, 0.2,
    ],
  },
};

/**
 * Look up the normalized energy score [0..1] for a time-of-day minute offset.
 */
export function energyScoreAtMinute(profileId: EnergyProfileId, minuteOfDay: number): number {
  const profile = ENERGY_PROFILES[profileId] ?? ENERGY_PROFILES.balanced;
  const clampedMin = clamp(minuteOfDay, 0, 1439);
  const hour = Math.floor(clampedMin / 60);
  const nextHour = (hour + 1) % 24;
  const frac = (clampedMin % 60) / 60;
  const s0 = profile.hourlyScores[hour] ?? 0.5;
  const s1 = profile.hourlyScores[nextHour] ?? 0.5;
  return s0 * (1 - frac) + s1 * frac;
}

/**
 * Convert an energy requirement tag to target score [0..1].
 */
export function targetEnergyForTag(tag?: EnergyLevel): number {
  switch (tag) {
    case "peak":
      return 0.95;
    case "high":
      return 0.82;
    case "medium":
      return 0.6;
    case "low":
      return 0.35;
    default:
      return 0.6;
  }
}

/**
 * Score how well a scheduled block aligns with the user's circadian profile [0..1].
 */
export function scoreBlockEnergyAlignment(
  block: ScheduledBlock,
  profileId: EnergyProfileId = "balanced",
): number {
  const midpoint = 0.5 * (block.startMinute + block.endMinute);
  const available = energyScoreAtMinute(profileId, midpoint);
  const required = block.energyTag
    ? targetEnergyForTag(block.energyTag)
    : block.difficulty !== undefined && block.difficulty >= 3.5
      ? 0.82
      : 0.55;

  // Penalize hard topics placed in low-energy troughs more than easy reviews in peaks.
  const deficit = Math.max(0, required - available);
  return roundTo(clamp(1 - deficit * 1.4, 0, 1), 3);
}

/**
 * Compute mean energy alignment across an entire schedule.
 */
export function evaluateEnergyAlignment(
  blocks: readonly ScheduledBlock[],
  profileId: EnergyProfileId = "balanced",
): {
  readonly profileId: EnergyProfileId;
  readonly meanAlignment: number;
  readonly misalignedBlockIds: readonly string[];
} {
  if (blocks.length === 0) {
    return { profileId, meanAlignment: 1, misalignedBlockIds: [] };
  }
  let sum = 0;
  const misalignedBlockIds: string[] = [];
  for (const blk of blocks) {
    const score = scoreBlockEnergyAlignment(blk, profileId);
    sum += score;
    if (score < 0.6) misalignedBlockIds.push(blk.blockId);
  }
  return {
    profileId,
    meanAlignment: roundTo(sum / blocks.length, 3),
    misalignedBlockIds,
  };
}
