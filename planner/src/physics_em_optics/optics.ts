/**
 * Geometric and wave optics utilities:
 * - Snell's law, total internal reflection critical angle, Brewster's angle
 * - Thin lens & spherical mirror equation with magnification
 * - Lensmaker's equation
 * - Double-slit interference, single-slit diffraction, diffraction grating
 * - Rayleigh resolution criterion and thin-film interference
 */

export interface SnellResult {
  readonly refractedAngleRad: number | null;
  readonly refractedAngleDeg: number | null;
  readonly totalInternalReflection: boolean;
  readonly criticalAngleDeg: number | null;
  readonly brewsterAngleDeg: number;
}

export interface OpticalImageResult {
  readonly imageDistance: number;
  readonly magnification: number;
  readonly isReal: boolean;
  readonly isInverted: boolean;
  readonly isMagnified: boolean;
  readonly isAtInfinity: boolean;
}

export interface ThinFilmResult {
  readonly phaseShiftsPi: number;
  readonly constructiveThicknessesNm: readonly number[];
  readonly destructiveThicknessesNm: readonly number[];
}

/**
 * Snell's law refraction n1 * sin(theta1) = n2 * sin(theta2), critical angle, and Brewster's angle.
 */
export function snellRefraction(
  n1: number,
  n2: number,
  incidentAngleDeg: number,
): SnellResult {
  if (n1 <= 0 || n2 <= 0) throw new RangeError("Refractive indices must be positive.");
  const theta1 = (incidentAngleDeg * Math.PI) / 180;
  const sinT2 = (n1 / n2) * Math.sin(theta1);
  const criticalAngleDeg = n1 > n2 ? (Math.asin(n2 / n1) * 180) / Math.PI : null;
  const brewsterAngleDeg = (Math.atan(n2 / n1) * 180) / Math.PI;

  if (Math.abs(sinT2) > 1 + 1e-12) {
    return {
      refractedAngleRad: null,
      refractedAngleDeg: null,
      totalInternalReflection: true,
      criticalAngleDeg,
      brewsterAngleDeg,
    };
  }
  const clamped = Math.max(-1, Math.min(1, sinT2));
  const theta2 = Math.asin(clamped);
  return {
    refractedAngleRad: theta2,
    refractedAngleDeg: (theta2 * 180) / Math.PI,
    totalInternalReflection: false,
    criticalAngleDeg,
    brewsterAngleDeg,
  };
}

/**
 * Lensmaker's equation for a thin lens in ambient medium nMedium:
 * 1/f = (nLens / nMedium - 1) * (1/R1 - 1/R2).
 */
export function lensmakersFocalLength(
  nLens: number,
  r1: number,
  r2: number,
  nMedium = 1.0,
): number {
  const power = (nLens / nMedium - 1) * (1 / r1 - 1 / r2);
  if (Math.abs(power) < 1e-14) return Number.POSITIVE_INFINITY;
  return 1 / power;
}

/**
 * Thin lens / spherical mirror equation: 1/f = 1/do + 1/di, M = -di / do.
 */
export function solveThinLens(focalLength: number, objectDistance: number): OpticalImageResult {
  if (objectDistance <= 0) throw new RangeError("Object distance must be positive.");
  const invDi = 1 / focalLength - 1 / objectDistance;
  if (Math.abs(invDi) < 1e-12) {
    return {
      imageDistance: Number.POSITIVE_INFINITY,
      magnification: Number.POSITIVE_INFINITY,
      isReal: false,
      isInverted: false,
      isMagnified: true,
      isAtInfinity: true,
    };
  }
  const di = 1 / invDi;
  const magnification = -di / objectDistance;
  return {
    imageDistance: di,
    magnification,
    isReal: di > 0,
    isInverted: magnification < 0,
    isMagnified: Math.abs(magnification) > 1,
    isAtInfinity: false,
  };
}

/**
 * Two-lens system effective focal length and back focal distance for lenses separated by `d`.
 */
export function twoLensSystem(
  f1: number,
  f2: number,
  separation: number,
): { effectiveFocalLength: number; backFocalLength: number; opticalPower: number } {
  const opticalPower = 1 / f1 + 1 / f2 - separation / (f1 * f2);
  const effectiveFocalLength =
    Math.abs(opticalPower) > 1e-14 ? 1 / opticalPower : Number.POSITIVE_INFINITY;
  const backFocalLength = effectiveFocalLength * (1 - separation / f1);
  return { effectiveFocalLength, backFocalLength, opticalPower };
}

/**
 * Young's double-slit intensity pattern I/I0 = cos^2(pi d sin(theta) / lambda)
 * modulated by optional single-slit envelope sinc^2(pi a sin(theta) / lambda).
 */
export function doubleSlitIntensity(
  wavelengthNm: number,
  slitSeparationNm: number,
  angleRad: number,
  slitWidthNm = 0,
): number {
  const s = Math.sin(angleRad);
  const beta = (Math.PI * slitSeparationNm * s) / wavelengthNm;
  const interference = Math.cos(beta) ** 2;
  if (slitWidthNm <= 0) return interference;
  const alpha = (Math.PI * slitWidthNm * s) / wavelengthNm;
  const sinc = Math.abs(alpha) < 1e-12 ? 1 : Math.sin(alpha) / alpha;
  return interference * sinc * sinc;
}

/**
 * Single-slit diffraction dark fringe angles sin(theta) = m * lambda / a.
 */
export function singleSlitMinimaDeg(
  wavelengthNm: number,
  slitWidthNm: number,
  maxOrder = 3,
): number[] {
  const angles: number[] = [];
  for (let m = 1; m <= maxOrder; m++) {
    const val = (m * wavelengthNm) / slitWidthNm;
    if (val > 1) break;
    angles.push((Math.asin(val) * 180) / Math.PI);
  }
  return angles;
}

/**
 * Diffraction grating principal maxima angles: d sin(theta) = m * lambda.
 */
export function diffractionGratingMaximaDeg(
  wavelengthNm: number,
  gratingSpacingNm: number,
  maxOrder = 5,
): number[] {
  const angles: number[] = [];
  for (let m = 0; m <= maxOrder; m++) {
    const val = (m * wavelengthNm) / gratingSpacingNm;
    if (val > 1) break;
    angles.push((Math.asin(val) * 180) / Math.PI);
  }
  return angles;
}

/**
 * Rayleigh angular resolution limit for a circular aperture: theta = 1.22 * lambda / D.
 */
export function rayleighResolution(
  wavelengthMeters: number,
  apertureDiameterMeters: number,
): { angleRad: number; angleArcsec: number } {
  if (wavelengthMeters <= 0 || apertureDiameterMeters <= 0) {
    throw new RangeError("Wavelength and aperture diameter must be positive.");
  }
  const angleRad = (1.22 * wavelengthMeters) / apertureDiameterMeters;
  const angleArcsec = angleRad * (180 / Math.PI) * 3600;
  return { angleRad, angleArcsec };
}

/**
 * Thin-film interference at normal incidence for a film of refractive index `nFilm`
 * between `nTop` (incident medium) and `nBottom` (substrate).
 */
export function thinFilmInterference(
  wavelengthNm: number,
  nTop: number,
  nFilm: number,
  nBottom: number,
  orders = 3,
): ThinFilmResult {
  const shift1 = nFilm > nTop ? 1 : 0;
  const shift2 = nBottom > nFilm ? 1 : 0;
  const totalPhaseShiftPi = (shift1 + shift2) % 2;

  const constructive: number[] = [];
  const destructive: number[] = [];

  for (let m = 0; m < orders; m++) {
    if (totalPhaseShiftPi === 0) {
      // 2 n t = m lambda (constructive), (m + 0.5) lambda (destructive)
      if (m > 0) constructive.push((m * wavelengthNm) / (2 * nFilm));
      destructive.push(((m + 0.5) * wavelengthNm) / (2 * nFilm));
    } else {
      // 2 n t = (m + 0.5) lambda (constructive), m lambda (destructive)
      constructive.push(((m + 0.5) * wavelengthNm) / (2 * nFilm));
      if (m > 0) destructive.push((m * wavelengthNm) / (2 * nFilm));
    }
  }

  return {
    phaseShiftsPi: totalPhaseShiftPi,
    constructiveThicknessesNm: constructive,
    destructiveThicknessesNm: destructive,
  };
}

/**
 * Malus's law intensity through an analyzer oriented at `angleDeg` relative to polarized light.
 */
export function malusLawIntensity(initialIntensity: number, angleDeg: number): number {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  return initialIntensity * c * c;
}
