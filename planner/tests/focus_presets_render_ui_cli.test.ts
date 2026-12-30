import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseCliArgs } from "../src/cli/args.js";
import { runCliCommand } from "../src/cli/commands.js";
import { evaluateEnergyAlignment } from "../src/focus/energy.js";
import { estimateScenarioEffort } from "../src/focus/estimator.js";
import { checkWeeklyRampRate, generatePacingCurve } from "../src/focus/pacing.js";
import { packFocusSessions, protocolEfficiency } from "../src/focus/pomodoro.js";
import { PRESET_SCENARIOS, getPresetScenario, listPresetSummaries } from "../src/presets/index.js";
import { STUDYFORGE_DEFAULT_SCENARIO } from "../src/presets/studyforge_default.js";
import { parseExamsYaml, serializeExamsYaml } from "../src/presets/yaml_subset.js";
import { renderCalendarSvg } from "../src/render/calendar_svg.js";
import { renderGanttSvg } from "../src/render/gantt_svg.js";
import { renderHtmlReport } from "../src/render/html_report.js";
import { renderLoadBalanceSvg } from "../src/render/load_balance_svg.js";
import { renderRetentionSvg } from "../src/render/retention_svg.js";
import { scheduleGreedy } from "../src/scheduler/greedy.js";
import {
  addBlock,
  createInitialUiState,
  deleteBlock,
  moveBlock,
  resizeBlock,
  setTheme,
  toggleBlockCompleted,
  toggleBlockLocked,
  toggleRestDay,
} from "../src/ui/actions.js";
import { renderPlannerViewHtml } from "../src/ui/components.js";
import { keyboardNudge, pointerToTimelineSlot, previewBlockDrop } from "../src/ui/drag_drop.js";
import { applyBlockFilters } from "../src/ui/filters.js";
import { PlannerStore } from "../src/ui/store.js";

test("Pomodoro packer, estimator, energy alignment, and pacing curves", () => {
  const packed = packFocusSessions(0, 540, 100, "pomodoro");
  assert.equal(packed.totalWorkMinutes, 100);
  assert.equal(packed.totalBreakMinutes, 15);
  assert.ok(protocolEfficiency(100, "extended") > protocolEfficiency(100, "pomodoro"));

  const effort = estimateScenarioEffort(STUDYFORGE_DEFAULT_SCENARIO, "pomodoro");
  assert.ok(effort.totalStudyMinutes > 0);
  assert.equal(effort.topics.length, 15);

  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const energy = evaluateEnergyAlignment(plan.blocks, "morning_lark");
  assert.ok(energy.meanAlignment >= 0 && energy.meanAlignment <= 1);

  const curve = generatePacingCurve(10, 120, [5], [9]);
  assert.equal(curve.length, 10);
  assert.equal(curve[5]?.phase, "rest");
  assert.equal(curve[9]?.phase, "exam_day");

  const ramp = checkWeeklyRampRate([100, 100, 100, 100, 100, 100, 100, 150, 150, 150, 150, 150, 150, 150]);
  assert.equal(ramp.hasSpike, true);
});

test("presets registry and YAML subset round-trip", () => {
  assert.equal(PRESET_SCENARIOS.length, 4);
  assert.equal(listPresetSummaries().length, 4);
  assert.ok(getPresetScenario("finals-crunch") !== null);
  assert.equal(getPresetScenario("missing"), null);

  const serialized = serializeExamsYaml(STUDYFORGE_DEFAULT_SCENARIO);
  const parsed = parseExamsYaml(serialized);
  assert.equal(parsed.dailyBudgetMinutes, 120);
  assert.equal(parsed.exams.length, 3);
  assert.equal(parsed.exams[0]?.topics.length, 5);
});

test("SVG and HTML renderers produce valid XML without NaN coordinates", () => {
  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const svgs = [
    renderCalendarSvg(plan.blocks, { day0: "2026-10-01", restDays: [6], theme: "light" }),
    renderLoadBalanceSvg(plan.blocks, { dailyBudgetMinutes: 120, restDays: [6], theme: "dark" }),
    renderRetentionSvg(STUDYFORGE_DEFAULT_SCENARIO.exams, plan.blocks, { theme: "paper" }),
    renderGanttSvg(STUDYFORGE_DEFAULT_SCENARIO.exams, plan.blocks, { theme: "high_contrast" }),
  ];
  for (const svg of svgs) {
    assert.ok(svg.startsWith("<svg "));
    assert.ok(svg.endsWith("</svg>"));
    assert.ok(!svg.includes("NaN"));
  }
  const html = renderHtmlReport(STUDYFORGE_DEFAULT_SCENARIO, plan.blocks, { day0: "2026-10-01" });
  assert.ok(html.includes("<!doctype html>"));
  assert.ok(html.includes("Study Load Balance"));
  assert.ok(!html.includes("NaN"));
});

test("UI store undo/redo, reducers, drag-drop snapping, filters, and HTML view", () => {
  const initial = createInitialUiState(STUDYFORGE_DEFAULT_SCENARIO);
  const store = new PlannerStore(initial);
  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });

  store.update((s) =>
    addBlock(s, { blockId: "u1", topicId: "t1", dayIndex: 0, startMinute: 1200, endMinute: 1230 }),
  );
  assert.equal(store.getState().blocks.length, initial.blocks.length + 1);
  assert.equal(store.undo(), true);
  assert.equal(store.getState().blocks.length, initial.blocks.length);
  assert.equal(store.redo(), true);
  assert.equal(store.getState().blocks.length, initial.blocks.length + 1);

  store.update((s) => moveBlock(s, "u1", 1, 1200));
  store.update((s) => resizeBlock(s, "u1", 45));
  store.update((s) => toggleBlockCompleted(s, "u1"));
  store.update((s) => toggleBlockLocked(s, "u1"));
  store.update((s) => toggleRestDay(s, 3));
  store.update((s) => setTheme(s, "dark"));
  store.update((s) => deleteBlock(s, "u1"));
  assert.ok(notifications >= 6);
  unsub();

  const slot = pointerToTimelineSlot(120, 100, {
    plotLeft: 50,
    plotTop: 50,
    plotWidth: 700,
    plotHeight: 400,
    dayStart: 0,
    dayCount: 7,
    minMinute: 480,
    maxMinute: 1200,
    snapMinutes: 15,
  });
  assert.equal(slot.dayIndex, 0);
  assert.equal(slot.startMinute % 15, 0);

  const preview = previewBlockDrop(initial.blocks[0]!, 0, initial.blocks[0]!.startMinute, initial.blocks);
  assert.equal(preview.valid, true);
  assert.equal(keyboardNudge(initial.blocks[0]!, "ArrowRight").dayIndex, initial.blocks[0]!.dayIndex + 1);

  const filtered = applyBlockFilters(initial.blocks, { ...initial.filters, dayEnd: 2, sortBy: "duration" });
  assert.ok(filtered.every((b) => b.dayIndex <= 2));

  const html = renderPlannerViewHtml(store.getState(), STUDYFORGE_DEFAULT_SCENARIO, true, false);
  assert.ok(html.includes("sf-toolbar"));
  assert.ok(html.includes("sf-banner"));
});

test("CLI commands execute cleanly across presets, export, import, render, and diff", () => {
  const ctx = {
    readFile: (p: string) => readFileSync(p, "utf8"),
  };
  assert.equal(runCliCommand(parseCliArgs(["help"]), ctx).exitCode, 0);
  assert.equal(runCliCommand(parseCliArgs(["preset", "list", "--format", "json"]), ctx).exitCode, 0);
  const planRes = runCliCommand(parseCliArgs(["plan", "--preset", "studyforge-default", "--format", "csv"]), ctx);
  assert.equal(planRes.exitCode, 0);
  assert.ok(planRes.stdout.startsWith("block_id,topic_id"));

  const icsRes = runCliCommand(
    parseCliArgs(["export-ics", "--preset", "studyforge-default", "--day0", "2026-10-01", "--dtstamp", "2026-10-01T00:00:00Z"]),
    ctx,
  );
  assert.equal(icsRes.exitCode, 0);
  assert.ok(icsRes.stdout.includes("BEGIN:VCALENDAR"));

  const svgRes = runCliCommand(parseCliArgs(["render-svg", "--view", "balance"]), ctx);
  assert.equal(svgRes.exitCode, 0);
  assert.ok(svgRes.stdout.includes("<svg"));

  const htmlRes = runCliCommand(parseCliArgs(["render-html", "--theme", "paper"]), ctx);
  assert.equal(htmlRes.exitCode, 0);
  assert.ok(htmlRes.stdout.includes("<!doctype html>"));

  const estRes = runCliCommand(parseCliArgs(["estimate", "--preset", "finals-crunch"]), ctx);
  assert.equal(estRes.exitCode, 0);
  assert.ok(estRes.stdout.includes("capacityUtilization"));

  const badRes = runCliCommand(parseCliArgs(["nonexistent"]), ctx);
  assert.equal(badRes.exitCode, 2);
});
