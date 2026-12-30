/**
 * Multi-topic forgetting curve and exam-day readiness SVG chart renderer.
 */

import type { CurveModelId, ExamSpec, ScheduledBlock, ThemeId } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { defaultCurveParams, evaluateRetention } from "../forgetting/curves.js";
import { projectPlanReadiness } from "../forgetting/recall.js";
import { simulateTopicStability } from "../forgetting/stability.js";
import {
  svgCircle,
  svgDocument,
  svgLine,
  svgPolyline,
  svgRect,
  svgText,
  truncateLabel,
} from "./svg_primitives.js";
import { assignExamColors, getTheme } from "./theme.js";

export interface RetentionSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly model?: CurveModelId;
  readonly theme?: ThemeId;
  readonly title?: string;
}

/**
 * Render projected recall trajectories across exams up to each exam day.
 */
export function renderRetentionSvg(
  exams: readonly ExamSpec[],
  blocks: readonly ScheduledBlock[],
  options?: RetentionSvgOptions,
): string {
  const theme = getTheme(options?.theme ?? "light");
  const model = options?.model ?? "exponential";
  const width = options?.width ?? 900;
  const height = options?.height ?? 340;
  const padLeft = 52;
  const padRight = 28;
  const padTop = 52;
  const padBottom = 48;

  const maxDay = Math.max(
    7,
    ...exams.map((e) => e.day),
    ...blocks.map((b) => b.dayIndex),
  );
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const xFor = (d: number): number => padLeft + (d / maxDay) * plotW;
  const yFor = (r: number): number => padTop + plotH - r * plotH;

  const readiness = projectPlanReadiness(exams, blocks, model);
  const colorMap = assignExamColors(
    exams.map((e) => e.id),
    theme,
    Object.fromEntries(exams.map((e) => [e.id, e.color])),
  );

  const byTopic = new Map<string, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byTopic.get(blk.topicId);
    if (arr) arr.push(blk);
    else byTopic.set(blk.topicId, [blk]);
  }

  const title = options?.title ?? `Predicted Exam Readiness (${model})`;
  const parts: string[] = [];

  parts.push(
    svgText(padLeft, 26, title, {
      fill: theme.text,
      "font-size": 15,
      "font-weight": 700,
      "font-family": "system-ui, sans-serif",
    }),
  );
  parts.push(
    svgText(
      width - padRight,
      26,
      `Overall weighted recall: ${(readiness.overallWeightedRecall * 100).toFixed(1)}%`,
      {
        fill: theme.textMuted,
        "font-size": 11.5,
        "font-weight": 600,
        "text-anchor": "end",
        "font-family": "ui-monospace, monospace",
      },
    ),
  );

  // Y grid ticks
  for (const pct of [0, 0.25, 0.5, 0.75, 1.0]) {
    const y = yFor(pct);
    parts.push(svgLine(padLeft, y, width - padRight, y, { stroke: theme.gridLine, "stroke-width": 1 }));
    parts.push(
      svgText(padLeft - 8, y + 4, `${Math.round(pct * 100)}%`, {
        fill: theme.textMuted,
        "font-size": 10,
        "text-anchor": "end",
        "font-family": "ui-monospace, monospace",
      }),
    );
  }

  // Exam curves (weighted average recall per day across each exam's topics)
  for (const exam of exams) {
    const color = colorMap.get(exam.id) ?? theme.accent;
    const points: { x: number; y: number }[] = [];
    const weightSum = exam.topics.reduce((acc, t) => acc + t.weight, 0) || 1;

    for (let d = 0; d <= exam.day; d += 0.5) {
      let weightedRecall = 0;
      for (const topic of exam.topics) {
        const upTo = (byTopic.get(topic.id) ?? [])
          .filter((b) => b.dayIndex <= d)
          .sort((a, b) => a.dayIndex - b.dayIndex);
        if (upTo.length === 0) {
          weightedRecall += 0;
          continue;
        }
        const { finalStability } = simulateTopicStability(
          upTo.map((b) => b.dayIndex),
          upTo.map((b) => blockDurationMinutes(b)),
          topic.difficulty,
          topic.initialStabilityDays,
        );
        const last = upTo[upTo.length - 1]!.dayIndex;
        const base = defaultCurveParams(model, topic.difficulty);
        const r = evaluateRetention(Math.max(0, d - last), { ...base, stabilityDays: finalStability });
        weightedRecall += (topic.weight / weightSum) * r;
      }
      points.push({ x: xFor(d), y: yFor(weightedRecall) });
    }

    parts.push(
      svgPolyline(points, {
        fill: "none",
        stroke: color,
        "stroke-width": 2.3,
        "stroke-linejoin": "round",
      }),
    );

    const endPt = points[points.length - 1];
    if (endPt) {
      const proj = readiness.exams.find((e) => e.examId === exam.id);
      const pct = proj ? `${(proj.weightedRecall * 100).toFixed(0)}%` : "";
      parts.push(
        svgCircle(
          endPt.x,
          endPt.y,
          4.5,
          { fill: color, stroke: theme.surface, "stroke-width": 1.5 },
          `${exam.name} day ${exam.day}: ${pct}`,
        ),
      );
      parts.push(
        svgText(endPt.x, Math.max(padTop + 12, endPt.y - 8), `${pct}`, {
          fill: color,
          "font-size": 10,
          "font-weight": 700,
          "text-anchor": "middle",
          "font-family": "ui-monospace, monospace",
        }),
      );
    }

    // Exam deadline vertical dashed marker
    const exX = xFor(exam.day);
    parts.push(
      svgLine(exX, padTop, exX, padTop + plotH, {
        stroke: color,
        "stroke-width": 1,
        "stroke-dasharray": "3,3",
        opacity: 0.65,
      }),
    );
  }

  // X axis labels
  const stride = Math.max(1, Math.ceil(maxDay / 14));
  for (let d = 0; d <= maxDay; d += stride) {
    parts.push(
      svgText(xFor(d), padTop + plotH + 16, `D${d}`, {
        fill: theme.textMuted,
        "font-size": 10,
        "text-anchor": "middle",
        "font-family": "ui-monospace, monospace",
      }),
    );
  }

  parts.push(svgLine(padLeft, padTop, padLeft, padTop + plotH, { stroke: theme.border, "stroke-width": 1.2 }));
  parts.push(
    svgLine(padLeft, padTop + plotH, width - padRight, padTop + plotH, {
      stroke: theme.border,
      "stroke-width": 1.2,
    }),
  );

  // Legend
  let lx = padLeft;
  for (const exam of exams) {
    if (lx > width - 160) break;
    const color = colorMap.get(exam.id) ?? theme.accent;
    parts.push(svgRect(lx, height - 18, 12, 4, { fill: color, rx: 2 }));
    parts.push(
      svgText(lx + 16, height - 12, truncateLabel(exam.name, 22), {
        fill: theme.text,
        "font-size": 10.5,
        "font-family": "system-ui, sans-serif",
      }),
    );
    lx += 175;
  }

  return svgDocument(width, height, title, parts.join("\n"), theme.background);
}
