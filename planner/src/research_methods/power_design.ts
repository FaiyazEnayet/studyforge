import { SeededRng } from "../core/prng.js";

export function approxNormalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function approxNormalQuantile(p: number): number {
  if (p <= 0 || p >= 1) {
    throw new Error("Probability p must be strictly between 0 and 1");
  }
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687,
    138.357751867269, -30.66479806614716, 2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866,
    66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
    ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  );
}

export interface SampleSizeResult {
  readonly perGroup: number;
  readonly total: number;
  readonly achievedPower: number;
  readonly effectSize: number;
  readonly alpha: number;
}

export function computeTwoSampleMeanPower(
  cohensD: number,
  perGroup: number,
  alpha = 0.05,
  twoSided = true,
): number {
  const zAlpha = approxNormalQuantile(twoSided ? 1 - alpha / 2 : 1 - alpha);
  const ncp = Math.abs(cohensD) * Math.sqrt(Math.max(1, perGroup) / 2);
  const power = 1 - approxNormalCdf(zAlpha - ncp) + (twoSided ? approxNormalCdf(-zAlpha - ncp) : 0);
  return Math.max(0, Math.min(1, Math.round(power * 10000) / 10000));
}

export function estimateTwoSampleMeanSize(
  cohensD: number,
  targetPower = 0.8,
  alpha = 0.05,
  twoSided = true,
): SampleSizeResult {
  if (Math.abs(cohensD) < 1e-6) {
    throw new Error("Effect size cohensD must be non-zero");
  }
  const zAlpha = approxNormalQuantile(twoSided ? 1 - alpha / 2 : 1 - alpha);
  const zBeta = approxNormalQuantile(targetPower);
  const perGroup = Math.ceil(2 * Math.pow((zAlpha + zBeta) / Math.abs(cohensD), 2));
  const achievedPower = computeTwoSampleMeanPower(cohensD, perGroup, alpha, twoSided);
  return {
    perGroup,
    total: perGroup * 2,
    achievedPower,
    effectSize: Math.abs(cohensD),
    alpha,
  };
}

export function estimateTwoProportionSize(
  p1: number,
  p2: number,
  targetPower = 0.8,
  alpha = 0.05,
  twoSided = true,
): SampleSizeResult {
  if (p1 <= 0 || p1 >= 1 || p2 <= 0 || p2 >= 1 || Math.abs(p1 - p2) < 1e-6) {
    throw new Error("Proportions must be in (0, 1) and distinct");
  }
  const zAlpha = approxNormalQuantile(twoSided ? 1 - alpha / 2 : 1 - alpha);
  const zBeta = approxNormalQuantile(targetPower);
  const pBar = (p1 + p2) / 2;
  const num = Math.pow(
    zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) +
      zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)),
    2,
  );
  const perGroup = Math.ceil(num / Math.pow(p1 - p2, 2));
  return {
    perGroup,
    total: perGroup * 2,
    achievedPower: targetPower,
    effectSize: Math.round(Math.abs(p1 - p2) * 10000) / 10000,
    alpha,
  };
}

export interface ExperimentRun {
  readonly runId: number;
  readonly block: number;
  readonly treatment: string;
  readonly factors: Record<string, string>;
}

export function generateRandomizedBlockDesign(
  treatments: ReadonlyArray<string>,
  blocks: number,
  seed = 42,
): ExperimentRun[] {
  const rng = new SeededRng(seed);
  const runs: ExperimentRun[] = [];
  let runId = 1;
  for (let b = 1; b <= blocks; b += 1) {
    const order = [...treatments];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = rng.nextInt(0, i);
      const tmp = order[i]!;
      order[i] = order[j]!;
      order[j] = tmp;
    }
    for (const treatment of order) {
      runs.push({
        runId,
        block: b,
        treatment,
        factors: { treatment },
      });
      runId += 1;
    }
  }
  return runs;
}

export function generateFullFactorialDesign(
  factors: Readonly<Record<string, ReadonlyArray<string>>>,
  replicates = 1,
  randomize = true,
  seed = 42,
): ExperimentRun[] {
  const factorNames = Object.keys(factors);
  let combos: Array<Record<string, string>> = [{}];
  for (const name of factorNames) {
    const levels = factors[name] ?? [];
    const next: Array<Record<string, string>> = [];
    for (const combo of combos) {
      for (const level of levels) {
        next.push({ ...combo, [name]: level });
      }
    }
    combos = next;
  }

  const runs: ExperimentRun[] = [];
  const rng = new SeededRng(seed);
  let runId = 1;
  for (let rep = 1; rep <= replicates; rep += 1) {
    const blockCombos = [...combos];
    if (randomize) {
      for (let i = blockCombos.length - 1; i > 0; i -= 1) {
        const j = rng.nextInt(0, i);
        const tmp = blockCombos[i]!;
        blockCombos[i] = blockCombos[j]!;
        blockCombos[j] = tmp;
      }
    }
    for (const f of blockCombos) {
      const label = factorNames.map((n) => `${n}=${f[n]}`).join(", ");
      runs.push({
        runId,
        block: rep,
        treatment: label,
        factors: f,
      });
      runId += 1;
    }
  }
  return runs;
}
