/**
 * 2D Gilbert-Johnson-Keerthi (GJK) convex collision detection and
 * Expanding Polytope Algorithm (EPA) minimum translation vector (MTV).
 */

export interface Vec2Gjk {
  readonly x: number;
  readonly y: number;
}

function sub2(a: Vec2Gjk, b: Vec2Gjk): Vec2Gjk {
  return { x: a.x - b.x, y: a.y - b.y };
}

function dot2(a: Vec2Gjk, b: Vec2Gjk): number {
  return a.x * b.x + a.y * b.y;
}

function tripleProd2(a: Vec2Gjk, b: Vec2Gjk, c: Vec2Gjk): Vec2Gjk {
  const ac = dot2(a, c);
  const bc = dot2(b, c);
  return { x: b.x * ac - a.x * bc, y: b.y * ac - a.y * bc };
}

function centroid2(poly: readonly Vec2Gjk[]): Vec2Gjk {
  let sx = 0, sy = 0;
  for (const p of poly) {
    sx += p.x;
    sy += p.y;
  }
  const n = Math.max(1, poly.length);
  return { x: sx / n, y: sy / n };
}

export function supportPoint2D(poly: readonly Vec2Gjk[], dir: Vec2Gjk): Vec2Gjk {
  let best = poly[0]!;
  let bestDot = dot2(best, dir);
  for (let i = 1; i < poly.length; i++) {
    const p = poly[i]!;
    const d = dot2(p, dir);
    if (d > bestDot) {
      bestDot = d;
      best = p;
    }
  }
  return best;
}

function minkowskiSupport(
  a: readonly Vec2Gjk[],
  b: readonly Vec2Gjk[],
  dir: Vec2Gjk
): Vec2Gjk {
  const pa = supportPoint2D(a, dir);
  const pb = supportPoint2D(b, { x: -dir.x, y: -dir.y });
  return sub2(pa, pb);
}

export interface GjkResult {
  readonly intersects: boolean;
  readonly iterations: number;
  readonly simplex: readonly Vec2Gjk[];
}

export interface EpaResult {
  readonly intersects: boolean;
  readonly normal: Vec2Gjk;
  readonly depth: number;
}

/**
 * Test intersection of two 2D convex polygons using GJK.
 */
export function testGjk2D(polyA: readonly Vec2Gjk[], polyB: readonly Vec2Gjk[], maxIter = 32): GjkResult {
  const cA = centroid2(polyA);
  const cB = centroid2(polyB);
  let dir = sub2(cB, cA);
  if (Math.hypot(dir.x, dir.y) < 1e-9) dir = { x: 1, y: 0 };

  const simplex: Vec2Gjk[] = [minkowskiSupport(polyA, polyB, dir)];
  dir = { x: -simplex[0]!.x, y: -simplex[0]!.y };

  for (let iter = 0; iter < maxIter; iter++) {
    if (Math.hypot(dir.x, dir.y) < 1e-12) {
      return { intersects: true, iterations: iter + 1, simplex };
    }
    const a = minkowskiSupport(polyA, polyB, dir);
    if (dot2(a, dir) < 0) {
      return { intersects: false, iterations: iter + 1, simplex };
    }
    simplex.push(a);

    if (simplex.length === 2) {
      const b = simplex[0]!;
      const ab = sub2(b, a);
      const ao = { x: -a.x, y: -a.y };
      const perp = tripleProd2(ab, ao, ab);
      dir = Math.hypot(perp.x, perp.y) > 1e-12 ? perp : { x: -ab.y, y: ab.x };
    } else {
      const c = simplex[0]!;
      const b = simplex[1]!;
      const ab = sub2(b, a);
      const ac = sub2(c, a);
      const ao = { x: -a.x, y: -a.y };

      const abPerp = tripleProd2(ac, ab, ab);
      const acPerp = tripleProd2(ab, ac, ac);
      if (dot2(abPerp, ao) > 0) {
        simplex.splice(0, 1); // drop c
        dir = abPerp;
      } else if (dot2(acPerp, ao) > 0) {
        simplex.splice(1, 1); // drop b
        dir = acPerp;
      } else {
        return { intersects: true, iterations: iter + 1, simplex };
      }
    }
  }

  return { intersects: false, iterations: maxIter, simplex };
}

/**
 * Compute penetration depth and collision normal between two overlapping
 * 2D convex polygons using EPA seeded from GJK's terminating simplex.
 */
export function computeEpa2D(
  polyA: readonly Vec2Gjk[],
  polyB: readonly Vec2Gjk[],
  maxIter = 32
): EpaResult {
  const gjk = testGjk2D(polyA, polyB, maxIter);
  if (!gjk.intersects || gjk.simplex.length < 3) {
    return { intersects: false, normal: { x: 0, y: 0 }, depth: 0 };
  }

  const polytope: Vec2Gjk[] = gjk.simplex.slice();
  // Ensure CCW winding
  const area =
    (polytope[1]!.x - polytope[0]!.x) * (polytope[2]!.y - polytope[0]!.y) -
    (polytope[1]!.y - polytope[0]!.y) * (polytope[2]!.x - polytope[0]!.x);
  if (area < 0) polytope.reverse();

  for (let iter = 0; iter < maxIter; iter++) {
    let minDist = Number.POSITIVE_INFINITY;
    let bestNormal: Vec2Gjk = { x: 1, y: 0 };
    let bestEdgeIdx = 0;

    for (let i = 0; i < polytope.length; i++) {
      const a = polytope[i]!;
      const b = polytope[(i + 1) % polytope.length]!;
      const edge = sub2(b, a);
      let n = { x: edge.y, y: -edge.x };
      const len = Math.hypot(n.x, n.y) || 1;
      n = { x: n.x / len, y: n.y / len };
      const dist = dot2(n, a);
      if (dist < minDist) {
        minDist = dist;
        bestNormal = n;
        bestEdgeIdx = i;
      }
    }

    const support = minkowskiSupport(polyA, polyB, bestNormal);
    const sDist = dot2(bestNormal, support);
    if (sDist - minDist < 1e-4) {
      return { intersects: true, normal: bestNormal, depth: Math.max(0, minDist) };
    }
    polytope.splice(bestEdgeIdx + 1, 0, support);
  }

  return { intersects: true, normal: { x: 1, y: 0 }, depth: 0 };
}
