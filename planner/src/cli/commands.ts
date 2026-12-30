/**
 * Pure CLI command handlers returning structured `{ exitCode, output, error }`.
 *
 * Separating command logic from filesystem I/O makes every CLI subcommand
 * directly testable in memory.
 */

import type { ScheduledBlock, StudyScenario, ThemeId } from "../core/types.js";
import { diffSchedules, formatScheduleDiff } from "../diagnostics/diff.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { estimateScenarioEffort } from "../focus/estimator.js";
import { blocksToCalendarSessions, buildICalendar } from "../icalendar/export.js";
import { parseICalendar } from "../icalendar/import.js";
import { validateICalendarText } from "../icalendar/validator.js";
import { getPresetScenario, listPresetSummaries } from "../presets/index.js";
import { parseExamsYaml } from "../presets/yaml_subset.js";
import { renderCalendarSvg } from "../render/calendar_svg.js";
import { renderGanttSvg } from "../render/gantt_svg.js";
import { renderHtmlReport } from "../render/html_report.js";
import { renderLoadBalanceSvg } from "../render/load_balance_svg.js";
import { renderRetentionSvg } from "../render/retention_svg.js";
import { scheduleGreedy } from "../scheduler/greedy.js";
import { optimizeLocalSearch } from "../scheduler/localsearch.js";
import {
  formatHelpText,
  getBoolFlag,
  getIntFlag,
  getStringFlag,
  type ParsedCliArgs,
} from "./args.js";
import {
  formatBlocksCsv,
  formatBlocksTable,
  formatDiagnosticsText,
  formatTable,
} from "./format.js";

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CliContext {
  readonly readFile: (path: string) => string;
}

function resolveScenario(args: ParsedCliArgs, ctx: CliContext): StudyScenario {
  const yamlPath = getStringFlag(args.flags, "yaml");
  if (yamlPath) {
    return parseExamsYaml(ctx.readFile(yamlPath));
  }
  const presetId = getStringFlag(args.flags, "preset", "studyforge-default") ?? "studyforge-default";
  const preset = getPresetScenario(presetId);
  if (!preset) {
    throw new Error(`Unknown preset: ${presetId}`);
  }
  const budgetOverride = getStringFlag(args.flags, "budget");
  const horizonOverride = getStringFlag(args.flags, "days");
  return {
    ...preset,
    dailyBudgetMinutes: budgetOverride ? Number.parseInt(budgetOverride, 10) : preset.dailyBudgetMinutes,
    horizonDays: horizonOverride ? Number.parseInt(horizonOverride, 10) : preset.horizonDays,
  };
}

/**
 * Dispatch a parsed CLI invocation and return output + exit code.
 */
export function runCliCommand(args: ParsedCliArgs, ctx: CliContext): CliResult {
  try {
    switch (args.command) {
      case "help":
      case "--help":
      case "-h":
        return { exitCode: 0, stdout: `${formatHelpText()}\n`, stderr: "" };

      case "preset": {
        const sub = args.positionals[0] ?? "list";
        if (sub === "list") {
          const summaries = listPresetSummaries();
          const format = getStringFlag(args.flags, "format", "table");
          if (format === "json") {
            return { exitCode: 0, stdout: `${JSON.stringify(summaries, null, 2)}\n`, stderr: "" };
          }
          const rows = summaries.map((s) => [
            s.id,
            String(s.examCount),
            `${s.horizonDays}d`,
            `${s.dailyBudgetMinutes}m/day`,
            s.title,
          ]);
          return {
            exitCode: 0,
            stdout: `${formatTable(["ID", "Exams", "Horizon", "Budget", "Title"], rows)}\n`,
            stderr: "",
          };
        }
        const preset = getPresetScenario(sub);
        if (!preset) {
          return { exitCode: 1, stdout: "", stderr: `Unknown preset: ${sub}\n` };
        }
        return { exitCode: 0, stdout: `${JSON.stringify(preset, null, 2)}\n`, stderr: "" };
      }

      case "plan": {
        const scenario = resolveScenario(args, ctx);
        const optimize = getBoolFlag(args.flags, "optimize");
        const iterations = getIntFlag(args.flags, "iterations", 120);
        const base = scheduleGreedy(scenario);
        const plan = optimize
          ? optimizeLocalSearch(scenario, base.blocks, { localSearchIterations: iterations })
          : base;

        const format = getStringFlag(args.flags, "format", "table");
        if (format === "json") {
          return { exitCode: 0, stdout: `${JSON.stringify(plan, null, 2)}\n`, stderr: "" };
        }
        if (format === "csv") {
          return { exitCode: 0, stdout: formatBlocksCsv(plan.blocks), stderr: "" };
        }
        return {
          exitCode: 0,
          stdout: `${formatBlocksTable(plan.blocks)}\n\n${formatDiagnosticsText(plan.diagnostics)}\n`,
          stderr: "",
        };
      }

      case "diagnose": {
        const inPath = getStringFlag(args.flags, "in");
        if (!inPath) {
          return { exitCode: 2, stdout: "", stderr: "Missing required --in <schedule.json>\n" };
        }
        const parsed = JSON.parse(ctx.readFile(inPath)) as { blocks?: ScheduledBlock[] } | ScheduledBlock[];
        const blocks = Array.isArray(parsed) ? parsed : (parsed.blocks ?? []);
        const report = diagnoseSchedule(blocks, {
          maxConsecutiveMinutes: getIntFlag(args.flags, "max-consecutive", 120),
          minBreakMinutes: getIntFlag(args.flags, "min-break", 10),
          minDeadlineBufferDays: getIntFlag(args.flags, "min-buffer", 1),
        });
        const format = getStringFlag(args.flags, "format", "table");
        const exitCode = report.issues.some((i) => i.severity === "error") ? 1 : 0;
        return {
          exitCode,
          stdout:
            format === "json"
              ? `${JSON.stringify(report, null, 2)}\n`
              : `${formatDiagnosticsText(report)}\n`,
          stderr: "",
        };
      }

      case "export-ics": {
        const scenario = resolveScenario(args, ctx);
        const plan = scheduleGreedy(scenario);
        const day0 = getStringFlag(args.flags, "day0", "2026-10-01") ?? "2026-10-01";
        const startTime = getStringFlag(args.flags, "start-time", "09:00") ?? "09:00";
        const breakMinutes = getIntFlag(args.flags, "break-minutes", scenario.breakMinutes);
        const dtstamp = getStringFlag(args.flags, "dtstamp");
        const sessions = blocksToCalendarSessions(plan.blocks);
        const ics = buildICalendar(sessions, {
          day0,
          startTime,
          breakMinutes,
          dtstamp,
          calendarName: scenario.title,
        });
        return { exitCode: 0, stdout: ics, stderr: "" };
      }

      case "import-ics": {
        const inPath = getStringFlag(args.flags, "in");
        if (!inPath) {
          return { exitCode: 2, stdout: "", stderr: "Missing required --in <file.ics>\n" };
        }
        const text = ctx.readFile(inPath);
        const parsed = parseICalendar(text);
        const validation = validateICalendarText(text);
        return {
          exitCode: validation.valid ? 0 : 1,
          stdout: `${JSON.stringify({ validation, calendar: parsed }, null, 2)}\n`,
          stderr: "",
        };
      }

      case "render-html": {
        const scenario = resolveScenario(args, ctx);
        const plan = scheduleGreedy(scenario);
        const theme = (getStringFlag(args.flags, "theme", "light") ?? "light") as ThemeId;
        const day0 = getStringFlag(args.flags, "day0", "2026-10-01");
        const html = renderHtmlReport(scenario, plan.blocks, { theme, day0 });
        return { exitCode: 0, stdout: `${html}\n`, stderr: "" };
      }

      case "render-svg": {
        const scenario = resolveScenario(args, ctx);
        const plan = scheduleGreedy(scenario);
        const theme = (getStringFlag(args.flags, "theme", "light") ?? "light") as ThemeId;
        const view = getStringFlag(args.flags, "view", "calendar") ?? "calendar";
        let svg: string;
        if (view === "balance") {
          svg = renderLoadBalanceSvg(plan.blocks, {
            dailyBudgetMinutes: scenario.dailyBudgetMinutes,
            horizonDays: scenario.horizonDays,
            restDays: scenario.restDays,
            theme,
          });
        } else if (view === "retention") {
          svg = renderRetentionSvg(scenario.exams, plan.blocks, { theme });
        } else if (view === "gantt") {
          svg = renderGanttSvg(scenario.exams, plan.blocks, { theme });
        } else {
          svg = renderCalendarSvg(plan.blocks, {
            day0: getStringFlag(args.flags, "day0", "2026-10-01"),
            restDays: scenario.restDays,
            busyWindows: scenario.busyWindows,
            theme,
          });
        }
        return { exitCode: 0, stdout: `${svg}\n`, stderr: "" };
      }

      case "diff": {
        const basePath = args.positionals[0] ?? getStringFlag(args.flags, "base");
        const candPath = args.positionals[1] ?? getStringFlag(args.flags, "candidate");
        if (!basePath || !candPath) {
          return { exitCode: 2, stdout: "", stderr: "Usage: diff <base.json> <candidate.json>\n" };
        }
        const readBlocks = (p: string): ScheduledBlock[] => {
          const data = JSON.parse(ctx.readFile(p)) as { blocks?: ScheduledBlock[] } | ScheduledBlock[];
          return Array.isArray(data) ? data : (data.blocks ?? []);
        };
        const diff = diffSchedules(readBlocks(basePath), readBlocks(candPath));
        const format = getStringFlag(args.flags, "format", "table");
        return {
          exitCode: 0,
          stdout:
            format === "json"
              ? `${JSON.stringify(diff, null, 2)}\n`
              : `${formatScheduleDiff(diff)}\n`,
          stderr: "",
        };
      }

      case "estimate": {
        const scenario = resolveScenario(args, ctx);
        const protocol = getStringFlag(args.flags, "protocol", "pomodoro") ?? "pomodoro";
        const summary = estimateScenarioEffort(scenario, protocol);
        return { exitCode: 0, stdout: `${JSON.stringify(summary, null, 2)}\n`, stderr: "" };
      }

      default:
        return {
          exitCode: 2,
          stdout: "",
          stderr: `Unknown command: ${args.command}. Run with "help" for usage.\n`,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { exitCode: 1, stdout: "", stderr: `Error: ${message}\n` };
  }
}
