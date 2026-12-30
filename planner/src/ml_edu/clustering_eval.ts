import { SeededRng } from "../core/prng.js";

export interface KMeansResult {
  readonly centroids: number[][];
  readonly assignments: number[];
  readonly inertia: number;
  readonly iterations: number;
}

export function runKMeans(
  points: ReadonlyArray<ReadonlyArray<number>>,
  k: number,
  options: { maxIterations?: number; seed?: number } = {},
): KMeansResult {
  if (points.length === 0 || k <= 0) throw new Error("Require non-empty points and k > 0");
  const maxIter = options.maxIterations ?? 50;
  const dim = points[0]?.length ?? 0;
  const rng = new SeededRng(options.seed ?? 42);

  const chosen = new Set<number>();
  const centroids: number[][] = [];
  while (centroids.length < Math.min(k, points.length)) {
    const idx = rng.nextInt(0, points.length - 1);
    if (!chosen.has(idx)) {
      chosen.add(idx);
      centroids.push([...(points[idx] ?? [])]);
    }
  }

  let assignments = Array.from({ length: points.length }, () => 0);
  let iterations = 0;

  for (let iter = 0; iter < maxIter; iter += 1) {
    iterations = iter + 1;
    let changed = false;
    const nextAssignments: number[] = [];

    for (let p = 0; p < points.length; p += 1) {
      const pt = points[p]!;
      let bestC = 0;
      let bestDist = Infinity;
      for (let c = 0; c < centroids.length; c += 1) {
        let d = 0;
        for (let j = 0; j < dim; j += 1) {
          const diff = (pt[j] ?? 0) - (centroids[c]![j] ?? 0);
          d += diff * diff;
        }
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }
      nextAssignments.push(bestC);
      if (bestC !== assignments[p]) changed = true;
    }
    assignments = nextAssignments;

    const sums = centroids.map(() => Array.from({ length: dim }, () => 0));
    const counts = centroids.map(() => 0);
    for (let p = 0; p < points.length; p += 1) {
      const c = assignments[p]!;
      counts[c] = (counts[c] ?? 0) + 1;
      for (let j = 0; j < dim; j += 1) {
        sums[c]![j] = (sums[c]![j] ?? 0) + (points[p]![j] ?? 0);
      }
    }
    for (let c = 0; c < centroids.length; c += 1) {
      const cnt = counts[c] ?? 0;
      if (cnt > 0) {
        centroids[c] = sums[c]!.map((s) => s / cnt);
      }
    }
    if (!changed) break;
  }

  let inertia = 0;
  for (let p = 0; p < points.length; p += 1) {
    const pt = points[p]!;
    const c = centroids[assignments[p]!]!;
    for (let j = 0; j < dim; j += 1) {
      const diff = (pt[j] ?? 0) - (c[j] ?? 0);
      inertia += diff * diff;
    }
  }
  return { centroids, assignments, inertia: Math.round(inertia * 10000) / 10000, iterations };
}

export function principalComponentPowerIteration(
  matrix: ReadonlyArray<ReadonlyArray<number>>,
  iterations = 40,
): { eigenvalue: number; eigenvector: number[] } {
  const n = matrix.length;
  const dim = matrix[0]?.length ?? 0;
  const mean = Array.from({ length: dim }, (_, j) =>
    matrix.reduce((acc, row) => acc + (row[j] ?? 0), 0) / Math.max(1, n),
  );
  const centered = matrix.map((row) => row.map((v, j) => v - (mean[j] ?? 0)));

  const cov: number[][] = Array.from({ length: dim }, () => Array.from({ length: dim }, () => 0));
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < dim; i += 1) {
    for (let j = 0; j < dim; j += 1) {
      let sum = 0;
      for (const row of centered) {
        sum += (row[i] ?? 0) * (row[j] ?? 0);
      }
      cov[i]![j] = sum / denom;
    }
  }

  let v: number[] = Array.from({ length: dim }, (_, i) => (i === 0 ? 1 : 0.5));
  const norm = (vec: number[]): number => Math.sqrt(vec.reduce((a, x) => a + x * x, 0)) || 1;
  let nv = norm(v);
  v = v.map((x) => x / nv);

  for (let iter = 0; iter < iterations; iter += 1) {
    const next = Array.from({ length: dim }, (_, i) =>
      cov[i]!.reduce((acc, cij, j) => acc + cij * (v[j] ?? 0), 0),
    );
    nv = norm(next);
    v = next.map((x) => x / nv);
  }

  const cv = Array.from({ length: dim }, (_, i) =>
    cov[i]!.reduce((acc, cij, j) => acc + cij * (v[j] ?? 0), 0),
  );
  const eigenvalue = cv.reduce((acc, val, i) => acc + val * (v[i] ?? 0), 0);
  return {
    eigenvalue: Math.round(eigenvalue * 10000) / 10000,
    eigenvector: v.map((x) => Math.round(x * 10000) / 10000),
  };
}

export interface BinaryMetrics {
  readonly tp: number;
  readonly fp: number;
  readonly tn: number;
  readonly fn: number;
  readonly accuracy: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export function computeConfusionMetrics(
  actual: ReadonlyArray<0 | 1>,
  predicted: ReadonlyArray<0 | 1>,
): BinaryMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const n = Math.min(actual.length, predicted.length);
  for (let i = 0; i < n; i += 1) {
    const a = actual[i];
    const p = predicted[i];
    if (a === 1 && p === 1) tp += 1;
    else if (a === 0 && p === 1) fp += 1;
    else if (a === 0 && p === 0) tn += 1;
    else fn += 1;
  }
  const accuracy = n === 0 ? 0 : (tp + tn) / n;
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const r4 = (x: number) => Math.round(x * 10000) / 10000;
  return { tp, fp, tn, fn, accuracy: r4(accuracy), precision: r4(precision), recall: r4(recall), f1: r4(f1) };
}

export function computeRocAuc(
  actual: ReadonlyArray<0 | 1>,
  scores: ReadonlyArray<number>,
): number {
  const pairs = actual.map((label, i) => ({ label, score: scores[i] ?? 0 }));
  pairs.sort((a, b) => b.score - a.score);
  const pos = pairs.filter((p) => p.label === 1).length;
  const neg = pairs.length - pos;
  if (pos === 0 || neg === 0) return 0;

  let tp = 0;
  let fp = 0;
  let prevTp = 0;
  let prevFp = 0;
  let area = 0;

  for (const p of pairs) {
    if (p.label === 1) tp += 1;
    else fp += 1;
    area += ((fp - prevFp) / neg) * ((tp + prevTp) / (2 * pos));
    prevTp = tp;
    prevFp = fp;
  }
  return Math.round(area * 10000) / 10000;
}
