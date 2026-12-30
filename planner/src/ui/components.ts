/**
 * Pure HTML component template builders for the interactive browser planner.
 *
 * Works identically in Node.js SSR / tests and inside browser DOM roots.
 */

import { formatDuration, formatMinutesAsClock } from "../core/clock.js";
import type { PlannerUiState, ScheduledBlock, StudyScenario } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { explainDiagnosticsReport } from "../diagnostics/explain.js";
import { renderCalendarSvg } from "../render/calendar_svg.js";
import { renderGanttSvg } from "../render/gantt_svg.js";
import { renderLoadBalanceSvg } from "../render/load_balance_svg.js";
import { renderRetentionSvg } from "../render/retention_svg.js";
import { escapeXml } from "../render/svg_primitives.js";
import { applyBlockFilters } from "./filters.js";

/**
 * Render the top toolbar with undo/redo, auto-plan, theme, and `.ics` export buttons.
 */
export function renderToolbarHtml(
  state: PlannerUiState,
  canUndo: boolean,
  canRedo: boolean,
): string {
  const tabs: readonly { id: PlannerUiState["activeTab"]; label: string }[] = [
    { id: "calendar", label: "Calendar" },
    { id: "balance", label: "Load Balance" },
    { id: "retention", label: "Retention" },
    { id: "timeline", label: "Timeline" },
    { id: "diagnostics", label: "Diagnostics" },
  ];

  const tabHtml = tabs
    .map(
      (t) =>
        `<button type="button" class="sf-tab${state.activeTab === t.id ? " active" : ""}" data-action="tab" data-tab="${t.id}">${escapeXml(t.label)}</button>`,
    )
    .join("");

  return `<header class="sf-toolbar">
  <div class="sf-brand">StudyForge Planner</div>
  <nav class="sf-tabs" role="tablist">${tabHtml}</nav>
  <div class="sf-actions">
    <button type="button" data-action="undo"${canUndo ? "" : " disabled"}>Undo</button>
    <button type="button" data-action="redo"${canRedo ? "" : " disabled"}>Redo</button>
    <button type="button" data-action="autoplan">Auto-Plan</button>
    <button type="button" data-action="export-ics">Export .ics</button>
    <select data-action="theme" aria-label="Theme">
      <option value="light"${state.theme === "light" ? " selected" : ""}>Light</option>
      <option value="dark"${state.theme === "dark" ? " selected" : ""}>Dark</option>
      <option value="paper"${state.theme === "paper" ? " selected" : ""}>Paper</option>
      <option value="high_contrast"${state.theme === "high_contrast" ? " selected" : ""}>High Contrast</option>
    </select>
  </div>
</header>`;
}

/**
 * Render the diagnostic status banner summarizing errors, warnings, and load CV.
 */
export function renderDiagnosticBannerHtml(state: PlannerUiState): string {
  const report = diagnoseSchedule(state.blocks, {
    maxConsecutiveMinutes: state.maxConsecutiveMinutes,
    minBreakMinutes: state.minBreakMinutes,
    minDeadlineBufferDays: state.minDeadlineBufferDays,
  });
  const explained = explainDiagnosticsReport(report);
  const statusClass = report.isClean ? "ok" : report.issues.some((i) => i.severity === "error") ? "error" : "warning";

  return `<div class="sf-banner sf-banner-${statusClass}" role="status">
  <strong>Grade ${explained.healthGrade}</strong>
  <span>${escapeXml(explained.summary)}</span>
</div>`;
}

/**
 * Render the selected block inspector drawer HTML.
 */
export function renderInspectorHtml(block: ScheduledBlock | null): string {
  if (!block) {
    return `<aside class="sf-inspector"><p class="sf-muted">Select a session block to edit time, duration, completion, or lock state.</p></aside>`;
  }
  const dur = blockDurationMinutes(block);
  return `<aside class="sf-inspector" data-block-id="${escapeXml(block.blockId)}">
  <h3>${escapeXml(block.label ?? block.topicId)}</h3>
  <div class="sf-meta">Day ${block.dayIndex} | ${formatMinutesAsClock(block.startMinute)}-${formatMinutesAsClock(block.endMinute)} (${formatDuration(dur)})</div>
  <div class="sf-inspector-actions">
    <button type="button" data-action="toggle-complete" data-block-id="${escapeXml(block.blockId)}">${block.completed ? "Mark Incomplete" : "Mark Complete"}</button>
    <button type="button" data-action="toggle-lock" data-block-id="${escapeXml(block.blockId)}">${block.locked ? "Unlock" : "Lock"}</button>
    <button type="button" data-action="delete-block" data-block-id="${escapeXml(block.blockId)}">Delete</button>
  </div>
</aside>`;
}

/**
 * Render the active workspace tab content HTML.
 */
export function renderPlannerViewHtml(
  state: PlannerUiState,
  scenario: StudyScenario,
  canUndo = false,
  canRedo = false,
): string {
  const visible = applyBlockFilters(state.blocks, state.filters);
  const selected = state.selectedBlockId
    ? state.blocks.find((b) => b.blockId === state.selectedBlockId) ?? null
    : null;

  let mainContent = "";
  switch (state.activeTab) {
    case "calendar":
      mainContent = renderCalendarSvg(visible, {
        day0: state.day0,
        dayStart: 0,
        dayEnd: Math.min(scenario.horizonDays - 1, 6),
        restDays: state.restDays,
        busyWindows: state.busyWindows,
        theme: state.theme,
      });
      break;
    case "balance":
      mainContent = renderLoadBalanceSvg(visible, {
        dailyBudgetMinutes: state.dailyBudgetMinutes,
        horizonDays: scenario.horizonDays,
        restDays: state.restDays,
        theme: state.theme,
      });
      break;
    case "retention":
      mainContent = renderRetentionSvg(scenario.exams, visible, {
        theme: state.theme,
      });
      break;
    case "timeline":
      mainContent = renderGanttSvg(scenario.exams, visible, {
        theme: state.theme,
      });
      break;
    case "diagnostics": {
      const report = diagnoseSchedule(visible, {
        maxConsecutiveMinutes: state.maxConsecutiveMinutes,
        minBreakMinutes: state.minBreakMinutes,
        minDeadlineBufferDays: state.minDeadlineBufferDays,
      });
      const explained = explainDiagnosticsReport(report);
      const items =
        explained.explained.length === 0
          ? `<p class="sf-muted">Schedule is clean. Zero issues found.</p>`
          : explained.explained
              .map(
                (ex) =>
                  `<div class="sf-issue sf-issue-${ex.issue.severity}"><strong>${escapeXml(ex.headline)}</strong><p>${escapeXml(ex.remediation)}</p></div>`,
              )
              .join("");
      mainContent = `<div class="sf-diagnostics-list">${items}</div>`;
      break;
    }
  }

  return `<div class="sf-shell" data-theme="${escapeXml(state.theme)}">
  ${renderToolbarHtml(state, canUndo, canRedo)}
  ${renderDiagnosticBannerHtml(state)}
  <div class="sf-layout">
    <main class="sf-main">${mainContent}</main>
    ${renderInspectorHtml(selected)}
  </div>
</div>`;
}
