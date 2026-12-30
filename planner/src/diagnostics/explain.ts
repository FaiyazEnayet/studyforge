/**
 * Human-readable diagnostic explanations and remediation suggestions.
 */

import { formatDuration } from "../core/clock.js";
import type { ScheduleDiagnosticsReport, ScheduleIssue } from "../core/types.js";

export interface ExplainedIssue {
  readonly issue: ScheduleIssue;
  readonly headline: string;
  readonly remediation: string;
  readonly priority: number;
}

/**
 * Produce an actionable remediation hint for a single diagnostic issue.
 */
export function explainIssue(issue: ScheduleIssue): ExplainedIssue {
  switch (issue.kind) {
    case "overlap":
      return {
        issue,
        headline: `Time conflict on day ${issue.dayIndex} (${issue.blockIds.join(" vs ")})`,
        remediation:
          "Shift the later session forward after the earlier session ends, or move one block to a less loaded day.",
        priority: 1,
      };
    case "missed_deadline":
      return {
        issue,
        headline: `Missed deadline on day ${issue.dayIndex} (${issue.blockIds.join(", ")})`,
        remediation:
          "Move this session earlier than its exam deadline day, or swap out a lower-priority review block.",
        priority: 2,
      };
    case "fatigue_run":
      return {
        issue,
        headline: `Long uninterrupted run on day ${issue.dayIndex} (${issue.blockIds.length} blocks)`,
        remediation:
          "Insert at least the minimum recovery break between sessions or split the run across morning and afternoon slots.",
        priority: 3,
      };
    case "tight_deadline":
      return {
        issue,
        headline: `Tight deadline buffer on day ${issue.dayIndex} (${issue.blockIds.join(", ")})`,
        remediation:
          "Consider pulling this review session earlier by 1 to 2 days to leave buffer for unexpected interruptions.",
        priority: 4,
      };
  }
}

/**
 * Generate a prioritized diagnostic briefing across a full report.
 */
export function explainDiagnosticsReport(report: ScheduleDiagnosticsReport): {
  readonly summary: string;
  readonly healthGrade: "A" | "B" | "C" | "D" | "F";
  readonly explained: readonly ExplainedIssue[];
} {
  const explained = report.issues.map(explainIssue).sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.issue.dayIndex - b.issue.dayIndex;
  });

  const errors = report.issues.filter((i) => i.severity === "error").length;
  const warnings = report.issues.filter((i) => i.severity === "warning").length;

  let healthGrade: "A" | "B" | "C" | "D" | "F";
  if (errors === 0 && warnings === 0 && report.dailyLoadCv <= 0.25) {
    healthGrade = "A";
  } else if (errors === 0 && warnings <= 1) {
    healthGrade = "B";
  } else if (errors === 0) {
    healthGrade = "C";
  } else if (errors <= 2) {
    healthGrade = "D";
  } else {
    healthGrade = "F";
  }

  const summary = report.isClean
    ? `Schedule is clean: ${report.nBlocks} blocks totaling ${formatDuration(report.totalMinutes)} across ${report.activeDays} active day(s) (load CV ${report.dailyLoadCv.toFixed(3)}).`
    : `Found ${errors} error(s) and ${warnings} warning(s) across ${report.nBlocks} blocks (${formatDuration(report.totalMinutes)} total, load CV ${report.dailyLoadCv.toFixed(3)}).`;

  return {
    summary,
    healthGrade,
    explained,
  };
}
