/**
 * Monte Carlo path tracer with AABB/BVH acceleration, cosine-weighted
 * hemisphere sampling, diffuse/emissive materials, and ACES/Reinhard tone mapping.
 */

import { SeededRng } from "../core/prng.js";
import type { RenderVec3 } from "./rasterizer_3d.js";

export interface PtRay {
  readonly origin: RenderVec3;
  readonly dir: RenderVec3;
}

export interface PtColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface PtMaterial {
  readonly albedo: PtColor;
  readonly emission?: PtColor;
}

export interface PtSphere {
  readonly id: string;
  readonly center: RenderVec3;
  readonly radius: number;
  readonly material: PtMaterial;
}

export interface Aabb {
  readonly min: RenderVec3;
  readonly max: RenderVec3;
}

export interface BvhNode {
  readonly bounds: Aabb;
  readonly left?: BvhNode;
  readonly right?: BvhNode;
  readonly sphere?: PtSphere;
}

export interface PtHit {
  readonly t: number;
  readonly point: RenderVec3;
  readonly normal: RenderVec3;
  readonly sphere: PtSphere;
}

function add3(a: RenderVec3, b: RenderVec3): RenderVec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub3(a: RenderVec3, b: RenderVec3): RenderVec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale3(a: RenderVec3, s: number): RenderVec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot3(a: RenderVec3, b: RenderVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: RenderVec3, b: RenderVec3): RenderVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm3(a: RenderVec3): RenderVec3 {
  const len = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function sphereBounds(s: PtSphere): Aabb {
  return {
    min: { x: s.center.x - s.radius, y: s.center.y - s.radius, z: s.center.z - s.radius },
    max: { x: s.center.x + s.radius, y: s.center.y + s.radius, z: s.center.z + s.radius },
  };
}

export function mergeBounds(a: Aabb, b: Aabb): Aabb {
  return {
    min: {
      x: Math.min(a.min.x, b.min.x),
      y: Math.min(a.min.y, b.min.y),
      z: Math.min(a.min.z, b.min.z),
    },
    max: {
      x: Math.max(a.max.x, b.max.x),
      y: Math.max(a.max.y, b.max.y),
      z: Math.max(a.max.z, b.max.z),
    },
  };
}

export function intersectAabb(ray: PtRay, box: Aabb, tMin: number, tMax: number): boolean {
  let lo = tMin;
  let hi = tMax;
  const axes: Array<[number, number, number, number]> = [
    [ray.origin.x, ray.dir.x, box.min.x, box.max.x],
    [ray.origin.y, ray.dir.y, box.min.y, box.max.y],
    [ray.origin.z, ray.dir.z, box.min.z, box.max.z],
  ];
  for (const [o, d, bmin, bmax] of axes) {
    if (Math.abs(d) < 1e-12) {
      if (o < bmin || o > bmax) return false;
      continue;
    }
    const invD = 1 / d;
    let t0 = (bmin - o) * invD;
    let t1 = (bmax - o) * invD;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    lo = Math.max(lo, t0);
    hi = Math.min(hi, t1);
    if (hi < lo) return false;
  }
  return true;
}

export function buildBvh(spheres: readonly PtSphere[]): BvhNode | null {
  if (spheres.length === 0) return null;
  if (spheres.length === 1) {
    const s = spheres[0]!;
    return { bounds: sphereBounds(s), sphere: s };
  }

  let overall = sphereBounds(spheres[0]!);
  for (let i = 1; i < spheres.length; i++) {
    overall = mergeBounds(overall, sphereBounds(spheres[i]!));
  }

  const extentX = overall.max.x - overall.min.x;
  const extentY = overall.max.y - overall.min.y;
  const extentZ = overall.max.z - overall.min.z;
  const axis: "x" | "y" | "z" =
    extentX >= extentY && extentX >= extentZ ? "x" : extentY >= extentZ ? "y" : "z";

  const sorted = spheres.slice().sort((a, b) => a.center[axis] - b.center[axis]);
  const mid = sorted.length >> 1;
  const left = buildBvh(sorted.slice(0, mid))!;
  const right = buildBvh(sorted.slice(mid))!;
  return {
    bounds: mergeBounds(left.bounds, right.bounds),
    left,
    right,
  };
}

export function intersectSphere(ray: PtRay, sphere: PtSphere, tMin: number, tMax: number): PtHit | null {
  const oc = sub3(ray.origin, sphere.center);
  const a = dot3(ray.dir, ray.dir);
  const halfB = dot3(oc, ray.dir);
  const c = dot3(oc, oc) - sphere.radius * sphere.radius;
  const disc = halfB * halfB - a * c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  let t = (-halfB - sqrtD) / a;
  if (t < tMin || t > tMax) {
    t = (-halfB + sqrtD) / a;
    if (t < tMin || t > tMax) return null;
  }
  const point = add3(ray.origin, scale3(ray.dir, t));
  const normal = norm3(scale3(sub3(point, sphere.center), 1 / sphere.radius));
  return { t, point, normal, sphere };
}

export function intersectBvh(
  node: BvhNode | null,
  ray: PtRay,
  tMin = 1e-4,
  tMax = 1e6
): PtHit | null {
  if (!node || !intersectAabb(ray, node.bounds, tMin, tMax)) return null;
  if (node.sphere) {
    return intersectSphere(ray, node.sphere, tMin, tMax);
  }
  const leftHit = node.left ? intersectBvh(node.left, ray, tMin, tMax) : null;
  const rightMax = leftHit ? leftHit.t : tMax;
  const rightHit = node.right ? intersectBvh(node.right, ray, tMin, rightMax) : null;
  return rightHit ?? leftHit;
}

/**
 * Sample a cosine-weighted direction on the hemisphere centered at normal.
 */
export function sampleCosineHemisphere(normal: RenderVec3, rng: SeededRng): RenderVec3 {
  const u1 = rng.nextFloat();
  const u2 = rng.nextFloat();
  const r = Math.sqrt(u1);
  const phi = 2 * Math.PI * u2;
  const lx = r * Math.cos(phi);
  const ly = r * Math.sin(phi);
  const lz = Math.sqrt(Math.max(0, 1 - u1));

  const helper: RenderVec3 = Math.abs(normal.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const tangent = norm3(cross3(helper, normal));
  const bitangent = cross3(normal, tangent);
  return norm3({
    x: tangent.x * lx + bitangent.x * ly + normal.x * lz,
    y: tangent.y * lx + bitangent.y * ly + normal.y * lz,
    z: tangent.z * lx + bitangent.z * ly + normal.z * lz,
  });
}

function skyColor(dir: RenderVec3): PtColor {
  const t = 0.5 * (norm3(dir).y + 1);
  return {
    r: (1 - t) * 0.9 + t * 0.4,
    g: (1 - t) * 0.95 + t * 0.65,
    b: (1 - t) * 1.0 + t * 1.0,
  };
}

export function tracePath(
  bvh: BvhNode | null,
  ray: PtRay,
  depth: number,
  rng: SeededRng
): PtColor {
  let throughput: PtColor = { r: 1, g: 1, b: 1 };
  let radiance: PtColor = { r: 0, g: 0, b: 0 };
  let currentRay = ray;

  for (let bounce = 0; bounce < depth; bounce++) {
    const hit = intersectBvh(bvh, currentRay);
    if (!hit) {
      const sky = skyColor(currentRay.dir);
      radiance = {
        r: radiance.r + throughput.r * sky.r,
        g: radiance.g + throughput.g * sky.g,
        b: radiance.b + throughput.b * sky.b,
      };
      break;
    }

    const em = hit.sphere.material.emission;
    if (em) {
      radiance = {
        r: radiance.r + throughput.r * em.r,
        g: radiance.g + throughput.g * em.g,
        b: radiance.b + throughput.b * em.b,
      };
    }

    const albedo = hit.sphere.material.albedo;
    throughput = {
      r: throughput.r * albedo.r,
      g: throughput.g * albedo.g,
      b: throughput.b * albedo.b,
    };

    const nextDir = sampleCosineHemisphere(hit.normal, rng);
    currentRay = {
      origin: add3(hit.point, scale3(hit.normal, 1e-3)),
      dir: nextDir,
    };
  }
  return radiance;
}

export function toneMapReinhard(c: PtColor): PtColor {
  return {
    r: Math.max(0, Math.min(1, c.r / (1 + c.r))),
    g: Math.max(0, Math.min(1, c.g / (1 + c.g))),
    b: Math.max(0, Math.min(1, c.b / (1 + c.b))),
  };
}

export function toneMapAces(c: PtColor): PtColor {
  const map = (x: number): number => {
    const v = Math.max(0, x);
    const num = v * (2.51 * v + 0.03);
    const den = v * (2.43 * v + 0.59) + 0.14;
    return Math.max(0, Math.min(1, num / den));
  };
  return { r: map(c.r), g: map(c.g), b: map(c.b) };
}

export function renderPathTracedImage(
  spheres: readonly PtSphere[],
  width: number,
  height: number,
  samplesPerPixel = 4,
  maxDepth = 4,
  seed = 7
): Float64Array {
  const bvh = buildBvh(spheres);
  const rng = new SeededRng(seed);
  const img = new Float64Array(width * height * 3);
  const aspect = width / height;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      for (let s = 0; s < samplesPerPixel; s++) {
        const u = ((px + rng.nextFloat()) / width - 0.5) * 2 * aspect;
        const v = (0.5 - (py + rng.nextFloat()) / height) * 2;
        const ray: PtRay = {
          origin: { x: 0, y: 0.5, z: 3 },
          dir: norm3({ x: u, y: v, z: -1.8 }),
        };
        const sample = tracePath(bvh, ray, maxDepth, rng);
        accR += sample.r;
        accG += sample.g;
        accB += sample.b;
      }
      const mapped = toneMapAces({
        r: accR / samplesPerPixel,
        g: accG / samplesPerPixel,
        b: accB / samplesPerPixel,
      });
      const idx = (py * width + px) * 3;
      img[idx] = mapped.r;
      img[idx + 1] = mapped.g;
      img[idx + 2] = mapped.b;
    }
  }
  return img;
}
