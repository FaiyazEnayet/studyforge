/**
 * Range-query and disjoint-set data structures:
 * - Lazy-propagation Segment Tree (range sum + range add)
 * - Fenwick Tree / Binary Indexed Tree (point add, prefix/range sum, lowerBound)
 * - Sparse Table (O(1) idempotent range min/max queries)
 * - Disjoint-Set Union (union by rank + path compression)
 */

/**
 * Segment tree supporting O(log n) range add and range sum queries.
 */
export class LazySegmentTree {
  private readonly n: number;
  private readonly tree: Float64Array;
  private readonly lazy: Float64Array;

  constructor(values: readonly number[]) {
    this.n = values.length;
    const size = Math.max(1, 4 * this.n);
    this.tree = new Float64Array(size);
    this.lazy = new Float64Array(size);
    if (this.n > 0) this.build(1, 0, this.n - 1, values);
  }

  private build(node: number, lo: number, hi: number, values: readonly number[]): void {
    if (lo === hi) {
      this.tree[node] = values[lo]!;
      return;
    }
    const mid = (lo + hi) >> 1;
    this.build(node * 2, lo, mid, values);
    this.build(node * 2 + 1, mid + 1, hi, values);
    this.tree[node] = this.tree[node * 2]! + this.tree[node * 2 + 1]!;
  }

  private push(node: number, lo: number, hi: number): void {
    const lz = this.lazy[node]!;
    if (lz === 0 || lo === hi) return;
    const mid = (lo + hi) >> 1;
    const lc = node * 2;
    const rc = node * 2 + 1;
    this.tree[lc] = this.tree[lc]! + lz * (mid - lo + 1);
    this.lazy[lc] = this.lazy[lc]! + lz;
    this.tree[rc] = this.tree[rc]! + lz * (hi - mid);
    this.lazy[rc] = this.lazy[rc]! + lz;
    this.lazy[node] = 0;
  }

  rangeAdd(l: number, r: number, delta: number): void {
    if (this.n === 0 || l > r) return;
    this.addImpl(1, 0, this.n - 1, Math.max(0, l), Math.min(this.n - 1, r), delta);
  }

  private addImpl(node: number, lo: number, hi: number, l: number, r: number, delta: number): void {
    if (r < lo || hi < l) return;
    if (l <= lo && hi <= r) {
      this.tree[node] = this.tree[node]! + delta * (hi - lo + 1);
      this.lazy[node] = this.lazy[node]! + delta;
      return;
    }
    this.push(node, lo, hi);
    const mid = (lo + hi) >> 1;
    this.addImpl(node * 2, lo, mid, l, r, delta);
    this.addImpl(node * 2 + 1, mid + 1, hi, l, r, delta);
    this.tree[node] = this.tree[node * 2]! + this.tree[node * 2 + 1]!;
  }

  rangeSum(l: number, r: number): number {
    if (this.n === 0 || l > r) return 0;
    return this.sumImpl(1, 0, this.n - 1, Math.max(0, l), Math.min(this.n - 1, r));
  }

  private sumImpl(node: number, lo: number, hi: number, l: number, r: number): number {
    if (r < lo || hi < l) return 0;
    if (l <= lo && hi <= r) return this.tree[node]!;
    this.push(node, lo, hi);
    const mid = (lo + hi) >> 1;
    return (
      this.sumImpl(node * 2, lo, mid, l, r) +
      this.sumImpl(node * 2 + 1, mid + 1, hi, l, r)
    );
  }
}

/**
 * Fenwick Tree (Binary Indexed Tree) with 0-indexed external API.
 */
export class FenwickTree {
  private readonly n: number;
  private readonly bit: Float64Array;

  constructor(sizeOrValues: number | readonly number[]) {
    if (typeof sizeOrValues === "number") {
      this.n = sizeOrValues;
      this.bit = new Float64Array(this.n + 1);
    } else {
      this.n = sizeOrValues.length;
      this.bit = new Float64Array(this.n + 1);
      for (let i = 0; i < this.n; i++) {
        this.bit[i + 1] = this.bit[i + 1]! + sizeOrValues[i]!;
        const parent = i + 1 + ((i + 1) & -(i + 1));
        if (parent <= this.n) this.bit[parent] = this.bit[parent]! + this.bit[i + 1]!;
      }
    }
  }

  add(index: number, delta: number): void {
    let i = index + 1;
    while (i <= this.n) {
      this.bit[i] = this.bit[i]! + delta;
      i += i & -i;
    }
  }

  prefixSum(index: number): number {
    let i = Math.min(this.n, index + 1);
    let s = 0;
    while (i > 0) {
      s += this.bit[i]!;
      i -= i & -i;
    }
    return s;
  }

  rangeSum(left: number, right: number): number {
    if (left > right) return 0;
    return this.prefixSum(right) - (left > 0 ? this.prefixSum(left - 1) : 0);
  }

  /**
   * Returns the smallest 0-based index i such that prefixSum(i) >= target (for non-negative entries).
   */
  lowerBound(target: number): number {
    let pos = 0;
    let sum = 0;
    let step = 1;
    while (step <= this.n) step <<= 1;
    for (; step > 0; step >>= 1) {
      const next = pos + step;
      if (next <= this.n && sum + this.bit[next]! < target) {
        sum += this.bit[next]!;
        pos = next;
      }
    }
    return pos;
  }
}

/**
 * Sparse Table for static O(1) range minimum or maximum queries.
 */
export class SparseTable {
  private readonly table: Float64Array[];
  private readonly logs: Int32Array;
  private readonly mode: "min" | "max";

  constructor(values: readonly number[], mode: "min" | "max" = "min") {
    this.mode = mode;
    const n = values.length;
    this.logs = new Int32Array(Math.max(2, n + 1));
    for (let i = 2; i <= n; i++) {
      this.logs[i] = this.logs[i >> 1]! + 1;
    }
    const maxK = n > 0 ? this.logs[n]! + 1 : 1;
    this.table = Array.from({ length: maxK }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) this.table[0]![i] = values[i]!;
    for (let k = 1; k < maxK; k++) {
      const span = 1 << (k - 1);
      const limit = n - (1 << k) + 1;
      for (let i = 0; i < limit; i++) {
        const a = this.table[k - 1]![i]!;
        const b = this.table[k - 1]![i + span]!;
        this.table[k]![i] = mode === "min" ? Math.min(a, b) : Math.max(a, b);
      }
    }
  }

  query(left: number, right: number): number {
    if (left > right) throw new RangeError(`Invalid range [${left}, ${right}]`);
    const len = right - left + 1;
    const k = this.logs[len]!;
    const a = this.table[k]![left]!;
    const b = this.table[k]![right - (1 << k) + 1]!;
    return this.mode === "min" ? Math.min(a, b) : Math.max(a, b);
  }
}

/**
 * Disjoint-Set Union (Union-Find) with union by size and path compression.
 */
export class DisjointSetUnion {
  private readonly parent: Int32Array;
  private readonly compSize: Int32Array;
  private components: number;

  constructor(n: number) {
    this.parent = new Int32Array(n);
    this.compSize = new Int32Array(n);
    this.components = n;
    for (let i = 0; i < n; i++) {
      this.parent[i] = i;
      this.compSize[i] = 1;
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) root = this.parent[root]!;
    let cur = x;
    while (this.parent[cur] !== root) {
      const next = this.parent[cur]!;
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a: number, b: number): boolean {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;
    if (this.compSize[ra]! < this.compSize[rb]!) {
      const tmp = ra;
      ra = rb;
      rb = tmp;
    }
    this.parent[rb] = ra;
    this.compSize[ra] = this.compSize[ra]! + this.compSize[rb]!;
    this.components--;
    return true;
  }

  connected(a: number, b: number): boolean {
    return this.find(a) === this.find(b);
  }

  componentCount(): number {
    return this.components;
  }

  sizeOf(x: number): number {
    return this.compSize[this.find(x)]!;
  }
}
