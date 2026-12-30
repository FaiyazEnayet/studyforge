/**
 * Multi-day / weekly calendar grid SVG renderer.
 */

import { addDays, formatMinutesAsClock, formatShortDate, parseIsoDate } from "../core/clock.js";
import type { BusyWindow, ScheduledBlock, ThemeId } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { diagnoseSchedule, flaggedBlockIds } from "../diagnostics/diagnostics.js";
import {
  svgDocument,
  svgLine,
  svgRect,
  svgText,
  truncateLabel,
} from "./svg_primitives.js";
import { assignExamColors, getTheme } from "./theme.js";

export interface CalendarSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly dayStart?: number;
  readonly dayEnd?: number;
  readonly day0?: string;
  readonly restDays?: readonly number[];
  readonly busyWindows?: readonly BusyWindow[];
  readonly examColorOverrides?: Readonly<Record<string, string | undefined>>;
  readonly theme?: ThemeId;
  readonly title?: string;
}

/**
 * Render scheduled blocks as a clean multi-day timetable SVG with conflict highlights.
 */
export function renderCalendarSvg(
  blocks: readonly ScheduledBlock[],
  options?: CalendarSvgOptions,
): string {
  const theme = getTheme(options?.theme ?? "light");
  const width = options?.width ?? 980;
  const height = options?.height ?? 560;
  const padLeft = 58;
  const padRight = 20;
  const padTop = 58;
  const padBottom = 36;

  const restSet = new Set(options?.restDays ?? []);
  const maxBlockDay = blocks.reduce((m, b) => Math.max(m, b.dayIndex), 0);
  const maxRestDay = options?.restDays?.length ? Math.max(...options.restDays) : 0;
  const dayStart = Math.max(0, options?.dayStart ?? 0);
  const dayEnd = Math.max(dayStart, options?.dayEnd ?? Math.max(6, Math.max(maxBlockDay, maxRestDay)));
  const dayCount = dayEnd - dayStart + 1;

  const visibleBlocks = blocks.filter((b) => b.dayIndex >= dayStart && b.dayIndex <= dayEnd);
  const report = diagnoseSchedule(visibleBlocks);
  const flagged = flaggedBlockIds(report);

  let minHour = 8;
  let maxHour = 20;
  for (const blk of visibleBlocks) {
    minHour = Math.min(minHour, Math.floor(blk.startMinute / 60));
    maxHour = Math.max(maxHour, Math.ceil(blk.endMinute / 60));
  }
  for (const win of options?.busyWindows ?? []) {
    if (win.dayIndex >= dayStart && win.dayIndex <= dayEnd) {
      minHour = Math.min(minHour, Math.floor(win.startMinute / 60));
      maxHour = Math.max(maxHour, Math.ceil(win.endMinute / 60));
    }
  }
  minHour = Math.max(0, minHour);
  maxHour = Math.min(24, Math.max(minHour + 2, maxHour));

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const colW = plotW / Math.max(1, dayCount);
  const minStart = minHour * 60;
  const minSpan = (maxHour - minHour) * 60;
  const yForMin = (m: number): number => padTop + ((m - minStart) / minSpan) * plotH;

  const examIds = visibleBlocks.map((b) => b.examId ?? "general");
  const colorMap = assignExamColors(examIds, theme, options?.examColorOverrides);

  const parts: string[] = [];

  // Title header
  const titleText = options?.title ?? `Study Schedule (Days ${dayStart}-${dayEnd})`;
  parts.push(
    svgText(padLeft, 26, titleText, {
      fill: theme.text,
      "font-size": 16,
      "font-weight": 700,
      "font-family": "system-ui, sans-serif",
    }),
  );
  parts.push(
    svgText(
      width - padRight,
      26,
      `${visibleBlocks.length} blocks | ${report.issues.length} issue(s)`,
      {
        fill: report.isClean ? theme.success : theme.error,
        "font-size": 12,
        "font-weight": 600,
        "text-anchor": "end",
        "font-family": "system-ui, sans-serif",
      },
    ),
  );

  // Day columns + headers
  const day0Date = options?.day0 ? parseIsoDate(options.day0) : null;
  for (let i = 0; i < dayCount; i += 1) {
    const day = dayStart + i;
    const x = padLeft + i * colW;
    const isRest = restSet.has(day);

    parts.push(
      svgRect(x, padTop, colW, plotH, {
        fill: isRest ? theme.restHatch : i % 2 === 0 ? theme.surface : theme.surfaceAlt,
        stroke: theme.gridLine,
        "stroke-width": 1,
      }),
    );

    const headerLabel = day0Date ? formatShortDate(addDays(day0Date, day)) : `Day ${day}`;
    parts.push(
      svgText(x + colW / 2, padTop - 10, truncateLabel(isRest ? `${headerLabel} (Rest)` : headerLabel, 16), {
        fill: isRest ? theme.textMuted : theme.text,
        "font-size": 11,
        "font-weight": 600,
        "text-anchor": "middle",
        "font-family": "system-ui, sans-serif",
      }),
    );
  }

  // Hour horizontal grid lines
  for (let h = minHour; h <= maxHour; h += 1) {
    const y = yForMin(h * 60);
    parts.push(
      svgLine(padLeft, y, width - padRight, y, {
        stroke: theme.gridLine,
        "stroke-width": h % 2 === 0 ? 1 : 0.6,
      }),
    );
    parts.push(
      svgText(padLeft - 8, y + 4, formatMinutesAsClock(h * 60), {
        fill: theme.textMuted,
        "font-size": 10,
        "text-anchor": "end",
        "font-family": "ui-monospace, monospace",
      }),
    );
  }

  // Busy windows
  for (const win of options?.busyWindows ?? []) {
    if (win.dayIndex < dayStart || win.dayIndex > dayEnd) continue;
    const x = padLeft + (win.dayIndex - dayStart) * colW + 3;
    const y = yForMin(win.startMinute);
    const h = Math.max(8, yForMin(win.endMinute) - y);
    parts.push(
      svgRect(
        x,
        y,
        colW - 6,
        h,
        {
          fill: theme.border,
          "fill-opacity": 0.45,
          rx: 4,
          stroke: theme.textMuted,
          "stroke-dasharray": "4,2",
          "stroke-width": 1,
        },
        `Busy: ${win.label} (${formatMinutesAsClock(win.startMinute)}-${formatMinutesAsClock(win.endMinute)})`,
      ),
    );
  }

  // Study blocks
  const maxChars = Math.max(6, Math.floor((colW - 14) / 6.2));
  for (const blk of visibleBlocks) {
    const x = padLeft + (blk.dayIndex - dayStart) * colW + 4;
    const y = yForMin(blk.startMinute);
    const h = Math.max(14, yForMin(blk.endMinute) - y);
    const color = colorMap.get(blk.examId ?? "general") ?? theme.accent;
    const isFlagged = flagged.has(blk.blockId);
    const dur = blockDurationMinutes(blk);
    const label = blk.label ?? blk.topicId;

    parts.push(
      svgRect(
        x,
        y,
        colW - 8,
        h,
        {
          fill: color,
          "fill-opacity": blk.completed ? 0.55 : 0.92,
          rx: 5,
          stroke: isFlagged ? theme.error : theme.surface,
          "stroke-width": isFlagged ? 2.2 : 1,
        },
        `${label} (${dur}m) ${formatMinutesAsClock(blk.startMinute)}-${formatMinutesAsClock(blk.endMinute)}`,
      ),
    );

    if (h >= 18) {
      parts.push(
        svgText(x + 6, y + 13, truncateLabel(label, maxChars), {
          fill: "#ffffff",
          "font-size": 10.5,
          "font-weight": 600,
          "font-family": "system-ui, sans-serif",
        }),
      );
    }
    if (h >= 30) {
      parts.push(
        svgText(
          x + 6,
          y + 25,
          `${formatMinutesAsClock(blk.startMinute)} (${dur}m)`,
          {
            fill: "rgba(255,255,255,0.88)",
            "font-size": 9,
            "font-family": "ui-monospace, monospace",
          },
        ),
      );
    }
  }

  // Border frame
  parts.push(
    svgRect(padLeft, padTop, plotW, plotH, {
      fill: "none",
      stroke: theme.border,
      "stroke-width": 1.2,
    }),
  );

  // Legend footer
  let legendX = padLeft;
  for (const [examId, color] of colorMap.entries()) {
    if (legendX > width - 160) break;
    parts.push(svgRect(legendX, height - 18, 10, 10, { fill: color, rx: 2 }));
    parts.push(
      svgText(legendX + 14, height - 9, truncateLabel(examId, 18), {
        fill: theme.textMuted,
        "font-size": 10,
        "font-family": "system-ui, sans-serif",
      }),
    );
    legendX += 118;
  }

  return svgDocument(width, height, titleText, parts.join("\n"), theme.background);
}
