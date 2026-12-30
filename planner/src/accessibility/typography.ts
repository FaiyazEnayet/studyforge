/**
 * Dyslexia-friendly and low-vision typography presets with CSS variable emission.
 */

export interface TypographyPreset {
  readonly id: "default" | "dyslexia_friendly" | "low_vision" | "high_focus";
  readonly label: string;
  readonly fontFamily: string;
  readonly baseFontSizePx: number;
  readonly lineHeight: number;
  readonly letterSpacingEm: number;
  readonly wordSpacingEm: number;
  readonly paragraphSpacingEm: number;
  readonly maxMeasureChars: number;
  readonly textAlign: "left" | "start";
}

export const TYPOGRAPHY_PRESETS: Readonly<Record<TypographyPreset["id"], TypographyPreset>> = {
  default: {
    id: "default",
    label: "Standard Reading",
    fontFamily: "system-ui, -apple-system, sans-serif",
    baseFontSizePx: 16,
    lineHeight: 1.5,
    letterSpacingEm: 0,
    wordSpacingEm: 0,
    paragraphSpacingEm: 1.0,
    maxMeasureChars: 72,
    textAlign: "start",
  },
  dyslexia_friendly: {
    id: "dyslexia_friendly",
    label: "Dyslexia Friendly",
    fontFamily: "Verdana, 'Atkinson Hyperlegible', sans-serif",
    baseFontSizePx: 18,
    lineHeight: 1.85,
    letterSpacingEm: 0.08,
    wordSpacingEm: 0.16,
    paragraphSpacingEm: 1.8,
    maxMeasureChars: 60,
    textAlign: "left",
  },
  low_vision: {
    id: "low_vision",
    label: "Large Low-Vision",
    fontFamily: "'Atkinson Hyperlegible', Arial, sans-serif",
    baseFontSizePx: 22,
    lineHeight: 1.75,
    letterSpacingEm: 0.04,
    wordSpacingEm: 0.1,
    paragraphSpacingEm: 1.5,
    maxMeasureChars: 55,
    textAlign: "left",
  },
  high_focus: {
    id: "high_focus",
    label: "High Focus Narrow Measure",
    fontFamily: "Georgia, 'Liberation Serif', serif",
    baseFontSizePx: 17,
    lineHeight: 1.68,
    letterSpacingEm: 0.01,
    wordSpacingEm: 0.03,
    paragraphSpacingEm: 1.3,
    maxMeasureChars: 58,
    textAlign: "left",
  },
};

/**
 * Emit CSS custom properties for a typography preset.
 */
export function renderTypographyCssVariables(preset: TypographyPreset): string {
  return [
    `:root {`,
    `  --sf-font-family: ${preset.fontFamily};`,
    `  --sf-font-size: ${preset.baseFontSizePx}px;`,
    `  --sf-line-height: ${preset.lineHeight};`,
    `  --sf-letter-spacing: ${preset.letterSpacingEm}em;`,
    `  --sf-word-spacing: ${preset.wordSpacingEm}em;`,
    `  --sf-paragraph-spacing: ${preset.paragraphSpacingEm}em;`,
    `  --sf-max-measure: ${preset.maxMeasureChars}ch;`,
    `  --sf-text-align: ${preset.textAlign};`,
    `}`,
  ].join("\n");
}
