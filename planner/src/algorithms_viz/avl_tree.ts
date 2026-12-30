interface AvlNode {
  key: number;
  height: number;
  left: AvlNode | null;
  right: AvlNode | null;
}

export interface AvlRotationEvent {
  readonly kind: "LL" | "RR" | "LR" | "RL";
  readonly pivotKey: number;
}

export class AvlTree {
  private root: AvlNode | null = null;
  public readonly rotations: AvlRotationEvent[] = [];

  private getHeight(node: AvlNode | null): number {
    return node ? node.height : 0;
  }

  private getBalance(node: AvlNode | null): number {
    return node ? this.getHeight(node.left) - this.getHeight(node.right) : 0;
  }

  private updateHeight(node: AvlNode): void {
    node.height = 1 + Math.max(this.getHeight(node.left), this.getHeight(node.right));
  }

  private rotateRight(y: AvlNode): AvlNode {
    const x = y.left!;
    const t2 = x.right;
    x.right = y;
    y.left = t2;
    this.updateHeight(y);
    this.updateHeight(x);
    return x;
  }

  private rotateLeft(x: AvlNode): AvlNode {
    const y = x.right!;
    const t2 = y.left;
    y.left = x;
    x.right = t2;
    this.updateHeight(x);
    this.updateHeight(y);
    return y;
  }

  insert(key: number): void {
    this.root = this.insertNode(this.root, key);
  }

  private insertNode(node: AvlNode | null, key: number): AvlNode {
    if (!node) {
      return { key, height: 1, left: null, right: null };
    }
    if (key < node.key) {
      node.left = this.insertNode(node.left, key);
    } else if (key > node.key) {
      node.right = this.insertNode(node.right, key);
    } else {
      return node;
    }

    this.updateHeight(node);
    const balance = this.getBalance(node);

    if (balance > 1 && node.left && key < node.left.key) {
      this.rotations.push({ kind: "LL", pivotKey: node.key });
      return this.rotateRight(node);
    }
    if (balance < -1 && node.right && key > node.right.key) {
      this.rotations.push({ kind: "RR", pivotKey: node.key });
      return this.rotateLeft(node);
    }
    if (balance > 1 && node.left && key > node.left.key) {
      this.rotations.push({ kind: "LR", pivotKey: node.key });
      node.left = this.rotateLeft(node.left);
      return this.rotateRight(node);
    }
    if (balance < -1 && node.right && key < node.right.key) {
      this.rotations.push({ kind: "RL", pivotKey: node.key });
      node.right = this.rotateRight(node.right);
      return this.rotateLeft(node);
    }
    return node;
  }

  height(): number {
    return this.getHeight(this.root);
  }

  contains(key: number): boolean {
    let curr = this.root;
    while (curr) {
      if (key === curr.key) return true;
      curr = key < curr.key ? curr.left : curr.right;
    }
    return false;
  }

  inOrder(): number[] {
    const out: number[] = [];
    const visit = (n: AvlNode | null): void => {
      if (!n) return;
      visit(n.left);
      out.push(n.key);
      visit(n.right);
    };
    visit(this.root);
    return out;
  }

  toAscii(): string {
    const lines: string[] = [];
    const visit = (n: AvlNode | null, prefix: string, label: string): void => {
      if (!n) return;
      lines.push(`${prefix}${label}${n.key} (h=${n.height})`);
      visit(n.left, `${prefix}  `, "L:");
      visit(n.right, `${prefix}  `, "R:");
    };
    visit(this.root, "", "root:");
    return lines.join("\n");
  }
}
