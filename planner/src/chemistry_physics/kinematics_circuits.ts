export const STANDARD_GRAVITY = 9.80665;

export interface ProjectileInput {
  readonly initialSpeed: number;
  readonly launchAngleDeg: number;
  readonly initialHeight?: number;
  readonly gravity?: number;
  readonly sampleSteps?: number;
}

export interface ProjectileResult {
  readonly vx0: number;
  readonly vy0: number;
  readonly flightTime: number;
  readonly maxHeight: number;
  readonly timeToApex: number;
  readonly horizontalRange: number;
  readonly impactSpeed: number;
  readonly trajectory: Array<{ t: number; x: number; y: number; vx: number; vy: number }>;
}

export function solveProjectileMotion(input: ProjectileInput): ProjectileResult {
  const g = input.gravity ?? STANDARD_GRAVITY;
  if (g <= 0) {
    throw new Error("Gravity must be positive");
  }
  const h0 = input.initialHeight ?? 0;
  if (h0 < 0) {
    throw new Error("Initial height cannot be negative");
  }
  const rad = (input.launchAngleDeg * Math.PI) / 180;
  const vx0 = input.initialSpeed * Math.cos(rad);
  const vy0 = input.initialSpeed * Math.sin(rad);
  const discriminant = vy0 * vy0 + 2 * g * h0;
  const flightTime = (vy0 + Math.sqrt(Math.max(0, discriminant))) / g;
  const timeToApex = vy0 > 0 ? vy0 / g : 0;
  const maxHeight = h0 + vy0 * timeToApex - 0.5 * g * timeToApex * timeToApex;
  const horizontalRange = vx0 * flightTime;
  const vyImpact = vy0 - g * flightTime;
  const impactSpeed = Math.hypot(vx0, vyImpact);

  const steps = Math.max(2, input.sampleSteps ?? 10);
  const trajectory: ProjectileResult["trajectory"] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = (flightTime * i) / steps;
    const x = vx0 * t;
    const y = Math.max(0, h0 + vy0 * t - 0.5 * g * t * t);
    const vy = vy0 - g * t;
    trajectory.push({
      t: Math.round(t * 1000) / 1000,
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      vx: Math.round(vx0 * 1000) / 1000,
      vy: Math.round(vy * 1000) / 1000,
    });
  }

  return {
    vx0: Math.round(vx0 * 10000) / 10000,
    vy0: Math.round(vy0 * 10000) / 10000,
    flightTime: Math.round(flightTime * 10000) / 10000,
    maxHeight: Math.round(maxHeight * 10000) / 10000,
    timeToApex: Math.round(timeToApex * 10000) / 10000,
    horizontalRange: Math.round(horizontalRange * 10000) / 10000,
    impactSpeed: Math.round(impactSpeed * 10000) / 10000,
    trajectory,
  };
}

export function solveKinematics1D(params: {
  initialVelocity: number;
  acceleration: number;
  time: number;
}): { finalVelocity: number; displacement: number; averageVelocity: number } {
  const { initialVelocity: v0, acceleration: a, time: t } = params;
  const finalVelocity = v0 + a * t;
  const displacement = v0 * t + 0.5 * a * t * t;
  const averageVelocity = 0.5 * (v0 + finalVelocity);
  return {
    finalVelocity: Math.round(finalVelocity * 10000) / 10000,
    displacement: Math.round(displacement * 10000) / 10000,
    averageVelocity: Math.round(averageVelocity * 10000) / 10000,
  };
}

export function equivalentSeriesResistance(resistorsOhm: ReadonlyArray<number>): number {
  let sum = 0;
  for (const r of resistorsOhm) {
    if (r < 0) throw new Error("Resistance cannot be negative");
    sum += r;
  }
  return Math.round(sum * 10000) / 10000;
}

export function equivalentParallelResistance(resistorsOhm: ReadonlyArray<number>): number {
  if (resistorsOhm.length === 0) {
    throw new Error("At least one resistor is required");
  }
  let invSum = 0;
  for (const r of resistorsOhm) {
    if (r < 0) throw new Error("Resistance cannot be negative");
    if (r === 0) return 0;
    invSum += 1 / r;
  }
  return Math.round((1 / invSum) * 10000) / 10000;
}

export function analyzeVoltageDivider(
  vin: number,
  r1Ohm: number,
  r2Ohm: number,
): { vout: number; currentAmps: number; powerWattsR1: number; powerWattsR2: number } {
  const rTotal = r1Ohm + r2Ohm;
  if (rTotal <= 0) {
    throw new Error("Total resistance must be positive");
  }
  const currentAmps = vin / rTotal;
  const vout = vin * (r2Ohm / rTotal);
  return {
    vout: Math.round(vout * 10000) / 10000,
    currentAmps: Math.round(currentAmps * 1000000) / 1000000,
    powerWattsR1: Math.round(currentAmps * currentAmps * r1Ohm * 100000) / 100000,
    powerWattsR2: Math.round(currentAmps * currentAmps * r2Ohm * 100000) / 100000,
  };
}

export function solveKirchhoffTwoLoop(
  v1: number,
  v2: number,
  r1: number,
  r2: number,
  rShared: number,
): { i1Amps: number; i2Amps: number; sharedCurrentAmps: number } {
  const a11 = r1 + rShared;
  const a12 = -rShared;
  const a21 = -rShared;
  const a22 = r2 + rShared;
  const det = a11 * a22 - a12 * a21;
  if (Math.abs(det) < 1e-12) {
    throw new Error("Singular Kirchhoff circuit matrix");
  }
  const i1 = (v1 * a22 - (-v2) * a12) / det;
  const i2 = (a11 * (-v2) - a21 * v1) / det;
  return {
    i1Amps: Math.round(i1 * 1000000) / 1000000,
    i2Amps: Math.round(i2 * 1000000) / 1000000,
    sharedCurrentAmps: Math.round((i1 - i2) * 1000000) / 1000000,
  };
}

export function analyzeRcTransient(params: {
  sourceVoltage: number;
  resistanceOhm: number;
  capacitanceFarad: number;
  timeSeconds: number;
  mode: "charge" | "discharge";
}): {
  tauSeconds: number;
  capacitorVoltage: number;
  currentAmps: number;
  energyStoredJoules: number;
} {
  const { sourceVoltage: vs, resistanceOhm: r, capacitanceFarad: c, timeSeconds: t, mode } = params;
  if (r <= 0 || c <= 0 || t < 0) {
    throw new Error("Require R > 0, C > 0, and t >= 0");
  }
  const tau = r * c;
  const expTerm = Math.exp(-t / tau);
  const capacitorVoltage = mode === "charge" ? vs * (1 - expTerm) : vs * expTerm;
  const currentAmps = (vs / r) * expTerm * (mode === "charge" ? 1 : -1);
  const energyStoredJoules = 0.5 * c * capacitorVoltage * capacitorVoltage;
  return {
    tauSeconds: Math.round(tau * 1000000) / 1000000,
    capacitorVoltage: Math.round(capacitorVoltage * 10000) / 10000,
    currentAmps: Math.round(currentAmps * 1000000) / 1000000,
    energyStoredJoules: Math.round(energyStoredJoules * 1000000) / 1000000,
  };
}
