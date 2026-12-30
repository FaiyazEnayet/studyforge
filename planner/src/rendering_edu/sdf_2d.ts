/**
 * 2D signed-distance-field (SDF) scene engine, CSG combinators,
 * surface normal estimation, sphere-tracing raymarcher, and soft shadows.
 */

export interface SdfVec2 {
  readonly x: number;
  readonly y: number;
}

export type Sdf2DFn = (p: SdfVec2) => number;

export function sdfCircle(center: SdfVec2, radius: number): Sdf2DFn {
  return (p) => Math.hypot(p.x - center.x, p.y - center.y) - radius;
}

export function sdfBox(center: SdfVec2, halfExtents: SdfVec2, cornerRadius = 0): Sdf2DFn {
  return (p) => {
    const dx = Math.abs(p.x - center.x) - halfExtents.x + cornerRadius;
    const dy = Math.abs(p.y - center.y) - halfExtents.y + cornerRadius;
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    const inside = Math.min(Math.max(dx, dy), 0);
    return outside + inside - cornerRadius;
  };
}

export function sdfSegment(a: SdfVec2, b: SdfVec2, thickness = 0): Sdf2DFn {
  const bax = b.x - a.x;
  const bay = b.y - a.y;
  const baLenSq = bax * bax + bay * bay;
  return (p) => {
    const pax = p.x - a.x;
    const pay = p.y - a.y;
    const h = baLenSq > 0 ? Math.max(0, Math.min(1, (pax * bax + pay * bay) / baLenSq)) : 0;
    return Math.hypot(pax - bax * h, pay - bay * h) - thickness;
  };
}

export function sdfTriangle(a: SdfVec2, b: SdfVec2, c: SdfVec2): Sdf2DFn {
  return (p) => {
    const e0x = b.x - a.x, e0y = b.y - a.y;
    const e1x = c.x - b.x, e1y = c.y - b.y;
    const e2x = a.x - c.x, e2y = a.y - c.y;
    const v0x = p.x - a.x, v0y = p.y - a.y;
    const v1x = p.x - b.x, v1y = p.y - b.y;
    const v2x = p.x - c.x, v2y = p.y - c.y;

    const k0 = Math.max(0, Math.min(1, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y || 1)));
    const k1 = Math.max(0, Math.min(1, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y || 1)));
    const k2 = Math.max(0, Math.min(1, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y || 1)));

    const d0 = (v0x - e0x * k0) ** 2 + (v0y - e0y * k0) ** 2;
    const d1 = (v1x - e1x * k1) ** 2 + (v1y - e1y * k1) ** 2;
    const d2 = (v2x - e2x * k2) ** 2 + (v2y - e2y * k2) ** 2;

    const orient = Math.sign(e0x * e2y - e0y * e2x) || 1;
    const s0 = orient * (v0x * e0y - v0y * e0x);
    const s1 = orient * (v1x * e1y - v1y * e1x);
    const s2 = orient * (v2x * e2y - v2y * e2x);

    const dist = Math.sqrt(Math.min(d0, d1, d2));
    const sign = Math.min(s0, s1, s2) >= 0 ? -1 : 1;
    return dist * sign;
  };
}

export function sdfUnion(a: Sdf2DFn, b: Sdf2DFn): Sdf2DFn {
  return (p) => Math.min(a(p), b(p));
}

export function sdfIntersect(a: Sdf2DFn, b: Sdf2DFn): Sdf2DFn {
  return (p) => Math.max(a(p), b(p));
}

export function sdfSubtract(a: Sdf2DFn, b: Sdf2DFn): Sdf2DFn {
  return (p) => Math.max(a(p), -b(p));
}

export function sdfSmoothUnion(a: Sdf2DFn, b: Sdf2DFn, k: number): Sdf2DFn {
  const safeK = Math.max(1e-6, k);
  return (p) => {
    const d1 = a(p);
    const d2 = b(p);
    const h = Math.max(safeK - Math.abs(d1 - d2), 0) / safeK;
    return Math.min(d1, d2) - h * h * safeK * 0.25;
  };
}

export function sdfTranslate(fn: Sdf2DFn, offset: SdfVec2): Sdf2DFn {
  return (p) => fn({ x: p.x - offset.x, y: p.y - offset.y });
}

export function sdfRotate(fn: Sdf2DFn, angleRad: number): Sdf2DFn {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return (p) => fn({ x: c * p.x + s * p.y, y: -s * p.x + c * p.y });
}

/**
 * Estimate 2D SDF unit surface normal via central finite differences.
 */
export function sdfNormal2D(fn: Sdf2DFn, p: SdfVec2, eps = 1e-4): SdfVec2 {
  const gx = fn({ x: p.x + eps, y: p.y }) - fn({ x: p.x - eps, y: p.y });
  const gy = fn({ x: p.x, y: p.y + eps }) - fn({ x: p.x, y: p.y - eps });
  const len = Math.hypot(gx, gy) || 1;
  return { x: gx / len, y: gy / len };
}

export interface RaymarchHit2D {
  readonly hit: boolean;
  readonly distance: number;
  readonly point: SdfVec2;
  readonly steps: number;
  readonly normal?: SdfVec2;
}

/**
 * Sphere-trace a 2D ray against an SDF scene.
 */
export function raymarch2D(
  fn: Sdf2DFn,
  origin: SdfVec2,
  dir: SdfVec2,
  maxDist = 100,
  maxSteps = 128,
  hitEps = 1e-3
): RaymarchHit2D {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const dx = dir.x / len;
  const dy = dir.y / len;

  let t = 0;
  for (let i = 0; i < maxSteps; i++) {
    const p = { x: origin.x + dx * t, y: origin.y + dy * t };
    const d = fn(p);
    if (d < hitEps) {
      return {
        hit: true,
        distance: t,
        point: p,
        steps: i + 1,
        normal: sdfNormal2D(fn, p),
      };
    }
    t += d;
    if (t >= maxDist) {
      return { hit: false, distance: maxDist, point: p, steps: i + 1 };
    }
  }
  return {
    hit: false,
    distance: t,
    point: { x: origin.x + dx * t, y: origin.y + dy * t },
    steps: maxSteps,
  };
}

/**
 * Compute soft penumbra shadow factor in [0, 1] using Inigo Quilez's
 * improved SDF soft shadow estimator.
 */
export function computeSoftShadow2D(
  fn: Sdf2DFn,
  origin: SdfVec2,
  lightPos: SdfVec2,
  sharpness = 8,
  minStep = 0.02
): number {
  const vx = lightPos.x - origin.x;
  const vy = lightPos.y - origin.y;
  const maxDist = Math.hypot(vx, vy);
  if (maxDist < 1e-6) return 1;
  const dx = vx / maxDist;
  const dy = vy / maxDist;

  let res = 1;
  let t = minStep;
  let prevH = 1e20;
  for (let i = 0; i < 64 && t < maxDist; i++) {
    const h = fn({ x: origin.x + dx * t, y: origin.y + dy * t });
    if (h < 1e-3) return 0;
    const y = (h * h) / (2 * prevH);
    const d = Math.sqrt(Math.max(0, h * h - y * y));
    res = Math.min(res, (sharpness * d) / Math.max(1e-4, t - y));
    prevH = h;
    t += Math.max(0.01, Math.min(h, maxDist - t));
  }
  return Math.max(0, Math.min(1, res));
}

/**
 * Render a 2D SDF scene onto an ASCII/normalized luminance grid.
 */
export function renderSdfFieldGrid(
  fn: Sdf2DFn,
  lightPos: SdfVec2,
  width: number,
  height: number,
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
): Float64Array {
  const out = new Float64Array(width * height);
  for (let py = 0; py < height; py++) {
    const v = height > 1 ? py / (height - 1) : 0.5;
    const y = bounds.maxY - v * (bounds.maxY - bounds.minY);
    for (let px = 0; px < width; px++) {
      const u = width > 1 ? px / (width - 1) : 0.5;
      const x = bounds.minX + u * (bounds.maxX - bounds.minX);
      const d = fn({ x, y });
      if (d <= 0) {
        out[py * width + px] = 1;
      } else {
        const distToLight = Math.hypot(lightPos.x - x, lightPos.y - y);
        const atten = 1 / (1 + 0.08 * distToLight * distToLight);
        const shadow = computeSoftShadow2D(fn, { x, y }, lightPos);
        out[py * width + px] = Math.max(0, Math.min(1, atten * shadow));
      }
    }
  }
  return out;
}
