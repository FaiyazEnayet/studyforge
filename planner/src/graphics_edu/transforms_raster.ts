export type Mat3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

export type Mat4 = readonly [
  readonly [number, number, number, number],
  readonly [number, number, number, number],
  readonly [number, number, number, number],
  readonly [number, number, number, number],
];

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function mat3Translate(tx: number, ty: number): Mat3 {
  return [
    [1, 0, tx],
    [0, 1, ty],
    [0, 0, 1],
  ];
}

export function mat3Scale(sx: number, sy: number): Mat3 {
  return [
    [sx, 0, 0],
    [0, sy, 0],
    [0, 0, 1],
  ];
}

export function mat3Rotate(angleRad: number): Mat3 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
}

export function applyMat3(m: Mat3, p: Vec2): Vec2 {
  const x = m[0][0] * p.x + m[0][1] * p.y + m[0][2];
  const y = m[1][0] * p.x + m[1][1] * p.y + m[1][2];
  const w = m[2][0] * p.x + m[2][1] * p.y + m[2][2] || 1;
  return { x: x / w, y: y / w };
}

export function mat4Translate(tx: number, ty: number, tz: number): Mat4 {
  return [
    [1, 0, 0, tx],
    [0, 1, 0, ty],
    [0, 0, 1, tz],
    [0, 0, 0, 1],
  ];
}

export function mat4RotateY(angleRad: number): Mat4 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [
    [c, 0, s, 0],
    [0, 1, 0, 0],
    [-s, 0, c, 0],
    [0, 0, 0, 1],
  ];
}

export function applyMat4(m: Mat4, p: Vec3): Vec3 {
  const x = m[0][0] * p.x + m[0][1] * p.y + m[0][2] * p.z + m[0][3];
  const y = m[1][0] * p.x + m[1][1] * p.y + m[1][2] * p.z + m[1][3];
  const z = m[2][0] * p.x + m[2][1] * p.y + m[2][2] * p.z + m[2][3];
  const w = m[3][0] * p.x + m[3][1] * p.y + m[3][2] * p.z + m[3][3] || 1;
  return { x: x / w, y: y / w, z: z / w };
}

export function rasterizeLineBresenham(x0: number, y0: number, x1: number, y1: number): Vec2[] {
  const pixels: Vec2[] = [];
  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - cx);
  const dy = -Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx + dy;

  while (true) {
    pixels.push({ x: cx, y: cy });
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      cx += sx;
    }
    if (e2 <= dx) {
      err += dx;
      cy += sy;
    }
  }
  return pixels;
}

export function rasterizeCircleMidpoint(cx: number, cy: number, radius: number): Vec2[] {
  const r = Math.max(0, Math.round(radius));
  const seen = new Set<string>();
  const pixels: Vec2[] = [];
  const plot = (x: number, y: number): void => {
    const key = `${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      pixels.push({ x, y });
    }
  };

  let x = r;
  let y = 0;
  let err = 1 - r;
  while (x >= y) {
    plot(cx + x, cy + y);
    plot(cx + y, cy + x);
    plot(cx - y, cy + x);
    plot(cx - x, cy + y);
    plot(cx - x, cy - y);
    plot(cx - y, cy - x);
    plot(cx + y, cy - x);
    plot(cx + x, cy - y);
    y += 1;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x -= 1;
      err += 2 * (y - x) + 1;
    }
  }
  return pixels;
}
