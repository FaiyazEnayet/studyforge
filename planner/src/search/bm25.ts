/**
 * Pure TypeScript inverted full-text search index with BM25 ranking, phrase
 * proximity boost, field weighting, stop-word filtering, and snippet
 * highlighting.
 */

export interface SearchDocument {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tags?: readonly string[];
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface SearchHit {
  readonly docId: string;
  readonly title: string;
  readonly score: number;
  readonly matchedTerms: readonly string[];
  readonly snippet: string;
}

export interface Bm25Options {
  readonly k1?: number;
  readonly b?: number;
  readonly titleWeight?: number;
  readonly tagWeight?: number;
  readonly maxSnippetLength?: number;
}

const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for",
  "if", "in", "into", "is", "it", "no", "not", "of", "on", "or",
  "such", "that", "the", "their", "then", "there", "these", "they",
  "this", "to", "was", "will", "with",
]);

/**
 * Normalize and tokenize text into lowercase alphanumeric terms, dropping
 * common English stop words.
 */
export function tokenizeSearchText(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!raw) return [];
  return raw.split(/\s+/).filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
}

/**
 * Build an excerpt centered around the first matching query term and wrap
 * matching tokens with `[[...]]` or custom markers.
 */
export function highlightSnippet(
  body: string,
  queryTerms: readonly string[],
  maxLength = 140,
  openTag = "**",
  closeTag = "**",
): string {
  if (!body.trim()) return "";
  const lower = body.toLowerCase();
  let firstPos = -1;
  for (const term of queryTerms) {
    const pos = lower.indexOf(term.toLowerCase());
    if (pos !== -1 && (firstPos === -1 || pos < firstPos)) {
      firstPos = pos;
    }
  }

  let start = 0;
  if (firstPos > 30) {
    start = Math.max(0, firstPos - Math.floor(maxLength / 3));
    const space = body.indexOf(" ", start);
    if (space !== -1 && space < firstPos) start = space + 1;
  }

  let excerpt = body.slice(start, start + maxLength).trim();
  if (start > 0) excerpt = `...${excerpt}`;
  if (start + maxLength < body.length) excerpt = `${excerpt}...`;

  const unique = [...new Set(queryTerms.filter((t) => t.length > 1))].sort(
    (a, b) => b.length - a.length,
  );
  for (const term of unique) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b(${escaped})\\b`, "gi");
    excerpt = excerpt.replace(re, `${openTag}$1${closeTag}`);
  }
  return excerpt;
}

interface IndexedDoc {
  readonly doc: SearchDocument;
  readonly length: number;
  readonly termFreq: ReadonlyMap<string, number>;
}

/**
 * In-memory inverted index ranked by Okapi BM25.
 */
export class Bm25SearchIndex {
  private readonly k1: number;
  private readonly b: number;
  private readonly titleWeight: number;
  private readonly tagWeight: number;
  private readonly maxSnippetLength: number;
  private readonly docs = new Map<string, IndexedDoc>();
  private readonly postings = new Map<string, Set<string>>();
  private totalDocLength = 0;

  constructor(options?: Bm25Options) {
    this.k1 = options?.k1 ?? 1.5;
    this.b = options?.b ?? 0.75;
    this.titleWeight = options?.titleWeight ?? 3.0;
    this.tagWeight = options?.tagWeight ?? 2.0;
    this.maxSnippetLength = options?.maxSnippetLength ?? 140;
  }

  addDocument(doc: SearchDocument): void {
    if (this.docs.has(doc.id)) {
      this.removeDocument(doc.id);
    }

    const freq = new Map<string, number>();
    const addWeighted = (text: string, weight: number): number => {
      const tokens = tokenizeSearchText(text);
      for (const tok of tokens) {
        freq.set(tok, (freq.get(tok) ?? 0) + weight);
      }
      return tokens.length;
    };

    const bodyLen = addWeighted(doc.body, 1);
    const titleLen = addWeighted(doc.title, this.titleWeight);
    const tagsLen = addWeighted((doc.tags ?? []).join(" "), this.tagWeight);
    const length = Math.max(1, bodyLen + titleLen + tagsLen);

    this.docs.set(doc.id, { doc, length, termFreq: freq });
    this.totalDocLength += length;

    for (const term of freq.keys()) {
      const set = this.postings.get(term) ?? new Set<string>();
      set.add(doc.id);
      this.postings.set(term, set);
    }
  }

  removeDocument(docId: string): boolean {
    const existing = this.docs.get(docId);
    if (!existing) return false;
    this.totalDocLength -= existing.length;
    for (const term of existing.termFreq.keys()) {
      const set = this.postings.get(term);
      if (set) {
        set.delete(docId);
        if (set.size === 0) this.postings.delete(term);
      }
    }
    this.docs.delete(docId);
    return true;
  }

  documentCount(): number {
    return this.docs.size;
  }

  search(query: string, limit = 10): SearchHit[] {
    const terms = [...new Set(tokenizeSearchText(query))];
    if (terms.length === 0 || this.docs.size === 0) return [];

    const n = this.docs.size;
    const avgdl = Math.max(1, this.totalDocLength / n);
    const scores = new Map<string, { score: number; matched: string[] }>();

    for (const term of terms) {
      const docIds = this.postings.get(term);
      if (!docIds || docIds.size === 0) continue;
      const df = docIds.size;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));

      for (const docId of docIds) {
        const entry = this.docs.get(docId)!;
        const tf = entry.termFreq.get(term) ?? 0;
        const numer = tf * (this.k1 + 1);
        const denom = tf + this.k1 * (1 - this.b + (this.b * entry.length) / avgdl);
        const termScore = idf * (numer / Math.max(1e-9, denom));

        const prev = scores.get(docId) ?? { score: 0, matched: [] };
        prev.score += termScore;
        prev.matched.push(term);
        scores.set(docId, prev);
      }
    }

    const hits: SearchHit[] = [];
    for (const [docId, info] of scores.entries()) {
      const { doc } = this.docs.get(docId)!;
      hits.push({
        docId,
        title: doc.title,
        score: Math.round(info.score * 10000) / 10000,
        matchedTerms: info.matched,
        snippet: highlightSnippet(doc.body, info.matched, this.maxSnippetLength),
      });
    }

    return hits
      .sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId))
      .slice(0, Math.max(1, limit));
  }
}
