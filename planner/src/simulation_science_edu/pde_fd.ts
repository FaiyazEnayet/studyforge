/**
 * 2D finite-difference PDE solvers for the heat diffusion equation
 * (explicit FTCS + implicit Gauss-Seidel) and the acoustic wave equation.
 */

export type BoundaryMode = "dirichlet" | "periodic";

export interface Grid2D {
  readonly nx: number;
  readonly ny: number;
  readonly data: Float64Array;
}

export interface Heat2DResult {
  readonly grid: Grid2D;
  readonly steps: number;
  readonly cflNumber: number;
  readonly stable: boolean;
  readonly totalMass: number;
  readonly maxValue: number;
  readonly minValue: number;
}

export interface Wave2DResult {
  readonly current: Grid2D;
  readonly previous: Grid2D;
  readonly steps: number;
  readonly courantNumber: number;
  readonly stable: boolean;
  readonly energy: number;
}

export function createGrid2D(nx: number, ny: number, fillValue = 0): Grid2D {
  if (nx < 3 || ny < 3) {
    throw new Error("2D finite-difference grids require nx >= 3 and ny >= 3");
  }
  const data = new Float64Array(nx * ny);
  if (fillValue !== 0) data.fill(fillValue);
  return { nx, ny, data };
}

export function gridGet(grid: Grid2D, x: number, y: number): number {
  return grid.data[y * grid.nx + x] ?? 0;
}

export function gridSet(grid: Grid2D, x: number, y: number, value: number): void {
  grid.data[y * grid.nx + x] = value;
}

export function cloneGrid2D(grid: Grid2D): Grid2D {
  return { nx: grid.nx, ny: grid.ny, data: new Float64Array(grid.data) };
}

export function gridStats(grid: Grid2D): { sum: number; min: number; max: number; l2: number } {
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let l2Sq = 0;
  for (let i = 0; i < grid.data.length; i += 1) {
    const v = grid.data[i] ?? 0;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
    l2Sq += v * v;
  }
  return { sum, min, max, l2: Math.sqrt(l2Sq) };
}

function laplacianAt(
  grid: Grid2D,
  x: number,
  y: number,
  invDx2: number,
  invDy2: number,
  boundary: BoundaryMode,
): number {
  const center = gridGet(grid, x, y);
  const xm = boundary === "periodic" ? (x - 1 + grid.nx) % grid.nx : x - 1;
  const xp = boundary === "periodic" ? (x + 1) % grid.nx : x + 1;
  const ym = boundary === "periodic" ? (y - 1 + grid.ny) % grid.ny : y - 1;
  const yp = boundary === "periodic" ? (y + 1) % grid.ny : y + 1;

  const d2x = (gridGet(grid, xm, y) - 2 * center + gridGet(grid, xp, y)) * invDx2;
  const d2y = (gridGet(grid, x, ym) - 2 * center + gridGet(grid, x, yp)) * invDy2;
  return d2x + d2y;
}

/**
 * Compute explicit 2D heat equation CFL/Fourier number:
 * r = alpha * dt * (1/dx^2 + 1/dy^2). Stability requires r <= 0.5.
 */
export function heatCflNumber(alpha: number, dt: number, dx: number, dy: number): number {
  return alpha * dt * (1 / (dx * dx) + 1 / (dy * dy));
}

/**
 * Compute explicit 2D wave equation Courant number:
 * cfl = c * dt * sqrt(1/dx^2 + 1/dy^2). Stability requires cfl <= 1.0.
 */
export function waveCourantNumber(waveSpeed: number, dt: number, dx: number, dy: number): number {
  return waveSpeed * dt * Math.sqrt(1 / (dx * dx) + 1 / (dy * dy));
}

/**
 * Solve the 2D heat equation du/dt = alpha * (u_xx + u_yy) using explicit FTCS steps.
 */
export function solveHeat2DExplicit(
  initial: Grid2D,
  options: {
    alpha: number;
    dx: number;
    dy: number;
    dt: number;
    steps: number;
    boundary?: BoundaryMode;
  },
): Heat2DResult {
  const boundary = options.boundary ?? "dirichlet";
  const cfl = heatCflNumber(options.alpha, options.dt, options.dx, options.dy);
  const stable = cfl <= 0.5 + 1e-12;
  const invDx2 = 1 / (options.dx * options.dx);
  const invDy2 = 1 / (options.dy * options.dy);

  let curr = cloneGrid2D(initial);
  let next = cloneGrid2D(initial);
  const xStart = boundary === "periodic" ? 0 : 1;
  const xEnd = boundary === "periodic" ? curr.nx : curr.nx - 1;
  const yStart = boundary === "periodic" ? 0 : 1;
  const yEnd = boundary === "periodic" ? curr.ny : curr.ny - 1;

  for (let step = 0; step < options.steps; step += 1) {
    if (boundary === "dirichlet") {
      next.data.set(curr.data);
    }
    for (let y = yStart; y < yEnd; y += 1) {
      for (let x = xStart; x < xEnd; x += 1) {
        const lap = laplacianAt(curr, x, y, invDx2, invDy2, boundary);
        const val = gridGet(curr, x, y) + options.alpha * options.dt * lap;
        gridSet(next, x, y, val);
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  const stats = gridStats(curr);
  return {
    grid: curr,
    steps: options.steps,
    cflNumber: cfl,
    stable,
    totalMass: stats.sum * options.dx * options.dy,
    maxValue: stats.max,
    minValue: stats.min,
  };
}

/**
 * Unconditionally stable implicit backward-Euler 2D heat solver via Gauss-Seidel iterations.
 */
export function solveHeat2DImplicit(
  initial: Grid2D,
  options: {
    alpha: number;
    dx: number;
    dy: number;
    dt: number;
    steps: number;
    solverIterations?: number;
  },
): Heat2DResult {
  const rx = (options.alpha * options.dt) / (options.dx * options.dx);
  const ry = (options.alpha * options.dt) / (options.dy * options.dy);
  const denom = 1 + 2 * (rx + ry);
  const maxIter = options.solverIterations ?? 30;
  const rhs = cloneGrid2D(initial);
  const u = cloneGrid2D(initial);

  for (let step = 0; step < options.steps; step += 1) {
    rhs.data.set(u.data);
    for (let iter = 0; iter < maxIter; iter += 1) {
      for (let y = 1; y < u.ny - 1; y += 1) {
        for (let x = 1; x < u.nx - 1; x += 1) {
          const val =
            (gridGet(rhs, x, y) +
              rx * (gridGet(u, x - 1, y) + gridGet(u, x + 1, y)) +
              ry * (gridGet(u, x, y - 1) + gridGet(u, x, y + 1))) /
            denom;
          gridSet(u, x, y, val);
        }
      }
    }
  }

  const stats = gridStats(u);
  return {
    grid: u,
    steps: options.steps,
    cflNumber: rx + ry,
    stable: true,
    totalMass: stats.sum * options.dx * options.dy,
    maxValue: stats.max,
    minValue: stats.min,
  };
}

/**
 * Compute discrete total mechanical energy (kinetic + potential) of a 2D wave field.
 */
export function computeWaveEnergy(
  curr: Grid2D,
  prev: Grid2D,
  waveSpeed: number,
  dx: number,
  dy: number,
  dt: number,
): number {
  let kinetic = 0;
  let potential = 0;
  const c2 = waveSpeed * waveSpeed;
  for (let y = 1; y < curr.ny - 1; y += 1) {
    for (let x = 1; x < curr.nx - 1; x += 1) {
      const ut = (gridGet(curr, x, y) - gridGet(prev, x, y)) / dt;
      const ux = (gridGet(curr, x + 1, y) - gridGet(curr, x, y)) / dx;
      const uy = (gridGet(curr, x, y + 1) - gridGet(curr, x, y)) / dy;
      kinetic += 0.5 * ut * ut;
      potential += 0.5 * c2 * (ux * ux + uy * uy);
    }
  }
  return (kinetic + potential) * dx * dy;
}

/**
 * Solve the 2D wave equation u_tt = c^2 * (u_xx + u_yy) using explicit leapfrog steps.
 */
export function solveWave2DExplicit(
  initialDisplacement: Grid2D,
  initialVelocity: Grid2D | null,
  options: {
    waveSpeed: number;
    dx: number;
    dy: number;
    dt: number;
    steps: number;
    damping?: number;
    boundary?: BoundaryMode;
  },
): Wave2DResult {
  const boundary = options.boundary ?? "dirichlet";
  const damping = options.damping ?? 0;
  const c2dt2 = options.waveSpeed * options.waveSpeed * options.dt * options.dt;
  const invDx2 = 1 / (options.dx * options.dx);
  const invDy2 = 1 / (options.dy * options.dy);
  const courant = waveCourantNumber(options.waveSpeed, options.dt, options.dx, options.dy);
  const stable = courant <= 1.0 + 1e-12;

  let prev = cloneGrid2D(initialDisplacement);
  let curr = createGrid2D(initialDisplacement.nx, initialDisplacement.ny);
  let next = createGrid2D(initialDisplacement.nx, initialDisplacement.ny);

  const xStart = boundary === "periodic" ? 0 : 1;
  const xEnd = boundary === "periodic" ? curr.nx : curr.nx - 1;
  const yStart = boundary === "periodic" ? 0 : 1;
  const yEnd = boundary === "periodic" ? curr.ny : curr.ny - 1;

  // Bootstrap first step using Taylor expansion
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      const u0 = gridGet(prev, x, y);
      const v0 = initialVelocity ? gridGet(initialVelocity, x, y) : 0;
      const lap = laplacianAt(prev, x, y, invDx2, invDy2, boundary);
      gridSet(curr, x, y, u0 + options.dt * v0 + 0.5 * c2dt2 * lap);
    }
  }

  for (let step = 1; step < options.steps; step += 1) {
    for (let y = yStart; y < yEnd; y += 1) {
      for (let x = xStart; x < xEnd; x += 1) {
        const u = gridGet(curr, x, y);
        const uPrev = gridGet(prev, x, y);
        const lap = laplacianAt(curr, x, y, invDx2, invDy2, boundary);
        const val = (2 * u - uPrev * (1 - damping) + c2dt2 * lap) / (1 + damping);
        gridSet(next, x, y, val);
      }
    }
    const tmp = prev;
    prev = curr;
    curr = next;
    next = tmp;
  }

  return {
    current: curr,
    previous: prev,
    steps: options.steps,
    courantNumber: courant,
    stable,
    energy: computeWaveEnergy(curr, prev, options.waveSpeed, options.dx, options.dy, options.dt),
  };
}
