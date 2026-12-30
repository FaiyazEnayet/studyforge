/**
 * Daily workload balance bar-chart SVG renderer.
 */

import type { ScheduledBlock, ThemeId } from "../core/types.js";
import { analyzeLoadBalance } from "../diagnostics/balance.js";
import { svgDocument, svgLine, svgRect, svgText } from "./svg_primitives.js";
import { getTheme } from "./theme.js";

export interface LoadBalanceSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly dailyBudgetMinutes?: number;
  readonly horizonDays?: number;
  readonly restDays?: readonly number[];
  readonly theme?: ThemeId;
  readonly title?: string;
}

/**
 * Render daily study load bars with budget threshold, mean line, and CV badge.
 */
export function renderLoadBalanceSvg(
  blocks: readonly ScheduledBlock[],
  options?: LoadBalanceSvgOptions,
): string {
  const theme = getTheme(options?.theme ?? "light");
  const width = options?.width ?? 900;
  const height = options?.height ?? 340;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 54;
  const padBottom = 42;

  const budget = options?.dailyBudgetMinutes ?? 120;
  const balance = analyzeLoadBalance(blocks, {
    dailyBudgetMinutes: budget,
    horizonDays: options?.horizonDays,
    restDays: options?.restDays,
  });

  const maxY = Math.max(budget * 1.25, balance.maxDailyMinutes * 1.15, 60);
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const barStep = plotW / Math.max(1, balance.dailyEntries.length);
  const barW = Math.max(6, barStep * 0.7);
  const yFor = (val: number): number => padTop + plotH - (val / maxY) * plotH;

  const title = options?.title ?? "Daily Study Load Balance";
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
      `CV ${balance.cvActiveDays.toFixed(3)} | Gini ${balance.gini.toFixed(3)} | Score ${balance.balanceScore}/100`,
      {
        fill: theme.textMuted,
        "font-size": 11.5,
        "font-weight": 600,
        "text-anchor": "end",
        "font-family": "ui-monospace, monospace",
      },
    ),
  );

  // Horizontal ticks
  const steps = 4;
  for (let i = 0; i <= steps; i += 1) {
    const val = Math.round((maxY * i) / steps);
    const y = yFor(val);
    parts.push(svgLine(padLeft, y, width - padRight, y, { stroke: theme.gridLine, "stroke-width": 1 }));
    parts.push(
      svgText(padLeft - 8, y + 4, `${val}m`, {
        fill: theme.textMuted,
        "font-size": 10,
        "text-anchor": "end",
        "font-family": "ui-monospace, monospace",
      }),
    );
  }

  // Bars
  const labelStride = Math.max(1, Math.ceil(balance.dailyEntries.length / 18));
  for (let i = 0; i < balance.dailyEntries.length; i += 1) {
    const entry = balance.dailyEntries[i]!;
    const cx = padLeft + i * barStep + barStep / 2;
    const x = cx - barW / 2;
    const y = yFor(entry.minutes);
    const h = Math.max(entry.isRestDay ? 4 : 0, padTop + plotH - y);

    const fill =
      entry.status === "over_budget"
        ? theme.error
        : entry.status === "rest"
          ? theme.restHatch
          : entry.status === "heavy"
            ? theme.warning
            : theme.accent;

    parts.push(
      svgRect(
        x,
        entry.isRestDay && entry.minutes === 0 ? padTop + plotH - 4 : y,
        barW,
        h,
        { fill, rx: 3 },
        `Day ${entry.dayIndex}: ${entry.minutes}m (${entry.status})`,
      ),
    );

    if (i % labelStride === 0 || i === balance.dailyEntries.length - 1) {
      parts.push(
        svgText(cx, height - 18, `D${entry.dayIndex}`, {
          fill: entry.isRestDay ? theme.textMuted : theme.text,
          "font-size": 10,
          "text-anchor": "middle",
          "font-family": "ui-monospace, monospace",
        }),
      );
    }
  }

  // Budget line
  const budgetY = yFor(budget);
  parts.push(
    svgLine(padLeft, budgetY, width - padRight, budgetY, {
      stroke: theme.warning,
      "stroke-width": 1.6,
      "stroke-dasharray": "6,4",
    }),
  );
  parts.push(
    svgText(width - padRight - 4, budgetY - 5, `Budget ${budget}m`, {
      fill: theme.warning,
      "font-size": 10,
      "font-weight": 600,
      "text-anchor": "end",
      "font-family": "system-ui, sans-serif",
    }),
  );

  // Mean line
  if (balance.meanActiveMinutes > 0) {
    const meanY = yFor(balance.meanActiveMinutes);
    parts.push(
      svgLine(padLeft, meanY, width - padRight, meanY, {
        stroke: theme.accent,
        "stroke-width": 1.4,
        "stroke-dasharray": "2,3",
      }),
    );
  }

  // Axis frame
  parts.push(
    svgLine(padLeft, padTop, padLeft, padTop + plotH, { stroke: theme.border, "stroke-width": 1.2 }),
  );
  parts.push(
    svgLine(padLeft, padTop + plotH, width - padRight, padTop + plotH, {
      stroke: theme.border,
      "stroke-width": 1.2,
    }),
  );

  return svgDocument(width, height, title, parts.join("\n"), theme.background);
}
