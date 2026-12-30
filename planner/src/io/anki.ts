/**
 * Anki tab-delimited (TSV) deck importer and exporter with tag preservation
 * and lightweight HTML sanitization.
 */

import { createSrsCard } from "../srs/deck.js";
import type { SrsCard } from "../srs/types.js";

/**
 * Escape tabs and newlines so a card field fits safely on a single Anki TSV row.
 */
export function escapeAnkiField(text: string): string {
  return String(text)
    .replaceAll("\t", " ")
    .replaceAll("\r\n", "<br>")
    .replaceAll("\r", "<br>")
    .replaceAll("\n", "<br>");
}

/**
 * Convert `<br>` tags back to newlines and strip unsafe script/style blocks.
 */
export function sanitizeAnkiField(html: string): string {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .trim();
}

/**
 * Export `SrsCard[]` as Anki-compatible tab-delimited text with header directives.
 */
export function exportAnkiTsv(
  cards: readonly SrsCard[],
  options?: { readonly includeHeaders?: boolean; readonly deckName?: string },
): string {
  const lines: string[] = [];
  if (options?.includeHeaders !== false) {
    lines.push("#separator:tab");
    lines.push("#html:true");
    lines.push("#tags column:3");
    if (options?.deckName) {
      lines.push(`#deck:${escapeAnkiField(options.deckName)}`);
    }
  }
  for (const card of cards) {
    const front = escapeAnkiField(card.front);
    const back = escapeAnkiField(card.back);
    const tags = card.tags.map((t) => t.replace(/\s+/g, "_")).join(" ");
    lines.push(`${front}\t${back}\t${tags}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Import Anki tab-delimited deck lines into `SrsCard[]`.
 */
export function importAnkiTsv(
  tsvText: string,
  options?: { readonly deckId?: string; readonly topicId?: string; readonly createdDay?: number },
): { readonly cards: SrsCard[]; readonly deckName: string | null; readonly skippedLines: number } {
  const deckId = options?.deckId ?? "anki-import";
  const topicId = options?.topicId ?? "imported";
  const createdDay = options?.createdDay ?? 0;

  const lines = tsvText.replaceAll("\r\n", "\n").split("\n");
  const cards: SrsCard[] = [];
  let deckName: string | null = null;
  let skippedLines = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (!line.trim()) continue;
    if (line.startsWith("#")) {
      if (line.toLowerCase().startsWith("#deck:")) {
        deckName = line.slice(6).trim();
      }
      continue;
    }

    const cols = line.split("\t");
    if (cols.length < 2) {
      skippedLines += 1;
      continue;
    }

    const front = sanitizeAnkiField(cols[0] ?? "");
    const back = sanitizeAnkiField(cols[1] ?? "");
    if (!front || !back) {
      skippedLines += 1;
      continue;
    }
    const tags = (cols[2] ?? "").split(/\s+/).filter(Boolean);

    cards.push(
      createSrsCard({
        id: `${deckId}-${cards.length + 1}`,
        deckId,
        topicId,
        front,
        back,
        tags,
        createdDay,
        isCloze: /\{\{c\d+::/.test(front),
      }),
    );
  }

  return { cards, deckName, skippedLines };
}
