import type { Vec2, Vec3 } from "./transforms_raster.js";

export function evaluateBezierPoint(controlPoints: ReadonlyArray<Vec2>, t: number): Vec2 {
  if (controlPoints.length === 0) throw new Error("At least one control point is required");
  let pts: Vec2[] = controlPoints.map((p) => ({ x: p.x, y: p.y }));
  while (pts.length > 1) {
    const next: Vec2[] = [];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      next.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      });
    }
    pts = next;
  }
  return pts[0]!;
}

export function sampleBezierCurve(controlPoints: ReadonlyArray<Vec2>, steps = 20): Vec2[] {
  const n = Math.max(1, steps);
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i += 1) {
    out.push(evaluateBezierPoint(controlPoints, i / n));
  }
  return out;
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function intersectRaySphere(
  origin: Vec3,
  direction: Vec3,
  center: Vec3,
  radius: number,
): number | null {
  const d = normalize3(direction);
  const oc = sub3(origin, center);
  const b = 2 * dot3(oc, d);
  const c = dot3(oc, oc) - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / 2;
  const t2 = (-b + sq) / 2;
  if (t1 > 1e-6) return t1;
  if (t2 > 1e-6) return t2;
  return null;
}

export function computePhongIntensity(params: {
  normal: Vec3;
  lightDir: Vec3;
  viewDir: Vec3;
  ka: number;
  kd: number;
  ks: number;
  shininess: number;
}): number {
  const n = normalize3(params.normal);
  const l = normalize3(params.lightDir);
  const v = normalize3(params.viewDir);
  const ndotl = Math.max(0, dot3(n, l));
  const reflect: Vec3 = normalize3({
    x: 2 * ndotl * n.x - l.x,
    y: 2 * ndotl * n.y - l.y,
    z: 2 * ndotl * n.z - l.z,
  });
  const spec = ndotl > 0 ? Math.pow(Math.max(0, dot3(reflect, v)), params.shininess) : 0;
  return Math.round((params.ka + params.kd * ndotl + params.ks * spec) * 10000) / 10000;
}
