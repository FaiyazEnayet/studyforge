export type ShapeKind = "rect" | "ellipse" | "diamond" | "note";

export interface WhiteboardNode {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  fill: string;
  stroke: string;
  zIndex: number;
}

export interface WhiteboardEdge {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
  directed: boolean;
  dashed?: boolean;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface AlignmentGuide {
  axis: "x" | "y";
  position: number;
  sourceNodeId: string;
  targetNodeId: string;
  kind: "edge" | "center";
}

export class WhiteboardScene {
  private readonly nodes = new Map<string, WhiteboardNode>();
  private readonly edges = new Map<string, WhiteboardEdge>();

  addNode(node: WhiteboardNode): void {
    this.nodes.set(node.id, { ...node });
  }

  getNode(id: string): WhiteboardNode | undefined {
    const n = this.nodes.get(id);
    return n ? { ...n } : undefined;
  }

  updateNode(id: string, patch: Partial<Omit<WhiteboardNode, "id">>): WhiteboardNode {
    const existing = this.nodes.get(id);
    if (!existing) {
      throw new Error(`Node not found: ${id}`);
    }
    const updated = { ...existing, ...patch, id };
    this.nodes.set(id, updated);
    return { ...updated };
  }

  removeNode(id: string): void {
    this.nodes.delete(id);
    for (const [edgeId, edge] of this.edges.entries()) {
      if (edge.fromId === id || edge.toId === id) {
        this.edges.delete(edgeId);
      }
    }
  }

  addEdge(edge: WhiteboardEdge): void {
    if (!this.nodes.has(edge.fromId) || !this.nodes.has(edge.toId)) {
      throw new Error(`Edge endpoints must exist: ${edge.fromId} -> ${edge.toId}`);
    }
    this.edges.set(edge.id, { ...edge });
  }

  getEdge(id: string): WhiteboardEdge | undefined {
    const e = this.edges.get(id);
    return e ? { ...e } : undefined;
  }

  removeEdge(id: string): void {
    this.edges.delete(id);
  }

  listNodes(): WhiteboardNode[] {
    return Array.from(this.nodes.values())
      .map((n) => ({ ...n }))
      .sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));
  }

  listEdges(): WhiteboardEdge[] {
    return Array.from(this.edges.values())
      .map((e) => ({ ...e }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  computeBounds(): BoundingBox {
    const all = Array.from(this.nodes.values());
    if (all.length === 0) {
      return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of all) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  hitTest(px: number, py: number): WhiteboardNode | undefined {
    const sorted = Array.from(this.nodes.values()).sort((a, b) => b.zIndex - a.zIndex);
    for (const n of sorted) {
      if (px >= n.x && px <= n.x + n.width && py >= n.y && py <= n.y + n.height) {
        return { ...n };
      }
    }
    return undefined;
  }
}

export function snapCoordToGrid(value: number, gridSize: number): number {
  const safe = Math.max(1, gridSize);
  return Math.round(value / safe) * safe;
}

export function findAlignmentGuides(
  node: WhiteboardNode,
  others: ReadonlyArray<WhiteboardNode>,
  threshold = 6,
): AlignmentGuide[] {
  const guides: AlignmentGuide[] = [];
  const srcX = [
    { val: node.x, kind: "edge" as const },
    { val: node.x + node.width / 2, kind: "center" as const },
    { val: node.x + node.width, kind: "edge" as const },
  ];
  const srcY = [
    { val: node.y, kind: "edge" as const },
    { val: node.y + node.height / 2, kind: "center" as const },
    { val: node.y + node.height, kind: "edge" as const },
  ];

  for (const other of others) {
    if (other.id === node.id) {
      continue;
    }
    const tgtX = [other.x, other.x + other.width / 2, other.x + other.width];
    const tgtY = [other.y, other.y + other.height / 2, other.y + other.height];

    for (const sx of srcX) {
      for (const tx of tgtX) {
        if (Math.abs(sx.val - tx) <= threshold) {
          guides.push({
            axis: "x",
            position: tx,
            sourceNodeId: node.id,
            targetNodeId: other.id,
            kind: sx.kind,
          });
        }
      }
    }
    for (const sy of srcY) {
      for (const ty of tgtY) {
        if (Math.abs(sy.val - ty) <= threshold) {
          guides.push({
            axis: "y",
            position: ty,
            sourceNodeId: node.id,
            targetNodeId: other.id,
            kind: sy.kind,
          });
        }
      }
    }
  }
  return guides;
}
