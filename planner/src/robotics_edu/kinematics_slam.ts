export interface Pose2D {
  readonly x: number;
  readonly y: number;
  readonly theta: number;
}

export function forwardKinematics2Link(
  l1: number,
  l2: number,
  theta1Rad: number,
  theta2Rad: number,
): { elbowX: number; elbowY: number; endX: number; endY: number } {
  const elbowX = l1 * Math.cos(theta1Rad);
  const elbowY = l1 * Math.sin(theta1Rad);
  const endX = elbowX + l2 * Math.cos(theta1Rad + theta2Rad);
  const endY = elbowY + l2 * Math.sin(theta1Rad + theta2Rad);
  return {
    elbowX: Math.round(elbowX * 10000) / 10000,
    elbowY: Math.round(elbowY * 10000) / 10000,
    endX: Math.round(endX * 10000) / 10000,
    endY: Math.round(endY * 10000) / 10000,
  };
}

export function inverseKinematics2Link(
  l1: number,
  l2: number,
  targetX: number,
  targetY: number,
  elbowUp = false,
): { reachable: boolean; theta1Rad: number; theta2Rad: number } {
  const distSq = targetX * targetX + targetY * targetY;
  const cosT2 = (distSq - l1 * l1 - l2 * l2) / (2 * l1 * l2);
  if (cosT2 < -1 - 1e-9 || cosT2 > 1 + 1e-9) {
    return { reachable: false, theta1Rad: 0, theta2Rad: 0 };
  }
  const clamped = Math.max(-1, Math.min(1, cosT2));
  const theta2 = (elbowUp ? -1 : 1) * Math.acos(clamped);
  const k1 = l1 + l2 * Math.cos(theta2);
  const k2 = l2 * Math.sin(theta2);
  const theta1 = Math.atan2(targetY, targetX) - Math.atan2(k2, k1);
  return { reachable: true, theta1Rad: theta1, theta2Rad: theta2 };
}

export class KalmanFilter1D {
  public estimate: number;
  public variance: number;

  constructor(
    initialEstimate: number,
    initialVariance: number,
    private readonly processNoise: number,
    private readonly measurementNoise: number,
  ) {
    this.estimate = initialEstimate;
    this.variance = initialVariance;
  }

  predict(controlDelta = 0): void {
    this.estimate += controlDelta;
    this.variance += this.processNoise;
  }

  update(measurement: number): number {
    const kalmanGain = this.variance / (this.variance + this.measurementNoise);
    this.estimate += kalmanGain * (measurement - this.estimate);
    this.variance *= 1 - kalmanGain;
    return this.estimate;
  }
}

export function integrateDifferentialDrive(
  initialPose: Pose2D,
  wheelBase: number,
  commands: ReadonlyArray<{ readonly vLeft: number; readonly vRight: number; readonly dt: number }>,
): Pose2D[] {
  const path: Pose2D[] = [{ ...initialPose }];
  let { x, y, theta } = initialPose;
  for (const cmd of commands) {
    const v = 0.5 * (cmd.vLeft + cmd.vRight);
    const omega = (cmd.vRight - cmd.vLeft) / Math.max(1e-6, wheelBase);
    x += v * Math.cos(theta + 0.5 * omega * cmd.dt) * cmd.dt;
    y += v * Math.sin(theta + 0.5 * omega * cmd.dt) * cmd.dt;
    theta += omega * cmd.dt;
    path.push({
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
      theta: Math.round(theta * 10000) / 10000,
    });
  }
  return path;
}

export interface GridPoint {
  readonly row: number;
  readonly col: number;
}

export function planGridAStar(
  grid: ReadonlyArray<ReadonlyArray<0 | 1>>,
  start: GridPoint,
  goal: GridPoint,
): { found: boolean; path: GridPoint[]; expanded: number } {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const key = (p: GridPoint) => `${p.row},${p.col}`;
  const h = (p: GridPoint) => Math.abs(p.row - goal.row) + Math.abs(p.col - goal.col);

  const open: Array<{ pt: GridPoint; f: number; g: number }> = [{ pt: start, f: h(start), g: 0 }];
  const gScore = new Map<string, number>([[key(start), 0]]);
  const cameFrom = new Map<string, GridPoint>();
  const closed = new Set<string>();
  let expanded = 0;

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const curr = open.shift()!;
    const ck = key(curr.pt);
    if (closed.has(ck)) continue;
    closed.add(ck);
    expanded += 1;

    if (curr.pt.row === goal.row && curr.pt.col === goal.col) {
      const path: GridPoint[] = [];
      let p: GridPoint | undefined = curr.pt;
      while (p) {
        path.unshift(p);
        p = cameFrom.get(key(p));
      }
      return { found: true, path, expanded };
    }

    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nr = curr.pt.row + dr;
      const nc = curr.pt.col + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      if (grid[nr]?.[nc] === 1) continue;
      const next: GridPoint = { row: nr, col: nc };
      const nk = key(next);
      const tentativeG = curr.g + 1;
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, tentativeG);
        cameFrom.set(nk, curr.pt);
        open.push({ pt: next, g: tentativeG, f: tentativeG + h(next) });
      }
    }
  }
  return { found: false, path: [], expanded };
}
