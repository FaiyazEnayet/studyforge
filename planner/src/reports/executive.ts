/**
 * Executive term summary builder, comparative semester delta analyzer, and
 * structured audit trail emitter.
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";

export interface ExecutiveTermSummary {
  readonly termName: string;
  readonly totalHours: number;
  readonly completedHours: number;
  readonly completionRate: number;
  readonly activeDays: number;
  readonly dailyLoadCv: number;
  readonly issueCount: number;
  readonly isClean: boolean;
  readonly topTopics: readonly { readonly topicId: string; readonly minutes: number }[];
}

export interface SemesterDeltaReport {
  readonly termA: string;
  readonly termB: string;
  readonly deltaHours: number;
  readonly deltaCompletionRate: number;
  readonly deltaDailyLoadCv: number;
  readonly deltaIssues: number;
  readonly verdict: "improved" | "regressed" | "neutral";
}

export interface AuditEntry {
  readonly seq: number;
  readonly timestampMs: number;
  readonly actor: string;
  readonly action: string;
  readonly targetId: string;
  readonly detail: string;
}

/**
 * Build a concise executive summary for a full semester schedule.
 */
export function buildExecutiveTermSummary(
  termName: string,
  blocks: readonly ScheduledBlock[],
): ExecutiveTermSummary {
  const study = blocks.filter((b) => b.kind !== "break");
  const report = diagnoseSchedule(study);
  const completedMin = study
    .filter((b) => b.completed)
    .reduce((sum, b) => sum + Math.max(0, b.endMinute - b.startMinute), 0);

  const byTopic = new Map<string, number>();
  for (const b of study) {
    byTopic.set(b.topicId, (byTopic.get(b.topicId) ?? 0) + Math.max(0, b.endMinute - b.startMinute));
  }
  const topTopics = [...byTopic.entries()]
    .map(([topicId, minutes]) => ({ topicId, minutes }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 5);

  return {
    termName,
    totalHours: Math.round((report.totalMinutes / 60) * 100) / 100,
    completedHours: Math.round((completedMin / 60) * 100) / 100,
    completionRate:
      report.totalMinutes > 0
        ? Math.round((completedMin / report.totalMinutes) * 10000) / 10000
        : 0,
    activeDays: report.activeDays,
    dailyLoadCv: Math.round(report.dailyLoadCv * 10000) / 10000,
    issueCount: report.issues.length,
    isClean: report.isClean,
    topTopics,
  };
}

/**
 * Compare two executive term summaries to quantify load, consistency, and
 * execution deltas.
 */
export function compareTermSummaries(
  prev: ExecutiveTermSummary,
  next: ExecutiveTermSummary,
): SemesterDeltaReport {
  const deltaHours = Math.round((next.totalHours - prev.totalHours) * 100) / 100;
  const deltaCompletionRate = Math.round((next.completionRate - prev.completionRate) * 10000) / 10000;
  const deltaDailyLoadCv = Math.round((next.dailyLoadCv - prev.dailyLoadCv) * 10000) / 10000;
  const deltaIssues = next.issueCount - prev.issueCount;

  const score =
    (deltaCompletionRate > 0 ? 1 : deltaCompletionRate < 0 ? -1 : 0) +
    (deltaDailyLoadCv < 0 ? 1 : deltaDailyLoadCv > 0 ? -1 : 0) +
    (deltaIssues < 0 ? 1 : deltaIssues > 0 ? -1 : 0);

  return {
    termA: prev.termName,
    termB: next.termName,
    deltaHours,
    deltaCompletionRate,
    deltaDailyLoadCv,
    deltaIssues,
    verdict: score > 0 ? "improved" : score < 0 ? "regressed" : "neutral",
  };
}

/**
 * Append-only structured audit trail emitter for compliance and debugging.
 */
export class AuditTrail {
  private readonly entries: AuditEntry[] = [];
  private seq = 0;

  record(actor: string, action: string, targetId: string, detail: string, timestampMs = Date.now()): AuditEntry {
    this.seq += 1;
    const entry: AuditEntry = { seq: this.seq, timestampMs, actor, action, targetId, detail };
    this.entries.push(entry);
    return entry;
  }

  list(): readonly AuditEntry[] {
    return [...this.entries];
  }

  toJsonLines(): string {
    return this.entries.map((e) => JSON.stringify(e)).join("\n");
  }
}
