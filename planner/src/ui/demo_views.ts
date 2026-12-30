/**
 * Pure HTML builders for interactive browser demo panels (FSRS simulator,
 * scenario comparison card, and SRS deck forecast table).
 */

import { formatDuration } from "../core/clock.js";
import type { StudyScenario } from "../core/types.js";
import { escapeXml } from "../render/svg_primitives.js";
import { scheduleGreedy } from "../scheduler/greedy.js";
import { previewFsrsRatings } from "../srs/fsrs.js";
import type { SrsCard, SrsForecastPoint } from "../srs/types.js";

/**
 * Render an FSRS review-button preview card showing projected intervals.
 */
export function renderFsrsSimulatorCardHtml(card: SrsCard, reviewDay: number): string {
  const previews = previewFsrsRatings(card, reviewDay);
  const buttons = previews
    .map(
      (p) =>
        `<button type="button" class="sf-rate sf-rate-${p.rating}" data-rating="${p.rating}">${escapeXml(p.label)} <span>${p.intervalDays}d</span></button>`,
    )
    .join("");

  return `<article class="sf-srs-card" data-card-id="${escapeXml(card.id)}">
  <div class="sf-srs-front">${escapeXml(card.front)}</div>
  <div class="sf-srs-back">${escapeXml(card.back)}</div>
  <div class="sf-srs-meta">Phase: ${escapeXml(card.phase)} | Stability: ${card.fsrs.stabilityDays.toFixed(1)}d | Difficulty: ${card.fsrs.difficulty.toFixed(1)}</div>
  <div class="sf-srs-actions">${buttons}</div>
</article>`;
}

/**
 * Render a side-by-side HTML comparison table across multiple preset scenarios.
 */
export function renderScenarioComparisonHtml(scenarios: readonly StudyScenario[]): string {
  const rows = scenarios
    .map((sc) => {
      const plan = scheduleGreedy(sc);
      return `<tr>
  <td><strong>${escapeXml(sc.title)}</strong></td>
  <td>${sc.exams.length}</td>
  <td>${sc.horizonDays}d</td>
  <td>${formatDuration(plan.diagnostics.totalMinutes)}</td>
  <td>${plan.diagnostics.dailyLoadCv.toFixed(3)}</td>
  <td>${(plan.readiness.overallWeightedRecall * 100).toFixed(1)}%</td>
</tr>`;
    })
    .join("\n");

  return `<section class="sf-comparison">
  <h2>Scenario Comparison</h2>
  <table>
    <thead><tr><th>Scenario</th><th>Exams</th><th>Horizon</th><th>Total Study</th><th>Load CV</th><th>Weighted Recall</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</section>`;
}

/**
 * Render a compact HTML workload forecast table for an SRS deck.
 */
export function renderForecastTableHtml(points: readonly SrsForecastPoint[]): string {
  const rows = points
    .map(
      (p) =>
        `<tr><td>D+${p.dayOffset}</td><td>${p.dueNew}</td><td>${p.dueLearning}</td><td>${p.dueReview}</td><td><strong>${p.totalDue}</strong></td><td>${p.estimatedMinutes.toFixed(1)}m</td><td>${(p.projectedRetention * 100).toFixed(1)}%</td></tr>`,
    )
    .join("\n");
  return `<table class="sf-forecast-table">
  <thead><tr><th>Day</th><th>New</th><th>Learn</th><th>Review</th><th>Total</th><th>Est. Time</th><th>Retention</th></tr></thead>
  <tbody>${rows}</tbody>
</table>`;
}
