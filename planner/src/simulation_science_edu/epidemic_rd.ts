/**
 * Compartmental epidemic ODE simulators (SIR, SEIR, SIS via RK4)
 * and a 2D Gray-Scott reaction-diffusion pattern-formation simulator.
 */

export interface SirParams {
  readonly beta: number;
  readonly gamma: number;
  readonly population: number;
}

export interface SirState {
  readonly t: number;
  readonly s: number;
  readonly i: number;
  readonly r: number;
}

export interface SirSummary {
  readonly r0: number;
  readonly herdImmunityThreshold: number;
  readonly peakInfected: number;
  readonly peakTime: number;
  readonly finalAttackRate: number;
  readonly maxPopulationError: number;
  readonly trace: SirState[];
}

export interface SeirParams extends SirParams {
  readonly sigma: number;
}

export interface SeirState {
  readonly t: number;
  readonly s: number;
  readonly e: number;
  readonly i: number;
  readonly r: number;
}

export interface GrayScottParams {
  readonly nx: number;
  readonly ny: number;
  readonly du: number;
  readonly dv: number;
  readonly feedRate: number;
  readonly killRate: number;
  readonly dt: number;
  readonly steps: number;
}

export interface GrayScottResult {
  readonly u: Float64Array;
  readonly v: Float64Array;
  readonly meanU: number;
  readonly meanV: number;
  readonly minU: number;
  readonly maxU: number;
  readonly steps: number;
}

/**
 * Compute basic reproduction number R0 = beta / gamma and herd immunity threshold.
 */
export function computeEpidemicMetrics(beta: number, gamma: number): {
  r0: number;
  herdImmunityThreshold: number;
} {
  if (gamma <= 0) throw new Error("Recovery rate gamma must be positive");
  const r0 = beta / gamma;
  return {
    r0,
    herdImmunityThreshold: r0 > 1 ? 1 - 1 / r0 : 0,
  };
}

/**
 * Simulate the classical SIR compartmental model with fourth-order Runge-Kutta (RK4).
 */
export function simulateSir(
  params: SirParams,
  initial: { s0: number; i0: number; r0?: number },
  dt: number,
  steps: number,
): SirSummary {
  const { beta, gamma, population } = params;
  const invN = 1 / Math.max(population, 1e-12);
  const { r0, herdImmunityThreshold } = computeEpidemicMetrics(beta, gamma);

  const deriv = (s: number, i: number): [number, number, number] => {
    const inf = beta * s * i * invN;
    const rec = gamma * i;
    return [-inf, inf - rec, rec];
  };

  let s = initial.s0;
  let i = initial.i0;
  let r = initial.r0 ?? 0;
  const initTotal = s + i + r;
  const trace: SirState[] = [{ t: 0, s, i, r }];
  let peakInfected = i;
  let peakTime = 0;
  let maxPopErr = 0;

  for (let step = 1; step <= steps; step += 1) {
    const [k1s, k1i, k1r] = deriv(s, i);
    const [k2s, k2i, k2r] = deriv(s + 0.5 * dt * k1s, i + 0.5 * dt * k1i);
    const [k3s, k3i, k3r] = deriv(s + 0.5 * dt * k2s, i + 0.5 * dt * k2i);
    const [k4s, k4i, k4r] = deriv(s + dt * k3s, i + dt * k3i);

    s = Math.max(0, s + (dt / 6) * (k1s + 2 * k2s + 2 * k3s + k4s));
    i = Math.max(0, i + (dt / 6) * (k1i + 2 * k2i + 2 * k3i + k4i));
    r = Math.max(0, r + (dt / 6) * (k1r + 2 * k2r + 2 * k3r + k4r));

    const t = step * dt;
    if (i > peakInfected) {
      peakInfected = i;
      peakTime = t;
    }
    const popErr = Math.abs(s + i + r - initTotal);
    if (popErr > maxPopErr) maxPopErr = popErr;
    trace.push({ t, s, i, r });
  }

  return {
    r0,
    herdImmunityThreshold,
    peakInfected,
    peakTime,
    finalAttackRate: population > 0 ? r / population : 0,
    maxPopulationError: maxPopErr,
    trace,
  };
}

/**
 * Simulate the SEIR model (with latent incubation rate sigma) via RK4.
 */
export function simulateSeir(
  params: SeirParams,
  initial: { s0: number; e0: number; i0: number; r0?: number },
  dt: number,
  steps: number,
): SeirState[] {
  const { beta, sigma, gamma, population } = params;
  const invN = 1 / Math.max(population, 1e-12);

  const deriv = (s: number, e: number, i: number): [number, number, number, number] => {
    const inf = beta * s * i * invN;
    const prog = sigma * e;
    const rec = gamma * i;
    return [-inf, inf - prog, prog - rec, rec];
  };

  let s = initial.s0;
  let e = initial.e0;
  let i = initial.i0;
  let r = initial.r0 ?? 0;
  const trace: SeirState[] = [{ t: 0, s, e, i, r }];

  for (let step = 1; step <= steps; step += 1) {
    const k1 = deriv(s, e, i);
    const k2 = deriv(s + 0.5 * dt * k1[0], e + 0.5 * dt * k1[1], i + 0.5 * dt * k1[2]);
    const k3 = deriv(s + 0.5 * dt * k2[0], e + 0.5 * dt * k2[1], i + 0.5 * dt * k2[2]);
    const k4 = deriv(s + dt * k3[0], e + dt * k3[1], i + dt * k3[2]);

    s = Math.max(0, s + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]));
    e = Math.max(0, e + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]));
    i = Math.max(0, i + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]));
    r = Math.max(0, r + (dt / 6) * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]));

    trace.push({ t: step * dt, s, e, i, r });
  }
  return trace;
}

/**
 * Estimate endemic equilibrium fraction I_star / N for an SIS model with rates beta, gamma.
 */
export function sisEndemicFraction(beta: number, gamma: number): number {
  if (beta <= gamma || beta <= 0) return 0;
  return 1 - gamma / beta;
}

/**
 * Simulate the 2D Gray-Scott reaction-diffusion system on a periodic torus grid.
 */
export function simulateGrayScott(
  params: GrayScottParams,
  seedSquareRadius = 2,
): GrayScottResult {
  const { nx, ny, du, dv, feedRate, killRate, dt, steps } = params;
  const size = nx * ny;
  let u = new Float64Array(size);
  let v = new Float64Array(size);
  let uNext = new Float64Array(size);
  let vNext = new Float64Array(size);
  u.fill(1.0);

  const cx = Math.floor(nx / 2);
  const cy = Math.floor(ny / 2);
  for (let y = cy - seedSquareRadius; y <= cy + seedSquareRadius; y += 1) {
    for (let x = cx - seedSquareRadius; x <= cx + seedSquareRadius; x += 1) {
      const wx = ((x % nx) + nx) % nx;
      const wy = ((y % ny) + ny) % ny;
      const idx = wy * nx + wx;
      u[idx] = 0.5;
      v[idx] = 0.25;
    }
  }

  for (let step = 0; step < steps; step += 1) {
    for (let y = 0; y < ny; y += 1) {
      const ym = y === 0 ? ny - 1 : y - 1;
      const yp = y === ny - 1 ? 0 : y + 1;
      for (let x = 0; x < nx; x += 1) {
        const xm = x === 0 ? nx - 1 : x - 1;
        const xp = x === nx - 1 ? 0 : x + 1;
        const idx = y * nx + x;
        const uc = u[idx] ?? 0;
        const vc = v[idx] ?? 0;

        const lapU =
          (u[y * nx + xm] ?? 0) +
          (u[y * nx + xp] ?? 0) +
          (u[ym * nx + x] ?? 0) +
          (u[yp * nx + x] ?? 0) -
          4 * uc;
        const lapV =
          (v[y * nx + xm] ?? 0) +
          (v[y * nx + xp] ?? 0) +
          (v[ym * nx + x] ?? 0) +
          (v[yp * nx + x] ?? 0) -
          4 * vc;

        const uvv = uc * vc * vc;
        const un = uc + dt * (du * lapU - uvv + feedRate * (1 - uc));
        const vn = vc + dt * (dv * lapV + uvv - (feedRate + killRate) * vc);
        uNext[idx] = Math.max(0, Math.min(1, un));
        vNext[idx] = Math.max(0, Math.min(1, vn));
      }
    }
    const tmpU = u;
    u = uNext;
    uNext = tmpU;
    const tmpV = v;
    v = vNext;
    vNext = tmpV;
  }

  let sumU = 0;
  let sumV = 0;
  let minU = Infinity;
  let maxU = -Infinity;
  for (let i = 0; i < size; i += 1) {
    const valU = u[i] ?? 0;
    const valV = v[i] ?? 0;
    sumU += valU;
    sumV += valV;
    if (valU < minU) minU = valU;
    if (valU > maxU) maxU = valU;
  }

  return {
    u,
    v,
    meanU: sumU / size,
    meanV: sumV / size,
    minU,
    maxU,
    steps,
  };
}
