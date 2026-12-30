export interface Point2D {
  readonly x: number;
  readonly y: number;
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function convexHullMonotoneChain(points: ReadonlyArray<Point2D>): Point2D[] {
  if (points.length <= 2) return [...points];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function onSegment(p: Point2D, q: Point2D, r: Point2D): boolean {
  return (
    q.x <= Math.max(p.x, r.x) + 1e-9 &&
    q.x + 1e-9 >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) + 1e-9 &&
    q.y + 1e-9 >= Math.min(p.y, r.y)
  );
}

export function segmentsIntersect(p1: Point2D, q1: Point2D, p2: Point2D, q2: Point2D): boolean {
  const o1 = cross(p1, q1, p2);
  const o2 = cross(p1, q1, q2);
  const o3 = cross(p2, q2, p1);
  const o4 = cross(p2, q2, q1);
  if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) {
    return true;
  }
  if (Math.abs(o1) < 1e-9 && onSegment(p1, p2, q1)) return true;
  if (Math.abs(o2) < 1e-9 && onSegment(p1, q2, q1)) return true;
  if (Math.abs(o3) < 1e-9 && onSegment(p2, p1, q2)) return true;
  if (Math.abs(o4) < 1e-9 && onSegment(p2, q1, q2)) return true;
  return false;
}

export function pointInPolygon(point: Point2D, polygon: ReadonlyArray<Point2D>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i]!;
    const pj = polygon[j]!;
    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y + 1e-12) + pi.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

interface KdNode {
  point: Point2D;
  axis: 0 | 1;
  left: KdNode | null;
  right: KdNode | null;
}

export class KdTree2D {
  private readonly root: KdNode | null;

  constructor(points: ReadonlyArray<Point2D>) {
    this.root = this.build([...points], 0);
  }

  private build(pts: Point2D[], depth: number): KdNode | null {
    if (pts.length === 0) return null;
    const axis = (depth % 2) as 0 | 1;
    pts.sort((a, b) => (axis === 0 ? a.x - b.x : a.y - b.y));
    const mid = Math.floor(pts.length / 2);
    return {
      point: pts[mid]!,
      axis,
      left: this.build(pts.slice(0, mid), depth + 1),
      right: this.build(pts.slice(mid + 1), depth + 1),
    };
  }

  nearest(target: Point2D): { point: Point2D; distance: number } | null {
    if (!this.root) return null;
    let bestPt = this.root.point;
    let bestDistSq = Infinity;

    const search = (node: KdNode | null): void => {
      if (!node) return;
      const dx = target.x - node.point.x;
      const dy = target.y - node.point.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestPt = node.point;
      }
      const diff = node.axis === 0 ? target.x - node.point.x : target.y - node.point.y;
      const first = diff < 0 ? node.left : node.right;
      const second = diff < 0 ? node.right : node.left;
      search(first);
      if (diff * diff < bestDistSq) search(second);
    };

    search(this.root);
    return { point: bestPt, distance: Math.sqrt(bestDistSq) };
  }
}
