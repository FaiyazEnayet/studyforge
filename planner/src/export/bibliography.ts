/**
 * BibTeX and RIS reading-list parser, validator, formatter, and Markdown
 * citation exporter for course syllabi and study guides.
 */

export interface ReadingReference {
  readonly id: string;
  readonly entryType: "article" | "book" | "inproceedings" | "misc";
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number;
  readonly venue?: string;
  readonly doi?: string;
  readonly url?: string;
  readonly topicId?: string;
}

/**
 * Serialize a list of reading references into BibTeX format.
 */
export function formatBibtex(refs: readonly ReadingReference[]): string {
  return refs
    .map((r) => {
      const lines = [
        `@${r.entryType}{${r.id},`,
        `  title = {${r.title}},`,
        `  author = {${r.authors.join(" and ")}},`,
        `  year = {${r.year}},`,
      ];
      if (r.venue) {
        const key = r.entryType === "book" ? "publisher" : r.entryType === "article" ? "journal" : "booktitle";
        lines.push(`  ${key} = {${r.venue}},`);
      }
      if (r.doi) lines.push(`  doi = {${r.doi}},`);
      if (r.url) lines.push(`  url = {${r.url}},`);
      lines.push(`}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

/**
 * Parse simple BibTeX entries into structured `ReadingReference` objects.
 */
export function parseBibtex(input: string): ReadingReference[] {
  const entries: ReadingReference[] = [];
  const blockRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n\}/g;
  let match: RegExpExecArray | null;

  while ((match = blockRe.exec(input)) !== null) {
    const rawType = match[1]!.toLowerCase();
    const entryType: ReadingReference["entryType"] =
      rawType === "article" || rawType === "book" || rawType === "inproceedings"
        ? rawType
        : "misc";
    const id = match[2]!.trim();
    const body = match[3]!;
    const fields: Record<string, string> = {};

    const fieldRe = /([a-zA-Z]+)\s*=\s*(?:\{([^}]*)\}|"([^"]*)")/g;
    let fm: RegExpExecArray | null;
    while ((fm = fieldRe.exec(body)) !== null) {
      fields[fm[1]!.toLowerCase()] = (fm[2] ?? fm[3] ?? "").trim();
    }

    const title = fields.title ?? id;
    const authors = (fields.author ?? "")
      .split(/\s+and\s+/i)
      .map((a) => a.trim())
      .filter(Boolean);
    const year = Number.parseInt(fields.year ?? "0", 10) || 0;
    const venue = fields.journal ?? fields.booktitle ?? fields.publisher;

    entries.push({
      id,
      entryType,
      title,
      authors,
      year,
      venue,
      doi: fields.doi,
      url: fields.url,
    });
  }

  return entries;
}

/**
 * Serialize reading references into RIS format (Zotero / EndNote compatible).
 */
export function formatRis(refs: readonly ReadingReference[]): string {
  return refs
    .map((r) => {
      const ty = r.entryType === "book" ? "BOOK" : r.entryType === "inproceedings" ? "CONF" : "JOUR";
      const lines = [
        `TY  - ${ty}`,
        `ID  - ${r.id}`,
        `TI  - ${r.title}`,
        ...r.authors.map((a) => `AU  - ${a}`),
        `PY  - ${r.year}`,
      ];
      if (r.venue) lines.push(`JO  - ${r.venue}`);
      if (r.doi) lines.push(`DO  - ${r.doi}`);
      if (r.url) lines.push(`UR  - ${r.url}`);
      lines.push(`ER  - `);
      return lines.join("\n");
    })
    .join("\n\n");
}

/**
 * Format references as a compact Markdown bibliography list.
 */
export function formatMarkdownReadingList(refs: readonly ReadingReference[]): string {
  return refs
    .map((r) => {
      const authorStr = r.authors.length > 0 ? r.authors.join(", ") : "Unknown";
      const venueStr = r.venue ? ` *${r.venue}*.` : "";
      const linkStr = r.url ? ` [Link](${r.url})` : r.doi ? ` DOI: ${r.doi}` : "";
      return `- ${authorStr} (${r.year}). **${r.title}**.${venueStr}${linkStr}`;
    })
    .join("\n");
}
