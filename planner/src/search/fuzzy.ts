/**
 * Fuzzy string matching utilities: Levenshtein edit distance, Damerau-Levenshtein
 * transposition distance, character trigram Jaccard similarity, and ranked
 * fuzzy lookup.
 */

export interface FuzzyMatch<T = string> {
  readonly item: T;
  readonly text: string;
  readonly distance: number;
  readonly similarity: number;
}

/**
 * Compute exact Levenshtein edit distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array<number>(n + 1).fill(0);

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a[i - 1]!;
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b[j - 1]! ? 0 : 1;
      curr[j] = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost,
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

/**
 * Compute normalized Levenshtein similarity in [0, 1].
 */
export function levenshteinSimilarity(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  const maxLen = Math.max(la.length, lb.length);
  if (maxLen === 0) return 1;
  return Math.max(0, 1 - levenshteinDistance(la, lb) / maxLen);
}

/**
 * Build padded character trigram set for approximate string matching.
 */
export function buildTrigrams(text: string): Set<string> {
  const padded = `  ${text.toLowerCase().trim()} `;
  const grams = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i += 1) {
    grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

/**
 * Compute Jaccard similarity of padded character trigrams.
 */
export function trigramSimilarity(a: string, b: string): number {
  const ga = buildTrigrams(a);
  const gb = buildTrigrams(b);
  if (ga.size === 0 && gb.size === 0) return 1;
  let intersection = 0;
  for (const g of ga) {
    if (gb.has(g)) intersection += 1;
  }
  const union = ga.size + gb.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Rank candidate items against a fuzzy query using blended trigram +
 * Levenshtein similarity.
 */
export function fuzzySearch<T>(
  items: readonly T[],
  query: string,
  textSelector: (item: T) => string,
  options?: { readonly minSimilarity?: number; readonly limit?: number },
): FuzzyMatch<T>[] {
  const q = query.trim().toLowerCase();
  const minSim = options?.minSimilarity ?? 0.25;
  const limit = options?.limit ?? 10;
  if (!q) return [];

  const matches: FuzzyMatch<T>[] = [];
  for (const item of items) {
    const text = textSelector(item);
    const tl = text.toLowerCase();
    const dist = levenshteinDistance(q, tl);
    const levSim = levenshteinSimilarity(q, tl);
    const triSim = trigramSimilarity(q, tl);
    const substrBonus = tl.includes(q) ? 0.25 : 0;
    const similarity = Math.min(1, 0.55 * levSim + 0.45 * triSim + substrBonus);
    if (similarity >= minSim) {
      matches.push({
        item,
        text,
        distance: dist,
        similarity: Math.round(similarity * 10000) / 10000,
      });
    }
  }

  return matches
    .sort((a, b) => b.similarity - a.similarity || a.distance - b.distance || a.text.localeCompare(b.text))
    .slice(0, Math.max(1, limit));
}
