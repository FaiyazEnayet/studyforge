/**
 * Pure TypeScript TF-IDF vectorizer, cosine similarity calculator,
 * near-duplicate note detector, and nearest-concept recommender.
 */

export interface ConceptDocument {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface TfIdfCorpus {
  readonly docIds: readonly string[];
  readonly vocabulary: readonly string[];
  readonly idf: ReadonlyMap<string, number>;
  readonly vectors: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

export interface SimilarityMatch {
  readonly docId: string;
  readonly title: string;
  readonly score: number;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
  "has", "he", "in", "is", "it", "its", "of", "on", "that", "the",
  "to", "was", "were", "will", "with", "this", "these", "those", "or",
  "but", "not", "can", "all", "one", "two", "into", "over", "under",
]);

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Tokenize text into normalized content terms excluding common stopwords.
 */
export function tokenizeTerms(text: string): readonly string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * Build a TF-IDF vector corpus using smoothed inverse document frequency.
 */
export function buildTfIdfCorpus(docs: readonly ConceptDocument[]): TfIdfCorpus {
  const docTokens = new Map<string, readonly string[]>();
  const df = new Map<string, number>();

  for (const doc of docs) {
    const terms = tokenizeTerms(`${doc.title} ${doc.text}`);
    docTokens.set(doc.id, terms);
    for (const term of new Set(terms)) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const n = Math.max(1, docs.length);
  const idf = new Map<string, number>();
  for (const [term, freq] of df.entries()) {
    idf.set(term, Math.log((n + 1) / (freq + 1)) + 1);
  }

  const vectors = new Map<string, Map<string, number>>();
  for (const doc of docs) {
    const terms = docTokens.get(doc.id) ?? [];
    const tf = new Map<string, number>();
    for (const t of terms) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    const vec = new Map<string, number>();
    const len = Math.max(1, terms.length);
    for (const [term, count] of tf.entries()) {
      vec.set(term, (count / len) * (idf.get(term) ?? 1));
    }
    vectors.set(doc.id, vec);
  }

  return {
    docIds: docs.map((d) => d.id),
    vocabulary: [...df.keys()].sort(),
    idf,
    vectors,
  };
}

/**
 * Compute cosine similarity in [0, 1] between two sparse term vectors.
 */
export function cosineSimilaritySparse(
  vecA: ReadonlyMap<string, number>,
  vecB: ReadonlyMap<string, number>,
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, va] of vecA.entries()) normA += va * va;
  for (const [, vb] of vecB.entries()) normB += vb * vb;
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-12) return 0;

  const [smaller, larger] = vecA.size <= vecB.size ? [vecA, vecB] : [vecB, vecA];
  for (const [k, v] of smaller.entries()) {
    const lv = larger.get(k);
    if (lv !== undefined) dot += v * lv;
  }
  return round4(Math.max(0, Math.min(1, dot / denom)));
}

/**
 * Find the top-K most similar documents to a target document ID.
 */
export function recommendSimilarConcepts(
  docs: readonly ConceptDocument[],
  targetDocId: string,
  topK = 3,
): readonly SimilarityMatch[] {
  const corpus = buildTfIdfCorpus(docs);
  const targetVec = corpus.vectors.get(targetDocId);
  if (!targetVec) return [];

  return docs
    .filter((d) => d.id !== targetDocId)
    .map((d) => ({
      docId: d.id,
      title: d.title,
      score: cosineSimilaritySparse(targetVec, corpus.vectors.get(d.id) ?? new Map()),
    }))
    .sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId))
    .slice(0, Math.max(0, topK));
}

/**
 * Detect near-duplicate concept notes exceeding a cosine similarity threshold.
 */
export function findNearDuplicateNotes(
  docs: readonly ConceptDocument[],
  threshold = 0.85,
): readonly { readonly docA: string; readonly docB: string; readonly similarity: number }[] {
  const corpus = buildTfIdfCorpus(docs);
  const pairs: { docA: string; docB: string; similarity: number }[] = [];
  for (let i = 0; i < docs.length; i++) {
    for (let j = i + 1; j < docs.length; j++) {
      const a = docs[i]!;
      const b = docs[j]!;
      const sim = cosineSimilaritySparse(
        corpus.vectors.get(a.id) ?? new Map(),
        corpus.vectors.get(b.id) ?? new Map(),
      );
      if (sim >= threshold) {
        pairs.push({ docA: a.id, docB: b.id, similarity: sim });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity);
}
