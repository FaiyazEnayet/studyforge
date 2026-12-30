/**
 * Relational query optimizer utilities:
 * - Equi-depth histogram selectivity estimation
 * - Join cost models (nested loop, hash join, sort-merge join)
 * - Selinger-style dynamic programming join ordering optimizer
 */

export interface RelationStats {
  readonly name: string;
  readonly rowCount: number;
  readonly pageCount: number;
  readonly distinctValues: Readonly<Record<string, number>>;
}

export interface JoinEdge {
  readonly left: string;
  readonly right: string;
  readonly leftKey: string;
  readonly rightKey: string;
}

export interface HistogramBucket {
  readonly lower: number;
  readonly upper: number;
  readonly count: number;
  readonly distinctCount: number;
}

export interface JoinPlanNode {
  readonly relations: readonly string[];
  readonly method: "scan" | "hash-join" | "sort-merge" | "nested-loop";
  readonly estimatedRows: number;
  readonly cumulativeCost: number;
  readonly left?: JoinPlanNode;
  readonly right?: JoinPlanNode;
}

/**
 * Builds an equi-depth numeric histogram over sorted values.
 */
export function buildEquiDepthHistogram(
  values: readonly number[],
  numBuckets: number,
): HistogramBucket[] {
  if (values.length === 0 || numBuckets < 1) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const bucketSize = Math.ceil(sorted.length / numBuckets);
  const buckets: HistogramBucket[] = [];

  for (let i = 0; i < sorted.length; i += bucketSize) {
    const slice = sorted.slice(i, i + bucketSize);
    const distinct = new Set(slice).size;
    buckets.push({
      lower: slice[0]!,
      upper: slice[slice.length - 1]!,
      count: slice.length,
      distinctCount: distinct,
    });
  }
  return buckets;
}

/**
 * Estimates equality selectivity P(x = target) from an equi-depth histogram.
 */
export function estimateHistogramEqualitySelectivity(
  buckets: readonly HistogramBucket[],
  target: number,
): number {
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (total === 0) return 0;
  for (const b of buckets) {
    if (target >= b.lower && target <= b.upper) {
      const expected = b.count / Math.max(1, b.distinctCount);
      return expected / total;
    }
  }
  return 0;
}

/**
 * Estimates range selectivity P(low <= x <= high) assuming uniform distribution inside each bucket.
 */
export function estimateHistogramRangeSelectivity(
  buckets: readonly HistogramBucket[],
  low: number,
  high: number,
): number {
  if (low > high) return 0;
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (total === 0) return 0;
  let matched = 0;
  for (const b of buckets) {
    if (high < b.lower || low > b.upper) continue;
    const width = b.upper - b.lower;
    if (width <= 1e-12) {
      matched += b.count;
    } else {
      const ovLo = Math.max(low, b.lower);
      const ovHi = Math.min(high, b.upper);
      matched += b.count * Math.max(0, (ovHi - ovLo) / width);
    }
  }
  return Math.min(1, matched / total);
}

/**
 * Computes I/O + CPU cost for the cheapest physical join algorithm between two inputs.
 */
export function chooseBestJoinMethod(
  leftRows: number,
  rightRows: number,
  pageCapacity = 100,
): { method: "hash-join" | "sort-merge" | "nested-loop"; cost: number } {
  const leftPages = Math.max(1, Math.ceil(leftRows / pageCapacity));
  const rightPages = Math.max(1, Math.ceil(rightRows / pageCapacity));
  const smallPages = Math.min(leftPages, rightPages);
  const largePages = Math.max(leftPages, rightPages);

  const nestedLoopCost = smallPages + smallPages * largePages;
  const hashJoinCost = 3 * (leftPages + rightPages);
  const sortMergeCost =
    leftPages * Math.log2(Math.max(2, leftPages)) +
    rightPages * Math.log2(Math.max(2, rightPages)) +
    leftPages +
    rightPages;

  let bestMethod: "hash-join" | "sort-merge" | "nested-loop" = "hash-join";
  let bestCost = hashJoinCost;
  if (sortMergeCost < bestCost) {
    bestMethod = "sort-merge";
    bestCost = sortMergeCost;
  }
  if (nestedLoopCost < bestCost) {
    bestMethod = "nested-loop";
    bestCost = nestedLoopCost;
  }
  return { method: bestMethod, cost: bestCost };
}

/**
 * Selinger-style bottom-up DP join ordering optimizer over subsets of relations.
 */
export function optimizeJoinOrderDp(
  relations: readonly RelationStats[],
  joins: readonly JoinEdge[],
): JoinPlanNode {
  const n = relations.length;
  if (n === 0) throw new Error("At least one relation is required.");
  if (n > 14) throw new RangeError("DP join optimizer supports up to 14 relations.");

  const relMap = new Map<string, number>();
  relations.forEach((r, i) => relMap.set(r.name, i));

  const dp = new Map<number, JoinPlanNode>();
  for (let i = 0; i < n; i++) {
    const r = relations[i]!;
    dp.set(1 << i, {
      relations: [r.name],
      method: "scan",
      estimatedRows: r.rowCount,
      cumulativeCost: r.pageCount,
    });
  }

  function joinSelectivity(maskA: number, maskB: number): number | null {
    let sel = 1;
    let found = false;
    for (const j of joins) {
      const ia = relMap.get(j.left);
      const ib = relMap.get(j.right);
      if (ia === undefined || ib === undefined) continue;
      const cross =
        ((maskA & (1 << ia)) !== 0 && (maskB & (1 << ib)) !== 0) ||
        ((maskA & (1 << ib)) !== 0 && (maskB & (1 << ia)) !== 0);
      if (cross) {
        found = true;
        const da = relations[ia]!.distinctValues[j.leftKey] ?? 10;
        const db = relations[ib]!.distinctValues[j.rightKey] ?? 10;
        sel *= 1 / Math.max(1, Math.max(da, db));
      }
    }
    return found ? sel : null;
  }

  const fullMask = (1 << n) - 1;
  for (let size = 2; size <= n; size++) {
    for (let mask = 1; mask <= fullMask; mask++) {
      // Popcount check
      let bits = 0;
      let tmp = mask;
      while (tmp > 0) {
        bits += tmp & 1;
        tmp >>= 1;
      }
      if (bits !== size) continue;

      let best: JoinPlanNode | null = null;
      for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
        const other = mask ^ sub;
        if (sub > other) continue;
        const left = dp.get(sub);
        const right = dp.get(other);
        if (!left || !right) continue;

        const sel = joinSelectivity(sub, other);
        // Penalize cross products slightly unless no join predicate exists
        const effectiveSel = sel ?? 1.0;
        const estRows = Math.max(1, Math.round(left.estimatedRows * right.estimatedRows * effectiveSel));
        const { method, cost } = chooseBestJoinMethod(left.estimatedRows, right.estimatedRows);
        const crossPenalty = sel === null ? 1e6 : 0;
        const totalCost = left.cumulativeCost + right.cumulativeCost + cost + crossPenalty;

        if (!best || totalCost < best.cumulativeCost) {
          best = {
            relations: [...left.relations, ...right.relations],
            method,
            estimatedRows: estRows,
            cumulativeCost: totalCost,
            left,
            right,
          };
        }
      }
      if (best) dp.set(mask, best);
    }
  }

  return dp.get(fullMask)!;
}
