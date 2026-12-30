export interface LikertItemSpec {
  readonly id: string;
  readonly text: string;
  readonly reverseScored?: boolean;
}

export interface LikertAnalysisResult {
  readonly respondentCount: number;
  readonly itemCount: number;
  readonly cronbachAlpha: number;
  readonly itemStats: Array<{
    id: string;
    mean: number;
    stdDev: number;
    correctedItemTotalR: number;
  }>;
  readonly reliabilityLabel: "excellent" | "good" | "acceptable" | "questionable" | "poor";
}

function varianceSample(values: ReadonlyArray<number>): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (values.length - 1);
}

function pearsonR(x: ReadonlyArray<number>, y: ReadonlyArray<number>): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += x[i] ?? 0;
    sy += y[i] ?? 0;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i += 1) {
    const vx = (x[i] ?? 0) - mx;
    const vy = (y[i] ?? 0) - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const denom = Math.sqrt(dx * dy);
  return denom < 1e-12 ? 0 : num / denom;
}

export function analyzeLikertSurvey(
  items: ReadonlyArray<LikertItemSpec>,
  responses: ReadonlyArray<ReadonlyArray<number>>,
  scaleMin = 1,
  scaleMax = 5,
): LikertAnalysisResult {
  const k = items.length;
  const n = responses.length;
  if (k < 2 || n < 2) {
    throw new Error("Require at least 2 items and 2 respondents");
  }

  const scoredCols: number[][] = Array.from({ length: k }, () => []);
  const totals: number[] = [];

  for (const row of responses) {
    let total = 0;
    for (let j = 0; j < k; j += 1) {
      const raw = row[j] ?? scaleMin;
      const spec = items[j]!;
      const val = spec.reverseScored ? scaleMin + scaleMax - raw : raw;
      scoredCols[j]!.push(val);
      total += val;
    }
    totals.push(total);
  }

  const sumItemVar = scoredCols.reduce((acc, col) => acc + varianceSample(col), 0);
  const totalVar = varianceSample(totals);
  const rawAlpha = totalVar < 1e-12 ? 0 : (k / (k - 1)) * (1 - sumItemVar / totalVar);
  const cronbachAlpha = Math.round(rawAlpha * 1000) / 1000;

  const itemStats = items.map((spec, j) => {
    const col = scoredCols[j]!;
    const mean = col.reduce((a, b) => a + b, 0) / n;
    const stdDev = Math.sqrt(varianceSample(col));
    const restTotals = totals.map((t, i) => t - (col[i] ?? 0));
    const correctedItemTotalR = Math.round(pearsonR(col, restTotals) * 1000) / 1000;
    return {
      id: spec.id,
      mean: Math.round(mean * 1000) / 1000,
      stdDev: Math.round(stdDev * 1000) / 1000,
      correctedItemTotalR,
    };
  });

  let reliabilityLabel: LikertAnalysisResult["reliabilityLabel"];
  if (cronbachAlpha >= 0.9) reliabilityLabel = "excellent";
  else if (cronbachAlpha >= 0.8) reliabilityLabel = "good";
  else if (cronbachAlpha >= 0.7) reliabilityLabel = "acceptable";
  else if (cronbachAlpha >= 0.6) reliabilityLabel = "questionable";
  else reliabilityLabel = "poor";

  return {
    respondentCount: n,
    itemCount: k,
    cronbachAlpha,
    itemStats,
    reliabilityLabel,
  };
}

export type PrismaStage =
  | "identified"
  | "deduplicated"
  | "screened_title_abstract"
  | "full_text_assessed"
  | "included"
  | "excluded";

export interface PrismaRecord {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly stage: PrismaStage;
  readonly exclusionReason?: string;
}

export interface PrismaFlowSummary {
  readonly identified: number;
  readonly duplicatesRemoved: number;
  readonly screened: number;
  readonly excludedAtScreening: number;
  readonly fullTextAssessed: number;
  readonly excludedAtFullText: number;
  readonly included: number;
  readonly exclusionReasons: Record<string, number>;
}

export function summarizePrismaFlow(records: ReadonlyArray<PrismaRecord>): PrismaFlowSummary {
  let duplicatesRemoved = 0;
  let excludedAtScreening = 0;
  let excludedAtFullText = 0;
  let included = 0;
  let activeAfterScreen = 0;
  const exclusionReasons: Record<string, number> = {};

  for (const r of records) {
    if (r.stage === "deduplicated") {
      duplicatesRemoved += 1;
    } else if (r.stage === "excluded") {
      const reason = r.exclusionReason ?? "unspecified";
      exclusionReasons[reason] = (exclusionReasons[reason] ?? 0) + 1;
      if (reason.toLowerCase().includes("full-text") || reason.toLowerCase().includes("full text")) {
        excludedAtFullText += 1;
        activeAfterScreen += 1;
      } else {
        excludedAtScreening += 1;
      }
    } else if (r.stage === "full_text_assessed") {
      activeAfterScreen += 1;
    } else if (r.stage === "included") {
      included += 1;
      activeAfterScreen += 1;
    }
  }

  const identified = records.length;
  const screened = identified - duplicatesRemoved;
  return {
    identified,
    duplicatesRemoved,
    screened,
    excludedAtScreening,
    fullTextAssessed: activeAfterScreen,
    excludedAtFullText,
    included,
    exclusionReasons,
  };
}
