/**
 * Spaced-practice scheduling policy evaluator and diagnostic SVG/HTML exporter:
 * - Simulates memory retention under competing policies (cramming, uniform, SM-2-like expanding)
 * - Ranks policies by average recall, exam-day recall, and efficiency per minute
 * - Exports accessible SVG retention curve comparison chart and standalone HTML summary
 */

import type { KaplanMeierPoint } from "./survival_cohort.js";

export interface PracticePolicySpec {
  readonly name: string;
  readonly reviewDays: readonly number[]; // sorted 0..horizonDays
  readonly minutesPerReview: number;
}

export interface PolicyEvaluationResult {
  readonly name: string;
  readonly totalReviews: number;
  readonly totalMinutes: number;
  readonly meanRecall: number;
  readonly examDayRecall: number;
  readonly minRecall: number;
  readonly recallPerHour: number;
  readonly dailyRecall: readonly number[];
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Evaluates a review schedule policy over `[0, horizonDays]` using an exponential
 * spacing-effect stability model.
 */
export function evaluateSpacedPolicy(
  policy: PracticePolicySpec,
  horizonDays: number,
  initialStabilityDays = 2.0,
  spacingGain = 1.85,
): PolicyEvaluationResult {
  const reviewSet = new Set<number>(policy.reviewDays.filter((d) => d >= 0 && d <= horizonDays));
  let stability = initialStabilityDays;
  let lastReviewDay = 0;
  const dailyRecall: number[] = [];

  for (let day = 0; day <= horizonDays; day++) {
    if (reviewSet.has(day)) {
      if (day > lastReviewDay) {
        const elapsed = day - lastReviewDay;
        const rBefore = Math.exp(-elapsed / stability);
        // Larger gap with successful retrieval boosts stability more strongly
        const boost = 1 + (spacingGain - 1) * (1 - 0.5 * rBefore);
        stability *= boost;
      }
      lastReviewDay = day;
      dailyRecall.push(1.0);
    } else {
      const elapsed = Math.max(0, day - lastReviewDay);
      dailyRecall.push(Math.exp(-elapsed / stability));
    }
  }

  const totalReviews = reviewSet.size;
  const totalMinutes = totalReviews * policy.minutesPerReview;
  const meanRecall =
    dailyRecall.reduce((a, b) => a + b, 0) / Math.max(1, dailyRecall.length);
  const examDayRecall = dailyRecall[horizonDays] ?? 0;
  const minRecall = Math.min(...dailyRecall);
  const recallPerHour = totalMinutes > 0 ? examDayRecall / (totalMinutes / 60) : 0;

  return {
    name: policy.name,
    totalReviews,
    totalMinutes,
    meanRecall,
    examDayRecall,
    minRecall,
    recallPerHour,
    dailyRecall,
  };
}

/**
 * Compares multiple practice policies and ranks them by exam-day recall (then mean recall).
 */
export function comparePracticePolicies(
  policies: readonly PracticePolicySpec[],
  horizonDays: number,
): PolicyEvaluationResult[] {
  const results = policies.map((p) => evaluateSpacedPolicy(p, horizonDays));
  results.sort((a, b) =>
    Math.abs(b.examDayRecall - a.examDayRecall) > 1e-4
      ? b.examDayRecall - a.examDayRecall
      : b.meanRecall - a.meanRecall,
  );
  return results;
}

const PALETTE = ["#2563eb", "#16a34a", "#ea580c", "#9333ea", "#0891b2"];

/**
 * Renders an SVG line chart comparing daily retention curves across evaluated policies.
 */
export function renderPolicyRetentionSvg(
  results: readonly PolicyEvaluationResult[],
  width = 680,
  height = 280,
): string {
  const padL = 48;
  const padR = 20;
  const padT = 28;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxDay = Math.max(1, (results[0]?.dailyRecall.length ?? 2) - 1);

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Spaced practice policy retention comparison">`,
  );
  lines.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`);
  lines.push(
    `<text x="${padL}" y="18" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">Predicted Memory Retention by Policy</text>`,
  );

  // Horizontal gridlines at 0, 25, 50, 75, 100%
  for (let p = 0; p <= 4; p++) {
    const val = p * 0.25;
    const y = padT + (1 - val) * plotH;
    lines.push(`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" />`);
    lines.push(
      `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#475569">${Math.round(val * 100)}%</text>`,
    );
  }

  results.forEach((res, idx) => {
    const color = PALETTE[idx % PALETTE.length]!;
    const pts = res.dailyRecall.map((r, day) => {
      const x = padL + (day / maxDay) * plotW;
      const y = padT + (1 - Math.max(0, Math.min(1, r))) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    lines.push(
      `<polyline fill="none" stroke="${color}" stroke-width="2" points="${pts.join(" ")}" />`,
    );
    const lx = padL + idx * 135;
    lines.push(`<rect x="${lx}" y="${height - 18}" width="10" height="10" fill="${color}" rx="2" />`);
    lines.push(
      `<text x="${lx + 14}" y="${height - 9}" font-family="system-ui, sans-serif" font-size="10" fill="#0f172a">${escapeXml(res.name)} (${Math.round(res.examDayRecall * 100)}%)</text>`,
    );
  });

  lines.push(`</svg>`);
  return lines.join("\n");
}

/**
 * Exports a self-contained HTML diagnostic report combining policy evaluation and optional KM curve.
 */
export function renderPolicyDiagnosticHtml(
  title: string,
  policies: readonly PolicyEvaluationResult[],
  kmCurve: readonly KaplanMeierPoint[] = [],
): string {
  const svg = renderPolicyRetentionSvg(policies);
  const rows = policies
    .map(
      (p) =>
        `<tr><td>${escapeXml(p.name)}</td><td>${p.totalReviews}</td><td>${p.totalMinutes}</td>` +
        `<td>${(p.meanRecall * 100).toFixed(1)}%</td><td>${(p.examDayRecall * 100).toFixed(1)}%</td>` +
        `<td>${p.recallPerHour.toFixed(2)}</td></tr>`,
    )
    .join("\n");

  const kmSection =
    kmCurve.length > 0
      ? `<section><h2>Cohort Survival Summary</h2><p>Final survival probability: ${(kmCurve[kmCurve.length - 1]!.survivalProb * 100).toFixed(1)}% across ${kmCurve.length} observed time points.</p></section>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeXml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; color: #0f172a; margin: 24px; line-height: 1.45; }
  table { border-collapse: collapse; width: 100%; max-width: 720px; margin-top: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <h1>${escapeXml(title)}</h1>
  ${svg}
  <table>
    <thead><tr><th>Policy</th><th>Reviews</th><th>Minutes</th><th>Mean Recall</th><th>Exam-Day Recall</th><th>Recall / hr</th></tr></thead>
    <tbody>\n${rows}\n</tbody>
  </table>
  ${kmSection}
</body>
</html>`;
}
