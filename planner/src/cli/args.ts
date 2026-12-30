/**
 * Zero-dependency CLI argument parser for `studyforge-planner`.
 */

export interface ParsedCliArgs {
  readonly command: string;
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

/**
 * Parse raw argv (excluding node executable and script path).
 */
export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  if (argv.length === 0) {
    return { command: "help", positionals: [], flags: {} };
  }

  const command = argv[0] ?? "help";
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token === "--") {
      for (let j = i + 1; j < argv.length; j += 1) {
        positionals.push(argv[j] ?? "");
      }
      break;
    }
    if (token.startsWith("--")) {
      const body = token.slice(2);
      const eq = body.indexOf("=");
      if (eq > 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
    } else if (token.startsWith("-") && token.length === 2) {
      const key = token.slice(1);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

/**
 * Read a string flag with optional default.
 */
export function getStringFlag(
  flags: Readonly<Record<string, string | boolean>>,
  key: string,
  fallback?: string,
): string | undefined {
  const val = flags[key];
  if (typeof val === "string") return val;
  return fallback;
}

/**
 * Read an integer flag with validation and default.
 */
export function getIntFlag(
  flags: Readonly<Record<string, string | boolean>>,
  key: string,
  fallback: number,
): number {
  const val = flags[key];
  if (typeof val !== "string") return fallback;
  const parsed = Number.parseInt(val, 10);
  if (!Number.isInteger(parsed)) {
    throw new Error(`flag --${key} must be an integer, got ${val}`);
  }
  return parsed;
}

/**
 * Read a boolean flag.
 */
export function getBoolFlag(
  flags: Readonly<Record<string, string | boolean>>,
  key: string,
): boolean {
  const val = flags[key];
  if (val === true) return true;
  if (typeof val === "string") {
    return val === "true" || val === "1" || val === "yes";
  }
  return false;
}

/**
 * Format top-level CLI usage text.
 */
export function formatHelpText(): string {
  return [
    "StudyForge Interactive Schedule Planner CLI",
    "",
    "Usage: studyforge-planner <command> [options]",
    "",
    "Commands:",
    "  preset [list|<id>]   List built-in scenarios or inspect one preset",
    "  plan                 Generate an optimized schedule from a preset or YAML file",
    "  diagnose             Audit a schedule JSON file for overlaps, fatigue, and deadlines",
    "  export-ics           Export a plan as an RFC 5545 .ics calendar file",
    "  import-ics           Parse and validate an .ics file to JSON",
    "  render-html          Render a standalone HTML schedule report",
    "  render-svg           Render a calendar, balance, retention, or gantt SVG",
    "  diff                 Compare two schedule JSON files",
    "  estimate             Estimate total study effort and capacity utilization",
    "  help                 Show this help message",
    "",
    "Common flags:",
    "  --preset <id>        studyforge-default | finals-crunch | stem-semester | language-sprint",
    "  --yaml <path>        Path to exams.yaml configuration",
    "  --in <path>          Input JSON or ICS file",
    "  --out <path>         Output file path (defaults to stdout)",
    "  --format <fmt>       table | json | csv",
    "  --theme <id>         light | dark | paper | high_contrast",
    "  --day0 <YYYY-MM-DD>  Calendar date anchor for plan day 0",
  ].join("\n");
}
