/**
 * Study-note Markdown parser, cloze/flashcard auto-extractor, wikilink
 * backlink indexer, and Cornell-notes HTML layout generator.
 */

export interface ExtractedClozeCard {
  readonly sourceId: string;
  readonly prompt: string;
  readonly answer: string;
}

export interface ParsedStudyNote {
  readonly id: string;
  readonly title: string;
  readonly headings: readonly string[];
  readonly wikilinks: readonly string[];
  readonly tags: readonly string[];
  readonly codeBlockCount: number;
  readonly clozeCards: readonly ExtractedClozeCard[];
}

/**
 * Parse a Markdown study note extracting headings, `[[wikilinks]]`, `#tags`,
 * fenced code blocks, and `{{c1::answer}}` cloze flashcards.
 */
export function parseStudyNote(id: string, markdown: string): ParsedStudyNote {
  const lines = markdown.split(/\r?\n/);
  let title = id;
  const headings: string[] = [];
  let inCode = false;
  let codeBlockCount = 0;

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (!inCode) codeBlockCount += 1;
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const hm = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (hm) {
      const text = hm[2]!.trim();
      if (hm[1] === "#" && title === id) title = text;
      headings.push(text);
    }
  }

  const wikilinks: string[] = [];
  const linkRe = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(markdown)) !== null) {
    wikilinks.push(lm[1]!.trim());
  }

  const tags: string[] = [];
  const tagRe = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9/_-]+)/g;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(markdown)) !== null) {
    tags.push(tm[1]!);
  }

  const clozeCards: ExtractedClozeCard[] = [];
  const clozeRe = /\{\{c\d+::([^}]+)\}\}/g;
  for (const rawLine of lines) {
    let cm: RegExpExecArray | null;
    clozeRe.lastIndex = 0;
    while ((cm = clozeRe.exec(rawLine)) !== null) {
      const answer = cm[1]!.trim();
      const prompt = rawLine.replace(cm[0], "[...]").trim();
      clozeCards.push({ sourceId: id, prompt, answer });
    }
  }

  return {
    id,
    title,
    headings,
    wikilinks: [...new Set(wikilinks)],
    tags: [...new Set(tags)],
    codeBlockCount,
    clozeCards,
  };
}

/**
 * Build a reverse backlink index mapping each target note id to the notes
 * that reference it via `[[wikilink]]`.
 */
export function buildBacklinkIndex(
  notes: readonly ParsedStudyNote[],
): Map<string, readonly string[]> {
  const index = new Map<string, Set<string>>();
  for (const note of notes) {
    for (const target of note.wikilinks) {
      const set = index.get(target) ?? new Set<string>();
      set.add(note.id);
      index.set(target, set);
    }
  }
  const out = new Map<string, readonly string[]>();
  for (const [k, v] of index.entries()) {
    out.set(k, [...v].sort());
  }
  return out;
}

/**
 * Render a clean printable Cornell-notes HTML sheet.
 */
export function renderCornellNoteHtml(
  title: string,
  cues: readonly string[],
  notes: readonly string[],
  summary: string,
): string {
  const esc = (s: string): string =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  return [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head><meta charset="utf-8"/><title>${esc(title)}</title>`,
    `<style>`,
    `  body { font-family: system-ui, sans-serif; margin: 24px; color: #0f172a; }`,
    `  .grid { display: grid; grid-template-columns: 1fr 2.4fr; gap: 16px; border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; padding: 14px 0; }`,
    `  .cues { border-right: 1px solid #cbd5e1; padding-right: 12px; font-weight: 600; font-size: 13px; }`,
    `  .summary { margin-top: 14px; background: #f8fafc; padding: 12px; border-radius: 6px; font-size: 13px; }`,
    `</style></head>`,
    `<body>`,
    `  <h1>${esc(title)}</h1>`,
    `  <div class="grid">`,
    `    <div class="cues">${cues.map((c) => `<p>${esc(c)}</p>`).join("")}</div>`,
    `    <div class="notes">${notes.map((n) => `<p>${esc(n)}</p>`).join("")}</div>`,
    `  </div>`,
    `  <div class="summary"><strong>Summary:</strong> ${esc(summary)}</div>`,
    `</body></html>`,
  ].join("\n");
}
