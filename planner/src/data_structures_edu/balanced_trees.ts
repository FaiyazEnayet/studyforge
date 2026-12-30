/**
 * Self-balancing binary search trees with invariant verifiers:
 * - Treap (randomized BST + max-heap priority) with deterministic seeded PRNG
 * - Splay tree (amortized O(log n) self-adjusting BST)
 * - Red-Black tree (CLRS-style with black-height & no-red-red verification)
 */

import { SeededRng } from "../core/prng.js";

interface TreapNode {
  key: number;
  priority: number;
  size: number;
  left: TreapNode | null;
  right: TreapNode | null;
}

/**
 * Deterministic Treap supporting insert, delete, search, kth-smallest, and invariant checking.
 */
export class TreapSet {
  private root: TreapNode | null = null;
  private readonly rng: SeededRng;

  constructor(seed = 42) {
    this.rng = new SeededRng(seed);
  }

  private nodeSize(n: TreapNode | null): number {
    return n ? n.size : 0;
  }

  private update(n: TreapNode): void {
    n.size = 1 + this.nodeSize(n.left) + this.nodeSize(n.right);
  }

  private split(node: TreapNode | null, key: number): [TreapNode | null, TreapNode | null] {
    if (!node) return [null, null];
    if (node.key < key) {
      const [l, r] = this.split(node.right, key);
      node.right = l;
      this.update(node);
      return [node, r];
    } else {
      const [l, r] = this.split(node.left, key);
      node.left = r;
      this.update(node);
      return [l, node];
    }
  }

  private merge(a: TreapNode | null, b: TreapNode | null): TreapNode | null {
    if (!a) return b;
    if (!b) return a;
    if (a.priority > b.priority) {
      a.right = this.merge(a.right, b);
      this.update(a);
      return a;
    } else {
      b.left = this.merge(a, b.left);
      this.update(b);
      return b;
    }
  }

  get size(): number {
    return this.nodeSize(this.root);
  }

  has(key: number): boolean {
    let cur = this.root;
    while (cur) {
      if (key === cur.key) return true;
      cur = key < cur.key ? cur.left : cur.right;
    }
    return false;
  }

  insert(key: number): boolean {
    if (this.has(key)) return false;
    const node: TreapNode = {
      key,
      priority: this.rng.nextFloat(),
      size: 1,
      left: null,
      right: null,
    };
    const [l, r] = this.split(this.root, key);
    this.root = this.merge(this.merge(l, node), r);
    return true;
  }

  delete(key: number): boolean {
    if (!this.has(key)) return false;
    const [l, midRight] = this.split(this.root, key);
    const [, r] = this.split(midRight, key + 1e-12);
    // Exact key removal when keys are integers or floats
    let cleanR = r;
    if (cleanR && cleanR.key === key) {
      cleanR = this.merge(cleanR.left, cleanR.right);
    }
    this.root = this.merge(l, cleanR);
    return true;
  }

  kthSmallest(k: number): number | undefined {
    let cur = this.root;
    let rem = k;
    while (cur) {
      const ls = this.nodeSize(cur.left);
      if (rem < ls) cur = cur.left;
      else if (rem === ls) return cur.key;
      else {
        rem -= ls + 1;
        cur = cur.right;
      }
    }
    return undefined;
  }

  toSortedArray(): number[] {
    const out: number[] = [];
    const dfs = (n: TreapNode | null): void => {
      if (!n) return;
      dfs(n.left);
      out.push(n.key);
      dfs(n.right);
    };
    dfs(this.root);
    return out;
  }

  verifyInvariants(): boolean {
    const check = (n: TreapNode | null, lo: number, hi: number): boolean => {
      if (!n) return true;
      if (n.key <= lo || n.key >= hi) return false;
      if (n.left && n.left.priority > n.priority) return false;
      if (n.right && n.right.priority > n.priority) return false;
      if (n.size !== 1 + this.nodeSize(n.left) + this.nodeSize(n.right)) return false;
      return check(n.left, lo, n.key) && check(n.right, n.key, hi);
    };
    return check(this.root, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
  }
}

interface SplayNode {
  key: number;
  left: SplayNode | null;
  right: SplayNode | null;
}

/**
 * Top-down Splay Tree moving recently accessed keys to the root.
 */
export class SplayTreeSet {
  private root: SplayNode | null = null;
  private count = 0;

  get size(): number {
    return this.count;
  }

  getRootKey(): number | undefined {
    return this.root?.key;
  }

  private splay(root: SplayNode | null, key: number): SplayNode | null {
    if (!root) return null;
    const header: SplayNode = { key: 0, left: null, right: null };
    let leftTreeMax = header;
    let rightTreeMin = header;
    let cur = root;

    while (true) {
      if (key < cur.key) {
        if (!cur.left) break;
        if (key < cur.left.key) {
          // Rotate right
          const y = cur.left;
          cur.left = y.right;
          y.right = cur;
          cur = y;
          if (!cur.left) break;
        }
        rightTreeMin.left = cur;
        rightTreeMin = cur;
        cur = cur.left;
      } else if (key > cur.key) {
        if (!cur.right) break;
        if (key > cur.right.key) {
          // Rotate left
          const y = cur.right;
          cur.right = y.left;
          y.left = cur;
          cur = y;
          if (!cur.right) break;
        }
        leftTreeMax.right = cur;
        leftTreeMax = cur;
        cur = cur.right;
      } else {
        break;
      }
    }

    leftTreeMax.right = cur.left;
    rightTreeMin.left = cur.right;
    cur.left = header.right;
    cur.right = header.left;
    return cur;
  }

  has(key: number): boolean {
    if (!this.root) return false;
    this.root = this.splay(this.root, key);
    return this.root!.key === key;
  }

  insert(key: number): boolean {
    if (!this.root) {
      this.root = { key, left: null, right: null };
      this.count++;
      return true;
    }
    this.root = this.splay(this.root, key);
    if (this.root!.key === key) return false;
    const node: SplayNode = { key, left: null, right: null };
    if (key < this.root!.key) {
      node.left = this.root!.left;
      node.right = this.root;
      this.root!.left = null;
    } else {
      node.right = this.root!.right;
      node.left = this.root;
      this.root!.right = null;
    }
    this.root = node;
    this.count++;
    return true;
  }

  delete(key: number): boolean {
    if (!this.root) return false;
    this.root = this.splay(this.root, key);
    if (this.root!.key !== key) return false;
    if (!this.root!.left) {
      this.root = this.root!.right;
    } else {
      const rightSub = this.root!.right;
      this.root = this.splay(this.root!.left, key);
      this.root!.right = rightSub;
    }
    this.count--;
    return true;
  }

  toSortedArray(): number[] {
    const out: number[] = [];
    const dfs = (n: SplayNode | null): void => {
      if (!n) return;
      dfs(n.left);
      out.push(n.key);
      dfs(n.right);
    };
    dfs(this.root);
    return out;
  }
}

const RED = 0;
const BLACK = 1;

interface RbNode {
  key: number;
  color: number;
  left: RbNode | null;
  right: RbNode | null;
  parent: RbNode | null;
}

/**
 * Red-Black Tree (insert + search + CLRS invariant checker verifying root is black,
 * no red-red parent-child pair, and uniform black height).
 */
export class RedBlackTreeSet {
  private root: RbNode | null = null;
  private count = 0;

  get size(): number {
    return this.count;
  }

  has(key: number): boolean {
    let cur = this.root;
    while (cur) {
      if (key === cur.key) return true;
      cur = key < cur.key ? cur.left : cur.right;
    }
    return false;
  }

  private rotateLeft(x: RbNode): void {
    const y = x.right!;
    x.right = y.left;
    if (y.left) y.left.parent = x;
    y.parent = x.parent;
    if (!x.parent) this.root = y;
    else if (x === x.parent.left) x.parent.left = y;
    else x.parent.right = y;
    y.left = x;
    x.parent = y;
  }

  private rotateRight(x: RbNode): void {
    const y = x.left!;
    x.left = y.right;
    if (y.right) y.right.parent = x;
    y.parent = x.parent;
    if (!x.parent) this.root = y;
    else if (x === x.parent.right) x.parent.right = y;
    else x.parent.left = y;
    y.right = x;
    x.parent = y;
  }

  insert(key: number): boolean {
    let parent: RbNode | null = null;
    let cur = this.root;
    while (cur) {
      parent = cur;
      if (key === cur.key) return false;
      cur = key < cur.key ? cur.left : cur.right;
    }
    const z: RbNode = { key, color: RED, left: null, right: null, parent };
    if (!parent) this.root = z;
    else if (key < parent.key) parent.left = z;
    else parent.right = z;
    this.count++;
    this.fixInsert(z);
    return true;
  }

  private fixInsert(zStart: RbNode): void {
    let z = zStart;
    while (z.parent && z.parent.color === RED) {
      const gp = z.parent.parent!;
      if (z.parent === gp.left) {
        const y = gp.right;
        if (y && y.color === RED) {
          z.parent.color = BLACK;
          y.color = BLACK;
          gp.color = RED;
          z = gp;
        } else {
          if (z === z.parent.right) {
            z = z.parent;
            this.rotateLeft(z);
          }
          z.parent!.color = BLACK;
          z.parent!.parent!.color = RED;
          this.rotateRight(z.parent!.parent!);
        }
      } else {
        const y = gp.left;
        if (y && y.color === RED) {
          z.parent.color = BLACK;
          y.color = BLACK;
          gp.color = RED;
          z = gp;
        } else {
          if (z === z.parent.left) {
            z = z.parent;
            this.rotateRight(z);
          }
          z.parent!.color = BLACK;
          z.parent!.parent!.color = RED;
          this.rotateLeft(z.parent!.parent!);
        }
      }
    }
    if (this.root) this.root.color = BLACK;
  }

  toSortedArray(): number[] {
    const out: number[] = [];
    const dfs = (n: RbNode | null): void => {
      if (!n) return;
      dfs(n.left);
      out.push(n.key);
      dfs(n.right);
    };
    dfs(this.root);
    return out;
  }

  verifyInvariants(): { valid: boolean; blackHeight: number; bstValid: boolean } {
    if (!this.root) return { valid: true, blackHeight: 1, bstValid: true };
    if (this.root.color !== BLACK) return { valid: false, blackHeight: 0, bstValid: false };

    let bstValid = true;
    const check = (n: RbNode | null, lo: number, hi: number): number => {
      if (!n) return 1;
      if (n.key <= lo || n.key >= hi) bstValid = false;
      if (n.color === RED) {
        if ((n.left && n.left.color === RED) || (n.right && n.right.color === RED)) return -1;
      }
      const lb = check(n.left, lo, n.key);
      const rb = check(n.right, n.key, hi);
      if (lb === -1 || rb === -1 || lb !== rb) return -1;
      return lb + (n.color === BLACK ? 1 : 0);
    };

    const bh = check(this.root, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
    return { valid: bstValid && bh > 0, blackHeight: Math.max(0, bh), bstValid };
  }
}
