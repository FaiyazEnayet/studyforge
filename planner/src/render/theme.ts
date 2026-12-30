/**
 * Accessible color themes for pure SVG and HTML schedule renderings.
 */

import type { ThemeId, ThemePalette } from "../core/types.js";

export const THEMES: Readonly<Record<ThemeId, ThemePalette>> = {
  light: {
    id: "light",
    name: "StudyForge Light",
    background: "#f8f7f2",
    surface: "#ffffff",
    surfaceAlt: "#f1efe6",
    border: "#d8d4c5",
    text: "#22251f",
    textMuted: "#5e6457",
    accent: "#4f6549",
    accentSoft: "#e4ece0",
    error: "#b42318",
    errorSoft: "#fee4e2",
    warning: "#b54708",
    warningSoft: "#fef0c7",
    success: "#067647",
    successSoft: "#dcfae6",
    examColors: ["#4f6549", "#2b5b84", "#9a4a2b", "#7a5c8a", "#2a7b76", "#8c6d1f"],
    gridLine: "#e6e3d8",
    restHatch: "#e9e6dc",
  },
  dark: {
    id: "dark",
    name: "Slate Dark",
    background: "#121512",
    surface: "#1a1f1a",
    surfaceAlt: "#222922",
    border: "#343d34",
    text: "#edf0eb",
    textMuted: "#a4ada0",
    accent: "#86b078",
    accentSoft: "#22311f",
    error: "#f97066",
    errorSoft: "#3d1a18",
    warning: "#fdb022",
    warningSoft: "#3b2c10",
    success: "#47cd89",
    successSoft: "#143525",
    examColors: ["#78a66a", "#5f9fd4", "#e0845d", "#b596cc", "#57b8b0", "#d4b252"],
    gridLine: "#293029",
    restHatch: "#212721",
  },
  high_contrast: {
    id: "high_contrast",
    name: "High Contrast",
    background: "#ffffff",
    surface: "#ffffff",
    surfaceAlt: "#f0f0f0",
    border: "#111111",
    text: "#000000",
    textMuted: "#2b2b2b",
    accent: "#0044aa",
    accentSoft: "#dbeafe",
    error: "#aa0000",
    errorSoft: "#fee2e2",
    warning: "#8a4b00",
    warningSoft: "#fef3c7",
    success: "#006622",
    successSoft: "#dcfce7",
    examColors: ["#0044aa", "#aa0000", "#006622", "#660099", "#005c66", "#8a4b00"],
    gridLine: "#cccccc",
    restHatch: "#e5e5e5",
  },
  paper: {
    id: "paper",
    name: "Warm Paper",
    background: "#f4edda",
    surface: "#fbf7ec",
    surfaceAlt: "#ede4ce",
    border: "#cfc3a5",
    text: "#2c2820",
    textMuted: "#655c4b",
    accent: "#363d30",
    accentSoft: "#e2dfd0",
    error: "#9e2a2b",
    errorSoft: "#f4dcd9",
    warning: "#9c5700",
    warningSoft: "#f5e6c8",
    success: "#2d6a4f",
    successSoft: "#d8eadf",
    examColors: ["#4f6549", "#3d5a80", "#9e472a", "#6c567b", "#2a6f68", "#7f5539"],
    gridLine: "#dfd5bc",
    restHatch: "#e7dec8",
  },
};

/**
 * Retrieve a theme palette by ID, falling back to `light`.
 */
export function getTheme(id: ThemeId = "light"): ThemePalette {
  return THEMES[id] ?? THEMES.light;
}

/**
 * Build a deterministic color assignment map from exam IDs to palette hex strings.
 */
export function assignExamColors(
  examIds: readonly string[],
  theme: ThemePalette,
  overrides?: Readonly<Record<string, string | undefined>>,
): Map<string, string> {
  const map = new Map<string, string>();
  const unique = [...new Set(examIds)].sort();
  for (let i = 0; i < unique.length; i += 1) {
    const id = unique[i]!;
    const override = overrides?.[id];
    map.set(id, override ?? theme.examColors[i % theme.examColors.length] ?? theme.accent);
  }
  return map;
}
