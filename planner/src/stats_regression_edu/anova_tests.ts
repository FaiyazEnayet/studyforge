/**
 * Analysis of variance and non-parametric multi-group tests:
 * - One-way ANOVA table with eta-squared / omega-squared effect sizes
 * - Balanced two-way ANOVA (Factor A, Factor B, A x B interaction, residual)
 * - Post-hoc pairwise Tukey-Kramer HSD comparisons
 * - Kruskal-Wallis H test with tie correction
 */

export interface OneWayAnovaResult {
  readonly groups: number;
  readonly totalN: number;
  readonly grandMean: number;
  readonly groupMeans: readonly number[];
  readonly ssBetween: number;
  readonly ssWithin: number;
  readonly ssTotal: number;
  readonly dfBetween: number;
  readonly dfWithin: number;
  readonly msBetween: number;
  readonly msWithin: number;
  readonly fStatistic: number;
  readonly etaSquared: number;
  readonly omegaSquared: number;
}

export interface TwoWayAnovaResult {
  readonly levelsA: number;
  readonly levelsB: number;
  readonly replicatesPerCell: number;
  readonly grandMean: number;
  readonly ssA: number;
  readonly ssB: number;
  readonly ssInteraction: number;
  readonly ssError: number;
  readonly ssTotal: number;
  readonly dfA: number;
  readonly dfB: number;
  readonly dfInteraction: number;
  readonly dfError: number;
  readonly msA: number;
  readonly msB: number;
  readonly msInteraction: number;
  readonly msError: number;
  readonly fA: number;
  readonly fB: number;
  readonly fInteraction: number;
}

export interface TukeyPairComparison {
  readonly groupI: number;
  readonly groupJ: number;
  readonly meanDiff: number;
  readonly standardError: number;
  readonly qStatistic: number;
  readonly halfWidthApprox: number;
  readonly lowerCI: number;
  readonly upperCI: number;
  readonly significantApprox: boolean;
}

export interface KruskalWallisResult {
  readonly groups: number;
  readonly totalN: number;
  readonly hStatisticRaw: number;
  readonly hStatisticTieCorrected: number;
  readonly tieCorrectionFactor: number;
  readonly df: number;
  readonly meanRanks: readonly number[];
}

function mean(arr: readonly number[]): number {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

/**
 * Computes a one-way ANOVA table across k >= 2 numeric groups.
 */
export function oneWayAnova(groups: readonly (readonly number[])[]): OneWayAnovaResult {
  const k = groups.length;
  if (k < 2) throw new Error("One-way ANOVA requires at least 2 groups.");
  let totalN = 0;
  let totalSum = 0;
  for (const g of groups) {
    if (g.length === 0) throw new Error("Groups must be non-empty.");
    totalN += g.length;
    for (const v of g) totalSum += v;
  }
  if (totalN <= k) throw new Error("Need more total observations than groups.");
  const grandMean = totalSum / totalN;
  const groupMeans = groups.map((g) => mean(g));

  let ssBetween = 0;
  let ssWithin = 0;
  for (let i = 0; i < k; i++) {
    const g = groups[i]!;
    const gm = groupMeans[i]!;
    ssBetween += g.length * (gm - grandMean) * (gm - grandMean);
    for (const v of g) {
      ssWithin += (v - gm) * (v - gm);
    }
  }
  const ssTotal = ssBetween + ssWithin;
  const dfBetween = k - 1;
  const dfWithin = totalN - k;
  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;
  const fStatistic = msWithin > 1e-14 ? msBetween / msWithin : Number.POSITIVE_INFINITY;
  const etaSquared = ssTotal > 1e-14 ? ssBetween / ssTotal : 0;
  const omegaSquared =
    ssTotal + msWithin > 1e-14
      ? Math.max(0, (ssBetween - dfBetween * msWithin) / (ssTotal + msWithin))
      : 0;

  return {
    groups: k,
    totalN,
    grandMean,
    groupMeans,
    ssBetween,
    ssWithin,
    ssTotal,
    dfBetween,
    dfWithin,
    msBetween,
    msWithin,
    fStatistic,
    etaSquared,
    omegaSquared,
  };
}

/**
 * Balanced two-way ANOVA with interaction.
 * `cells[a][b]` holds the replicate observations for Factor A level `a` and Factor B level `b`.
 */
export function twoWayAnovaBalanced(
  cells: readonly (readonly (readonly number[])[])[],
): TwoWayAnovaResult {
  const a = cells.length;
  const b = cells[0]?.length ?? 0;
  if (a < 2 || b < 2) throw new Error("Two-way ANOVA requires at least 2 levels per factor.");
  const r = cells[0]![0]?.length ?? 0;
  if (r < 2) throw new Error("Balanced two-way ANOVA with interaction requires >= 2 replicates per cell.");

  let grandSum = 0;
  const cellMeans: number[][] = Array.from({ length: a }, () => new Array<number>(b).fill(0));
  const rowSums = new Array<number>(a).fill(0);
  const colSums = new Array<number>(b).fill(0);

  for (let i = 0; i < a; i++) {
    for (let j = 0; j < b; j++) {
      const cell = cells[i]![j]!;
      if (cell.length !== r) {
        throw new Error("All cells must have the same number of replicates.");
      }
      const s = cell.reduce((acc, v) => acc + v, 0);
      cellMeans[i]![j] = s / r;
      rowSums[i] = rowSums[i]! + s;
      colSums[j] = colSums[j]! + s;
      grandSum += s;
    }
  }

  const totalN = a * b * r;
  const grandMean = grandSum / totalN;

  let ssA = 0;
  for (let i = 0; i < a; i++) {
    const mi = rowSums[i]! / (b * r);
    ssA += b * r * (mi - grandMean) * (mi - grandMean);
  }
  let ssB = 0;
  for (let j = 0; j < b; j++) {
    const mj = colSums[j]! / (a * r);
    ssB += a * r * (mj - grandMean) * (mj - grandMean);
  }
  let ssInteraction = 0;
  let ssError = 0;
  for (let i = 0; i < a; i++) {
    const mi = rowSums[i]! / (b * r);
    for (let j = 0; j < b; j++) {
      const mj = colSums[j]! / (a * r);
      const mij = cellMeans[i]![j]!;
      const intTerm = mij - mi - mj + grandMean;
      ssInteraction += r * intTerm * intTerm;
      for (const v of cells[i]![j]!) {
        ssError += (v - mij) * (v - mij);
      }
    }
  }

  const ssTotal = ssA + ssB + ssInteraction + ssError;
  const dfA = a - 1;
  const dfB = b - 1;
  const dfInteraction = (a - 1) * (b - 1);
  const dfError = a * b * (r - 1);
  const msA = ssA / dfA;
  const msB = ssB / dfB;
  const msInteraction = ssInteraction / dfInteraction;
  const msError = ssError / dfError;

  return {
    levelsA: a,
    levelsB: b,
    replicatesPerCell: r,
    grandMean,
    ssA,
    ssB,
    ssInteraction,
    ssError,
    ssTotal,
    dfA,
    dfB,
    dfInteraction,
    dfError,
    msA,
    msB,
    msInteraction,
    msError,
    fA: msError > 1e-14 ? msA / msError : Number.POSITIVE_INFINITY,
    fB: msError > 1e-14 ? msB / msError : Number.POSITIVE_INFINITY,
    fInteraction: msError > 1e-14 ? msInteraction / msError : Number.POSITIVE_INFINITY,
  };
}

/**
 * Computes approximate studentized-range critical value q_{0.05}(k, df) for
 * Tukey-Kramer HSD post-hoc comparisons.
 */
function approxQCritical05(k: number, df: number): number {
  const baseAsym = 2.77 + 0.56 * Math.log(Math.max(2, k)) + 0.085 * Math.pow(k - 2, 0.72);
  const dfAdj = 1 + (1.6 + 0.35 * Math.log(k)) / Math.max(2, df);
  return baseAsym * dfAdj;
}

/**
 * Post-hoc Tukey-Kramer HSD pairwise comparisons following a one-way ANOVA.
 */
export function tukeyKramerHsd(
  groups: readonly (readonly number[])[],
  qCriticalOverride?: number,
): TukeyPairComparison[] {
  const anova = oneWayAnova(groups);
  const qCrit = qCriticalOverride ?? approxQCritical05(anova.groups, anova.dfWithin);
  const comparisons: TukeyPairComparison[] = [];

  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const ni = groups[i]!.length;
      const nj = groups[j]!.length;
      const diff = anova.groupMeans[i]! - anova.groupMeans[j]!;
      const se = Math.sqrt(0.5 * anova.msWithin * (1 / ni + 1 / nj));
      const qStat = se > 1e-14 ? Math.abs(diff) / se : 0;
      const halfWidth = qCrit * se;
      comparisons.push({
        groupI: i,
        groupJ: j,
        meanDiff: diff,
        standardError: se,
        qStatistic: qStat,
        halfWidthApprox: halfWidth,
        lowerCI: diff - halfWidth,
        upperCI: diff + halfWidth,
        significantApprox: qStat > qCrit,
      });
    }
  }
  return comparisons;
}

/**
 * Kruskal-Wallis non-parametric rank test across k >= 2 independent groups,
 * with exact average-rank tie handling and tie-correction factor.
 */
export function kruskalWallisTest(groups: readonly (readonly number[])[]): KruskalWallisResult {
  const k = groups.length;
  if (k < 2) throw new Error("Kruskal-Wallis requires at least 2 groups.");
  const combined: Array<{ value: number; group: number }> = [];
  for (let g = 0; g < k; g++) {
    if (groups[g]!.length === 0) throw new Error("Groups must be non-empty.");
    for (const v of groups[g]!) combined.push({ value: v, group: g });
  }
  combined.sort((a, b) => a.value - b.value);

  const N = combined.length;
  const rankSums = new Float64Array(k);
  let tieTerm = 0;

  let i = 0;
  while (i < N) {
    let j = i;
    while (j < N && combined[j]!.value === combined[i]!.value) j++;
    const avgRank = 0.5 * (i + 1 + j);
    const t = j - i;
    if (t > 1) tieTerm += t * t * t - t;
    for (let m = i; m < j; m++) {
      rankSums[combined[m]!.group] = rankSums[combined[m]!.group]! + avgRank;
    }
    i = j;
  }

  let sumTerm = 0;
  const meanRanks: number[] = [];
  for (let g = 0; g < k; g++) {
    const ng = groups[g]!.length;
    sumTerm += (rankSums[g]! * rankSums[g]!) / ng;
    meanRanks.push(rankSums[g]! / ng);
  }

  const hRaw = (12 / (N * (N + 1))) * sumTerm - 3 * (N + 1);
  const denom = N * N * N - N;
  const tieCorrectionFactor = denom > 0 ? Math.max(1e-12, 1 - tieTerm / denom) : 1;
  const hTieCorrected = hRaw / tieCorrectionFactor;

  return {
    groups: k,
    totalN: N,
    hStatisticRaw: hRaw,
    hStatisticTieCorrected: hTieCorrected,
    tieCorrectionFactor,
    df: k - 1,
    meanRanks,
  };
}
