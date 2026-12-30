/**
 * Dense polynomial arithmetic (coefficients ordered lowest-degree first:
 * `[c0, c1, c2]` represents `c0 + c1*x + c2*x^2`), Horner evaluation,
 * symbolic derivative/integral, and Newton-Raphson / quadratic root finders.
 */

export function trimPolynomial(coeffs: readonly number[], eps = 1e-12): number[] {
  const out = [...coeffs];
  while (out.length > 1 && Math.abs(out[out.length - 1]!) < eps) {
    out.pop();
  }
  return out.length === 0 ? [0] : out;
}

export function evalPolynomial(coeffs: readonly number[], x: number): number {
  let acc = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) {
    acc = acc * x + coeffs[i]!;
  }
  return acc;
}

export function addPolynomials(a: readonly number[], b: readonly number[]): number[] {
  const len = Math.max(a.length, b.length);
  const out: number[] = [];
  for (let i = 0; i < len; i++) {
    out.push((a[i] ?? 0) + (b[i] ?? 0));
  }
  return trimPolynomial(out);
}

export function multiplyPolynomials(a: readonly number[], b: readonly number[]): number[] {
  const out = Array<number>(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      out[i + j] = out[i + j]! + a[i]! * b[j]!;
    }
  }
  return trimPolynomial(out);
}

export function derivativePolynomial(coeffs: readonly number[]): number[] {
  if (coeffs.length <= 1) return [0];
  const out: number[] = [];
  for (let i = 1; i < coeffs.length; i++) {
    out.push(coeffs[i]! * i);
  }
  return trimPolynomial(out);
}

export function integratePolynomial(coeffs: readonly number[], constant = 0): number[] {
  const out: number[] = [constant];
  for (let i = 0; i < coeffs.length; i++) {
    out.push(coeffs[i]! / (i + 1));
  }
  return trimPolynomial(out);
}

export function solveQuadraticRoots(c: number, b: number, a: number): readonly number[] {
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) return [];
    return [-c / b];
  }
  const disc = b * b - 4 * a * c;
  if (disc < -1e-12) return [];
  if (Math.abs(disc) <= 1e-12) return [-b / (2 * a)];
  const sq = Math.sqrt(disc);
  return [(-b - sq) / (2 * a), (-b + sq) / (2 * a)].sort((x, y) => x - y);
}

export function findRootNewton(
  coeffs: readonly number[],
  initialGuess: number,
  options?: { readonly maxIterations?: number; readonly tolerance?: number },
): { readonly root: number; readonly converged: boolean; readonly iterations: number } {
  const maxIter = options?.maxIterations ?? 60;
  const tol = options?.tolerance ?? 1e-9;
  const deriv = derivativePolynomial(coeffs);
  let x = initialGuess;

  for (let i = 1; i <= maxIter; i++) {
    const fx = evalPolynomial(coeffs, x);
    if (Math.abs(fx) < tol) {
      return { root: x, converged: true, iterations: i };
    }
    const dfx = evalPolynomial(deriv, x);
    if (Math.abs(dfx) < 1e-12) break;
    const next = x - fx / dfx;
    if (Math.abs(next - x) < tol) {
      return { root: next, converged: true, iterations: i };
    }
    x = next;
  }

  return { root: x, converged: false, iterations: maxIter };
}
