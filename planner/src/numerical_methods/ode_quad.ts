export interface OdePoint {
  readonly t: number;
  readonly y: number;
}

export function solveOdeEuler(
  f: (t: number, y: number) => number,
  t0: number,
  y0: number,
  tEnd: number,
  steps: number,
): OdePoint[] {
  const h = (tEnd - t0) / Math.max(1, steps);
  const out: OdePoint[] = [{ t: t0, y: y0 }];
  let t = t0;
  let y = y0;
  for (let i = 0; i < steps; i += 1) {
    y += h * f(t, y);
    t += h;
    out.push({ t, y });
  }
  return out;
}

export function solveOdeRk2(
  f: (t: number, y: number) => number,
  t0: number,
  y0: number,
  tEnd: number,
  steps: number,
): OdePoint[] {
  const h = (tEnd - t0) / Math.max(1, steps);
  const out: OdePoint[] = [{ t: t0, y: y0 }];
  let t = t0;
  let y = y0;
  for (let i = 0; i < steps; i += 1) {
    const k1 = f(t, y);
    const k2 = f(t + h / 2, y + (h / 2) * k1);
    y += h * k2;
    t += h;
    out.push({ t, y });
  }
  return out;
}

export function solveOdeRk4(
  f: (t: number, y: number) => number,
  t0: number,
  y0: number,
  tEnd: number,
  steps: number,
): OdePoint[] {
  const h = (tEnd - t0) / Math.max(1, steps);
  const out: OdePoint[] = [{ t: t0, y: y0 }];
  let t = t0;
  let y = y0;
  for (let i = 0; i < steps; i += 1) {
    const k1 = f(t, y);
    const k2 = f(t + h / 2, y + (h / 2) * k1);
    const k3 = f(t + h / 2, y + (h / 2) * k2);
    const k4 = f(t + h, y + h * k3);
    y += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    t += h;
    out.push({ t, y });
  }
  return out;
}

export function integrateTrapezoid(
  f: (x: number) => number,
  a: number,
  b: number,
  intervals = 100,
): number {
  const n = Math.max(1, Math.floor(intervals));
  const h = (b - a) / n;
  let sum = 0.5 * (f(a) + f(b));
  for (let i = 1; i < n; i += 1) {
    sum += f(a + i * h);
  }
  return sum * h;
}

export function integrateSimpson(
  f: (x: number) => number,
  a: number,
  b: number,
  intervals = 100,
): number {
  const n = Math.max(2, Math.floor(intervals) + (Math.floor(intervals) % 2));
  const h = (b - a) / n;
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i += 1) {
    sum += (i % 2 === 0 ? 2 : 4) * f(a + i * h);
  }
  return (sum * h) / 3;
}

export function findRootBisection(
  f: (x: number) => number,
  a: number,
  b: number,
  tolerance = 1e-9,
  maxIterations = 100,
): { root: number; iterations: number; converged: boolean } {
  let lo = a;
  let hi = b;
  let fLo = f(lo);
  const fHi = f(hi);
  if (fLo * fHi > 0) {
    throw new Error("Bisection requires f(a) and f(b) to have opposite signs");
  }
  for (let i = 1; i <= maxIterations; i += 1) {
    const mid = 0.5 * (lo + hi);
    const fMid = f(mid);
    if (Math.abs(fMid) < tolerance || 0.5 * (hi - lo) < tolerance) {
      return { root: mid, iterations: i, converged: true };
    }
    if (fLo * fMid < 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return { root: 0.5 * (lo + hi), iterations: maxIterations, converged: false };
}

export function findRootSecant(
  f: (x: number) => number,
  x0: number,
  x1: number,
  tolerance = 1e-9,
  maxIterations = 60,
): { root: number; iterations: number; converged: boolean } {
  let a = x0;
  let b = x1;
  let fa = f(a);
  let fb = f(b);
  for (let i = 1; i <= maxIterations; i += 1) {
    if (Math.abs(fb - fa) < 1e-14) break;
    const next = b - (fb * (b - a)) / (fb - fa);
    if (Math.abs(next - b) < tolerance) {
      return { root: next, iterations: i, converged: true };
    }
    a = b;
    fa = fb;
    b = next;
    fb = f(b);
  }
  return { root: b, iterations: maxIterations, converged: false };
}
