/**
 * Longitudinal semester cohort tracker and burnout hazard survival analysis:
 * - Kaplan-Meier product-limit survival curve with Greenwood standard errors
 * - Log-rank two-sample survival comparison statistic
 * - Weekly semester retention cohort matrix builder
 */

export interface SurvivalObservation {
  readonly timeWeeks: number;
  readonly eventOccurred: boolean; // true = burnout/dropout event, false = right-censored
  readonly group?: string;
}

export interface KaplanMeierPoint {
  readonly timeWeeks: number;
  readonly atRisk: number;
  readonly events: number;
  readonly censored: number;
  readonly survivalProb: number;
  readonly standardError: number;
  readonly ciLower: number;
  readonly ciUpper: number;
}

export interface KaplanMeierResult {
  readonly curve: readonly KaplanMeierPoint[];
  readonly medianSurvivalWeeks: number | null;
  readonly totalSubjects: number;
  readonly totalEvents: number;
}

export interface CohortWeekRecord {
  readonly cohortId: string;
  readonly weekIndex: number; // 0..N
  readonly activeCount: number;
}

export interface CohortRetentionMatrix {
  readonly cohorts: readonly string[];
  readonly maxWeek: number;
  readonly initialSizes: Readonly<Record<string, number>>;
  readonly retentionPct: Readonly<Record<string, readonly number[]>>;
}

/**
 * Computes Kaplan-Meier survival curve with Greenwood variance and 95% confidence bounds.
 */
export function computeKaplanMeierCurve(
  observations: readonly SurvivalObservation[],
): KaplanMeierResult {
  if (observations.length === 0) {
    return { curve: [], medianSurvivalWeeks: null, totalSubjects: 0, totalEvents: 0 };
  }
  const timeMap = new Map<number, { events: number; censored: number }>();
  let totalEvents = 0;
  for (const obs of observations) {
    const entry = timeMap.get(obs.timeWeeks) ?? { events: 0, censored: 0 };
    if (obs.eventOccurred) {
      entry.events++;
      totalEvents++;
    } else {
      entry.censored++;
    }
    timeMap.set(obs.timeWeeks, entry);
  }

  const times = Array.from(timeMap.keys()).sort((a, b) => a - b);
  let atRisk = observations.length;
  let surv = 1.0;
  let greenwoodSum = 0;
  let medianSurvivalWeeks: number | null = null;
  const curve: KaplanMeierPoint[] = [];

  for (const t of times) {
    const { events, censored } = timeMap.get(t)!;
    if (events > 0 && atRisk > 0) {
      surv *= 1 - events / atRisk;
      if (atRisk > events) {
        greenwoodSum += events / (atRisk * (atRisk - events));
      }
      if (medianSurvivalWeeks === null && surv <= 0.5) {
        medianSurvivalWeeks = t;
      }
    }
    const se = surv * Math.sqrt(Math.max(0, greenwoodSum));
    const margin = 1.96 * se;
    curve.push({
      timeWeeks: t,
      atRisk,
      events,
      censored,
      survivalProb: surv,
      standardError: se,
      ciLower: Math.max(0, surv - margin),
      ciUpper: Math.min(1, surv + margin),
    });
    atRisk -= events + censored;
  }

  return {
    curve,
    medianSurvivalWeeks,
    totalSubjects: observations.length,
    totalEvents,
  };
}

/**
 * Computes the Mantel-Cox log-rank chi-squared statistic comparing survival between two groups.
 */
export function computeLogRankStatistic(
  groupA: readonly SurvivalObservation[],
  groupB: readonly SurvivalObservation[],
): { chiSquared: number; observedA: number; expectedA: number; hazardRatioApprox: number } {
  const timesSet = new Set<number>();
  for (const o of groupA) if (o.eventOccurred) timesSet.add(o.timeWeeks);
  for (const o of groupB) if (o.eventOccurred) timesSet.add(o.timeWeeks);
  const times = Array.from(timesSet).sort((a, b) => a - b);

  let obsA = 0;
  let expA = 0;
  let obsB = 0;
  let expB = 0;
  let variance = 0;

  for (const t of times) {
    let nA = 0;
    let dA = 0;
    let nB = 0;
    let dB = 0;
    for (const o of groupA) {
      if (o.timeWeeks >= t) nA++;
      if (o.timeWeeks === t && o.eventOccurred) dA++;
    }
    for (const o of groupB) {
      if (o.timeWeeks >= t) nB++;
      if (o.timeWeeks === t && o.eventOccurred) dB++;
    }
    const n = nA + nB;
    const d = dA + dB;
    if (n <= 1 || d === 0) continue;

    const eA = (nA * d) / n;
    const eB = (nB * d) / n;
    obsA += dA;
    expA += eA;
    obsB += dB;
    expB += eB;
    variance += (nA * nB * d * (n - d)) / (n * n * (n - 1));
  }

  const chiSquared = variance > 1e-12 ? ((obsA - expA) * (obsA - expA)) / variance : 0;
  const rateA = expA > 1e-12 ? obsA / expA : 1;
  const rateB = expB > 1e-12 ? obsB / expB : 1;
  const hazardRatioApprox = rateB > 1e-12 ? rateA / rateB : Number.POSITIVE_INFINITY;

  return { chiSquared, observedA: obsA, expectedA: expA, hazardRatioApprox };
}

/**
 * Builds a weekly cohort retention percentage matrix from longitudinal counts.
 */
export function buildCohortRetentionMatrix(
  records: readonly CohortWeekRecord[],
): CohortRetentionMatrix {
  const cohortSet = new Set<string>();
  let maxWeek = 0;
  const map = new Map<string, Map<number, number>>();

  for (const r of records) {
    cohortSet.add(r.cohortId);
    if (r.weekIndex > maxWeek) maxWeek = r.weekIndex;
    if (!map.has(r.cohortId)) map.set(r.cohortId, new Map());
    map.get(r.cohortId)!.set(r.weekIndex, r.activeCount);
  }

  const cohorts = Array.from(cohortSet).sort();
  const initialSizes: Record<string, number> = {};
  const retentionPct: Record<string, number[]> = {};

  for (const c of cohorts) {
    const weeks = map.get(c)!;
    const base = weeks.get(0) ?? 0;
    initialSizes[c] = base;
    const row: number[] = [];
    for (let w = 0; w <= maxWeek; w++) {
      const active = weeks.get(w);
      if (active === undefined || base <= 0) row.push(0);
      else row.push(Math.round((active / base) * 1000) / 10);
    }
    retentionPct[c] = row;
  }

  return { cohorts, maxWeek, initialSizes, retentionPct };
}
