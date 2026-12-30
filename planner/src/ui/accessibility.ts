/**
 * Accessibility helpers: WCAG contrast ratio calculator, ARIA label builders,
 * and polite live-region announcement formatting.
 */

import { formatDuration, formatMinutesAsClock } from "../core/clock.js";
import { roundTo } from "../core/stats.js";
import type { ScheduledBlock } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";

/**
 * Parse a 3-digit or 6-digit hex color string into RGB [0..255].
 */
export function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const r = Number.parseInt((cleaned[0] ?? "0") + (cleaned[0] ?? "0"), 16);
    const g = Number.parseInt((cleaned[1] ?? "0") + (cleaned[1] ?? "0"), 16);
    const b = Number.parseInt((cleaned[2] ?? "0") + (cleaned[2] ?? "0"), 16);
    return { r, g, b };
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return {
      r: Number.parseInt(cleaned.slice(0, 2), 16),
      g: Number.parseInt(cleaned.slice(2, 4), 16),
      b: Number.parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return null;
}

/**
 * Compute WCAG relative luminance in [0, 1] for an RGB color.
 */
export function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const linearize = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(rgb.r) + 0.7152 * linearize(rgb.g) + 0.0722 * linearize(rgb.b);
}

/**
 * Compute WCAG 2.1 contrast ratio between two hex colors (1 to 21).
 */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const fg = parseHexColor(foregroundHex);
  const bg = parseHexColor(backgroundHex);
  if (!fg || !bg) return 1;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return roundTo((lighter + 0.05) / (darker + 0.05), 2);
}

/**
 * Check whether a color pair passes WCAG AA or AAA normal/large text thresholds.
 */
export function checkWcagContrast(
  foregroundHex: string,
  backgroundHex: string,
): {
  readonly ratio: number;
  readonly aaNormal: boolean;
  readonly aaLarge: boolean;
  readonly aaaNormal: boolean;
} {
  const ratio = contrastRatio(foregroundHex, backgroundHex);
  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3.0,
    aaaNormal: ratio >= 7.0,
  };
}

/**
 * Build a concise screen-reader ARIA label for a scheduled study block.
 */
export function buildBlockAriaLabel(block: ScheduledBlock): string {
  const title = block.label ?? block.topicId;
  const start = formatMinutesAsClock(block.startMinute);
  const end = formatMinutesAsClock(block.endMinute);
  const dur = formatDuration(blockDurationMinutes(block));
  const flags: string[] = [];
  if (block.completed) flags.push("completed");
  if (block.locked) flags.push("locked");
  const suffix = flags.length > 0 ? `, ${flags.join(", ")}` : "";
  return `${title}, Day ${block.dayIndex}, ${start} to ${end}, ${dur}${suffix}`;
}

/**
 * Build a polite ARIA live announcement string after a schedule edit action.
 */
export function formatLiveAnnouncement(
  action: "added" | "deleted" | "moved" | "resized" | "planned" | "undone" | "redone",
  detail?: string,
): string {
  const map: Record<typeof action, string> = {
    added: "Added study block",
    deleted: "Deleted study block",
    moved: "Moved study block",
    resized: "Resized study block",
    planned: "Updated study plan",
    undone: "Undid last change",
    redone: "Redid change",
  };
  return detail ? `${map[action]}: ${detail}.` : `${map[action]}.`;
}
