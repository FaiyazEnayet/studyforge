/**
 * Audio synthesis (sine, saw, square, triangle, ADSR envelope) and
 * pitch detection using normalized autocorrelation and the YIN CMNDF estimator.
 */

export type OscWaveform = "sine" | "square" | "saw" | "triangle";

export interface AdsrParams {
  readonly attackSec: number;
  readonly decaySec: number;
  readonly sustainLevel: number;
  readonly releaseSec: number;
}

/**
 * Compute ADSR amplitude envelope sample-by-sample over durationSec + releaseSec.
 */
export function generateAdsrEnvelope(
  params: AdsrParams,
  sampleRate: number,
  noteOnSec: number
): Float64Array {
  const onSamples = Math.max(1, Math.round(noteOnSec * sampleRate));
  const relSamples = Math.max(0, Math.round(params.releaseSec * sampleRate));
  const atkSamples = Math.max(1, Math.round(params.attackSec * sampleRate));
  const decSamples = Math.max(1, Math.round(params.decaySec * sampleRate));
  const total = onSamples + relSamples;
  const env = new Float64Array(total);

  let lastLevel = 0;
  for (let i = 0; i < onSamples; i++) {
    let level: number;
    if (i < atkSamples) {
      level = i / atkSamples;
    } else if (i < atkSamples + decSamples) {
      const t = (i - atkSamples) / decSamples;
      level = 1 + t * (params.sustainLevel - 1);
    } else {
      level = params.sustainLevel;
    }
    env[i] = Math.max(0, Math.min(1, level));
    lastLevel = env[i]!;
  }

  for (let i = 0; i < relSamples; i++) {
    const t = relSamples > 0 ? i / relSamples : 1;
    env[onSamples + i] = lastLevel * (1 - t);
  }
  return env;
}

/**
 * Synthesize a monophonic note with optional ADSR envelope.
 */
export function synthesizeNote(
  waveform: OscWaveform,
  freqHz: number,
  sampleRate: number,
  noteOnSec: number,
  adsr?: AdsrParams,
  gain = 0.8
): Float64Array {
  const env = adsr
    ? generateAdsrEnvelope(adsr, sampleRate, noteOnSec)
    : new Float64Array(Math.max(1, Math.round(noteOnSec * sampleRate))).fill(1);
  const out = new Float64Array(env.length);

  let phase = 0;
  const phaseInc = freqHz / sampleRate;
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    switch (waveform) {
      case "sine":
        s = Math.sin(2 * Math.PI * phase);
        break;
      case "square":
        s = phase < 0.5 ? 1 : -1;
        break;
      case "saw":
        s = 2 * phase - 1;
        break;
      case "triangle":
        s = 1 - 4 * Math.abs(Math.round(phase - 0.25) - (phase - 0.25));
        break;
    }
    out[i] = s * env[i]! * gain;
    phase = (phase + phaseInc) % 1;
  }
  return out;
}

export interface PitchEstimate {
  readonly frequencyHz: number | null;
  readonly confidence: number;
  readonly lagSamples: number | null;
}

/**
 * Estimate fundamental frequency using the YIN cumulative mean normalized
 * difference function (CMNDF) with parabolic interpolation.
 */
export function detectPitchYin(
  frame: readonly number[] | Float64Array,
  sampleRate: number,
  options: { minFreqHz?: number; maxFreqHz?: number; threshold?: number } = {}
): PitchEstimate {
  const minFreq = options.minFreqHz ?? 60;
  const maxFreq = options.maxFreqHz ?? 1200;
  const threshold = options.threshold ?? 0.15;

  const n = frame.length;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) {
    return { frequencyHz: null, confidence: 0, lagSamples: null };
  }

  const diff = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    const limit = n - maxLag;
    for (let i = 0; i < limit; i++) {
      const delta = (frame[i] ?? 0) - (frame[i + tau] ?? 0);
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float64Array(maxLag + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau]!;
    cmndf[tau] = runningSum > 1e-12 ? (diff[tau]! * tau) / runningSum : 1;
  }

  let bestLag = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau]! < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1]! < cmndf[tau]!) {
        tau++;
      }
      bestLag = tau;
      break;
    }
  }

  if (bestLag === -1) {
    let minVal = Number.POSITIVE_INFINITY;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau]! < minVal) {
        minVal = cmndf[tau]!;
        bestLag = tau;
      }
    }
    if (bestLag === -1 || minVal > 0.5) {
      return { frequencyHz: null, confidence: 0, lagSamples: null };
    }
  }

  // Parabolic interpolation around bestLag
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const s0 = cmndf[bestLag - 1]!;
    const s1 = cmndf[bestLag]!;
    const s2 = cmndf[bestLag + 1]!;
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      refinedLag = bestLag + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / refinedLag;
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestLag]!));
  return { frequencyHz: freq, confidence, lagSamples: refinedLag };
}

/**
 * Simple normalized autocorrelation pitch estimator for comparison with YIN.
 */
export function detectPitchAutocorr(
  frame: readonly number[] | Float64Array,
  sampleRate: number,
  minFreqHz = 60,
  maxFreqHz = 1200
): PitchEstimate {
  const n = frame.length;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreqHz));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / minFreqHz));
  let energy0 = 0;
  for (let i = 0; i < n; i++) energy0 += (frame[i] ?? 0) ** 2;
  if (energy0 < 1e-12) return { frequencyHz: null, confidence: 0, lagSamples: null };

  let bestCorr = -1;
  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < n - lag; i++) {
      sum += (frame[i] ?? 0) * (frame[i + lag] ?? 0);
    }
    const corr = sum / energy0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestLag === -1 || bestCorr < 0.2) {
    return { frequencyHz: null, confidence: Math.max(0, bestCorr), lagSamples: null };
  }
  return { frequencyHz: sampleRate / bestLag, confidence: bestCorr, lagSamples: bestLag };
}
