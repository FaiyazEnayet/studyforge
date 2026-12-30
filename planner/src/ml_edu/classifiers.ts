export interface LabeledSample {
  readonly features: readonly number[];
  readonly label: number;
}

export class PerceptronClassifier {
  public weights: number[];
  public bias = 0;

  constructor(dim: number, private readonly learningRate = 0.1) {
    this.weights = Array.from({ length: dim }, () => 0);
  }

  predictRaw(features: readonly number[]): number {
    let sum = this.bias;
    for (let i = 0; i < this.weights.length; i += 1) {
      sum += (this.weights[i] ?? 0) * (features[i] ?? 0);
    }
    return sum;
  }

  predict(features: readonly number[]): 0 | 1 {
    return this.predictRaw(features) >= 0 ? 1 : 0;
  }

  fit(samples: ReadonlyArray<LabeledSample>, epochs = 25): void {
    for (let e = 0; e < epochs; e += 1) {
      let errors = 0;
      for (const s of samples) {
        const pred = this.predict(s.features);
        const err = (s.label > 0 ? 1 : 0) - pred;
        if (err !== 0) {
          errors += 1;
          for (let i = 0; i < this.weights.length; i += 1) {
            this.weights[i] = (this.weights[i] ?? 0) + this.learningRate * err * (s.features[i] ?? 0);
          }
          this.bias += this.learningRate * err;
        }
      }
      if (errors === 0) break;
    }
  }
}

export class LogisticRegressionBinary {
  public weights: number[];
  public bias = 0;

  constructor(dim: number, private readonly learningRate = 0.1) {
    this.weights = Array.from({ length: dim }, () => 0);
  }

  private sigmoid(z: number): number {
    const clamped = Math.max(-30, Math.min(30, z));
    return 1 / (1 + Math.exp(-clamped));
  }

  predictProbability(features: readonly number[]): number {
    let z = this.bias;
    for (let i = 0; i < this.weights.length; i += 1) {
      z += (this.weights[i] ?? 0) * (features[i] ?? 0);
    }
    return this.sigmoid(z);
  }

  predict(features: readonly number[], threshold = 0.5): 0 | 1 {
    return this.predictProbability(features) >= threshold ? 1 : 0;
  }

  fit(samples: ReadonlyArray<LabeledSample>, epochs = 150, l2Reg = 0.001): void {
    if (samples.length === 0) return;
    const n = samples.length;
    for (let e = 0; e < epochs; e += 1) {
      const gradW = Array.from({ length: this.weights.length }, () => 0);
      let gradB = 0;
      for (const s of samples) {
        const p = this.predictProbability(s.features);
        const err = p - (s.label > 0 ? 1 : 0);
        gradB += err;
        for (let i = 0; i < this.weights.length; i += 1) {
          gradW[i] = (gradW[i] ?? 0) + err * (s.features[i] ?? 0);
        }
      }
      for (let i = 0; i < this.weights.length; i += 1) {
        const w = this.weights[i] ?? 0;
        this.weights[i] = w - this.learningRate * ((gradW[i] ?? 0) / n + l2Reg * w);
      }
      this.bias -= this.learningRate * (gradB / n);
    }
  }
}

export function predictKnn(
  training: ReadonlyArray<LabeledSample>,
  query: readonly number[],
  k = 3,
): number {
  const scored = training
    .map((s) => {
      let distSq = 0;
      for (let i = 0; i < Math.max(s.features.length, query.length); i += 1) {
        const d = (s.features[i] ?? 0) - (query[i] ?? 0);
        distSq += d * d;
      }
      return { label: s.label, distSq };
    })
    .sort((a, b) => a.distSq - b.distSq)
    .slice(0, Math.max(1, k));

  const votes = new Map<number, number>();
  for (const s of scored) votes.set(s.label, (votes.get(s.label) ?? 0) + 1);
  return Array.from(votes.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

export function entropyOfLabels(labels: ReadonlyArray<string | number>): number {
  if (labels.length === 0) return 0;
  const counts = new Map<string | number, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / labels.length;
    if (p > 0) h -= p * Math.log2(p);
  }
  return Math.round(h * 10000) / 10000;
}

export function informationGain(
  rows: ReadonlyArray<Record<string, string>>,
  feature: string,
  target: string,
): number {
  if (rows.length === 0) return 0;
  const baseEntropy = entropyOfLabels(rows.map((r) => r[target] ?? ""));
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const fv = r[feature] ?? "";
    const list = groups.get(fv) ?? [];
    list.push(r[target] ?? "");
    groups.set(fv, list);
  }
  let weighted = 0;
  for (const list of groups.values()) {
    weighted += (list.length / rows.length) * entropyOfLabels(list);
  }
  return Math.round((baseEntropy - weighted) * 10000) / 10000;
}
