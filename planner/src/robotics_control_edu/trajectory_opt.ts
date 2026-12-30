/**
 * Potential-field navigation and natural cubic-spline trajectory planning
 * with arc-length resampling, collision checks, and velocity/curvature profiling.
 */

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface CircleObstacle {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface CubicSpline1D {
  readonly ts: number[];
  readonly a: number[];
  readonly b: number[];
  readonly c: number[];
  readonly d: number[];
}

export interface SplineTrajectory2D {
  readonly xSpline: CubicSpline1D;
  readonly ySpline: CubicSpline1D;
  readonly totalDuration: number;
}

export interface TrajectorySample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly ax: number;
  readonly ay: number;
  readonly speed: number;
  readonly curvature: number;
}

export interface PotentialFieldConfig {
  readonly attractiveGain: number;
  readonly repulsiveGain: number;
  readonly influenceRadius: number;
  readonly stepSize: number;
  readonly goalTolerance: number;
  readonly maxSteps: number;
  readonly tangentialEscapeGain?: number;
}

export interface PotentialFieldPlan {
  readonly path: Point2D[];
  readonly reachedGoal: boolean;
  readonly steps: number;
  readonly minClearance: number;
}

/**
 * Solve a tridiagonal linear system via the Thomas algorithm.
 */
function solveTridiagonal(
  lower: readonly number[],
  diag: readonly number[],
  upper: readonly number[],
  rhs: readonly number[],
): number[] {
  const n = diag.length;
  const cPrime = new Array<number>(n).fill(0);
  const dPrime = new Array<number>(n).fill(0);

  const d0 = diag[0] ?? 1;
  cPrime[0] = (upper[0] ?? 0) / d0;
  dPrime[0] = (rhs[0] ?? 0) / d0;

  for (let i = 1; i < n; i += 1) {
    const a = lower[i] ?? 0;
    const b = diag[i] ?? 1;
    const c = upper[i] ?? 0;
    const denom = b - a * (cPrime[i - 1] ?? 0);
    cPrime[i] = i < n - 1 ? c / denom : 0;
    dPrime[i] = ((rhs[i] ?? 0) - a * (dPrime[i - 1] ?? 0)) / denom;
  }

  const sol = new Array<number>(n).fill(0);
  sol[n - 1] = dPrime[n - 1] ?? 0;
  for (let i = n - 2; i >= 0; i -= 1) {
    sol[i] = (dPrime[i] ?? 0) - (cPrime[i] ?? 0) * (sol[i + 1] ?? 0);
  }
  return sol;
}

/**
 * Build a natural cubic spline (second derivative zero at endpoints) for strictly increasing ts.
 */
export function buildNaturalCubicSpline(ts: readonly number[], ys: readonly number[]): CubicSpline1D {
  const n = ts.length;
  if (n < 2 || n !== ys.length) {
    throw new Error("Natural cubic spline requires at least 2 matching (t, y) samples");
  }
  for (let i = 1; i < n; i += 1) {
    if ((ts[i] ?? 0) <= (ts[i - 1] ?? 0)) {
      throw new Error("Spline knot times must be strictly increasing");
    }
  }

  if (n === 2) {
    const dt = (ts[1] ?? 1) - (ts[0] ?? 0);
    const slope = ((ys[1] ?? 0) - (ys[0] ?? 0)) / dt;
    return {
      ts: ts.slice(),
      a: [ys[0] ?? 0],
      b: [slope],
      c: [0],
      d: [0],
    };
  }

  const h = new Array<number>(n - 1).fill(0);
  for (let i = 0; i < n - 1; i += 1) {
    h[i] = (ts[i + 1] ?? 0) - (ts[i] ?? 0);
  }

  const m = n - 2;
  const lower = new Array<number>(m).fill(0);
  const diag = new Array<number>(m).fill(0);
  const upper = new Array<number>(m).fill(0);
  const rhs = new Array<number>(m).fill(0);

  for (let i = 0; i < m; i += 1) {
    const hPrev = h[i] ?? 1;
    const hNext = h[i + 1] ?? 1;
    if (i > 0) lower[i] = hPrev;
    diag[i] = 2 * (hPrev + hNext);
    if (i < m - 1) upper[i] = hNext;
    rhs[i] =
      3 * (((ys[i + 2] ?? 0) - (ys[i + 1] ?? 0)) / hNext - ((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / hPrev);
  }

  const innerC = solveTridiagonal(lower, diag, upper, rhs);
  const c = [0, ...innerC, 0];
  const a = ys.slice(0, n - 1);
  const b = new Array<number>(n - 1).fill(0);
  const d = new Array<number>(n - 1).fill(0);

  for (let i = 0; i < n - 1; i += 1) {
    const hi = h[i] ?? 1;
    const ci = c[i] ?? 0;
    const cNext = c[i + 1] ?? 0;
    b[i] = ((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / hi - (hi * (2 * ci + cNext)) / 3;
    d[i] = (cNext - ci) / (3 * hi);
  }

  return { ts: ts.slice(), a, b, c: c.slice(0, n - 1), d };
}

function findSegment(ts: readonly number[], t: number): number {
  const n = ts.length;
  if (t <= (ts[0] ?? 0)) return 0;
  if (t >= (ts[n - 1] ?? 0)) return n - 2;
  let lo = 0;
  let hi = n - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const tMid = ts[mid] ?? 0;
    const tNext = ts[mid + 1] ?? 0;
    if (t >= tMid && t <= tNext) return mid;
    if (t < tMid) hi = mid - 1;
    else lo = mid + 1;
  }
  return Math.max(0, Math.min(n - 2, lo));
}

export function evalSpline1D(spline: CubicSpline1D, t: number): {
  value: number;
  firstDeriv: number;
  secondDeriv: number;
} {
  const seg = findSegment(spline.ts, t);
  const dt = t - (spline.ts[seg] ?? 0);
  const a = spline.a[seg] ?? 0;
  const b = spline.b[seg] ?? 0;
  const c = spline.c[seg] ?? 0;
  const d = spline.d[seg] ?? 0;
  return {
    value: a + b * dt + c * dt * dt + d * dt * dt * dt,
    firstDeriv: b + 2 * c * dt + 3 * d * dt * dt,
    secondDeriv: 2 * c + 6 * d * dt,
  };
}

/**
 * Fit a chord-length parameterized 2D cubic spline trajectory through waypoints.
 */
export function fitSplineTrajectory(
  waypoints: readonly Point2D[],
  averageSpeed = 1.0,
): SplineTrajectory2D {
  if (waypoints.length < 2) {
    throw new Error("fitSplineTrajectory requires at least 2 waypoints");
  }
  const ts = [0];
  let accum = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    const p0 = waypoints[i - 1]!;
    const p1 = waypoints[i]!;
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    accum += Math.max(dist / Math.max(averageSpeed, 1e-6), 1e-3);
    ts.push(accum);
  }
  const xSpline = buildNaturalCubicSpline(
    ts,
    waypoints.map((p) => p.x),
  );
  const ySpline = buildNaturalCubicSpline(
    ts,
    waypoints.map((p) => p.y),
  );
  return { xSpline, ySpline, totalDuration: accum };
}

/**
 * Sample position, velocity, acceleration, speed, and signed curvature along a 2D spline.
 */
export function sampleSplineTrajectory(
  traj: SplineTrajectory2D,
  numSamples: number,
): TrajectorySample[] {
  const count = Math.max(2, numSamples);
  const samples: TrajectorySample[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (traj.totalDuration * i) / (count - 1);
    const sx = evalSpline1D(traj.xSpline, t);
    const sy = evalSpline1D(traj.ySpline, t);
    const speed = Math.hypot(sx.firstDeriv, sy.firstDeriv);
    const denom = Math.pow(Math.max(speed, 1e-9), 3);
    const curvature = (sx.firstDeriv * sy.secondDeriv - sy.firstDeriv * sx.secondDeriv) / denom;
    samples.push({
      t,
      x: sx.value,
      y: sy.value,
      vx: sx.firstDeriv,
      vy: sy.firstDeriv,
      ax: sx.secondDeriv,
      ay: sy.secondDeriv,
      speed,
      curvature,
    });
  }
  return samples;
}

/**
 * Compute minimum signed clearance from a point to a list of circular obstacles.
 */
export function pointClearance(p: Point2D, obstacles: readonly CircleObstacle[]): number {
  let minDist = Infinity;
  for (const obs of obstacles) {
    const d = Math.hypot(p.x - obs.x, p.y - obs.y) - obs.radius;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Compute the artificial potential field force vector at point p.
 */
export function computePotentialForce(
  p: Point2D,
  goal: Point2D,
  obstacles: readonly CircleObstacle[],
  config: PotentialFieldConfig,
): Point2D {
  const gdx = goal.x - p.x;
  const gdy = goal.y - p.y;
  let fx = config.attractiveGain * gdx;
  let fy = config.attractiveGain * gdy;
  const tangGain = config.tangentialEscapeGain ?? 0.25;

  for (const obs of obstacles) {
    const dx = p.x - obs.x;
    const dy = p.y - obs.y;
    const centerDist = Math.max(Math.hypot(dx, dy), 1e-6);
    const clearance = Math.max(centerDist - obs.radius, 1e-3);
    if (clearance < config.influenceRadius) {
      const mag =
        config.repulsiveGain *
        (1 / clearance - 1 / config.influenceRadius) *
        (1 / (clearance * clearance));
      const nx = dx / centerDist;
      const ny = dy / centerDist;
      fx += mag * nx;
      fy += mag * ny;
      // Add gentle tangential component to reduce stagnation at symmetric local minima
      const cross = nx * gdy - ny * gdx;
      const sign = cross >= 0 ? 1 : -1;
      fx += sign * tangGain * mag * -ny;
      fy += sign * tangGain * mag * nx;
    }
  }
  return { x: fx, y: fy };
}

/**
 * Plan a collision-avoiding 2D path from start to goal using artificial potential fields.
 */
export function planPotentialFieldPath(
  start: Point2D,
  goal: Point2D,
  obstacles: readonly CircleObstacle[],
  config: PotentialFieldConfig,
): PotentialFieldPlan {
  const path: Point2D[] = [{ x: start.x, y: start.y }];
  let current: Point2D = { x: start.x, y: start.y };
  let minClearance = pointClearance(current, obstacles);
  let reachedGoal = false;
  let steps = 0;

  for (let i = 1; i <= config.maxSteps; i += 1) {
    steps = i;
    const distGoal = Math.hypot(goal.x - current.x, goal.y - current.y);
    if (distGoal <= config.goalTolerance) {
      reachedGoal = true;
      break;
    }
    const force = computePotentialForce(current, goal, obstacles, config);
    const norm = Math.hypot(force.x, force.y);
    if (norm < 1e-9) break;
    const step = Math.min(config.stepSize, distGoal);
    current = {
      x: current.x + (force.x / norm) * step,
      y: current.y + (force.y / norm) * step,
    };
    const clearance = pointClearance(current, obstacles);
    if (clearance < minClearance) minClearance = clearance;
    path.push(current);
  }

  if (Math.hypot(goal.x - current.x, goal.y - current.y) <= config.goalTolerance) {
    reachedGoal = true;
  }

  return { path, reachedGoal, steps, minClearance };
}

/**
 * Shortcut-smooth a polyline path by checking straight-line obstacle clearance.
 */
export function smoothPolyline(
  path: readonly Point2D[],
  obstacles: readonly CircleObstacle[],
  robotRadius = 0.0,
): Point2D[] {
  if (path.length <= 2) return path.map((p) => ({ x: p.x, y: p.y }));
  const result: Point2D[] = [path[0]!];
  let idx = 0;
  while (idx < path.length - 1) {
    let bestNext = idx + 1;
    for (let cand = path.length - 1; cand > idx + 1; cand -= 1) {
      if (isSegmentClear(path[idx]!, path[cand]!, obstacles, robotRadius)) {
        bestNext = cand;
        break;
      }
    }
    result.push(path[bestNext]!);
    idx = bestNext;
  }
  return result;
}

function isSegmentClear(
  a: Point2D,
  b: Point2D,
  obstacles: readonly CircleObstacle[],
  robotRadius: number,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  for (const obs of obstacles) {
    let t = 0;
    if (len2 > 1e-12) {
      t = ((obs.x - a.x) * dx + (obs.y - a.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
    }
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    if (Math.hypot(cx - obs.x, cy - obs.y) <= obs.radius + robotRadius) {
      return false;
    }
  }
  return true;
}

/**
 * Compute cumulative arc length of a 2D polyline.
 */
export function pathLength(path: readonly Point2D[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  }
  return total;
}
