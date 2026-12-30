/**
 * Deadline slack analysis and critical-path urgency ordering.
 */

import type { ScheduledBlock } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";

export type DeadlineRiskTier = "missed" | "critical" | "tight" | "comfortable" | "unbounded";

export interface TopicDeadlineStatus {
  readonly topicId: string;
  readonly deadlineDay: number | null;
  readonly firstDay: number;
  readonly lastDay: number;
  readonly slackDays: number | null;
  readonly totalMinutes: number;
  readonly blockCount: number;
  readonly riskTier: DeadlineRiskTier;
  readonly urgencyScore: number;
}

export interface DeadlineAuditReport {
  readonly topics: readonly TopicDeadlineStatus[];
  readonly missedCount: number;
  readonly criticalCount: number;
  readonly tightCount: number;
  readonly comfortableCount: number;
  readonly unboundedCount: number;
  readonly minSlackDays: number | null;
}

/**
 * Classify integer deadline slack into a risk tier.
 */
export function classifyDeadlineSlack(
  slackDays: number | null,
  minBufferDays = 1,
): DeadlineRiskTier {
  if (slackDays === null) return "unbounded";
  if (slackDays < 0) return "missed";
  if (slackDays === 0) return "critical";
  if (slackDays < minBufferDays) return "tight";
  return "comfortable";
}

/**
 * Compute per-topic deadline status sorted from most urgent to least urgent.
 */
export function auditDeadlines(
  blocks: readonly ScheduledBlock[],
  minBufferDays = 1,
): DeadlineAuditReport {
  const map = new Map<
    string,
    {
      deadlineDay: number | null;
      firstDay: number;
      lastDay: number;
      totalMinutes: number;
      blockCount: number;
    }
  >();

  for (const blk of blocks) {
    const existing = map.get(blk.topicId);
    const dl = blk.deadlineDay ?? null;
    if (!existing) {
      map.set(blk.topicId, {
        deadlineDay: dl,
        firstDay: blk.dayIndex,
        lastDay: blk.dayIndex,
        totalMinutes: blockDurationMinutes(blk),
        blockCount: 1,
      });
    } else {
      if (blk.dayIndex < existing.firstDay) existing.firstDay = blk.dayIndex;
      if (blk.dayIndex > existing.lastDay) existing.lastDay = blk.dayIndex;
      if (dl !== null && (existing.deadlineDay === null || dl < existing.deadlineDay)) {
        existing.deadlineDay = dl;
      }
      existing.totalMinutes += blockDurationMinutes(blk);
      existing.blockCount += 1;
    }
  }

  let missedCount = 0;
  let criticalCount = 0;
  let tightCount = 0;
  let comfortableCount = 0;
  let unboundedCount = 0;
  let minSlackDays: number | null = null;

  const topics: TopicDeadlineStatus[] = [];
  for (const [topicId, info] of map.entries()) {
    const slackDays = info.deadlineDay === null ? null : info.deadlineDay - info.lastDay;
    const riskTier = classifyDeadlineSlack(slackDays, minBufferDays);

    if (slackDays !== null && (minSlackDays === null || slackDays < minSlackDays)) {
      minSlackDays = slackDays;
    }

    switch (riskTier) {
      case "missed":
        missedCount += 1;
        break;
      case "critical":
        criticalCount += 1;
        break;
      case "tight":
        tightCount += 1;
        break;
      case "comfortable":
        comfortableCount += 1;
        break;
      case "unbounded":
        unboundedCount += 1;
        break;
    }

    const urgencyScore =
      slackDays === null
        ? 0
        : slackDays < 0
          ? 100 + Math.abs(slackDays) * 10
          : Math.max(5, 90 - slackDays * 12);

    topics.push({
      topicId,
      deadlineDay: info.deadlineDay,
      firstDay: info.firstDay,
      lastDay: info.lastDay,
      slackDays,
      totalMinutes: info.totalMinutes,
      blockCount: info.blockCount,
      riskTier,
      urgencyScore,
    });
  }

  topics.sort((a, b) => {
    if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
    if (a.topicId < b.topicId) return -1;
    if (a.topicId > b.topicId) return 1;
    return 0;
  });

  return {
    topics,
    missedCount,
    criticalCount,
    tightCount,
    comfortableCount,
    unboundedCount,
    minSlackDays,
  };
}
