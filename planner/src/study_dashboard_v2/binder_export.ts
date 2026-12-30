/**
 * Printable semester binder, table of contents index, and progress exporter
 * supporting Markdown, CSV, and print-ready HTML output formats.
 */

export interface BinderModule {
  readonly code: string;
  readonly title: string;
  readonly credits: number;
  readonly completedWeeks: number;
  readonly totalWeeks: number;
  readonly currentGrade?: number;
  readonly milestones: readonly BinderMilestone[];
}

export interface BinderMilestone {
  readonly title: string;
  readonly dueDate: string;
  readonly weightPct: number;
  readonly completed: boolean;
  readonly scorePct?: number;
}

export interface SemesterBinder {
  readonly studentLabel: string;
  readonly term: string;
  readonly generatedDate: string;
  readonly modules: readonly BinderModule[];
}

export interface BinderProgressSummary {
  readonly totalCredits: number;
  readonly overallCompletionPct: number;
  readonly completedMilestones: number;
  readonly totalMilestones: number;
  readonly weightedAverageGrade: number | null;
  readonly upcomingMilestones: readonly { moduleCode: string; title: string; dueDate: string; weightPct: number }[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Compute aggregate progress, milestone counts, and credit-weighted grade.
 */
export function summarizeSemesterBinder(binder: SemesterBinder): BinderProgressSummary {
  let totalCredits = 0;
  let totalWeeks = 0;
  let completedWeeks = 0;
  let completedMilestones = 0;
  let totalMilestones = 0;
  let gradeWeightedSum = 0;
  let gradeCredits = 0;

  const upcoming: Array<{ moduleCode: string; title: string; dueDate: string; weightPct: number }> = [];

  for (const mod of binder.modules) {
    totalCredits += mod.credits;
    totalWeeks += mod.totalWeeks;
    completedWeeks += Math.min(mod.completedWeeks, mod.totalWeeks);

    if (mod.currentGrade !== undefined) {
      gradeWeightedSum += mod.currentGrade * mod.credits;
      gradeCredits += mod.credits;
    }

    for (const ms of mod.milestones) {
      totalMilestones++;
      if (ms.completed) {
        completedMilestones++;
      } else {
        upcoming.push({
          moduleCode: mod.code,
          title: ms.title,
          dueDate: ms.dueDate,
          weightPct: ms.weightPct,
        });
      }
    }
  }

  upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.moduleCode.localeCompare(b.moduleCode));

  return {
    totalCredits,
    overallCompletionPct: totalWeeks > 0 ? (completedWeeks / totalWeeks) * 100 : 0,
    completedMilestones,
    totalMilestones,
    weightedAverageGrade: gradeCredits > 0 ? gradeWeightedSum / gradeCredits : null,
    upcomingMilestones: upcoming,
  };
}

/**
 * Export a semester binder as a structured Markdown document with index and tables.
 */
export function exportBinderMarkdown(binder: SemesterBinder): string {
  const summary = summarizeSemesterBinder(binder);
  const lines: string[] = [
    `# ${binder.term} Study Binder`,
    ``,
    `- Profile: ${binder.studentLabel}`,
    `- Generated: ${binder.generatedDate}`,
    `- Total Credits: ${summary.totalCredits}`,
    `- Completion: ${summary.overallCompletionPct.toFixed(1)}% (${summary.completedMilestones}/${summary.totalMilestones} milestones)`,
    `- Weighted Grade: ${summary.weightedAverageGrade !== null ? `${summary.weightedAverageGrade.toFixed(2)}%` : "N/A"}`,
    ``,
    `## Table of Contents`,
    ``,
  ];

  binder.modules.forEach((m, i) => {
    lines.push(`${i + 1}. ${m.code}: ${m.title} (${m.credits} cr)`);
  });

  lines.push(``, `## Course Modules`, ``);
  for (const mod of binder.modules) {
    const pct = mod.totalWeeks > 0 ? (Math.min(mod.completedWeeks, mod.totalWeeks) / mod.totalWeeks) * 100 : 0;
    lines.push(`### ${mod.code}: ${mod.title}`);
    lines.push(`Credits: ${mod.credits} | Weeks: ${mod.completedWeeks}/${mod.totalWeeks} (${pct.toFixed(0)}%)`);
    lines.push(``);
    lines.push(`| Milestone | Due | Weight | Status | Score |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    for (const ms of mod.milestones) {
      const status = ms.completed ? "Done" : "Pending";
      const score = ms.scorePct !== undefined ? `${ms.scorePct.toFixed(1)}%` : "-";
      lines.push(`| ${ms.title} | ${ms.dueDate} | ${ms.weightPct}% | ${status} | ${score} |`);
    }
    lines.push(``);
  }

  return lines.join("\n").trimEnd() + "\n";
}

/**
 * Export all binder milestones as RFC 4180 compliant CSV.
 */
export function exportBinderCsv(binder: SemesterBinder): string {
  const header = ["module_code", "module_title", "credits", "milestone", "due_date", "weight_pct", "completed", "score_pct"];
  const rows: string[] = [header.join(",")];

  for (const mod of binder.modules) {
    for (const ms of mod.milestones) {
      rows.push(
        [
          escapeCsvCell(mod.code),
          escapeCsvCell(mod.title),
          escapeCsvCell(mod.credits),
          escapeCsvCell(ms.title),
          escapeCsvCell(ms.dueDate),
          escapeCsvCell(ms.weightPct),
          escapeCsvCell(ms.completed ? "true" : "false"),
          escapeCsvCell(ms.scorePct !== undefined ? ms.scorePct.toFixed(2) : ""),
        ].join(",")
      );
    }
  }
  return rows.join("\n") + "\n";
}

/**
 * Export a print-ready HTML semester binder with page-break rules.
 */
export function exportBinderPrintHtml(binder: SemesterBinder): string {
  const summary = summarizeSemesterBinder(binder);
  const sections = binder.modules
    .map((mod) => {
      const rows = mod.milestones
        .map(
          (ms) =>
            `<tr><td>${escapeHtml(ms.title)}</td><td>${escapeHtml(ms.dueDate)}</td><td>${ms.weightPct}%</td><td>${ms.completed ? "Done" : "Pending"}</td><td>${ms.scorePct !== undefined ? `${ms.scorePct.toFixed(1)}%` : "-"}</td></tr>`
        )
        .join("");
      return `<section class="binder-section">
        <h2>${escapeHtml(mod.code)}: ${escapeHtml(mod.title)}</h2>
        <p>${mod.credits} credits | ${mod.completedWeeks}/${mod.totalWeeks} weeks completed</p>
        <table><thead><tr><th>Milestone</th><th>Due</th><th>Weight</th><th>Status</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table>
      </section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(binder.term)} Printable Binder</title>
  <style>
    body { font-family: Georgia, serif; max-width: 800px; margin: 0 auto; padding: 24px; color: #111827; }
    .binder-section { margin-top: 24px; page-break-inside: avoid; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; font-size: 0.92rem; }
    th { background: #f1f5f9; }
    @media print { .binder-section { page-break-after: auto; } }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(binder.term)} Study Binder</h1>
    <p>${escapeHtml(binder.studentLabel)} | Generated ${escapeHtml(binder.generatedDate)} | ${summary.totalCredits} credits | ${summary.overallCompletionPct.toFixed(1)}% complete</p>
  </header>
  ${sections}
</body>
</html>`;
}
