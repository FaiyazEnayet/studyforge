/**
 * Short-Time Fourier Transform (STFT), Mel filterbank, and MFCC feature
 * extractor for speech/audio signal analysis education.
 */

export interface StftFrame {
  readonly frameIndex: number;
  readonly centerSample: number;
  readonly magnitudes: Float64Array;
  readonly phases: Float64Array;
}

export function hannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  if (size <= 1) {
    w.fill(1);
    return w;
  }
  for (let n = 0; n < size; n++) {
    w[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (size - 1)));
  }
  return w;
}

export function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

export function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/**
 * Compute real-valued DFT magnitude and phase spectrum for a single frame.
 */
export function realDftSpectrum(frame: Float64Array): { magnitudes: Float64Array; phases: Float64Array } {
  const n = frame.length;
  const bins = Math.floor(n / 2) + 1;
  const magnitudes = new Float64Array(bins);
  const phases = new Float64Array(bins);
  const scale = (-2 * Math.PI) / n;

  for (let k = 0; k < bins; k++) {
    let re = 0;
    let im = 0;
    for (let t = 0; t < n; t++) {
      const ang = scale * k * t;
      const x = frame[t] ?? 0;
      re += x * Math.cos(ang);
      im += x * Math.sin(ang);
    }
    magnitudes[k] = Math.hypot(re, im);
    phases[k] = Math.atan2(im, re);
  }
  return { magnitudes, phases };
}

/**
 * Compute the Short-Time Fourier Transform (STFT) across overlapping windowed frames.
 */
export function computeStft(
  signal: readonly number[] | Float64Array,
  frameSize = 64,
  hopSize = 32
): StftFrame[] {
  const win = hannWindow(frameSize);
  const frames: StftFrame[] = [];
  let frameIndex = 0;

  for (let start = 0; start + frameSize <= signal.length; start += hopSize) {
    const windowed = new Float64Array(frameSize);
    for (let i = 0; i < frameSize; i++) {
      windowed[i] = (signal[start + i] ?? 0) * win[i]!;
    }
    const { magnitudes, phases } = realDftSpectrum(windowed);
    frames.push({
      frameIndex: frameIndex++,
      centerSample: start + Math.floor(frameSize / 2),
      magnitudes,
      phases,
    });
  }
  return frames;
}

/**
 * Construct a triangular Mel filterbank matrix of shape [numFilters][fftBins].
 */
export function buildMelFilterbank(
  numFilters: number,
  fftSize: number,
  sampleRate: number,
  minFreqHz = 0,
  maxFreqHz = sampleRate / 2
): Float64Array[] {
  const numBins = Math.floor(fftSize / 2) + 1;
  const minMel = hzToMel(minFreqHz);
  const maxMel = hzToMel(maxFreqHz);
  const melPoints = new Float64Array(numFilters + 2);
  for (let i = 0; i < melPoints.length; i++) {
    melPoints[i] = minMel + ((maxMel - minMel) * i) / (numFilters + 1);
  }

  const binPoints = Array.from(melPoints, (m) => {
    const hz = melToHz(m);
    return Math.min(numBins - 1, Math.max(0, Math.floor(((fftSize + 1) * hz) / sampleRate)));
  });

  const filters: Float64Array[] = [];
  for (let f = 1; f <= numFilters; f++) {
    const bank = new Float64Array(numBins);
    const left = binPoints[f - 1]!;
    const center = binPoints[f]!;
    const right = binPoints[f + 1]!;

    for (let k = left; k < center; k++) {
      bank[k] = center > left ? (k - left) / (center - left) : 0;
    }
    for (let k = center; k <= right; k++) {
      bank[k] = right > center ? (right - k) / (right - center) : 0;
    }
    filters.push(bank);
  }
  return filters;
}

/**
 * Discrete Cosine Transform Type-II for MFCC cepstral decorrelation.
 */
export function dctType2(input: readonly number[] | Float64Array, numCoeffs = input.length): Float64Array {
  const n = input.length;
  const out = new Float64Array(numCoeffs);
  const factor = Math.PI / n;
  for (let k = 0; k < numCoeffs; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += (input[i] ?? 0) * Math.cos(factor * (i + 0.5) * k);
    }
    out[k] = sum;
  }
  return out;
}

/**
 * Extract MFCC feature vectors per STFT frame.
 */
export function extractMfccs(
  signal: readonly number[] | Float64Array,
  sampleRate: number,
  options: {
    frameSize?: number;
    hopSize?: number;
    numMelFilters?: number;
    numCoeffs?: number;
  } = {}
): Float64Array[] {
  const frameSize = options.frameSize ?? 64;
  const hopSize = options.hopSize ?? 32;
  const numMelFilters = options.numMelFilters ?? 16;
  const numCoeffs = options.numCoeffs ?? 13;

  const stft = computeStft(signal, frameSize, hopSize);
  const filters = buildMelFilterbank(numMelFilters, frameSize, sampleRate);

  return stft.map((frame) => {
    const melEnergies = new Float64Array(numMelFilters);
    for (let f = 0; f < numMelFilters; f++) {
      const bank = filters[f]!;
      let sum = 0;
      for (let k = 0; k < frame.magnitudes.length; k++) {
        const mag = frame.magnitudes[k] ?? 0;
        sum += mag * mag * (bank[k] ?? 0);
      }
      melEnergies[f] = Math.log(Math.max(1e-10, sum));
    }
    return dctType2(melEnergies, numCoeffs);
  });
}
