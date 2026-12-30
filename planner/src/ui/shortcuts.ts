/**
 * Declarative keyboard shortcut registry, chord parsing, conflict detection,
 * and help-overlay HTML renderer.
 */

import { escapeXml } from "../render/svg_primitives.js";

export interface ShortcutBinding {
  readonly id: string;
  readonly chord: string;
  readonly description: string;
  readonly category: "Navigation" | "Editing" | "Planning" | "Export" | "View";
}

export interface ParsedChord {
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly key: string;
}

/**
 * Default keyboard shortcuts for the StudyForge browser planner.
 */
export const DEFAULT_SHORTCUTS: readonly ShortcutBinding[] = [
  { id: "undo", chord: "Ctrl+Z", description: "Undo last schedule edit", category: "Editing" },
  { id: "redo", chord: "Ctrl+Shift+Z", description: "Redo undone schedule edit", category: "Editing" },
  { id: "delete", chord: "Delete", description: "Delete selected block", category: "Editing" },
  { id: "toggle-complete", chord: "Space", description: "Toggle completion on selected block", category: "Editing" },
  { id: "toggle-lock", chord: "L", description: "Lock or unlock selected block", category: "Editing" },
  { id: "nudge-up", chord: "ArrowUp", description: "Move selected block 15m earlier", category: "Navigation" },
  { id: "nudge-down", chord: "ArrowDown", description: "Move selected block 15m later", category: "Navigation" },
  { id: "nudge-left", chord: "ArrowLeft", description: "Move selected block to previous day", category: "Navigation" },
  { id: "nudge-right", chord: "ArrowRight", description: "Move selected block to next day", category: "Navigation" },
  { id: "autoplan", chord: "Ctrl+Enter", description: "Run greedy auto-planner", category: "Planning" },
  { id: "palette", chord: "Ctrl+K", description: "Open command palette", category: "View" },
  { id: "export-ics", chord: "Ctrl+E", description: "Export schedule as .ics", category: "Export" },
];

/**
 * Parse a normalized key chord string like `Ctrl+Shift+Z` into components.
 */
export function parseChord(chord: string): ParsedChord {
  const parts = chord.split("+").map((p) => p.trim()).filter(Boolean);
  let ctrl = false;
  let shift = false;
  let alt = false;
  let meta = false;
  let key = "";

  for (const p of parts) {
    const lower = p.toLowerCase();
    if (lower === "ctrl" || lower === "control") ctrl = true;
    else if (lower === "shift") shift = true;
    else if (lower === "alt" || lower === "option") alt = true;
    else if (lower === "meta" || lower === "cmd" || lower === "command") meta = true;
    else key = lower === "space" ? " " : lower;
  }

  return { ctrl, shift, alt, meta, key };
}

/**
 * Convert a parsed chord into a canonical comparable signature string.
 */
export function chordSignature(parsed: ParsedChord): string {
  const mods: string[] = [];
  if (parsed.ctrl) mods.push("ctrl");
  if (parsed.alt) mods.push("alt");
  if (parsed.shift) mods.push("shift");
  if (parsed.meta) mods.push("meta");
  mods.push(parsed.key === " " ? "space" : parsed.key);
  return mods.join("+");
}

/**
 * Detect duplicate key bindings inside a shortcut list.
 */
export function findShortcutConflicts(
  bindings: readonly ShortcutBinding[],
): readonly { readonly signature: string; readonly ids: readonly string[] }[] {
  const map = new Map<string, string[]>();
  for (const b of bindings) {
    const sig = chordSignature(parseChord(b.chord));
    const arr = map.get(sig);
    if (arr) arr.push(b.id);
    else map.set(sig, [b.id]);
  }
  const conflicts: { signature: string; ids: string[] }[] = [];
  for (const [signature, ids] of map.entries()) {
    if (ids.length > 1) conflicts.push({ signature, ids });
  }
  return conflicts;
}

/**
 * Match a keyboard-event-like payload against registered shortcuts.
 */
export function matchShortcut(
  event: { readonly key: string; readonly ctrlKey?: boolean; readonly shiftKey?: boolean; readonly altKey?: boolean; readonly metaKey?: boolean },
  bindings: readonly ShortcutBinding[] = DEFAULT_SHORTCUTS,
): ShortcutBinding | null {
  const evSig = chordSignature({
    ctrl: Boolean(event.ctrlKey),
    shift: Boolean(event.shiftKey),
    alt: Boolean(event.altKey),
    meta: Boolean(event.metaKey),
    key: event.key.toLowerCase(),
  });
  for (const b of bindings) {
    if (chordSignature(parseChord(b.chord)) === evSig) {
      return b;
    }
  }
  return null;
}

/**
 * Render an accessible HTML cheatsheet table for keyboard shortcuts.
 */
export function renderShortcutHelpHtml(bindings: readonly ShortcutBinding[] = DEFAULT_SHORTCUTS): string {
  const rows = bindings
    .map(
      (b) =>
        `<tr><td><kbd>${escapeXml(b.chord)}</kbd></td><td>${escapeXml(b.category)}</td><td>${escapeXml(b.description)}</td></tr>`,
    )
    .join("\n");
  return `<section class="sf-shortcuts" aria-label="Keyboard shortcuts">
  <h2>Keyboard Shortcuts</h2>
  <table><thead><tr><th>Key</th><th>Group</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table>
</section>`;
}
