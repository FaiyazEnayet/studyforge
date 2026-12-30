/**
 * Classic single-pattern string matching algorithms:
 * - Knuth-Morris-Pratt (KMP) with prefix function (pi array)
 * - Z-algorithm (linear Z-array construction and pattern search)
 * - Rabin-Karp rolling hash search
 * - Boyer-Moore (bad-character rule) search
 */

export interface StringMatchResult {
  readonly algorithm: "kmp" | "z" | "rabin-karp" | "boyer-moore";
  readonly positions: readonly number[];
  readonly comparisons: number;
}

/**
 * Computes the KMP prefix function (longest proper prefix which is also a suffix).
 */
export function computeKmpPrefixFunction(pattern: string): number[] {
  const m = pattern.length;
  const pi = new Array<number>(m).fill(0);
  let k = 0;
  for (let i = 1; i < m; i++) {
    while (k > 0 && pattern[k] !== pattern[i]) {
      k = pi[k - 1]!;
    }
    if (pattern[k] === pattern[i]) k++;
    pi[i] = k;
  }
  return pi;
}

/**
 * Knuth-Morris-Pratt pattern matching in O(N + M).
 */
export function kmpSearch(text: string, pattern: string): StringMatchResult {
  if (pattern.length === 0) return { algorithm: "kmp", positions: [], comparisons: 0 };
  const pi = computeKmpPrefixFunction(pattern);
  const positions: number[] = [];
  let q = 0;
  let comparisons = 0;

  for (let i = 0; i < text.length; i++) {
    while (q > 0) {
      comparisons++;
      if (pattern[q] === text[i]) break;
      q = pi[q - 1]!;
    }
    comparisons++;
    if (pattern[q] === text[i]) {
      q++;
      if (q === pattern.length) {
        positions.push(i - pattern.length + 1);
        q = pi[q - 1]!;
      }
    }
  }
  return { algorithm: "kmp", positions, comparisons };
}

/**
 * Computes the Z-array where z[i] is the length of the longest substring starting
 * at `i` matching a prefix of `s`.
 */
export function computeZArray(s: string): number[] {
  const n = s.length;
  const z = new Array<number>(n).fill(0);
  if (n === 0) return z;
  z[0] = n;
  let l = 0;
  let r = 0;
  for (let i = 1; i < n; i++) {
    if (i <= r) {
      z[i] = Math.min(r - i + 1, z[i - l]!);
    }
    while (i + z[i]! < n && s[z[i]!] === s[i + z[i]!]) {
      z[i] = z[i]! + 1;
    }
    if (i + z[i]! - 1 > r) {
      l = i;
      r = i + z[i]! - 1;
    }
  }
  return z;
}

/**
 * Z-algorithm linear-time pattern search using a unique separator.
 */
export function zAlgorithmSearch(text: string, pattern: string): StringMatchResult {
  if (pattern.length === 0) return { algorithm: "z", positions: [], comparisons: 0 };
  const sep = "\u0000";
  const combined = pattern + sep + text;
  const z = computeZArray(combined);
  const m = pattern.length;
  const positions: number[] = [];
  for (let i = m + 1; i < combined.length; i++) {
    if (z[i] === m) {
      positions.push(i - m - 1);
    }
  }
  return { algorithm: "z", positions, comparisons: combined.length };
}

/**
 * Rabin-Karp rolling-hash search with exact verification on hash collisions.
 */
export function rabinKarpSearch(text: string, pattern: string): StringMatchResult {
  const n = text.length;
  const m = pattern.length;
  if (m === 0 || m > n) return { algorithm: "rabin-karp", positions: [], comparisons: 0 };

  const base = 256;
  const mod = 1_000_000_007;
  let h = 1;
  for (let i = 0; i < m - 1; i++) {
    h = (h * base) % mod;
  }

  let patHash = 0;
  let winHash = 0;
  for (let i = 0; i < m; i++) {
    patHash = (patHash * base + pattern.charCodeAt(i)) % mod;
    winHash = (winHash * base + text.charCodeAt(i)) % mod;
  }

  const positions: number[] = [];
  let comparisons = 0;
  for (let i = 0; i <= n - m; i++) {
    if (patHash === winHash) {
      let ok = true;
      for (let j = 0; j < m; j++) {
        comparisons++;
        if (text[i + j] !== pattern[j]) {
          ok = false;
          break;
        }
      }
      if (ok) positions.push(i);
    }
    if (i < n - m) {
      winHash = ((winHash - text.charCodeAt(i) * h) % mod + mod) % mod;
      winHash = (winHash * base + text.charCodeAt(i + m)) % mod;
    }
  }

  return { algorithm: "rabin-karp", positions, comparisons };
}

/**
 * Boyer-Moore bad-character heuristic pattern matching.
 */
export function boyerMooreSearch(text: string, pattern: string): StringMatchResult {
  const n = text.length;
  const m = pattern.length;
  if (m === 0 || m > n) return { algorithm: "boyer-moore", positions: [], comparisons: 0 };

  const last = new Map<string, number>();
  for (let i = 0; i < m; i++) {
    last.set(pattern[i]!, i);
  }

  const positions: number[] = [];
  let comparisons = 0;
  let shift = 0;

  while (shift <= n - m) {
    let j = m - 1;
    while (j >= 0) {
      comparisons++;
      if (pattern[j] !== text[shift + j]) break;
      j--;
    }
    if (j < 0) {
      positions.push(shift);
      if (shift + m < n) {
        const nextChar = text[shift + m]!;
        const idx = last.get(nextChar) ?? -1;
        shift += m - idx;
      } else {
        shift += 1;
      }
    } else {
      const badChar = text[shift + j]!;
      const idx = last.get(badChar) ?? -1;
      shift += Math.max(1, j - idx);
    }
  }

  return { algorithm: "boyer-moore", positions, comparisons };
}
