/**
 * 2D Bowyer-Watson Delaunay triangulation and Voronoi dual edge extraction.
 */

export interface DelPoint {
  readonly x: number;
  readonly y: number;
}

export interface DelTriangle {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly circumcenter: DelPoint;
  readonly circumradiusSq: number;
}

export interface VoronoiEdge {
  readonly p0: DelPoint;
  readonly p1: DelPoint;
  readonly leftSite: number;
  readonly rightSite: number;
}

export function computeCircumcircle(p0: DelPoint, p1: DelPoint, p2: DelPoint): {
  center: DelPoint;
  radiusSq: number;
} | null {
  const ax = p0.x, ay = p0.y;
  const bx = p1.x, by = p1.y;
  const cx = p2.x, cy = p2.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;

  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const radiusSq = (ax - ux) ** 2 + (ay - uy) ** 2;
  return { center: { x: ux, y: uy }, radiusSq };
}

function makeTri(pts: readonly DelPoint[], a: number, b: number, c: number): DelTriangle | null {
  const cc = computeCircumcircle(pts[a]!, pts[b]!, pts[c]!);
  if (!cc) return null;
  return { a, b, c, circumcenter: cc.center, circumradiusSq: cc.radiusSq };
}

function edgeKey(u: number, v: number): string {
  return u < v ? `${u}:${v}` : `${v}:${u}`;
}

/**
 * Triangulate a 2D point set using the Bowyer-Watson incremental algorithm.
 * Returns Delaunay triangles whose circumcircles are empty of all other points.
 */
export function delaunayTriangulate(points: readonly DelPoint[]): DelTriangle[] {
  const n = points.length;
  if (n < 3) return [];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const dx = maxX - minX || 1;
  const dy = maxY - minY || 1;
  const deltaMax = Math.max(dx, dy);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const allPts: DelPoint[] = [
    ...points,
    { x: midX - 20 * deltaMax, y: midY - deltaMax },
    { x: midX, y: midY + 20 * deltaMax },
    { x: midX + 20 * deltaMax, y: midY - deltaMax },
  ];

  const superTri = makeTri(allPts, n, n + 1, n + 2)!;
  let triangles: DelTriangle[] = [superTri];

  for (let i = 0; i < n; i++) {
    const p = allPts[i]!;
    const bad: DelTriangle[] = [];
    const good: DelTriangle[] = [];

    for (const tri of triangles) {
      const distSq = (p.x - tri.circumcenter.x) ** 2 + (p.y - tri.circumcenter.y) ** 2;
      if (distSq <= tri.circumradiusSq + 1e-9) {
        bad.push(tri);
      } else {
        good.push(tri);
      }
    }

    const edgeCount = new Map<string, { u: number; v: number; count: number }>();
    for (const tri of bad) {
      const edges: Array<[number, number]> = [
        [tri.a, tri.b],
        [tri.b, tri.c],
        [tri.c, tri.a],
      ];
      for (const [u, v] of edges) {
        const k = edgeKey(u, v);
        const rec = edgeCount.get(k);
        if (rec) rec.count++;
        else edgeCount.set(k, { u, v, count: 1 });
      }
    }

    const added: DelTriangle[] = [];
    for (const e of edgeCount.values()) {
      if (e.count === 1) {
        const nt = makeTri(allPts, e.u, e.v, i);
        if (nt) added.push(nt);
      }
    }
    triangles = [...good, ...added];
  }

  return triangles.filter((t) => t.a < n && t.b < n && t.c < n);
}

/**
 * Verify the empty-circumcircle Delaunay invariant across all triangles.
 */
export function verifyDelaunayProperty(
  points: readonly DelPoint[],
  triangles: readonly DelTriangle[],
  tol = 1e-6
): boolean {
  for (const tri of triangles) {
    for (let i = 0; i < points.length; i++) {
      if (i === tri.a || i === tri.b || i === tri.c) continue;
      const p = points[i]!;
      const dSq = (p.x - tri.circumcenter.x) ** 2 + (p.y - tri.circumcenter.y) ** 2;
      if (dSq < tri.circumradiusSq - tol) return false;
    }
  }
  return true;
}

/**
 * Extract bounded dual Voronoi edges connecting circumcenters of adjacent
 * Delaunay triangles.
 */
export function extractVoronoiDualEdges(triangles: readonly DelTriangle[]): VoronoiEdge[] {
  const edgeOwners = new Map<string, Array<{ triIdx: number; u: number; v: number }>>();
  triangles.forEach((tri, triIdx) => {
    const edges: Array<[number, number]> = [
      [tri.a, tri.b],
      [tri.b, tri.c],
      [tri.c, tri.a],
    ];
    for (const [u, v] of edges) {
      const k = edgeKey(u, v);
      const list = edgeOwners.get(k) ?? [];
      list.push({ triIdx, u, v });
      edgeOwners.set(k, list);
    }
  });

  const out: VoronoiEdge[] = [];
  for (const owners of edgeOwners.values()) {
    if (owners.length === 2) {
      const t0 = triangles[owners[0]!.triIdx]!;
      const t1 = triangles[owners[1]!.triIdx]!;
      out.push({
        p0: t0.circumcenter,
        p1: t1.circumcenter,
        leftSite: owners[0]!.u,
        rightSite: owners[0]!.v,
      });
    }
  }
  return out;
}
