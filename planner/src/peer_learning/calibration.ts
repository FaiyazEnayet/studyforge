/**
 * Peer review rubrics and inter-rater agreement metrics:
 * Cohen's kappa, linearly/quadratically weighted kappa, Fleiss' kappa,
 * ICC(2,1) two-way random absolute agreement, and rubric calibration scorer.
 */

export interface RubricCriterionScore {
  readonly criterionId: string;
  readonly score: number;
  readonly maxScore: number;
  readonly weight?: number;
  readonly comment?: string;
}

export interface PeerReviewSubmission {
  readonly reviewId: string;
  readonly reviewerId: string;
  readonly artifactId: string;
  readonly scores: readonly RubricCriterionScore[];
  readonly submittedAtMs: number;
}

export interface AgreementSummary {
  readonly metric: "cohen_kappa" | "weighted_kappa" | "fleiss_kappa" | "icc_2_1";
  readonly value: number;
  readonly interpretation: "poor" | "slight" | "fair" | "moderate" | "substantial" | "almost_perfect";
  readonly sampleSize: number;
}

export interface CalibratedArtifactScore {
  readonly artifactId: string;
  readonly rawMean: number;
  readonly calibratedMean: number;
  readonly spread: number;
  readonly reviewerCount: number;
  readonly needsTiebreak: boolean;
}

export function interpretAgreement(value: number): AgreementSummary["interpretation"] {
  if (value < 0) return "poor";
  if (value < 0.21) return "slight";
  if (value < 0.41) return "fair";
  if (value < 0.61) return "moderate";
  if (value < 0.81) return "substantial";
  return "almost_perfect";
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Compute unweighted Cohen's kappa for two raters assigning categorical labels.
 */
export function computeCohensKappa(
  raterA: readonly string[],
  raterB: readonly string[],
): AgreementSummary {
  if (raterA.length !== raterB.length || raterA.length === 0) {
    throw new Error("Rater vectors must be non-empty and equal length");
  }
  const n = raterA.length;
  const categories = [...new Set([...raterA, ...raterB])];
  let agree = 0;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const a = raterA[i]!;
    const b = raterB[i]!;
    if (a === b) agree++;
    countA.set(a, (countA.get(a) ?? 0) + 1);
    countB.set(b, (countB.get(b) ?? 0) + 1);
  }

  const po = agree / n;
  let pe = 0;
  for (const c of categories) {
    pe += ((countA.get(c) ?? 0) / n) * ((countB.get(c) ?? 0) / n);
  }

  const kappa = Math.abs(1 - pe) < 1e-12 ? (po === 1 ? 1 : 0) : (po - pe) / (1 - pe);
  const rounded = round4(kappa);
  return {
    metric: "cohen_kappa",
    value: rounded,
    interpretation: interpretAgreement(rounded),
    sampleSize: n,
  };
}

/**
 * Compute linearly or quadratically weighted Cohen's kappa for ordinal scores.
 */
export function computeWeightedKappa(
  raterA: readonly number[],
  raterB: readonly number[],
  weighting: "linear" | "quadratic" = "quadratic",
): AgreementSummary {
  if (raterA.length !== raterB.length || raterA.length === 0) {
    throw new Error("Rater vectors must be non-empty and equal length");
  }
  const n = raterA.length;
  const levels = [...new Set([...raterA, ...raterB])].sort((a, b) => a - b);
  if (levels.length === 1) {
    return {
      metric: "weighted_kappa",
      value: 1,
      interpretation: "almost_perfect",
      sampleSize: n,
    };
  }
  const k = levels.length;
  const idx = new Map<number, number>();
  levels.forEach((lv, i) => idx.set(lv, i));

  const observed: number[][] = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const margA = Array<number>(k).fill(0);
  const margB = Array<number>(k).fill(0);

  for (let i = 0; i < n; i++) {
    const a = idx.get(raterA[i]!)!;
    const b = idx.get(raterB[i]!)!;
    observed[a]![b] = observed[a]![b]! + 1;
    margA[a] = margA[a]! + 1;
    margB[b] = margB[b]! + 1;
  }

  const span = levels[k - 1]! - levels[0]!;
  let num = 0;
  let den = 0;

  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      const diff = Math.abs(levels[i]! - levels[j]!) / span;
      const w = weighting === "quadratic" ? diff * diff : diff;
      const o = observed[i]![j]! / n;
      const e = (margA[i]! / n) * (margB[j]! / n);
      num += w * o;
      den += w * e;
    }
  }

  const value = den < 1e-12 ? (num === 0 ? 1 : 0) : 1 - num / den;
  const rounded = round4(value);
  return {
    metric: "weighted_kappa",
    value: rounded,
    interpretation: interpretAgreement(rounded),
    sampleSize: n,
  };
}

/**
 * Compute Fleiss' kappa for multiple raters assigning subjects to categories.
 * Each row of `countsMatrix` is a subject; each column is the count of raters
 * who chose that category. Every subject must have the same total rater count.
 */
export function computeFleissKappa(countsMatrix: readonly (readonly number[])[]): AgreementSummary {
  const N = countsMatrix.length;
  if (N === 0) throw new Error("countsMatrix must be non-empty");
  const k = countsMatrix[0]!.length;
  if (k < 2) throw new Error("Fleiss' kappa requires at least 2 categories");

  const n = countsMatrix[0]!.reduce((s, v) => s + v, 0);
  if (n < 2) throw new Error("Fleiss' kappa requires at least 2 raters per subject");

  const colSums = Array<number>(k).fill(0);
  let pBarSum = 0;

  for (const row of countsMatrix) {
    if (row.length !== k) throw new Error("All rows must have the same number of categories");
    const rowSum = row.reduce((s, v) => s + v, 0);
    if (rowSum !== n) throw new Error("All subjects must have the same number of raters");
    let sqSum = 0;
    for (let j = 0; j < k; j++) {
      const c = row[j]!;
      colSums[j] = colSums[j]! + c;
      sqSum += c * c;
    }
    pBarSum += (sqSum - n) / (n * (n - 1));
  }

  const pBar = pBarSum / N;
  let pe = 0;
  for (let j = 0; j < k; j++) {
    const pj = colSums[j]! / (N * n);
    pe += pj * pj;
  }

  const kappa = Math.abs(1 - pe) < 1e-12 ? (pBar === 1 ? 1 : 0) : (pBar - pe) / (1 - pe);
  const rounded = round4(kappa);
  return {
    metric: "fleiss_kappa",
    value: rounded,
    interpretation: interpretAgreement(rounded),
    sampleSize: N,
  };
}

/**
 * Compute ICC(2,1) (two-way random effects, absolute agreement, single rater).
 * Rows represent targets/artifacts, columns represent raters.
 */
export function computeIcc21(matrix: readonly (readonly number[])[]): AgreementSummary {
  const n = matrix.length;
  if (n < 2) throw new Error("ICC(2,1) requires at least 2 targets");
  const k = matrix[0]!.length;
  if (k < 2) throw new Error("ICC(2,1) requires at least 2 raters");

  let grandSum = 0;
  const rowMeans: number[] = [];
  const colSums = Array<number>(k).fill(0);

  for (const row of matrix) {
    if (row.length !== k) throw new Error("All rows must have equal rater counts");
    let rs = 0;
    for (let j = 0; j < k; j++) {
      const v = row[j]!;
      rs += v;
      colSums[j] = colSums[j]! + v;
      grandSum += v;
    }
    rowMeans.push(rs / k);
  }

  const grandMean = grandSum / (n * k);
  const colMeans = colSums.map((s) => s / n);

  let ssr = 0;
  let ssc = 0;
  let sse = 0;

  for (let i = 0; i < n; i++) {
    const dr = rowMeans[i]! - grandMean;
    ssr += k * dr * dr;
  }
  for (let j = 0; j < k; j++) {
    const dc = colMeans[j]! - grandMean;
    ssc += n * dc * dc;
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < k; j++) {
      const e = matrix[i]![j]! - rowMeans[i]! - colMeans[j]! + grandMean;
      sse += e * e;
    }
  }

  const msr = ssr / (n - 1);
  const msc = ssc / (k - 1);
  const mse = sse / ((n - 1) * (k - 1));
  const denom = msr + (k - 1) * mse + (k * (msc - mse)) / n;
  const icc = Math.abs(denom) < 1e-12 ? (msr > 0 ? 1 : 0) : (msr - mse) / denom;
  const rounded = round4(Math.max(-1, Math.min(1, icc)));
  return {
    metric: "icc_2_1",
    value: rounded,
    interpretation: interpretAgreement(rounded),
    sampleSize: n,
  };
}

/**
 * Compute normalized weighted rubric score in [0, 100] for a single review.
 */
export function scoreRubricSubmission(submission: PeerReviewSubmission): number {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const s of submission.scores) {
    if (s.maxScore <= 0) continue;
    const w = s.weight ?? 1;
    if (w <= 0) continue;
    const clamped = Math.max(0, Math.min(s.maxScore, s.score));
    weightedSum += (clamped / s.maxScore) * w;
    totalWeight += w;
  }
  if (totalWeight <= 0) return 0;
  return round4((weightedSum / totalWeight) * 100);
}

/**
 * Estimate each reviewer's leniency/severity bias relative to the cohort mean
 * and calibrate artifact scores. Flags artifacts with high disagreement.
 */
export function calibratePeerReviews(
  submissions: readonly PeerReviewSubmission[],
  tiebreakSpreadThreshold = 20,
): {
  readonly reviewerBiases: ReadonlyMap<string, number>;
  readonly artifactScores: readonly CalibratedArtifactScore[];
} {
  const scored = submissions.map((sub) => ({
    sub,
    value: scoreRubricSubmission(sub),
  }));

  const artifactMeans = new Map<string, number[]>();
  for (const item of scored) {
    const arr = artifactMeans.get(item.sub.artifactId) ?? [];
    arr.push(item.value);
    artifactMeans.set(item.sub.artifactId, arr);
  }

  const avgByArtifact = new Map<string, number>();
  for (const [aid, vals] of artifactMeans.entries()) {
    avgByArtifact.set(aid, vals.reduce((a, b) => a + b, 0) / vals.length);
  }

  const residualsByReviewer = new Map<string, number[]>();
  for (const item of scored) {
    const base = avgByArtifact.get(item.sub.artifactId) ?? item.value;
    const res = item.value - base;
    const arr = residualsByReviewer.get(item.sub.reviewerId) ?? [];
    arr.push(res);
    residualsByReviewer.set(item.sub.reviewerId, arr);
  }

  const reviewerBiases = new Map<string, number>();
  for (const [rid, residuals] of residualsByReviewer.entries()) {
    const meanRes = residuals.reduce((a, b) => a + b, 0) / residuals.length;
    reviewerBiases.set(rid, round4(meanRes));
  }

  const byArtifactCalibrated = new Map<string, { raw: number[]; cal: number[] }>();
  for (const item of scored) {
    const bias = reviewerBiases.get(item.sub.reviewerId) ?? 0;
    const cal = Math.max(0, Math.min(100, item.value - bias));
    const entry = byArtifactCalibrated.get(item.sub.artifactId) ?? { raw: [], cal: [] };
    entry.raw.push(item.value);
    entry.cal.push(cal);
    byArtifactCalibrated.set(item.sub.artifactId, entry);
  }

  const artifactScores: CalibratedArtifactScore[] = [];
  for (const [artifactId, entry] of byArtifactCalibrated.entries()) {
    const rawMean = entry.raw.reduce((a, b) => a + b, 0) / entry.raw.length;
    const calibratedMean = entry.cal.reduce((a, b) => a + b, 0) / entry.cal.length;
    const spread = Math.max(...entry.raw) - Math.min(...entry.raw);
    artifactScores.push({
      artifactId,
      rawMean: round4(rawMean),
      calibratedMean: round4(calibratedMean),
      spread: round4(spread),
      reviewerCount: entry.raw.length,
      needsTiebreak: spread >= tiebreakSpreadThreshold,
    });
  }

  artifactScores.sort((a, b) => a.artifactId.localeCompare(b.artifactId));
  return { reviewerBiases, artifactScores };
}
