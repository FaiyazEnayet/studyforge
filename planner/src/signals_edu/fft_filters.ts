export interface Complex {
  readonly re: number;
  readonly im: number;
}

export function computeDft(signal: ReadonlyArray<number>): Complex[] {
  const n = signal.length;
  const out: Complex[] = [];
  for (let k = 0; k < n; k += 1) {
    let re = 0;
    let im = 0;
    for (let t = 0; t < n; t += 1) {
      const angle = (-2 * Math.PI * k * t) / n;
      const x = signal[t] ?? 0;
      re += x * Math.cos(angle);
      im += x * Math.sin(angle);
    }
    out.push({ re, im });
  }
  return out;
}

export function computeIdft(spectrum: ReadonlyArray<Complex>): number[] {
  const n = spectrum.length;
  if (n === 0) return [];
  const out: number[] = [];
  for (let t = 0; t < n; t += 1) {
    let sum = 0;
    for (let k = 0; k < n; k += 1) {
      const angle = (2 * Math.PI * k * t) / n;
      const s = spectrum[k]!;
      sum += s.re * Math.cos(angle) - s.im * Math.sin(angle);
    }
    out.push(sum / n);
  }
  return out;
}

export function computeMagnitudes(spectrum: ReadonlyArray<Complex>): number[] {
  return spectrum.map((c) => Math.hypot(c.re, c.im));
}

export function windowFunction(
  length: number,
  kind: "hann" | "hamming" | "blackman",
): number[] {
  if (length <= 1) return Array.from({ length: Math.max(0, length) }, () => 1);
  const denom = length - 1;
  return Array.from({ length }, (_, n) => {
    const x = (2 * Math.PI * n) / denom;
    if (kind === "hann") return 0.5 * (1 - Math.cos(x));
    if (kind === "hamming") return 0.54 - 0.46 * Math.cos(x);
    return 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  });
}

export function convolve1D(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number[] {
  if (a.length === 0 || b.length === 0) return [];
  const out = Array.from({ length: a.length + b.length - 1 }, () => 0);
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      out[i + j] = (out[i + j] ?? 0) + (a[i] ?? 0) * (b[j] ?? 0);
    }
  }
  return out;
}

export function movingAverageFilter(signal: ReadonlyArray<number>, windowSize: number): number[] {
  const w = Math.max(1, Math.floor(windowSize));
  const out: number[] = [];
  for (let i = 0; i < signal.length; i += 1) {
    const start = Math.max(0, i - w + 1);
    let sum = 0;
    let count = 0;
    for (let j = start; j <= i; j += 1) {
      sum += signal[j] ?? 0;
      count += 1;
    }
    out.push(sum / count);
  }
  return out;
}

export function crossCorrelate1D(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number[] {
  const revB = [...b].reverse();
  return convolve1D(a, revB);
}

export function computeSpectrogramFrames(
  signal: ReadonlyArray<number>,
  frameSize: number,
  hopSize: number,
): number[][] {
  const hann = windowFunction(frameSize, "hann");
  const frames: number[][] = [];
  for (let start = 0; start + frameSize <= signal.length; start += Math.max(1, hopSize)) {
    const slice = signal.slice(start, start + frameSize).map((v, i) => v * (hann[i] ?? 1));
    frames.push(computeMagnitudes(computeDft(slice)).slice(0, Math.floor(frameSize / 2) + 1));
  }
  return frames;
}
