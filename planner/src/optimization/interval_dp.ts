/**
 * Exact weighted interval scheduling via dynamic programming with binary search
 * predecessor lookup, break-buffer enforcement, and marginal shadow-price
 * sensitivity analysis.
 */

export interface WeightedInterval {
  readonly id: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly value: number;
  readonly topicId?: string;
}

export interface IntervalScheduleSolution {
  readonly selected: readonly WeightedInterval[];
  readonly totalValue: number;
  readonly totalMinutes: number;
  readonly discardedIds: readonly string[];
}

export interface ShadowPriceEntry {
  readonly intervalId: string;
  readonly marginalValueLost: number;
  readonly isBinding: boolean;
}

/**
 * Solve exact weighted interval scheduling maximizing total value while
 * keeping at least `minBreakMinutes` between any two selected intervals.
 */
export function solveWeightedIntervalScheduling(
  intervals: readonly WeightedInterval[],
  minBreakMinutes = 0,
): IntervalScheduleSolution {
  if (intervals.length === 0) {
    return { selected: [], totalValue: 0, totalMinutes: 0, discardedIds: [] };
  }

  const gap = Math.max(0, minBreakMinutes);
  const sorted = [...intervals]
    .filter((iv) => iv.endMinute > iv.startMinute && iv.value > 0)
    .sort((a, b) => a.endMinute - b.endMinute || a.startMinute - b.startMinute);

  const n = sorted.length;
  if (n === 0) {
    return {
      selected: [],
      totalValue: 0,
      totalMinutes: 0,
      discardedIds: intervals.map((i) => i.id),
    };
  }

  const pred = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    const target = sorted[i]!.startMinute - gap;
    let lo = 0;
    let hi = i - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]!.endMinute <= target) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    pred[i] = best;
  }

  const dp = new Array<number>(n).fill(0);
  const take = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i += 1) {
    const includeVal = sorted[i]!.value + (pred[i]! >= 0 ? dp[pred[i]!]! : 0);
    const excludeVal = i > 0 ? dp[i - 1]! : 0;
    if (includeVal > excludeVal) {
      dp[i] = includeVal;
      take[i] = true;
    } else {
      dp[i] = excludeVal;
      take[i] = false;
    }
  }

  const selected: WeightedInterval[] = [];
  let cursor = n - 1;
  while (cursor >= 0) {
    if (take[cursor]) {
      selected.push(sorted[cursor]!);
      cursor = pred[cursor]!;
    } else {
      cursor -= 1;
    }
  }
  selected.reverse();

  const selectedIds = new Set(selected.map((s) => s.id));
  const discardedIds = intervals.filter((iv) => !selectedIds.has(iv.id)).map((iv) => iv.id);
  const totalMinutes = selected.reduce((sum, s) => sum + (s.endMinute - s.startMinute), 0);

  return {
    selected,
    totalValue: Math.round(dp[n - 1]! * 10000) / 10000,
    totalMinutes,
    discardedIds,
  };
}

/**
 * Compute exact shadow price (opportunity cost) for each selected interval by
 * re-solving without it.
 */
export function computeIntervalShadowPrices(
  intervals: readonly WeightedInterval[],
  minBreakMinutes = 0,
): ShadowPriceEntry[] {
  const baseline = solveWeightedIntervalScheduling(intervals, minBreakMinutes);
  const results: ShadowPriceEntry[] = [];

  for (const iv of baseline.selected) {
    const reduced = intervals.filter((item) => item.id !== iv.id);
    const alt = solveWeightedIntervalScheduling(reduced, minBreakMinutes);
    const lost = Math.round((baseline.totalValue - alt.totalValue) * 10000) / 10000;
    results.push({
      intervalId: iv.id,
      marginalValueLost: Math.max(0, lost),
      isBinding: lost > 1e-6,
    });
  }

  return results.sort((a, b) => b.marginalValueLost - a.marginalValueLost);
}
