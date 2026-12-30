/**
 * Exam deadline and topic study-window Gantt timeline SVG renderer.
 */

import type { ExamSpec, ScheduledBlock, ThemeId } from "../core/types.js";
import {
  svgCircle,
  svgDocument,
  svgLine,
  svgRect,
  svgText,
  truncateLabel,
} from "./svg_primitives.js";
import { assignExamColors, getTheme } from "./theme.js";

/**
 * Render topic spans from first study session to exam deadline day as a Gantt SVG.
 */
export function renderGanttSvg(
  exams: readonly ExamSpec[],
  blocks: readonly ScheduledBlock[],
  options?: { readonly width?: number; readonly theme?: ThemeId; readonly title?: string },
): string {
  const theme = getTheme(options?.theme ?? "light");
  const width = options?.width ?? 900;
  const rowH = 26;
  const padLeft = 200;
  const padRight = 32;
  const padTop = 52;
  const padBottom = 38;

  const allTopics = exams.flatMap((e) => e.topics);
  const height = Math.max(200, padTop + padBottom + allTopics.length * rowH);
  const maxDay = Math.max(7, ...exams.map((e) => e.day), ...blocks.map((b) => b.dayIndex));

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const xFor = (d: number): number => padLeft + (d / maxDay) * plotW;

  const colorMap = assignExamColors(
    exams.map((e) => e.id),
    theme,
    Object.fromEntries(exams.map((e) => [e.id, e.color])),
  );

  const byTopic = new Map<string, ScheduledBlock[]>();
  for (const b of blocks) {
    const arr = byTopic.get(b.topicId);
    if (arr) arr.push(b);
    else byTopic.set(b.topicId, [b]);
  }

  const title = options?.title ?? "Topic Coverage & Exam Deadlines Timeline";
  const parts: string[] = [];

  parts.push(
    svgText(20, 26, title, {
      fill: theme.text,
      "font-size": 15,
      "font-weight": 700,
      "font-family": "system-ui, sans-serif",
    }),
  );

  const stride = Math.max(1, Math.ceil(maxDay / 14));
  for (let d = 0; d <= maxDay; d += stride) {
    const x = xFor(d);
    parts.push(svgLine(x, padTop, x, padTop + plotH, { stroke: theme.gridLine, "stroke-width": 1 }));
    parts.push(
      svgText(x, padTop - 8, `D${d}`, {
        fill: theme.textMuted,
        "font-size": 10,
        "text-anchor": "middle",
        "font-family": "ui-monospace, monospace",
      }),
    );
  }

  for (let i = 0; i < allTopics.length; i += 1) {
    const topic = allTopics[i]!;
    const y = padTop + i * rowH;
    const midY = y + rowH / 2;
    const color = colorMap.get(topic.examId) ?? theme.accent;
    const tBlocks = byTopic.get(topic.id) ?? [];

    if (i % 2 === 1) {
      parts.push(svgRect(0, y, width, rowH, { fill: theme.surfaceAlt, "fill-opacity": 0.5 }));
    }

    parts.push(
      svgText(16, midY + 4, truncateLabel(topic.name, 26), {
        fill: theme.text,
        "font-size": 11,
        "font-family": "system-ui, sans-serif",
      }),
    );

    // Deadline marker
    const dlX = xFor(topic.deadlineDay);
    parts.push(
      svgLine(dlX, y + 3, dlX, y + rowH - 3, {
        stroke: theme.error,
        "stroke-width": 2,
      }),
    );

    if (tBlocks.length > 0) {
      const days = tBlocks.map((b) => b.dayIndex);
      const minD = Math.min(...days);
      const maxD = Math.max(...days);
      const barX = xFor(minD);
      const barW = Math.max(8, xFor(maxD) - barX);

      parts.push(
        svgRect(barX, midY - 4, barW, 8, {
          fill: color,
          "fill-opacity": 0.35,
          rx: 4,
        }),
      );

      for (const b of tBlocks) {
        parts.push(
          svgCircle(
            xFor(b.dayIndex),
            midY,
            4.5,
            { fill: color, stroke: theme.surface, "stroke-width": 1.2 },
            `${topic.name} on day ${b.dayIndex}`,
          ),
        );
      }
    }
  }

  parts.push(
    svgLine(padLeft, padTop, padLeft, padTop + plotH, { stroke: theme.border, "stroke-width": 1.2 }),
  );

  return svgDocument(width, height, title, parts.join("\n"), theme.background);
}
