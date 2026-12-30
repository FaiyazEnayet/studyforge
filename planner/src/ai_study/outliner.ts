/**
 * Automated study-guide outliner: extracts Markdown heading hierarchy,
 * ranks keyphrases using RAKE-style co-occurrence scoring, and selects
 * concise summary sentences.
 */

import { tokenizeTerms } from "./similarity.js";

export interface OutlineNode {
  readonly level: number;
  readonly heading: string;
  readonly keyphrases: readonly string[];
  readonly summarySentence: string;
}

export interface StudyGuideOutline {
  readonly title: string;
  readonly sections: readonly OutlineNode[];
  readonly topKeywords: readonly { readonly term: string; readonly score: number }[];
  readonly estimatedReadMinutes: number;
}

/**
 * Rank top terms using degree-to-frequency ratio across sentence chunks.
 */
export function extractTopKeywords(
  text: string,
  limit = 8,
): readonly { readonly term: string; readonly score: number }[] {
  const sentences = text.split(/[.!?\n]+/).filter((s) => s.trim().length > 0);
  const freq = new Map<string, number>();
  const degree = new Map<string, number>();

  for (const s of sentences) {
    const terms = tokenizeTerms(s);
    const degAdd = Math.max(0, terms.length - 1);
    for (const t of terms) {
      freq.set(t, (freq.get(t) ?? 0) + 1);
      degree.set(t, (degree.get(t) ?? 0) + degAdd);
    }
  }

  return [...freq.entries()]
    .map(([term, f]) => ({
      term,
      score: Math.round((((degree.get(term) ?? 0) + f) / f) * Math.log1p(f) * 100) / 100,
    }))
    .sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
    .slice(0, Math.max(0, limit));
}

/**
 * Select the single most representative sentence in a text block based on
 * overlap with top keywords.
 */
export function selectSummarySentence(text: string): string {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  if (sentences.length === 0) return text.trim().slice(0, 140);

  const kw = new Set(extractTopKeywords(text, 6).map((k) => k.term));
  let best = sentences[0]!;
  let bestScore = -1;
  for (const s of sentences) {
    const terms = tokenizeTerms(s);
    if (terms.length === 0) continue;
    const hits = terms.filter((t) => kw.has(t)).length;
    const score = hits / Math.sqrt(terms.length);
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/**
 * Parse Markdown notes into a structured study-guide outline.
 */
export function generateStudyGuideOutline(markdown: string): StudyGuideOutline {
  const lines = markdown.split(/\r?\n/);
  let title = "Study Guide";
  const sections: { level: number; heading: string; body: string[] }[] = [];
  let current: { level: number; heading: string; body: string[] } | null = null;

  for (const line of lines) {
    const h = /^(#{1,4})\s+(.+)$/.exec(line.trim());
    if (h) {
      const level = h[1]!.length;
      const heading = h[2]!.trim();
      if (level === 1 && title === "Study Guide") {
        title = heading;
      }
      if (current) sections.push(current);
      current = { level, heading, body: [] };
    } else if (current) {
      current.body.push(line);
    } else if (line.trim()) {
      current = { level: 2, heading: "Overview", body: [line] };
    }
  }
  if (current) sections.push(current);

  const nodes: OutlineNode[] = sections.map((sec) => {
    const joined = sec.body.join(" ").trim();
    return {
      level: sec.level,
      heading: sec.heading,
      keyphrases: extractTopKeywords(joined, 4).map((k) => k.term),
      summarySentence: selectSummarySentence(joined || sec.heading),
    };
  });

  const words = markdown.trim().split(/\s+/).filter(Boolean).length;
  return {
    title,
    sections: nodes,
    topKeywords: extractTopKeywords(markdown, 8),
    estimatedReadMinutes: Math.max(1, Math.ceil(words / 220)),
  };
}
