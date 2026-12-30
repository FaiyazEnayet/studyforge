/**
 * Fast Fourier Transform (Cooley-Tukey iterative radix-2 FFT),
 * O(N log N) polynomial multiplication via FFT convolution,
 * and O(N^2) Levinson-Durbin symmetric Toeplitz linear solver.
 */

export interface ComplexVal {
  readonly re: number;
  readonly im: number;
}

/**
 * Iterative radix-2 Cooley-Tukey FFT / inverse FFT.
 * Input length must be a power of 2.
 */
export function fftRadix2(input: readonly ComplexVal[], inverse = false): ComplexVal[] {
  const n = input.length;
  if (n === 0) return [];
  if ((n & (n - 1)) !== 0) {
    throw new RangeError(`FFT length must be a power of 2, got ${n}`);
  }

  const re = new Float64Array(n);
  const im = new Float64Array(n);

  // Bit-reversal permutation
  const logN = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let j = 0;
    for (let b = 0; b < logN; b++) {
      if ((i & (1 << b)) !== 0) j |= 1 << (logN - 1 - b);
    }
    re[j] = input[i]!.re;
    im[j] = input[i]!.im;
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uIdx = i + j;
        const vIdx = uIdx + half;
        const ur = re[uIdx]!;
        const ui = im[uIdx]!;
        const vr = re[vIdx]! * wRe - im[vIdx]! * wIm;
        const vi = re[vIdx]! * wIm + im[vIdx]! * wRe;

        re[uIdx] = ur + vr;
        im[uIdx] = ui + vi;
        re[vIdx] = ur - vr;
        im[vIdx] = ui - vi;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  const scale = inverse ? 1 / n : 1;
  const out: ComplexVal[] = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = { re: re[i]! * scale, im: im[i]! * scale };
  }
  return out;
}

/**
 * Multiplies two real polynomials (coefficients in ascending degree order)
 * in O((N + M) log(N + M)) using FFT convolution.
 */
export function multiplyPolynomialsFft(
  a: readonly number[],
  b: readonly number[],
): number[] {
  if (a.length === 0 || b.length === 0) return [];
  const resultLen = a.length + b.length - 1;
  let size = 1;
  while (size < resultLen) size <<= 1;

  const fa: ComplexVal[] = Array.from({ length: size }, (_, i) => ({
    re: a[i] ?? 0,
    im: 0,
  }));
  const fb: ComplexVal[] = Array.from({ length: size }, (_, i) => ({
    re: b[i] ?? 0,
    im: 0,
  }));

  const A = fftRadix2(fa, false);
  const B = fftRadix2(fb, false);
  const C: ComplexVal[] = new Array(size);
  for (let i = 0; i < size; i++) {
    const ar = A[i]!.re;
    const ai = A[i]!.im;
    const br = B[i]!.re;
    const bi = B[i]!.im;
    C[i] = { re: ar * br - ai * bi, im: ar * bi + ai * br };
  }

  const inv = fftRadix2(C, true);
  return inv.slice(0, resultLen).map((z) => z.re);
}

/**
 * Evaluates a polynomial given in ascending coefficient order at point x using Horner's rule.
 */
export function evalPolyAscending(coeffs: readonly number[], x: number): number {
  let acc = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) {
    acc = acc * x + coeffs[i]!;
  }
  return acc;
}

/**
 * Levinson-Durbin solver for symmetric positive-definite Toeplitz systems T x = b,
 * where `firstRow = [t_0, t_1, ..., t_{n-1}]` defines T[i][j] = firstRow[|i - j|].
 * Runs in O(N^2) time and O(N) space.
 */
export function solveSymmetricToeplitz(
  firstRow: readonly number[],
  b: readonly number[],
): number[] {
  const n = firstRow.length;
  if (n === 0 || b.length !== n) {
    throw new Error("firstRow and b must be non-empty and have equal length.");
  }
  if (Math.abs(firstRow[0]!) < 1e-14) {
    throw new Error("Leading Toeplitz entry t_0 must be non-zero.");
  }

  // Forward predictor coefficients (Yule-Walker recursion)
  let a: number[] = [1];
  let e = firstRow[0]!;
  const x = new Array<number>(n).fill(0);
  x[0] = b[0]! / e;

  for (let k = 1; k < n; k++) {
    // Update reflection coefficient for Toeplitz inverse
    let num = firstRow[k]!;
    for (let j = 1; j < k; j++) {
      num += a[j]! * firstRow[k - j]!;
    }
    const kappa = -num / e;
    const nextA = new Array<number>(k + 1).fill(0);
    nextA[0] = 1;
    for (let j = 1; j < k; j++) {
      nextA[j] = a[j]! + kappa * a[k - j]!;
    }
    nextA[k] = kappa;
    a = nextA;
    e = e * (1 - kappa * kappa);
    if (Math.abs(e) < 1e-14) {
      throw new Error(`Toeplitz matrix is singular at step ${k}`);
    }

    // Update solution vector x
    let delta = b[k]!;
    for (let j = 0; j < k; j++) {
      delta -= firstRow[k - j]! * x[j]!;
    }
    const g = delta / e;
    x[k] = g;
    for (let j = 0; j < k; j++) {
      x[j] = x[j]! + g * a[k - j]!;
    }
  }

  return x;
}
