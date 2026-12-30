/**
 * Suffix array construction, Kasai's LCP array, substring search over suffix array,
 * and reversible Burrows-Wheeler Transform (BWT).
 */

/**
 * Builds the suffix array of `s` in O(N log^2 N) using prefix doubling.
 */
export function buildSuffixArray(s: string): number[] {
  const n = s.length;
  if (n === 0) return [];
  let sa = Array.from({ length: n }, (_, i) => i);
  let rank = Array.from({ length: n }, (_, i) => s.charCodeAt(i));
  let tmp = new Array<number>(n).fill(0);

  for (let k = 1; k < n; k <<= 1) {
    sa.sort((a, b) => {
      if (rank[a]! !== rank[b]!) return rank[a]! - rank[b]!;
      const ra = a + k < n ? rank[a + k]! : -1;
      const rb = b + k < n ? rank[b + k]! : -1;
      return ra - rb;
    });
    tmp[sa[0]!] = 0;
    for (let i = 1; i < n; i++) {
      const prev = sa[i - 1]!;
      const curr = sa[i]!;
      const prevSecond = prev + k < n ? rank[prev + k]! : -1;
      const currSecond = curr + k < n ? rank[curr + k]! : -1;
      const diff = rank[prev]! !== rank[curr]! || prevSecond !== currSecond ? 1 : 0;
      tmp[curr] = tmp[prev]! + diff;
    }
    const swap = rank;
    rank = tmp;
    tmp = swap;
    if (rank[sa[n - 1]!] === n - 1) break;
  }
  return sa;
}

/**
 * Kasai's O(N) algorithm computing the Longest Common Prefix (LCP) array
 * between consecutive suffixes in the suffix array.
 * `lcp[i] = lcp(s[sa[i]..], s[sa[i-1]..])` with `lcp[0] = 0`.
 */
export function buildLcpArrayKasai(s: string, sa: readonly number[]): number[] {
  const n = s.length;
  if (n === 0) return [];
  const rank = new Int32Array(n);
  for (let i = 0; i < n; i++) rank[sa[i]!] = i;

  const lcp = new Array<number>(n).fill(0);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const r = rank[i]!;
    if (r === 0) {
      k = 0;
      continue;
    }
    const j = sa[r - 1]!;
    while (i + k < n && j + k < n && s[i + k] === s[j + k]) {
      k++;
    }
    lcp[r] = k;
    if (k > 0) k--;
  }
  return lcp;
}

/**
 * Counts distinct non-empty substrings using the suffix array + LCP array identity:
 * N(N+1)/2 - sum(lcp).
 */
export function countDistinctSubstrings(s: string): number {
  const n = s.length;
  if (n === 0) return 0;
  const sa = buildSuffixArray(s);
  const lcp = buildLcpArrayKasai(s, sa);
  const lcpSum = lcp.reduce((a, b) => a + b, 0);
  return (n * (n + 1)) / 2 - lcpSum;
}

/**
 * Binary-searches a prebuilt suffix array for all occurrences of `pattern`.
 */
export function searchSuffixArray(
  s: string,
  sa: readonly number[],
  pattern: string,
): number[] {
  const n = sa.length;
  const m = pattern.length;
  if (m === 0 || n === 0) return [];

  function lowerBound(): number {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const sub = s.slice(sa[mid]!, sa[mid]! + m);
      if (sub < pattern) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function upperBound(): number {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const sub = s.slice(sa[mid]!, sa[mid]! + m);
      if (sub <= pattern) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const start = lowerBound();
  const end = upperBound();
  const positions: number[] = [];
  for (let i = start; i < end; i++) positions.push(sa[i]!);
  positions.sort((a, b) => a - b);
  return positions;
}

/**
 * Forward Burrows-Wheeler Transform (BWT) returning the transformed string
 * and the primary row index needed for exact inversion.
 */
export function burrowsWheelerTransform(s: string): { transformed: string; primaryIndex: number } {
  const n = s.length;
  if (n === 0) return { transformed: "", primaryIndex: 0 };
  const rotations = Array.from({ length: n }, (_, i) => i);
  rotations.sort((a, b) => {
    for (let k = 0; k < n; k++) {
      const ca = s[(a + k) % n]!;
      const cb = s[(b + k) % n]!;
      if (ca !== cb) return ca < cb ? -1 : 1;
    }
    return 0;
  });

  const chars = new Array<string>(n);
  let primaryIndex = 0;
  for (let i = 0; i < n; i++) {
    const start = rotations[i]!;
    if (start === 0) primaryIndex = i;
    chars[i] = s[(start + n - 1) % n]!;
  }
  return { transformed: chars.join(""), primaryIndex };
}

/**
 * Inverse Burrows-Wheeler Transform using the LF-mapping property.
 */
export function inverseBurrowsWheelerTransform(
  transformed: string,
  primaryIndex: number,
): string {
  const n = transformed.length;
  if (n === 0) return "";
  const sortedChars = transformed.split("").map((ch, idx) => ({ ch, idx }));
  sortedChars.sort((a, b) => {
    if (a.ch !== b.ch) return a.ch < b.ch ? -1 : 1;
    return a.idx - b.idx;
  });

  const out: string[] = [];
  let row = primaryIndex;
  for (let i = 0; i < n; i++) {
    const item = sortedChars[row]!;
    out.push(item.ch);
    row = item.idx;
  }
  return out.join("");
}
