/**
 * SI unit-dimension checker supporting dimensional analysis across
 * mass (kg), length (m), time (s), and current (A), plus unit conversions.
 */

export interface DimensionVector {
  readonly m: number; // length
  readonly kg: number; // mass
  readonly s: number; // time
  readonly A: number; // electric current
}

export interface PhysicalQuantity {
  readonly value: number;
  readonly dim: DimensionVector;
}

export const DIM_DIMENSIONLESS: DimensionVector = { m: 0, kg: 0, s: 0, A: 0 };
export const DIM_LENGTH: DimensionVector = { m: 1, kg: 0, s: 0, A: 0 };
export const DIM_TIME: DimensionVector = { m: 0, kg: 0, s: 1, A: 0 };
export const DIM_MASS: DimensionVector = { m: 0, kg: 1, s: 0, A: 0 };
export const DIM_VELOCITY: DimensionVector = { m: 1, kg: 0, s: -1, A: 0 };
export const DIM_ACCELERATION: DimensionVector = { m: 1, kg: 0, s: -2, A: 0 };
export const DIM_FORCE: DimensionVector = { m: 1, kg: 1, s: -2, A: 0 };
export const DIM_ENERGY: DimensionVector = { m: 2, kg: 1, s: -2, A: 0 };

export function dimensionsEqual(a: DimensionVector, b: DimensionVector): boolean {
  return a.m === b.m && a.kg === b.kg && a.s === b.s && a.A === b.A;
}

export function addQuantities(a: PhysicalQuantity, b: PhysicalQuantity): PhysicalQuantity {
  if (!dimensionsEqual(a.dim, b.dim)) {
    throw new Error("Dimensional mismatch during addition");
  }
  return { value: a.value + b.value, dim: a.dim };
}

export function multiplyQuantities(a: PhysicalQuantity, b: PhysicalQuantity): PhysicalQuantity {
  return {
    value: a.value * b.value,
    dim: {
      m: a.dim.m + b.dim.m,
      kg: a.dim.kg + b.dim.kg,
      s: a.dim.s + b.dim.s,
      A: a.dim.A + b.dim.A,
    },
  };
}

export function divideQuantities(a: PhysicalQuantity, b: PhysicalQuantity): PhysicalQuantity {
  if (b.value === 0) throw new Error("Division by zero quantity");
  return {
    value: a.value / b.value,
    dim: {
      m: a.dim.m - b.dim.m,
      kg: a.dim.kg - b.dim.kg,
      s: a.dim.s - b.dim.s,
      A: a.dim.A - b.dim.A,
    },
  };
}

export function formatDimension(dim: DimensionVector): string {
  const parts: string[] = [];
  if (dim.kg !== 0) parts.push(dim.kg === 1 ? "kg" : `kg^${dim.kg}`);
  if (dim.m !== 0) parts.push(dim.m === 1 ? "m" : `m^${dim.m}`);
  if (dim.s !== 0) parts.push(dim.s === 1 ? "s" : `s^${dim.s}`);
  if (dim.A !== 0) parts.push(dim.A === 1 ? "A" : `A^${dim.A}`);
  return parts.length === 0 ? "1" : parts.join("*");
}
