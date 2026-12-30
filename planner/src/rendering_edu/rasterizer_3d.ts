/**
 * Software 3D triangle rasterizer with barycentric coordinates,
 * depth (z-buffer) testing, perspective-correct attribute interpolation,
 * and Lambertian diffuse shading.
 */

export interface RenderVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface RenderColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface ScreenVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly invW: number;
  readonly u: number;
  readonly v: number;
  readonly color: RenderColor;
  readonly normal: RenderVec3;
}

export interface BarycentricCoords {
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
}

export interface RasterFramebuffer {
  readonly width: number;
  readonly height: number;
  readonly color: Uint8ClampedArray;
  readonly depth: Float64Array;
  pixelsShaded: number;
  depthRejects: number;
}

export function createFramebuffer(
  width: number,
  height: number,
  bg: RenderColor = { r: 15, g: 23, b: 42 }
): RasterFramebuffer {
  const color = new Uint8ClampedArray(width * height * 4);
  const depth = new Float64Array(width * height).fill(Number.POSITIVE_INFINITY);
  for (let i = 0; i < width * height; i++) {
    color[i * 4] = bg.r;
    color[i * 4 + 1] = bg.g;
    color[i * 4 + 2] = bg.b;
    color[i * 4 + 3] = 255;
  }
  return { width, height, color, depth, pixelsShaded: 0, depthRejects: 0 };
}

/**
 * Signed 2x triangle area (edge function) for (ax, ay) -> (bx, by) -> (px, py).
 */
export function edgeFunction(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number
): number {
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}

/**
 * Compute barycentric coordinates for point (px, py) with respect to triangle ABC.
 * Returns null if the triangle is degenerate (zero area).
 */
export function computeBarycentric(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  px: number,
  py: number
): BarycentricCoords | null {
  const area = edgeFunction(ax, ay, bx, by, cx, cy);
  if (Math.abs(area) < 1e-12) return null;
  const invArea = 1 / area;
  const alpha = edgeFunction(bx, by, cx, cy, px, py) * invArea;
  const beta = edgeFunction(cx, cy, ax, ay, px, py) * invArea;
  const gamma = edgeFunction(ax, ay, bx, by, px, py) * invArea;
  return { alpha, beta, gamma };
}

function normalize3(v: RenderVec3): RenderVec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Rasterize a single screen-space triangle using barycentric interpolation,
 * perspective correction via invW, z-buffer testing, and optional Lambert lighting.
 */
export function rasterizeTriangle(
  fb: RasterFramebuffer,
  v0: ScreenVertex,
  v1: ScreenVertex,
  v2: ScreenVertex,
  lightDir: RenderVec3 = { x: 0.4, y: 0.7, z: 0.6 },
  ambient = 0.2,
  sampleTexture?: (u: number, v: number) => RenderColor
): number {
  const area = edgeFunction(v0.x, v0.y, v1.x, v1.y, v2.x, v2.y);
  if (Math.abs(area) < 1e-12) return 0;

  const minX = Math.max(0, Math.floor(Math.min(v0.x, v1.x, v2.x)));
  const maxX = Math.min(fb.width - 1, Math.ceil(Math.max(v0.x, v1.x, v2.x)));
  const minY = Math.max(0, Math.floor(Math.min(v0.y, v1.y, v2.y)));
  const maxY = Math.min(fb.height - 1, Math.ceil(Math.max(v0.y, v1.y, v2.y)));

  const lDir = normalize3(lightDir);
  let shaded = 0;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const bc = computeBarycentric(v0.x, v0.y, v1.x, v1.y, v2.x, v2.y, x + 0.5, y + 0.5);
      if (!bc) continue;
      if (bc.alpha < -1e-6 || bc.beta < -1e-6 || bc.gamma < -1e-6) continue;

      const z = bc.alpha * v0.z + bc.beta * v1.z + bc.gamma * v2.z;
      const pIdx = y * fb.width + x;
      if (z >= (fb.depth[pIdx] ?? Number.POSITIVE_INFINITY)) {
        fb.depthRejects++;
        continue;
      }

      // Perspective-correct interpolation
      const invW = bc.alpha * v0.invW + bc.beta * v1.invW + bc.gamma * v2.invW;
      const w = invW > 1e-9 ? 1 / invW : 1;

      const u =
        (bc.alpha * v0.u * v0.invW + bc.beta * v1.u * v1.invW + bc.gamma * v2.u * v2.invW) * w;
      const v =
        (bc.alpha * v0.v * v0.invW + bc.beta * v1.v * v1.invW + bc.gamma * v2.v * v2.invW) * w;

      const baseColor = sampleTexture
        ? sampleTexture(u, v)
        : {
            r:
              (bc.alpha * v0.color.r * v0.invW +
                bc.beta * v1.color.r * v1.invW +
                bc.gamma * v2.color.r * v2.invW) *
              w,
            g:
              (bc.alpha * v0.color.g * v0.invW +
                bc.beta * v1.color.g * v1.invW +
                bc.gamma * v2.color.g * v2.invW) *
              w,
            b:
              (bc.alpha * v0.color.b * v0.invW +
                bc.beta * v1.color.b * v1.invW +
                bc.gamma * v2.color.b * v2.invW) *
              w,
          };

      const nx =
        (bc.alpha * v0.normal.x * v0.invW +
          bc.beta * v1.normal.x * v1.invW +
          bc.gamma * v2.normal.x * v2.invW) *
        w;
      const ny =
        (bc.alpha * v0.normal.y * v0.invW +
          bc.beta * v1.normal.y * v1.invW +
          bc.gamma * v2.normal.y * v2.invW) *
        w;
      const nz =
        (bc.alpha * v0.normal.z * v0.invW +
          bc.beta * v1.normal.z * v1.invW +
          bc.gamma * v2.normal.z * v2.invW) *
        w;
      const n = normalize3({ x: nx, y: ny, z: nz });
      const ndotl = Math.max(0, n.x * lDir.x + n.y * lDir.y + n.z * lDir.z);
      const intensity = Math.min(1, ambient + (1 - ambient) * ndotl);

      fb.depth[pIdx] = z;
      fb.color[pIdx * 4] = Math.round(Math.max(0, Math.min(255, baseColor.r * intensity)));
      fb.color[pIdx * 4 + 1] = Math.round(Math.max(0, Math.min(255, baseColor.g * intensity)));
      fb.color[pIdx * 4 + 2] = Math.round(Math.max(0, Math.min(255, baseColor.b * intensity)));
      fb.color[pIdx * 4 + 3] = 255;
      fb.pixelsShaded++;
      shaded++;
    }
  }
  return shaded;
}

/**
 * Sample a framebuffer pixel as { r, g, b, depth }.
 */
export function readPixel(
  fb: RasterFramebuffer,
  x: number,
  y: number
): { r: number; g: number; b: number; depth: number } {
  const idx = y * fb.width + x;
  return {
    r: fb.color[idx * 4] ?? 0,
    g: fb.color[idx * 4 + 1] ?? 0,
    b: fb.color[idx * 4 + 2] ?? 0,
    depth: fb.depth[idx] ?? Number.POSITIVE_INFINITY,
  };
}
