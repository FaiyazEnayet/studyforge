/**
 * Half-edge 3D mesh topology with Euler characteristic audit, vertex normal
 * smoothing, neighbor ring queries, and one-step Loop-style midpoint subdivision.
 */

export interface MeshVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface HalfEdge {
  readonly id: number;
  origin: number;
  twin: number;
  next: number;
  face: number;
}

export interface IndexedMesh {
  readonly vertices: readonly MeshVec3[];
  readonly faces: readonly [number, number, number][];
}

export class HalfEdgeMesh {
  public readonly vertices: MeshVec3[];
  public readonly halfEdges: HalfEdge[] = [];
  public readonly faceCount: number;
  public readonly faces: Array<[number, number, number]>;

  constructor(mesh: IndexedMesh) {
    this.vertices = mesh.vertices.slice();
    this.faces = mesh.faces.map((f) => [f[0], f[1], f[2]]);
    this.faceCount = this.faces.length;

    const edgeMap = new Map<string, number>();
    for (let f = 0; f < this.faces.length; f++) {
      const [a, b, c] = this.faces[f]!;
      const base = this.halfEdges.length;
      const tri: [number, number, number] = [a, b, c];
      for (let i = 0; i < 3; i++) {
        const u = tri[i]!;
        const v = tri[(i + 1) % 3]!;
        const heId = base + i;
        this.halfEdges.push({
          id: heId,
          origin: u,
          twin: -1,
          next: base + ((i + 1) % 3),
          face: f,
        });
        edgeMap.set(`${u}->${v}`, heId);
      }
    }

    for (const he of this.halfEdges) {
      const nextOrigin = this.halfEdges[he.next]!.origin;
      const twinId = edgeMap.get(`${nextOrigin}->${he.origin}`);
      if (twinId !== undefined) {
        he.twin = twinId;
      }
    }
  }

  public getEdgeCount(): number {
    let unpaired = 0;
    let paired = 0;
    for (const he of this.halfEdges) {
      if (he.twin === -1) unpaired++;
      else paired++;
    }
    return unpaired + Math.floor(paired / 2);
  }

  /**
   * Euler characteristic chi = V - E + F (equals 2 for closed genus-0 spheres/polyhedra).
   */
  public eulerCharacteristic(): number {
    return this.vertices.length - this.getEdgeCount() + this.faceCount;
  }

  public isClosedManifold(): boolean {
    return this.halfEdges.every((he) => he.twin !== -1);
  }

  public getVertexNeighbors(vertexIdx: number): number[] {
    const out = new Set<number>();
    for (const he of this.halfEdges) {
      if (he.origin === vertexIdx) {
        out.add(this.halfEdges[he.next]!.origin);
      } else if (this.halfEdges[he.next]!.origin === vertexIdx) {
        out.add(he.origin);
      }
    }
    return Array.from(out).sort((a, b) => a - b);
  }

  /**
   * Compute area-weighted smooth unit normals per vertex.
   */
  public computeVertexNormals(): MeshVec3[] {
    const accX = new Float64Array(this.vertices.length);
    const accY = new Float64Array(this.vertices.length);
    const accZ = new Float64Array(this.vertices.length);

    for (const [i0, i1, i2] of this.faces) {
      const p0 = this.vertices[i0]!;
      const p1 = this.vertices[i1]!;
      const p2 = this.vertices[i2]!;
      const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
      const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;

      for (const idx of [i0, i1, i2]) {
        accX[idx]! += nx;
        accY[idx]! += ny;
        accZ[idx]! += nz;
      }
    }

    return this.vertices.map((_, i) => {
      const x = accX[i]!;
      const y = accY[i]!;
      const z = accZ[i]!;
      const len = Math.hypot(x, y, z) || 1;
      return { x: x / len, y: y / len, z: z / len };
    });
  }

  /**
   * Perform one step of 1-to-4 triangle subdivision using Loop-style
   * vertex and edge-midpoint weighting.
   */
  public subdivideLoop(): HalfEdgeMesh {
    const newVerts: MeshVec3[] = this.vertices.map((v, idx) => {
      const nbrs = this.getVertexNeighbors(idx);
      const n = nbrs.length;
      if (n < 3) return { ...v };
      const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
      const selfW = 1 - n * beta;
      let sx = v.x * selfW;
      let sy = v.y * selfW;
      let sz = v.z * selfW;
      for (const nb of nbrs) {
        const p = this.vertices[nb]!;
        sx += p.x * beta;
        sy += p.y * beta;
        sz += p.z * beta;
      }
      return { x: sx, y: sy, z: sz };
    });

    const midpointIndex = new Map<string, number>();
    const edgeKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);

    const getMid = (a: number, b: number): number => {
      const key = edgeKey(a, b);
      const existing = midpointIndex.get(key);
      if (existing !== undefined) return existing;
      const pa = this.vertices[a]!;
      const pb = this.vertices[b]!;
      const idx = newVerts.length;
      newVerts.push({
        x: 0.5 * (pa.x + pb.x),
        y: 0.5 * (pa.y + pb.y),
        z: 0.5 * (pa.z + pb.z),
      });
      midpointIndex.set(key, idx);
      return idx;
    };

    const newFaces: Array<[number, number, number]> = [];
    for (const [a, b, c] of this.faces) {
      const ab = getMid(a, b);
      const bc = getMid(b, c);
      const ca = getMid(c, a);
      newFaces.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    return new HalfEdgeMesh({ vertices: newVerts, faces: newFaces });
  }
}

/**
 * Create a closed unit tetrahedron (V=4, E=6, F=4, chi=2).
 */
export function buildTetrahedron(): HalfEdgeMesh {
  return new HalfEdgeMesh({
    vertices: [
      { x: 1, y: 1, z: 1 },
      { x: 1, y: -1, z: -1 },
      { x: -1, y: 1, z: -1 },
      { x: -1, y: -1, z: 1 },
    ],
    faces: [
      [0, 2, 1],
      [0, 1, 3],
      [0, 3, 2],
      [1, 2, 3],
    ],
  });
}
