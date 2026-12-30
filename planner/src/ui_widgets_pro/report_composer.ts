/**
 * Print-ready study report composer:
 * - Exam countdown cards with urgency bands and study-hour pacing
 * - Structured syllabus summary table with weighted totals
 * - Composite self-contained HTML dashboard report with print CSS
 */

export interface ExamCountdownItem {
  readonly course: string;
  readonly title: string;
  readonly examDateIso: string;
  readonly weightPct: number;
  readonly targetHours: number;
  readonly completedHours: number;
}

export interface SyllabusRow {
  readonly category: string;
  readonly items: number;
  readonly weightPct: number;
  readonly notes?: string;
}

export interface StudyDashboardInput {
  readonly title: string;
  readonly termLabel: string;
  readonly generatedAtIso: string;
  readonly todayIso: string;
  readonly exams: readonly ExamCountdownItem[];
  readonly syllabusRows: readonly SyllabusRow[];
  readonly weeklyGoalHours: number;
  readonly weeklyLoggedHours: number;
  readonly streakDays: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function diffDaysUtc(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  const t1 = Date.UTC(y1!, m1! - 1, d1!);
  const t2 = Date.UTC(y2!, m2! - 1, d2!);
  return Math.round((t2 - t1) / 86_400_000);
}

/**
 * Classifies exam urgency from days remaining and remaining study hours per day.
 */
export function classifyExamUrgency(
  daysLeft: number,
  remainingHours: number,
): "past" | "critical" | "high" | "moderate" | "on-track" {
  if (daysLeft < 0) return "past";
  const perDay = daysLeft === 0 ? remainingHours : remainingHours / daysLeft;
  if (daysLeft <= 2 || perDay >= 4) return "critical";
  if (daysLeft <= 7 || perDay >= 2.5) return "high";
  if (daysLeft <= 14 || perDay >= 1.2) return "moderate";
  return "on-track";
}

/**
 * Renders HTML countdown cards for upcoming exams sorted by soonest date.
 */
export function renderExamCountdownHtml(
  exams: readonly ExamCountdownItem[],
  todayIso: string,
): string {
  const sorted = [...exams].sort((a, b) => a.examDateIso.localeCompare(b.examDateIso));
  const cards = sorted.map((exam) => {
    const daysLeft = diffDaysUtc(todayIso, exam.examDateIso);
    const remaining = Math.max(0, exam.targetHours - exam.completedHours);
    const pct = exam.targetHours > 0
      ? Math.min(100, Math.round((exam.completedHours / exam.targetHours) * 100))
      : 100;
    const urgency = classifyExamUrgency(daysLeft, remaining);
    const paceText =
      daysLeft > 0
        ? `${(remaining / daysLeft).toFixed(1)} hrs/day needed`
        : daysLeft === 0
          ? "Exam is today"
          : `${Math.abs(daysLeft)} days ago`;

    return (
      `<article class="sf-exam-card sf-urgency-${urgency}" data-course="${escapeHtml(exam.course)}">` +
      `<header><strong>${escapeHtml(exam.course)}</strong> <span class="sf-badge">${urgency}</span></header>` +
      `<h3>${escapeHtml(exam.title)}</h3>` +
      `<p class="sf-exam-meta">${escapeHtml(exam.examDateIso)} (${daysLeft >= 0 ? `${daysLeft}d left` : "completed"}) | Weight: ${exam.weightPct.toFixed(1)}%</p>` +
      `<div class="sf-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">` +
      `<div class="sf-progress-fill" style="width:${pct}%"></div></div>` +
      `<p class="sf-exam-pace">${exam.completedHours.toFixed(1)} / ${exam.targetHours.toFixed(1)} hrs (${pct}%) | ${escapeHtml(paceText)}</p>` +
      `</article>`
    );
  });

  return `<section class="sf-exam-grid" aria-label="Exam Countdowns">\n${cards.join("\n")}\n</section>`;
}

/**
 * Renders a syllabus grading-weight summary table with automatic total row.
 */
export function renderSyllabusTableHtml(rows: readonly SyllabusRow[]): string {
  const totalItems = rows.reduce((s, r) => s + r.items, 0);
  const totalWeight = rows.reduce((s, r) => s + r.weightPct, 0);
  const body = rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.category)}</td><td>${r.items}</td><td>${r.weightPct.toFixed(1)}%</td><td>${escapeHtml(r.notes ?? "")}</td></tr>`,
    )
    .join("\n");

  const validFlag = Math.abs(totalWeight - 100) < 0.05 ? "balanced" : "check-sum";
  return (
    `<table class="sf-syllabus-table" data-weight-status="${validFlag}">` +
    `<thead><tr><th scope="col">Category</th><th scope="col">Count</th><th scope="col">Weight</th><th scope="col">Notes</th></tr></thead>` +
    `<tbody>\n${body}\n</tbody>` +
    `<tfoot><tr><th scope="row">Total</th><td>${totalItems}</td><td>${totalWeight.toFixed(1)}%</td><td>${validFlag === "balanced" ? "Sums to 100%" : "Does not sum to 100%"}</td></tr></tfoot>` +
    `</table>`
  );
}

/**
 * Composes a complete, print-ready standalone HTML dashboard report.
 */
export function composeStudyDashboardHtml(input: StudyDashboardInput): string {
  const goalPct = input.weeklyGoalHours > 0
    ? Math.min(100, Math.round((input.weeklyLoggedHours / input.weeklyGoalHours) * 100))
    : 0;
  const countdownHtml = renderExamCountdownHtml(input.exams, input.todayIso);
  const syllabusHtml = renderSyllabusTableHtml(input.syllabusRows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(input.title)}</title>
<style>
  :root { color-scheme: light; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; padding: 24px; color: #0f172a; background: #f8fafc; line-height: 1.45; }
  .sf-wrap { max-width: 960px; margin: 0 auto; background: #ffffff; padding: 28px; border-radius: 10px; border: 1px solid #e2e8f0; }
  .sf-kpi-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin: 16px 0 24px; }
  .sf-kpi { background: #f1f5f9; border-radius: 8px; padding: 12px 14px; }
  .sf-kpi-val { font-size: 1.4rem; font-weight: 700; }
  .sf-exam-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .sf-exam-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #ffffff; }
  .sf-urgency-critical { border-left: 4px solid #dc2626; }
  .sf-urgency-high { border-left: 4px solid #ea580c; }
  .sf-urgency-moderate { border-left: 4px solid #ca8a04; }
  .sf-urgency-on-track { border-left: 4px solid #16a34a; }
  .sf-progress { height: 8px; background: #e2e8f0; border-radius: 4px; overflow: hidden; margin: 8px 0; }
  .sf-progress-fill { height: 100%; background: #2563eb; }
  .sf-syllabus-table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  .sf-syllabus-table th, .sf-syllabus-table td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
  .sf-syllabus-table tfoot { background: #f1f5f9; font-weight: 600; }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sf-wrap { border: none; padding: 0; max-width: none; }
    .sf-exam-card { break-inside: avoid; }
  }
</style>
</head>
<body>
<main class="sf-wrap">
  <header>
    <h1>${escapeHtml(input.title)}</h1>
    <p>${escapeHtml(input.termLabel)} | As of ${escapeHtml(input.todayIso)} (Generated ${escapeHtml(input.generatedAtIso)})</p>
  </header>
  <section class="sf-kpi-row" aria-label="Study KPIs">
    <div class="sf-kpi"><div>Weekly Progress</div><div class="sf-kpi-val">${input.weeklyLoggedHours.toFixed(1)} / ${input.weeklyGoalHours.toFixed(1)} h (${goalPct}%)</div></div>
    <div class="sf-kpi"><div>Active Streak</div><div class="sf-kpi-val">${input.streakDays} days</div></div>
    <div class="sf-kpi"><div>Upcoming Exams</div><div class="sf-kpi-val">${input.exams.length}</div></div>
  </section>
  <h2>Exam Countdowns</h2>
  ${countdownHtml}
  <h2>Syllabus Weight Summary</h2>
  ${syllabusHtml}
</main>
</body>
</html>`;
}
