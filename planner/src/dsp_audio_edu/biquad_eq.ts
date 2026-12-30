/**
 * Robert Bristow-Johnson (RBJ) Audio EQ Cookbook biquad IIR filters:
 * lowpass, highpass, bandpass, peaking EQ, low/high shelf, cascading
 * filter banks, and exact complex frequency response evaluation.
 */

export interface BiquadCoeffs {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

export type BiquadKind = "lowpass" | "highpass" | "bandpass" | "notch" | "peaking" | "lowshelf" | "highshelf";

export function designBiquad(
  kind: BiquadKind,
  sampleRate: number,
  freqHz: number,
  q = Math.SQRT1_2,
  gainDb = 0
): BiquadCoeffs {
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * Math.max(1e-4, q));
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  switch (kind) {
    case "lowpass":
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "bandpass":
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "notch":
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    case "lowshelf": {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW + s);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW);
      b2 = A * (A + 1 - (A - 1) * cosW - s);
      a0 = A + 1 + (A - 1) * cosW + s;
      a1 = -2 * (A - 1 + (A + 1) * cosW);
      a2 = A + 1 + (A - 1) * cosW - s;
      break;
    }
    case "highshelf": {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW + s);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW);
      b2 = A * (A + 1 + (A - 1) * cosW - s);
      a0 = A + 1 - (A - 1) * cosW + s;
      a1 = 2 * (A - 1 - (A + 1) * cosW);
      a2 = A + 1 - (A - 1) * cosW - s;
      break;
    }
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * Direct Form II Transposed stateful biquad filter processor.
 */
export class BiquadFilter {
  public readonly coeffs: BiquadCoeffs;
  private z1 = 0;
  private z2 = 0;

  constructor(coeffs: BiquadCoeffs) {
    this.coeffs = coeffs;
  }

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  public processSample(x: number): number {
    const c = this.coeffs;
    const y = c.b0 * x + this.z1;
    this.z1 = c.b1 * x - c.a1 * y + this.z2;
    this.z2 = c.b2 * x - c.a2 * y;
    return y;
  }

  public processBuffer(input: readonly number[] | Float64Array): Float64Array {
    const out = new Float64Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = this.processSample(input[i] ?? 0);
    }
    return out;
  }
}

/**
 * Evaluate exact biquad transfer function H(e^{j w}) magnitude (dB) and phase (rad).
 */
export function biquadFrequencyResponse(
  coeffs: BiquadCoeffs,
  sampleRate: number,
  freqHz: number
): { magnitude: number; magnitudeDb: number; phaseRad: number } {
  const w = (2 * Math.PI * freqHz) / sampleRate;
  const c1 = Math.cos(w), s1 = -Math.sin(w);
  const c2 = Math.cos(2 * w), s2 = -Math.sin(2 * w);

  const numRe = coeffs.b0 + coeffs.b1 * c1 + coeffs.b2 * c2;
  const numIm = coeffs.b1 * s1 + coeffs.b2 * s2;
  const denRe = 1 + coeffs.a1 * c1 + coeffs.a2 * c2;
  const denIm = coeffs.a1 * s1 + coeffs.a2 * s2;

  const denMagSq = denRe * denRe + denIm * denIm || 1e-18;
  const hRe = (numRe * denRe + numIm * denIm) / denMagSq;
  const hIm = (numIm * denRe - numRe * denIm) / denMagSq;

  const magnitude = Math.hypot(hRe, hIm);
  const magnitudeDb = 20 * Math.log10(Math.max(1e-12, magnitude));
  const phaseRad = Math.atan2(hIm, hRe);
  return { magnitude, magnitudeDb, phaseRad };
}

/**
 * Cascaded multi-band parametric equalizer.
 */
export class ParametricEqBank {
  private readonly filters: BiquadFilter[];

  constructor(bands: readonly BiquadCoeffs[]) {
    this.filters = bands.map((c) => new BiquadFilter(c));
  }

  public processBuffer(input: readonly number[] | Float64Array): Float64Array {
    let signal: Float64Array = Float64Array.from(input);
    for (const f of this.filters) {
      f.reset();
      signal = f.processBuffer(signal);
    }
    return signal;
  }

  public combinedResponseDb(sampleRate: number, freqHz: number): number {
    let db = 0;
    for (const f of this.filters) {
      db += biquadFrequencyResponse(f.coeffs, sampleRate, freqHz).magnitudeDb;
    }
    return db;
  }
}
