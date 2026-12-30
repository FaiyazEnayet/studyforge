import { SeededRng } from "../core/prng.js";

export interface QComplex {
  readonly re: number;
  readonly im: number;
}

export function qcAdd(a: QComplex, b: QComplex): QComplex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function qcMul(a: QComplex, b: QComplex): QComplex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function qcAbsSq(a: QComplex): number {
  return a.re * a.re + a.im * a.im;
}

export class QuantumStatevector {
  public readonly numQubits: number;
  public amplitudes: QComplex[];

  constructor(numQubits: number) {
    if (numQubits < 1 || numQubits > 10) {
      throw new Error("numQubits must be between 1 and 10");
    }
    this.numQubits = numQubits;
    const dim = 1 << numQubits;
    this.amplitudes = Array.from({ length: dim }, (_, i) =>
      i === 0 ? { re: 1, im: 0 } : { re: 0, im: 0 },
    );
  }

  applySingleQubitGate(
    target: number,
    m00: QComplex,
    m01: QComplex,
    m10: QComplex,
    m11: QComplex,
  ): void {
    const bit = 1 << target;
    const dim = this.amplitudes.length;
    for (let i = 0; i < dim; i += 1) {
      if ((i & bit) !== 0) continue;
      const j = i | bit;
      const a0 = this.amplitudes[i]!;
      const a1 = this.amplitudes[j]!;
      this.amplitudes[i] = qcAdd(qcMul(m00, a0), qcMul(m01, a1));
      this.amplitudes[j] = qcAdd(qcMul(m10, a0), qcMul(m11, a1));
    }
  }

  h(target: number): this {
    const s = 1 / Math.SQRT2;
    this.applySingleQubitGate(
      target,
      { re: s, im: 0 },
      { re: s, im: 0 },
      { re: s, im: 0 },
      { re: -s, im: 0 },
    );
    return this;
  }

  x(target: number): this {
    this.applySingleQubitGate(
      target,
      { re: 0, im: 0 },
      { re: 1, im: 0 },
      { re: 1, im: 0 },
      { re: 0, im: 0 },
    );
    return this;
  }

  z(target: number): this {
    this.applySingleQubitGate(
      target,
      { re: 1, im: 0 },
      { re: 0, im: 0 },
      { re: 0, im: 0 },
      { re: -1, im: 0 },
    );
    return this;
  }

  phase(target: number, thetaRad: number): this {
    this.applySingleQubitGate(
      target,
      { re: 1, im: 0 },
      { re: 0, im: 0 },
      { re: 0, im: 0 },
      { re: Math.cos(thetaRad), im: Math.sin(thetaRad) },
    );
    return this;
  }

  cnot(control: number, target: number): this {
    const cBit = 1 << control;
    const tBit = 1 << target;
    const dim = this.amplitudes.length;
    for (let i = 0; i < dim; i += 1) {
      if ((i & cBit) !== 0 && (i & tBit) === 0) {
        const j = i | tBit;
        const tmp = this.amplitudes[i]!;
        this.amplitudes[i] = this.amplitudes[j]!;
        this.amplitudes[j] = tmp;
      }
    }
    return this;
  }

  toffoli(c1: number, c2: number, target: number): this {
    const b1 = 1 << c1;
    const b2 = 1 << c2;
    const bt = 1 << target;
    const dim = this.amplitudes.length;
    for (let i = 0; i < dim; i += 1) {
      if ((i & b1) !== 0 && (i & b2) !== 0 && (i & bt) === 0) {
        const j = i | bt;
        const tmp = this.amplitudes[i]!;
        this.amplitudes[i] = this.amplitudes[j]!;
        this.amplitudes[j] = tmp;
      }
    }
    return this;
  }

  probabilities(): number[] {
    return this.amplitudes.map(qcAbsSq);
  }

  sampleMeasurements(shots: number, seed = 42): Record<string, number> {
    const probs = this.probabilities();
    const rng = new SeededRng(seed);
    const counts: Record<string, number> = {};
    for (let s = 0; s < shots; s += 1) {
      const r = rng.nextFloat();
      let acc = 0;
      let outcome = probs.length - 1;
      for (let i = 0; i < probs.length; i += 1) {
        acc += probs[i] ?? 0;
        if (r <= acc) {
          outcome = i;
          break;
        }
      }
      const key = outcome.toString(2).padStart(this.numQubits, "0");
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }

  static blochCoordinatesSingleQubit(alpha: QComplex, beta: QComplex): {
    x: number;
    y: number;
    z: number;
  } {
    // 2 * Re(conj(alpha) * beta), 2 * Im(conj(alpha) * beta), |alpha|^2 - |beta|^2
    const conjAlpha: QComplex = { re: alpha.re, im: -alpha.im };
    const prod = qcMul(conjAlpha, beta);
    return {
      x: Math.round(2 * prod.re * 10000) / 10000,
      y: Math.round(2 * prod.im * 10000) / 10000,
      z: Math.round((qcAbsSq(alpha) - qcAbsSq(beta)) * 10000) / 10000,
    };
  }
}

export function simulateGroverSearch(numQubits: number, markedIndex: number, iterations?: number): {
  probabilities: number[];
  topState: number;
  topProbability: number;
} {
  const sv = new QuantumStatevector(numQubits);
  const dim = 1 << numQubits;
  const iters = iterations ?? Math.max(1, Math.floor((Math.PI / 4) * Math.sqrt(dim)));

  for (let q = 0; q < numQubits; q += 1) sv.h(q);

  for (let iter = 0; iter < iters; iter += 1) {
    // Oracle phase flip
    const marked = sv.amplitudes[markedIndex]!;
    sv.amplitudes[markedIndex] = { re: -marked.re, im: -marked.im };

    // Diffusion operator (inversion about the mean)
    const meanRe = sv.amplitudes.reduce((acc, a) => acc + a.re, 0) / dim;
    const meanIm = sv.amplitudes.reduce((acc, a) => acc + a.im, 0) / dim;
    sv.amplitudes = sv.amplitudes.map((a) => ({
      re: 2 * meanRe - a.re,
      im: 2 * meanIm - a.im,
    }));
  }

  const probabilities = sv.probabilities();
  let topState = 0;
  let topProbability = -1;
  for (let i = 0; i < probabilities.length; i += 1) {
    if ((probabilities[i] ?? 0) > topProbability) {
      topProbability = probabilities[i] ?? 0;
      topState = i;
    }
  }
  return { probabilities, topState, topProbability: Math.round(topProbability * 10000) / 10000 };
}
