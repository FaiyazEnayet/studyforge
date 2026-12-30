import { fnv1a32 } from "../core/crypto.js";

export class ConsistentHashRing {
  private readonly ring: Array<{ hash: number; nodeId: string }> = [];
  private readonly nodes = new Set<string>();

  constructor(private readonly virtualNodes = 32) {}

  addNode(nodeId: string): void {
    if (this.nodes.has(nodeId)) return;
    this.nodes.add(nodeId);
    for (let v = 0; v < this.virtualNodes; v += 1) {
      this.ring.push({ hash: parseInt(fnv1a32(`${nodeId}#v${v}`), 16) >>> 0, nodeId });
    }
    this.ring.sort((a, b) => a.hash - b.hash);
  }

  removeNode(nodeId: string): void {
    if (!this.nodes.delete(nodeId)) return;
    for (let i = this.ring.length - 1; i >= 0; i -= 1) {
      if (this.ring[i]?.nodeId === nodeId) {
        this.ring.splice(i, 1);
      }
    }
  }

  getNode(key: string): string | null {
    if (this.ring.length === 0) return null;
    const h = parseInt(fnv1a32(key), 16) >>> 0;
    let lo = 0;
    let hi = this.ring.length - 1;
    let found = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((this.ring[mid]?.hash ?? 0) >= h) {
        found = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return this.ring[found]?.nodeId ?? null;
  }

  distribution(keys: ReadonlyArray<string>): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const node of this.nodes) counts[node] = 0;
    for (const key of keys) {
      const target = this.getNode(key);
      if (target) counts[target] = (counts[target] ?? 0) + 1;
    }
    return counts;
  }
}

export class LamportClock {
  private counter = 0;

  tick(): number {
    this.counter += 1;
    return this.counter;
  }

  receive(remoteTime: number): number {
    this.counter = Math.max(this.counter, remoteTime) + 1;
    return this.counter;
  }

  value(): number {
    return this.counter;
  }
}

export type VectorTimestamp = Record<string, number>;

export function tickVectorClock(clock: VectorTimestamp, nodeId: string): VectorTimestamp {
  return { ...clock, [nodeId]: (clock[nodeId] ?? 0) + 1 };
}

export function mergeEduVectorClocks(
  local: VectorTimestamp,
  remote: VectorTimestamp,
  nodeId: string,
): VectorTimestamp {
  const keys = new Set([...Object.keys(local), ...Object.keys(remote), nodeId]);
  const out: VectorTimestamp = {};
  for (const k of keys) {
    out[k] = Math.max(local[k] ?? 0, remote[k] ?? 0);
  }
  out[nodeId] = (out[nodeId] ?? 0) + 1;
  return out;
}

export function compareEduVectorClocks(
  a: VectorTimestamp,
  b: VectorTimestamp,
): "before" | "after" | "equal" | "concurrent" {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let aLess = false;
  let bLess = false;
  for (const k of keys) {
    const va = a[k] ?? 0;
    const vb = b[k] ?? 0;
    if (va < vb) aLess = true;
    else if (va > vb) bLess = true;
  }
  if (!aLess && !bLess) return "equal";
  if (aLess && !bLess) return "before";
  if (!aLess && bLess) return "after";
  return "concurrent";
}
