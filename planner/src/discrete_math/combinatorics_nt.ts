export function permutationsCount(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let res = 1;
  for (let i = 0; i < k; i += 1) res *= n - i;
  return res;
}

export function combinationsCount(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const r = Math.min(k, n - k);
  let num = 1;
  let den = 1;
  for (let i = 1; i <= r; i += 1) {
    num *= n - r + i;
    den *= i;
  }
  return Math.round(num / den);
}

export function catalanNumber(n: number): number {
  if (n < 0) return 0;
  return Math.round(combinationsCount(2 * n, n) / (n + 1));
}

export function stirlingSecondKind(n: number, k: number): number {
  if (n === 0 && k === 0) return 1;
  if (n === 0 || k === 0 || k > n) return 0;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: k + 1 }, () => 0),
  );
  dp[0]![0] = 1;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= Math.min(i, k); j += 1) {
      dp[i]![j] = j * (dp[i - 1]![j] ?? 0) + (dp[i - 1]![j - 1] ?? 0);
    }
  }
  return dp[n]![k] ?? 0;
}

export function sievePrimes(limit: number): number[] {
  if (limit < 2) return [];
  const isPrime = Array.from({ length: limit + 1 }, () => true);
  isPrime[0] = false;
  isPrime[1] = false;
  for (let p = 2; p * p <= limit; p += 1) {
    if (isPrime[p]) {
      for (let m = p * p; m <= limit; m += p) isPrime[m] = false;
    }
  }
  const primes: number[] = [];
  for (let i = 2; i <= limit; i += 1) {
    if (isPrime[i]) primes.push(i);
  }
  return primes;
}

export function eulerTotient(n: number): number {
  if (n <= 0) throw new Error("eulerTotient expects positive integer");
  let result = n;
  let temp = n;
  for (let p = 2; p * p <= temp; p += 1) {
    if (temp % p === 0) {
      while (temp % p === 0) temp /= p;
      result -= Math.floor(result / p);
    }
  }
  if (temp > 1) result -= Math.floor(result / temp);
  return result;
}

export function mobiusFunction(n: number): -1 | 0 | 1 {
  if (n <= 0) throw new Error("mobiusFunction expects positive integer");
  if (n === 1) return 1;
  let temp = n;
  let primeFactors = 0;
  for (let p = 2; p * p <= temp; p += 1) {
    if (temp % p === 0) {
      temp /= p;
      if (temp % p === 0) return 0;
      primeFactors += 1;
    }
  }
  if (temp > 1) primeFactors += 1;
  return primeFactors % 2 === 0 ? 1 : -1;
}

export function greedyGraphColoring(
  nodes: ReadonlyArray<string>,
  edges: ReadonlyArray<readonly [string, string]>,
): { colors: Record<string, number>; chromaticUpperBound: number } {
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n, new Set());
  for (const [u, v] of edges) {
    adj.get(u)?.add(v);
    adj.get(v)?.add(u);
  }
  const colors: Record<string, number> = {};
  let maxColor = -1;
  for (const u of nodes) {
    const used = new Set<number>();
    for (const v of adj.get(u) ?? []) {
      const c = colors[v];
      if (c !== undefined) used.add(c);
    }
    let color = 0;
    while (used.has(color)) color += 1;
    colors[u] = color;
    if (color > maxColor) maxColor = color;
  }
  return { colors, chromaticUpperBound: maxColor + 1 };
}

export function maxBipartiteMatching(
  leftNodes: ReadonlyArray<string>,
  adj: Readonly<Record<string, ReadonlyArray<string>>>,
): { size: number; pairs: Array<[string, string]> } {
  const matchRight = new Map<string, string>();

  const dfs = (u: string, seen: Set<string>): boolean => {
    for (const v of adj[u] ?? []) {
      if (seen.has(v)) continue;
      seen.add(v);
      const assigned = matchRight.get(v);
      if (assigned === undefined || dfs(assigned, seen)) {
        matchRight.set(v, u);
        return true;
      }
    }
    return false;
  };

  for (const u of leftNodes) {
    dfs(u, new Set<string>());
  }
  const pairs: Array<[string, string]> = [];
  for (const [right, left] of matchRight.entries()) {
    pairs.push([left, right]);
  }
  return { size: pairs.length, pairs };
}
