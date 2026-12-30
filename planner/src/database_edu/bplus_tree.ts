interface BPlusNode {
  isLeaf: boolean;
  keys: number[];
  values: string[];
  children: BPlusNode[];
  nextLeaf: BPlusNode | null;
}

export class BPlusTree {
  private root: BPlusNode = {
    isLeaf: true,
    keys: [],
    values: [],
    children: [],
    nextLeaf: null,
  };

  constructor(private readonly maxKeys = 3) {
    if (maxKeys < 2) {
      throw new Error("BPlusTree maxKeys must be at least 2");
    }
  }

  search(key: number): string | undefined {
    let curr = this.root;
    while (!curr.isLeaf) {
      let idx = 0;
      while (idx < curr.keys.length && key >= (curr.keys[idx] ?? Infinity)) {
        idx += 1;
      }
      curr = curr.children[idx]!;
    }
    const pos = curr.keys.indexOf(key);
    return pos === -1 ? undefined : curr.values[pos];
  }

  rangeScan(minKey: number, maxKey: number): Array<{ key: number; value: string }> {
    let curr: BPlusNode | null = this.root;
    while (curr && !curr.isLeaf) {
      let idx = 0;
      while (idx < curr.keys.length && minKey >= (curr.keys[idx] ?? Infinity)) {
        idx += 1;
      }
      curr = curr.children[idx] ?? null;
    }
    const out: Array<{ key: number; value: string }> = [];
    while (curr) {
      for (let i = 0; i < curr.keys.length; i += 1) {
        const k = curr.keys[i]!;
        if (k > maxKey) return out;
        if (k >= minKey) {
          out.push({ key: k, value: curr.values[i] ?? "" });
        }
      }
      curr = curr.nextLeaf;
    }
    return out;
  }

  insert(key: number, value: string): void {
    const split = this.insertInternal(this.root, key, value);
    if (split) {
      this.root = {
        isLeaf: false,
        keys: [split.promotedKey],
        values: [],
        children: [this.root, split.right],
        nextLeaf: null,
      };
    }
  }

  private insertInternal(
    node: BPlusNode,
    key: number,
    value: string,
  ): { promotedKey: number; right: BPlusNode } | null {
    if (node.isLeaf) {
      let idx = 0;
      while (idx < node.keys.length && key > (node.keys[idx] ?? -Infinity)) {
        idx += 1;
      }
      if (node.keys[idx] === key) {
        node.values[idx] = value;
        return null;
      }
      node.keys.splice(idx, 0, key);
      node.values.splice(idx, 0, value);
      if (node.keys.length <= this.maxKeys) {
        return null;
      }
      const mid = Math.floor(node.keys.length / 2);
      const right: BPlusNode = {
        isLeaf: true,
        keys: node.keys.splice(mid),
        values: node.values.splice(mid),
        children: [],
        nextLeaf: node.nextLeaf,
      };
      node.nextLeaf = right;
      return { promotedKey: right.keys[0]!, right };
    }

    let idx = 0;
    while (idx < node.keys.length && key >= (node.keys[idx] ?? Infinity)) {
      idx += 1;
    }
    const child = node.children[idx]!;
    const split = this.insertInternal(child, key, value);
    if (!split) {
      return null;
    }
    node.keys.splice(idx, 0, split.promotedKey);
    node.children.splice(idx + 1, 0, split.right);
    if (node.keys.length <= this.maxKeys) {
      return null;
    }
    const mid = Math.floor(node.keys.length / 2);
    const promotedKey = node.keys[mid]!;
    const rightKeys = node.keys.splice(mid + 1);
    node.keys.pop();
    const rightChildren = node.children.splice(mid + 1);
    return {
      promotedKey,
      right: {
        isLeaf: false,
        keys: rightKeys,
        values: [],
        children: rightChildren,
        nextLeaf: null,
      },
    };
  }

  height(): number {
    let h = 1;
    let curr = this.root;
    while (!curr.isLeaf) {
      curr = curr.children[0]!;
      h += 1;
    }
    return h;
  }

  toAscii(): string {
    const lines: string[] = [];
    const visit = (node: BPlusNode, depth: number): void => {
      const indent = "  ".repeat(depth);
      const label = node.isLeaf ? "L" : "I";
      lines.push(`${indent}${label}[${node.keys.join(", ")}]`);
      for (const child of node.children) {
        visit(child, depth + 1);
      }
    };
    visit(this.root, 0);
    return lines.join("\n");
  }
}
