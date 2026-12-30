/**
 * Symplectic N-body gravitational integrator using Velocity Verlet (Leapfrog)
 * with exact energy, linear momentum, angular momentum, and center-of-mass diagnostics.
 */

export interface BodyState {
  readonly id: string;
  readonly mass: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface Vector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ConservationSnapshot {
  readonly time: number;
  readonly kineticEnergy: number;
  readonly potentialEnergy: number;
  readonly totalEnergy: number;
  readonly linearMomentum: Vector3;
  readonly angularMomentum: Vector3;
  readonly centerOfMass: Vector3;
}

export interface NBodySimulationResult {
  readonly finalBodies: BodyState[];
  readonly snapshots: ConservationSnapshot[];
  readonly maxRelativeEnergyDrift: number;
  readonly maxMomentumDrift: number;
}

export interface NBodyConfig {
  readonly gravitationalConstant: number;
  readonly softening: number;
  readonly dt: number;
  readonly steps: number;
  readonly snapshotEvery?: number;
}

function cloneBodies(bodies: readonly BodyState[]): BodyState[] {
  return bodies.map((b) => ({
    id: b.id,
    mass: b.mass,
    x: b.x,
    y: b.y,
    z: b.z,
    vx: b.vx,
    vy: b.vy,
    vz: b.vz,
  }));
}

/**
 * Compute pairwise softened gravitational accelerations for all bodies.
 */
export function computeAccelerations(
  bodies: readonly BodyState[],
  gConst: number,
  softening: number,
): Vector3[] {
  const n = bodies.length;
  const ax = new Array<number>(n).fill(0);
  const ay = new Array<number>(n).fill(0);
  const az = new Array<number>(n).fill(0);
  const eps2 = softening * softening;

  for (let i = 0; i < n; i += 1) {
    const bi = bodies[i]!;
    for (let j = i + 1; j < n; j += 1) {
      const bj = bodies[j]!;
      const dx = bj.x - bi.x;
      const dy = bj.y - bi.y;
      const dz = bj.z - bi.z;
      const dist2 = dx * dx + dy * dy + dz * dz + eps2;
      const dist = Math.sqrt(dist2);
      const invDist3 = 1 / (dist2 * dist);
      const factorI = gConst * bj.mass * invDist3;
      const factorJ = gConst * bi.mass * invDist3;

      ax[i] = (ax[i] ?? 0) + factorI * dx;
      ay[i] = (ay[i] ?? 0) + factorI * dy;
      az[i] = (az[i] ?? 0) + factorI * dz;

      ax[j] = (ax[j] ?? 0) - factorJ * dx;
      ay[j] = (ay[j] ?? 0) - factorJ * dy;
      az[j] = (az[j] ?? 0) - factorJ * dz;
    }
  }

  return bodies.map((_, i) => ({
    x: ax[i] ?? 0,
    y: ay[i] ?? 0,
    z: az[i] ?? 0,
  }));
}

/**
 * Compute kinetic energy, potential energy, linear/angular momentum, and center of mass.
 */
export function computeConservation(
  bodies: readonly BodyState[],
  time: number,
  gConst: number,
  softening: number,
): ConservationSnapshot {
  let kinetic = 0;
  let potential = 0;
  let px = 0;
  let py = 0;
  let pz = 0;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  let totalMass = 0;
  let comX = 0;
  let comY = 0;
  let comZ = 0;
  const eps2 = softening * softening;

  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i]!;
    const v2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
    kinetic += 0.5 * b.mass * v2;

    const mvx = b.mass * b.vx;
    const mvy = b.mass * b.vy;
    const mvz = b.mass * b.vz;
    px += mvx;
    py += mvy;
    pz += mvz;

    lx += b.y * mvz - b.z * mvy;
    ly += b.z * mvx - b.x * mvz;
    lz += b.x * mvy - b.y * mvx;

    totalMass += b.mass;
    comX += b.mass * b.x;
    comY += b.mass * b.y;
    comZ += b.mass * b.z;

    for (let j = i + 1; j < bodies.length; j += 1) {
      const bj = bodies[j]!;
      const dx = bj.x - b.x;
      const dy = bj.y - b.y;
      const dz = bj.z - b.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
      potential -= (gConst * b.mass * bj.mass) / dist;
    }
  }

  const invM = totalMass > 0 ? 1 / totalMass : 0;
  return {
    time,
    kineticEnergy: kinetic,
    potentialEnergy: potential,
    totalEnergy: kinetic + potential,
    linearMomentum: { x: px, y: py, z: pz },
    angularMomentum: { x: lx, y: ly, z: lz },
    centerOfMass: { x: comX * invM, y: comY * invM, z: comZ * invM },
  };
}

/**
 * Shift a system of bodies into its zero-momentum center-of-mass inertial frame.
 */
export function shiftToCenterOfMassFrame(bodies: readonly BodyState[]): BodyState[] {
  const out = cloneBodies(bodies);
  let totalMass = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  for (const b of out) {
    totalMass += b.mass;
    cx += b.mass * b.x;
    cy += b.mass * b.y;
    cz += b.mass * b.z;
    vx += b.mass * b.vx;
    vy += b.mass * b.vy;
    vz += b.mass * b.vz;
  }
  if (totalMass <= 0) return out;
  cx /= totalMass;
  cy /= totalMass;
  cz /= totalMass;
  vx /= totalMass;
  vy /= totalMass;
  vz /= totalMass;
  for (const b of out) {
    b.x -= cx;
    b.y -= cy;
    b.z -= cz;
    b.vx -= vx;
    b.vy -= vy;
    b.vz -= vz;
  }
  return out;
}

/**
 * Advance the N-body system by one Velocity Verlet (kick-drift-kick) step.
 */
export function stepVelocityVerlet(
  bodies: BodyState[],
  currentAcc: Vector3[],
  dt: number,
  gConst: number,
  softening: number,
): Vector3[] {
  const halfDt = 0.5 * dt;
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i]!;
    const a = currentAcc[i]!;
    b.vx += halfDt * a.x;
    b.vy += halfDt * a.y;
    b.vz += halfDt * a.z;

    b.x += dt * b.vx;
    b.y += dt * b.vy;
    b.z += dt * b.vz;
  }

  const nextAcc = computeAccelerations(bodies, gConst, softening);
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i]!;
    const a = nextAcc[i]!;
    b.vx += halfDt * a.x;
    b.vy += halfDt * a.y;
    b.vz += halfDt * a.z;
  }
  return nextAcc;
}

/**
 * Run a full N-body Velocity Verlet simulation and report conservation drifts.
 */
export function simulateNBody(
  initialBodies: readonly BodyState[],
  config: NBodyConfig,
): NBodySimulationResult {
  const bodies = cloneBodies(initialBodies);
  const snapshotEvery = Math.max(1, config.snapshotEvery ?? Math.max(1, Math.floor(config.steps / 20)));
  let acc = computeAccelerations(bodies, config.gravitationalConstant, config.softening);

  const initialSnap = computeConservation(bodies, 0, config.gravitationalConstant, config.softening);
  const snapshots: ConservationSnapshot[] = [initialSnap];
  const e0 = initialSnap.totalEnergy;
  const p0 = initialSnap.linearMomentum;
  let maxRelEnergyDrift = 0;
  let maxMomentumDrift = 0;

  for (let step = 1; step <= config.steps; step += 1) {
    acc = stepVelocityVerlet(bodies, acc, config.dt, config.gravitationalConstant, config.softening);
    if (step % snapshotEvery === 0 || step === config.steps) {
      const snap = computeConservation(bodies, step * config.dt, config.gravitationalConstant, config.softening);
      snapshots.push(snap);
      const denom = Math.max(Math.abs(e0), 1e-12);
      const relDrift = Math.abs(snap.totalEnergy - e0) / denom;
      if (relDrift > maxRelEnergyDrift) maxRelEnergyDrift = relDrift;
      const momDrift = Math.hypot(
        snap.linearMomentum.x - p0.x,
        snap.linearMomentum.y - p0.y,
        snap.linearMomentum.z - p0.z,
      );
      if (momDrift > maxMomentumDrift) maxMomentumDrift = momDrift;
    }
  }

  return {
    finalBodies: bodies,
    snapshots,
    maxRelativeEnergyDrift: maxRelEnergyDrift,
    maxMomentumDrift,
  };
}

/**
 * Construct a balanced two-body circular orbit in the xy-plane.
 */
export function createTwoBodyCircularOrbit(
  m1: number,
  m2: number,
  separation: number,
  gConst = 1.0,
): BodyState[] {
  const totalMass = m1 + m2;
  const r1 = (m2 / totalMass) * separation;
  const r2 = (m1 / totalMass) * separation;
  const omega = Math.sqrt((gConst * totalMass) / (separation * separation * separation));
  return [
    { id: "body-1", mass: m1, x: -r1, y: 0, z: 0, vx: 0, vy: -omega * r1, vz: 0 },
    { id: "body-2", mass: m2, x: r2, y: 0, z: 0, vx: 0, vy: omega * r2, vz: 0 },
  ];
}
