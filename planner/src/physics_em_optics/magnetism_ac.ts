/**
 * Magnetostatics, Faraday induction, and AC RLC phasor circuits:
 * - Lorentz force on a moving charge
 * - Biot-Savart segment contribution, long wire, and solenoid B-fields
 * - Faraday's law induced EMF and LR transient response
 * - Series and parallel RLC AC phasor impedance, phase angle, resonance, Q-factor
 */

import { type EmVec3, vec3Add, vec3Cross, vec3Mag, vec3Scale } from "./electrostatics.js";

export const MU_0 = 4 * Math.PI * 1e-7; // T*m/A

export interface ComplexPhasor {
  readonly re: number;
  readonly im: number;
}

export interface RlcSeriesAnalysis {
  readonly omega: number;
  readonly resistance: number;
  readonly xl: number;
  readonly xc: number;
  readonly impedance: ComplexPhasor;
  readonly magnitude: number;
  readonly phaseRad: number;
  readonly phaseDeg: number;
  readonly resonantFrequencyHz: number;
  readonly resonantOmega: number;
  readonly qualityFactor: number;
  readonly powerFactor: number;
  readonly bandwidthHz: number;
}

/**
 * Lorentz force F = q (E + v x B).
 */
export function lorentzForce(charge: number, velocity: EmVec3, eField: EmVec3, bField: EmVec3): EmVec3 {
  return vec3Scale(vec3Add(eField, vec3Cross(velocity, bField)), charge);
}

/**
 * Cyclotron radius r = m v / (|q| B) and angular frequency omega = |q| B / m.
 */
export function cyclotronMotion(
  mass: number,
  charge: number,
  speed: number,
  bMagnitude: number,
): { radius: number; omega: number; period: number; frequencyHz: number } {
  const absQ = Math.abs(charge);
  if (mass <= 0 || absQ === 0 || bMagnitude <= 0) {
    throw new RangeError("Mass, |charge|, and B must be positive.");
  }
  const omega = (absQ * bMagnitude) / mass;
  const radius = (mass * speed) / (absQ * bMagnitude);
  const period = (2 * Math.PI) / omega;
  return { radius, omega, period, frequencyHz: 1 / period };
}

/**
 * Biot-Savart magnetic field contribution from a short current element I * dl at rVec.
 */
export function biotSavartSegment(current: number, dl: EmVec3, rVec: EmVec3): EmVec3 {
  const r = vec3Mag(rVec);
  if (r < 1e-12) throw new Error("Field point cannot coincide with current element.");
  const scale = (MU_0 * current) / (4 * Math.PI * r * r * r);
  return vec3Scale(vec3Cross(dl, rVec), scale);
}

/**
 * Magnetic field magnitude of an infinite straight wire carrying current I at distance r.
 */
export function longWireMagneticField(current: number, r: number): number {
  if (r <= 0) throw new RangeError("Distance r must be positive.");
  return (MU_0 * Math.abs(current)) / (2 * Math.PI * r);
}

/**
 * Magnetic field inside an ideal long solenoid: B = mu_0 * n * I.
 */
export function solenoidMagneticField(turnsPerMeter: number, current: number): number {
  if (turnsPerMeter < 0) throw new RangeError("turnsPerMeter must be non-negative.");
  return MU_0 * turnsPerMeter * current;
}

/**
 * Mutual force per unit length between two parallel current-carrying wires.
 */
export function parallelWireForcePerLength(i1: number, i2: number, separation: number): number {
  if (separation <= 0) throw new RangeError("Separation must be positive.");
  return (MU_0 * i1 * i2) / (2 * Math.PI * separation);
}

/**
 * Faraday's law induced EMF magnitude for a coil of N turns: -N * dPhi/dt.
 */
export function faradayInducedEmf(turns: number, dFluxDt: number): number {
  return -turns * dFluxDt;
}

/**
 * Motional EMF across a conducting rod of length L moving at speed v perpendicular to B.
 */
export function motionalEmf(bMagnitude: number, length: number, speed: number): number {
  return bMagnitude * length * speed;
}

/**
 * LR circuit charging/decaying current response at time t.
 */
export function lrCircuitResponse(
  voltage: number,
  resistance: number,
  inductance: number,
  time: number,
): { timeConstant: number; chargingCurrent: number; decayingCurrent: number; storedEnergy: number } {
  if (resistance <= 0 || inductance <= 0 || time < 0) {
    throw new RangeError("R, L must be positive and time non-negative.");
  }
  const tau = inductance / resistance;
  const iMax = voltage / resistance;
  const expTerm = Math.exp(-time / tau);
  const chargingCurrent = iMax * (1 - expTerm);
  const decayingCurrent = iMax * expTerm;
  const storedEnergy = 0.5 * inductance * chargingCurrent * chargingCurrent;
  return { timeConstant: tau, chargingCurrent, decayingCurrent, storedEnergy };
}

/**
 * Series RLC AC phasor impedance analysis at driving frequency `frequencyHz`.
 */
export function analyzeSeriesRlc(
  resistance: number,
  inductance: number,
  capacitance: number,
  frequencyHz: number,
): RlcSeriesAnalysis {
  if (resistance < 0 || inductance <= 0 || capacitance <= 0 || frequencyHz <= 0) {
    throw new RangeError("L, C, f must be positive and R non-negative.");
  }
  const omega = 2 * Math.PI * frequencyHz;
  const xl = omega * inductance;
  const xc = 1 / (omega * capacitance);
  const im = xl - xc;
  const magnitude = Math.sqrt(resistance * resistance + im * im);
  const phaseRad = Math.atan2(im, resistance);
  const resonantOmega = 1 / Math.sqrt(inductance * capacitance);
  const resonantFrequencyHz = resonantOmega / (2 * Math.PI);
  const qualityFactor =
    resistance > 0 ? (1 / resistance) * Math.sqrt(inductance / capacitance) : Number.POSITIVE_INFINITY;
  const powerFactor = magnitude > 0 ? resistance / magnitude : 1;
  const bandwidthHz = resonantFrequencyHz / Math.max(1e-12, qualityFactor);

  return {
    omega,
    resistance,
    xl,
    xc,
    impedance: { re: resistance, im },
    magnitude,
    phaseRad,
    phaseDeg: (phaseRad * 180) / Math.PI,
    resonantFrequencyHz,
    resonantOmega,
    qualityFactor,
    powerFactor,
    bandwidthHz,
  };
}

/**
 * Computes AC steady-state RMS current and real/reactive/apparent power for a series RLC circuit.
 */
export function rlcPowerAnalysis(
  rmsVoltage: number,
  resistance: number,
  inductance: number,
  capacitance: number,
  frequencyHz: number,
): { rmsCurrent: number; realPowerW: number; reactivePowerVar: number; apparentPowerVa: number; powerFactor: number } {
  const analysis = analyzeSeriesRlc(resistance, inductance, capacitance, frequencyHz);
  const rmsCurrent = rmsVoltage / analysis.magnitude;
  const apparentPowerVa = rmsVoltage * rmsCurrent;
  const realPowerW = apparentPowerVa * Math.cos(analysis.phaseRad);
  const reactivePowerVar = apparentPowerVa * Math.sin(analysis.phaseRad);
  return {
    rmsCurrent,
    realPowerW,
    reactivePowerVar,
    apparentPowerVa,
    powerFactor: analysis.powerFactor,
  };
}

/**
 * Parallel admittance (1/R + j*(wC - 1/(wL))) inverted to equivalent impedance.
 */
export function analyzeParallelRlc(
  resistance: number,
  inductance: number,
  capacitance: number,
  frequencyHz: number,
): { impedance: ComplexPhasor; magnitude: number; phaseRad: number } {
  if (resistance <= 0 || inductance <= 0 || capacitance <= 0 || frequencyHz <= 0) {
    throw new RangeError("R, L, C, and f must be positive.");
  }
  const omega = 2 * Math.PI * frequencyHz;
  const g = 1 / resistance;
  const b = omega * capacitance - 1 / (omega * inductance);
  const denom = g * g + b * b;
  const re = g / denom;
  const im = -b / denom;
  return {
    impedance: { re, im },
    magnitude: Math.sqrt(re * re + im * im),
    phaseRad: Math.atan2(im, re),
  };
}
