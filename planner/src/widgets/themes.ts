/**
 * Theme presets, WCAG contrast validation, and CSS variable serializer for
 * StudyForge interactive widgets and dashboards.
 */

export interface WidgetTheme {
  readonly id: string;
  readonly name: string;
  readonly mode: "light" | "dark";
  readonly background: string;
  readonly surface: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly accent: string;
  readonly accentMuted: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
  readonly heatmapScale: readonly string[];
}

export const WIDGET_THEMES: Readonly<Record<string, WidgetTheme>> = {
  editorial_light: {
    id: "editorial_light",
    name: "Editorial Light",
    mode: "light",
    background: "#f8fafc",
    surface: "#ffffff",
    border: "#e2e8f0",
    textPrimary: "#0f172a",
    textSecondary: "#475569",
    accent: "#2563eb",
    accentMuted: "#dbeafe",
    success: "#059669",
    warning: "#d97706",
    danger: "#dc2626",
    heatmapScale: ["#f1f5f9", "#dbeafe", "#93c5fd", "#3b82f6", "#1d4ed8"],
  },
  slate_dark: {
    id: "slate_dark",
    name: "Slate Dark",
    mode: "dark",
    background: "#0f172a",
    surface: "#1e293b",
    border: "#334155",
    textPrimary: "#f8fafc",
    textSecondary: "#94a3b8",
    accent: "#60a5fa",
    accentMuted: "#1e3a8a",
    success: "#34d399",
    warning: "#fbbf24",
    danger: "#f87171",
    heatmapScale: ["#1e293b", "#1e3a8a", "#1d4ed8", "#3b82f6", "#93c5fd"],
  },
  forest_focus: {
    id: "forest_focus",
    name: "Forest Focus",
    mode: "light",
    background: "#f6faf7",
    surface: "#ffffff",
    border: "#d1e2d6",
    textPrimary: "#12261a",
    textSecondary: "#436150",
    accent: "#15803d",
    accentMuted: "#dcfce7",
    success: "#047857",
    warning: "#b45309",
    danger: "#b91c1c",
    heatmapScale: ["#eef5f0", "#dcfce7", "#86efac", "#22c55e", "#15803d"],
  },
  high_contrast: {
    id: "high_contrast",
    name: "High Contrast",
    mode: "dark",
    background: "#000000",
    surface: "#111111",
    border: "#ffffff",
    textPrimary: "#ffffff",
    textSecondary: "#e5e7eb",
    accent: "#38bdf8",
    accentMuted: "#0c4a6e",
    success: "#4ade80",
    warning: "#facc15",
    danger: "#ff6b6b",
    heatmapScale: ["#1a1a1a", "#0c4a6e", "#0284c7", "#38bdf8", "#bae6fd"],
  },
};

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  throw new Error(`Invalid hex color '${hex}'`);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Compute WCAG 2.1 contrast ratio between two hex colors (1.0 to 21.0).
 */
export function widgetContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * Verify primary/secondary text and accent readability against surface color.
 */
export function auditThemeAccessibility(theme: WidgetTheme): {
  readonly primaryRatio: number;
  readonly secondaryRatio: number;
  readonly accentRatio: number;
  readonly passesAaBody: boolean;
  readonly passesAaSecondary: boolean;
} {
  const primaryRatio = widgetContrastRatio(theme.textPrimary, theme.surface);
  const secondaryRatio = widgetContrastRatio(theme.textSecondary, theme.surface);
  const accentRatio = widgetContrastRatio(theme.accent, theme.surface);
  return {
    primaryRatio,
    secondaryRatio,
    accentRatio,
    passesAaBody: primaryRatio >= 4.5,
    passesAaSecondary: secondaryRatio >= 4.5,
  };
}

/**
 * Merge custom overrides onto a base theme preset.
 */
export function customizeTheme(
  baseId: string,
  overrides: Partial<Omit<WidgetTheme, "id">>,
): WidgetTheme {
  const base = WIDGET_THEMES[baseId] ?? WIDGET_THEMES.editorial_light!;
  return {
    ...base,
    ...overrides,
    id: `${base.id}_custom`,
  };
}

/**
 * Render a theme as CSS custom properties (`:root { ... }`).
 */
export function themeToCssVars(theme: WidgetTheme, selector = ":root"): string {
  const lines = [
    `${selector} {`,
    `  --sf-bg: ${theme.background};`,
    `  --sf-surface: ${theme.surface};`,
    `  --sf-border: ${theme.border};`,
    `  --sf-text: ${theme.textPrimary};`,
    `  --sf-text-muted: ${theme.textSecondary};`,
    `  --sf-accent: ${theme.accent};`,
    `  --sf-accent-muted: ${theme.accentMuted};`,
    `  --sf-success: ${theme.success};`,
    `  --sf-warning: ${theme.warning};`,
    `  --sf-danger: ${theme.danger};`,
    `}`,
  ];
  return lines.join("\n");
}
