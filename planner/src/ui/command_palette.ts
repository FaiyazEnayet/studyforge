/**
 * Fuzzy-search command palette matcher and action catalog for keyboard-first UX.
 */

export interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly keywords: readonly string[];
  readonly shortcut?: string;
}

export interface PaletteMatch {
  readonly command: PaletteCommand;
  readonly score: number;
}

/**
 * Default built-in commands available inside the planner command palette.
 */
export const DEFAULT_PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: "plan.auto", label: "Run Auto-Planner", group: "Planning", keywords: ["greedy", "generate", "schedule"], shortcut: "Ctrl+Enter" },
  { id: "plan.optimize", label: "Optimize Schedule (Local Search)", group: "Planning", keywords: ["improve", "swap", "balance"] },
  { id: "export.ics", label: "Export iCalendar (.ics)", group: "Export", keywords: ["calendar", "google", "apple", "outlook"], shortcut: "Ctrl+E" },
  { id: "export.csv", label: "Export Schedule CSV", group: "Export", keywords: ["spreadsheet", "excel", "table"] },
  { id: "export.md", label: "Export Markdown Study Guide", group: "Export", keywords: ["guide", "checklist", "notes"] },
  { id: "view.calendar", label: "Switch to Calendar View", group: "View", keywords: ["grid", "week", "timetable"] },
  { id: "view.balance", label: "Switch to Load Balance Chart", group: "View", keywords: ["cv", "gini", "daily"] },
  { id: "view.retention", label: "Switch to Retention Curves", group: "View", keywords: ["forgetting", "recall", "exam"] },
  { id: "view.timeline", label: "Switch to Exam Timeline Gantt", group: "View", keywords: ["deadlines", "coverage"] },
  { id: "theme.light", label: "Theme: StudyForge Light", group: "Theme", keywords: ["color", "bright"] },
  { id: "theme.dark", label: "Theme: Slate Dark", group: "Theme", keywords: ["color", "night"] },
  { id: "theme.paper", label: "Theme: Warm Paper", group: "Theme", keywords: ["print", "sepia"] },
  { id: "history.undo", label: "Undo Last Edit", group: "Editing", keywords: ["revert", "back"], shortcut: "Ctrl+Z" },
  { id: "history.redo", label: "Redo Edit", group: "Editing", keywords: ["forward"], shortcut: "Ctrl+Shift+Z" },
];

/**
 * Compute subsequence fuzzy match score (0 means no match; higher is better).
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 100 - t.indexOf(q) + Math.min(25, q.length * 3);

  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t[ti] === q[qi]) {
      qi += 1;
      consecutive += 1;
      score += 4 + consecutive * 2;
    } else {
      consecutive = 0;
    }
  }

  return qi === q.length ? score : 0;
}

/**
 * Rank palette commands against a search query.
 */
export function searchPaletteCommands(
  query: string,
  commands: readonly PaletteCommand[] = DEFAULT_PALETTE_COMMANDS,
  limit = 10,
): PaletteMatch[] {
  const matches: PaletteMatch[] = [];
  for (const cmd of commands) {
    const labelScore = fuzzyScore(query, cmd.label) * 1.4;
    const groupScore = fuzzyScore(query, cmd.group) * 0.6;
    const kwScore = Math.max(0, ...cmd.keywords.map((k) => fuzzyScore(query, k)));
    const best = Math.max(labelScore, groupScore, kwScore);
    if (best > 0) {
      matches.push({ command: cmd, score: best });
    }
  }
  matches.sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label));
  return matches.slice(0, Math.max(1, limit));
}
