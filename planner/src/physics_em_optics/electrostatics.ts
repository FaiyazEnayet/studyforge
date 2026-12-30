/**
 * Electrostatics and Gauss's law utilities:
 * - Coulomb force and electric field superposition in 3D
 * - Electric potential and dipole field approximation
 * - Gauss's law flux for point/spherical/cylindrical/planar symmetry
 * - 2D Laplace/Poisson finite-difference relaxation grid solver
 * - Parallel-plate and spherical capacitor energy calculations
 */

export const EPSILON_0 = 8.8541878128e-12; // F/m
export const COULOMB_K = 1 / (4 * Math.PI * EPSILON_0); // N*m^2/C^2

export interface EmVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PointCharge {
  readonly position: EmVec3;
  readonly charge: number; // Coulombs
}

export interface FieldSample {
  readonly field: EmVec3;
  readonly magnitude: number;
  readonly potential: number;
}

export function vec3Add(a: EmVec3, b: EmVec3): EmVec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: EmVec3, b: EmVec3): EmVec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Scale(a: EmVec3, s: number): EmVec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vec3Dot(a: EmVec3, b: EmVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: EmVec3, b: EmVec3): EmVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vec3Mag(a: EmVec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

/**
 * Coulomb force exerted on charge q2 by charge q1.
 */
export function coulombForce(q1: PointCharge, q2: PointCharge): EmVec3 {
  const rVec = vec3Sub(q2.position, q1.position);
  const r = vec3Mag(rVec);
  if (r < 1e-12) throw new Error("Charges occupy the same position (singularity).");
  const scale = (COULOMB_K * q1.charge * q2.charge) / (r * r * r);
  return vec3Scale(rVec, scale);
}

/**
 * Computes net electric field vector, magnitude, and scalar potential at `point`
 * due to a collection of point charges.
 */
export function evaluateElectrostaticField(
  charges: readonly PointCharge[],
  point: EmVec3,
  softening = 1e-9,
): FieldSample {
  let ex = 0;
  let ey = 0;
  let ez = 0;
  let potential = 0;

  for (const q of charges) {
    const dx = point.x - q.position.x;
    const dy = point.y - q.position.y;
    const dz = point.z - q.position.z;
    const r2 = dx * dx + dy * dy + dz * dz + softening * softening;
    const r = Math.sqrt(r2);
    const invR3 = 1 / (r2 * r);
    const coeff = COULOMB_K * q.charge;
    ex += coeff * dx * invR3;
    ey += coeff * dy * invR3;
    ez += coeff * dz * invR3;
    potential += coeff / r;
  }

  const magnitude = Math.sqrt(ex * ex + ey * ey + ez * ez);
  return { field: { x: ex, y: ey, z: ez }, magnitude, potential };
}

/**
 * Electric dipole field and potential in the far-field approximation:
 * E = (k / r^3) * (3 (p . r_hat) r_hat - p), V = k (p . r_hat) / r^2.
 */
export function electricDipoleField(
  dipoleMoment: EmVec3,
  rVec: EmVec3,
): { field: EmVec3; potential: number; magnitude: number } {
  const r = vec3Mag(rVec);
  if (r < 1e-12) throw new Error("Dipole field undefined at origin.");
  const rHat = vec3Scale(rVec, 1 / r);
  const pDotR = vec3Dot(dipoleMoment, rHat);
  const potential = (COULOMB_K * pDotR) / (r * r);
  const factor = COULOMB_K / (r * r * r);
  const term = vec3Sub(vec3Scale(rHat, 3 * pDotR), dipoleMoment);
  const field = vec3Scale(term, factor);
  return { field, potential, magnitude: vec3Mag(field) };
}

/**
 * Torque and potential energy of an electric dipole in a uniform electric field.
 */
export function dipoleInUniformField(
  dipoleMoment: EmVec3,
  electricField: EmVec3,
): { torque: EmVec3; potentialEnergy: number } {
  return {
    torque: vec3Cross(dipoleMoment, electricField),
    potentialEnergy: -vec3Dot(dipoleMoment, electricField),
  };
}

/**
 * Gauss's law electric flux Phi = Q_enc / epsilon_0.
 */
export function gaussLawFlux(enclosedCharge: number): number {
  return enclosedCharge / EPSILON_0;
}

/**
 * Electric field magnitude inside and outside a uniformly charged solid sphere.
 */
export function solidSphereField(totalCharge: number, radius: number, r: number): number {
  if (radius <= 0 || r < 0) throw new RangeError("Radius must be positive and r non-negative.");
  if (r < radius) {
    return (COULOMB_K * Math.abs(totalCharge) * r) / (radius * radius * radius);
  }
  return (COULOMB_K * Math.abs(totalCharge)) / (r * r);
}

/**
 * Electric field magnitude of an infinite line charge (lambda C/m) and infinite plane (sigma C/m^2).
 */
export function lineChargeField(lambda: number, r: number): number {
  if (r <= 0) throw new RangeError("Distance r must be positive.");
  return Math.abs(lambda) / (2 * Math.PI * EPSILON_0 * r);
}

export function infinitePlaneField(sigma: number): number {
  return Math.abs(sigma) / (2 * EPSILON_0);
}

/**
 * Parallel-plate capacitor properties with dielectric constant kappa.
 */
export function parallelPlateCapacitor(
  area: number,
  separation: number,
  voltage: number,
  kappa = 1,
): { capacitance: number; charge: number; storedEnergy: number; fieldStrength: number; energyDensity: number } {
  if (area <= 0 || separation <= 0 || kappa <= 0) {
    throw new RangeError("Area, separation, and kappa must be positive.");
  }
  const capacitance = (kappa * EPSILON_0 * area) / separation;
  const charge = capacitance * voltage;
  const storedEnergy = 0.5 * capacitance * voltage * voltage;
  const fieldStrength = voltage / separation;
  const energyDensity = 0.5 * kappa * EPSILON_0 * fieldStrength * fieldStrength;
  return { capacitance, charge, storedEnergy, fieldStrength, energyDensity };
}

/**
 * Solves 2D Laplace's equation nabla^2 V = 0 on a rectangular grid using
 * Gauss-Seidel relaxation with Dirichlet boundary conditions.
 * Cells marked in `fixedMask[row][col]` hold fixed potentials.
 */
export function solveLaplace2D(
  initialGrid: readonly (readonly number[])[],
  fixedMask: readonly (readonly boolean[])[],
  maxIter = 500,
  tol = 1e-4,
): { grid: number[][]; iterations: number; maxDelta: number } {
  const rows = initialGrid.length;
  const cols = initialGrid[0]?.length ?? 0;
  const grid = initialGrid.map((row) => row.slice());
  let iter = 0;
  let maxDelta = 0;

  for (; iter < maxIter; iter++) {
    maxDelta = 0;
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        if (fixedMask[r]![c]) continue;
        const avg =
          0.25 * (grid[r - 1]![c]! + grid[r + 1]![c]! + grid[r]![c - 1]! + grid[r]![c + 1]!);
        const delta = Math.abs(avg - grid[r]![c]!);
        if (delta > maxDelta) maxDelta = delta;
        grid[r]![c] = avg;
      }
    }
    if (maxDelta < tol) {
      iter++;
      break;
    }
  }
  return { grid, iterations: iter, maxDelta };
}
