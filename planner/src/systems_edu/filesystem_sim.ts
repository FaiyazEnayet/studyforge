/**
 * Journaling file system simulator (ext-style inodes, block bitmap,
 * write-ahead metadata journal, and crash recovery replay).
 */

export interface FsInode {
  readonly id: number;
  kind: "file" | "dir";
  size: number;
  blocks: number[];
  links: number;
  entries?: Map<string, number>;
}

export interface JournalTx {
  readonly txId: number;
  readonly op: "create" | "write" | "unlink" | "mkdir";
  readonly path: string;
  readonly committed: boolean;
  readonly inodeDelta: ReadonlyArray<{
    readonly inodeId: number;
    readonly snapshot: {
      readonly id: number;
      readonly kind: "file" | "dir";
      readonly size: number;
      readonly blocks: readonly number[];
      readonly links: number;
      readonly entries?: readonly [string, number][];
    };
  }>;
  readonly allocatedBlocks: readonly number[];
  readonly freedBlocks: readonly number[];
}

export interface FsRecoveryReport {
  readonly replayedTxIds: readonly number[];
  readonly abortedTxIds: readonly number[];
  readonly freeBlocksAfter: number;
  readonly usedInodesAfter: number;
}

export class JournalingFileSystem {
  public readonly totalBlocks: number;
  public readonly blockSize: number;
  private readonly bitmap: Uint8Array;
  private readonly blockData: Map<number, string> = new Map();
  private readonly inodes: Map<number, FsInode> = new Map();
  private readonly journal: JournalTx[] = [];
  private nextInodeId = 2;
  private nextTxId = 1;

  constructor(totalBlocks = 128, blockSize = 64) {
    this.totalBlocks = totalBlocks;
    this.blockSize = blockSize;
    this.bitmap = new Uint8Array(totalBlocks);
    // Root directory inode = 1
    this.inodes.set(1, {
      id: 1,
      kind: "dir",
      size: 0,
      blocks: [],
      links: 2,
      entries: new Map<string, number>(),
    });
  }

  private allocBlocks(count: number): number[] {
    const out: number[] = [];
    for (let b = 0; b < this.totalBlocks && out.length < count; b++) {
      if (this.bitmap[b] === 0) {
        this.bitmap[b] = 1;
        out.push(b);
      }
    }
    if (out.length < count) {
      for (const b of out) this.bitmap[b] = 0;
      throw new Error("No space left on simulated file system");
    }
    return out;
  }

  private freeBlocks(blocks: readonly number[]): void {
    for (const b of blocks) {
      this.bitmap[b] = 0;
      this.blockData.delete(b);
    }
  }

  private splitPath(path: string): { parentParts: string[]; name: string } {
    const parts = path.split("/").filter((p) => p.length > 0);
    if (parts.length === 0) {
      throw new Error("Invalid empty or root path");
    }
    return { parentParts: parts.slice(0, -1), name: parts[parts.length - 1]! };
  }

  private resolveDir(parts: readonly string[]): FsInode {
    let cur = this.inodes.get(1)!;
    for (const part of parts) {
      const nextId = cur.entries?.get(part);
      if (nextId === undefined) throw new Error(`Directory not found: ${part}`);
      const next = this.inodes.get(nextId);
      if (!next || next.kind !== "dir") throw new Error(`Not a directory: ${part}`);
      cur = next;
    }
    return cur;
  }

  private snapshotInode(inode: FsInode): JournalTx["inodeDelta"][number] {
    return {
      inodeId: inode.id,
      snapshot: {
        id: inode.id,
        kind: inode.kind,
        size: inode.size,
        blocks: inode.blocks.slice(),
        links: inode.links,
        entries: inode.entries ? Array.from(inode.entries.entries()) : undefined,
      },
    };
  }

  public mkdir(path: string, commit = true): number {
    const { parentParts, name } = this.splitPath(path);
    const parent = this.resolveDir(parentParts);
    if (parent.entries?.has(name)) {
      throw new Error(`Path already exists: ${path}`);
    }
    const id = this.nextInodeId++;
    const dir: FsInode = {
      id,
      kind: "dir",
      size: 0,
      blocks: [],
      links: 2,
      entries: new Map<string, number>(),
    };
    const tx: JournalTx = {
      txId: this.nextTxId++,
      op: "mkdir",
      path,
      committed: commit,
      inodeDelta: [
        this.snapshotInode(dir),
        {
          inodeId: parent.id,
          snapshot: {
            id: parent.id,
            kind: parent.kind,
            size: parent.size,
            blocks: parent.blocks.slice(),
            links: parent.links + 1,
            entries: [...(parent.entries?.entries() ?? []), [name, id]],
          },
        },
      ],
      allocatedBlocks: [],
      freedBlocks: [],
    };
    this.journal.push(tx);
    if (commit) {
      this.inodes.set(id, dir);
      parent.entries?.set(name, id);
      parent.links++;
    }
    return id;
  }

  public writeFile(path: string, content: string, commit = true): number {
    const { parentParts, name } = this.splitPath(path);
    const parent = this.resolveDir(parentParts);
    const needed = Math.max(1, Math.ceil(content.length / this.blockSize));
    const existingId = parent.entries?.get(name);
    const freed: number[] = [];
    let fileInode: FsInode;

    if (existingId !== undefined) {
      const existing = this.inodes.get(existingId);
      if (!existing || existing.kind !== "file") {
        throw new Error(`Cannot overwrite non-file: ${path}`);
      }
      freed.push(...existing.blocks);
      fileInode = existing;
    } else {
      fileInode = {
        id: this.nextInodeId++,
        kind: "file",
        size: 0,
        blocks: [],
        links: 1,
      };
    }

    const allocated = this.allocBlocks(needed);
    for (let i = 0; i < allocated.length; i++) {
      this.blockData.set(allocated[i]!, content.slice(i * this.blockSize, (i + 1) * this.blockSize));
    }

    const tx: JournalTx = {
      txId: this.nextTxId++,
      op: existingId !== undefined ? "write" : "create",
      path,
      committed: commit,
      inodeDelta: [
        {
          inodeId: fileInode.id,
          snapshot: {
            id: fileInode.id,
            kind: "file",
            size: content.length,
            blocks: allocated.slice(),
            links: 1,
          },
        },
        {
          inodeId: parent.id,
          snapshot: {
            id: parent.id,
            kind: parent.kind,
            size: parent.size,
            blocks: parent.blocks.slice(),
            links: parent.links,
            entries: [
              ...Array.from(parent.entries?.entries() ?? []).filter(([k]) => k !== name),
              [name, fileInode.id],
            ],
          },
        },
      ],
      allocatedBlocks: allocated,
      freedBlocks: freed,
    };
    this.journal.push(tx);

    if (commit) {
      this.freeBlocks(freed);
      fileInode.size = content.length;
      fileInode.blocks = allocated;
      this.inodes.set(fileInode.id, fileInode);
      parent.entries?.set(name, fileInode.id);
    }
    return fileInode.id;
  }

  public readFile(path: string): string {
    const { parentParts, name } = this.splitPath(path);
    const parent = this.resolveDir(parentParts);
    const id = parent.entries?.get(name);
    if (id === undefined) throw new Error(`File not found: ${path}`);
    const inode = this.inodes.get(id);
    if (!inode || inode.kind !== "file") throw new Error(`Not a file: ${path}`);
    return inode.blocks.map((b) => this.blockData.get(b) ?? "").join("");
  }

  public unlink(path: string, commit = true): void {
    const { parentParts, name } = this.splitPath(path);
    const parent = this.resolveDir(parentParts);
    const id = parent.entries?.get(name);
    if (id === undefined) throw new Error(`File not found: ${path}`);
    const inode = this.inodes.get(id);
    if (!inode || inode.kind !== "file") throw new Error(`Cannot unlink non-file: ${path}`);

    const tx: JournalTx = {
      txId: this.nextTxId++,
      op: "unlink",
      path,
      committed: commit,
      inodeDelta: [
        {
          inodeId: parent.id,
          snapshot: {
            id: parent.id,
            kind: parent.kind,
            size: parent.size,
            blocks: parent.blocks.slice(),
            links: parent.links,
            entries: Array.from(parent.entries?.entries() ?? []).filter(([k]) => k !== name),
          },
        },
      ],
      allocatedBlocks: [],
      freedBlocks: inode.blocks.slice(),
    };
    this.journal.push(tx);

    if (commit) {
      this.freeBlocks(inode.blocks);
      this.inodes.delete(id);
      parent.entries?.delete(name);
    }
  }

  /**
   * Simulate power-loss crash recovery by replaying committed journal
   * transactions and rolling back uncommitted block allocations.
   */
  public recoverFromJournal(): FsRecoveryReport {
    const replayedTxIds: number[] = [];
    const abortedTxIds: number[] = [];

    for (const tx of this.journal) {
      if (tx.committed) {
        replayedTxIds.push(tx.txId);
        for (const delta of tx.inodeDelta) {
          const snap = delta.snapshot;
          this.inodes.set(delta.inodeId, {
            id: snap.id,
            kind: snap.kind,
            size: snap.size,
            blocks: snap.blocks.slice(),
            links: snap.links,
            entries: snap.entries ? new Map(snap.entries) : undefined,
          });
        }
        for (const b of tx.allocatedBlocks) this.bitmap[b] = 1;
        this.freeBlocks(tx.freedBlocks);
      } else {
        abortedTxIds.push(tx.txId);
        this.freeBlocks(tx.allocatedBlocks);
      }
    }

    return {
      replayedTxIds,
      abortedTxIds,
      freeBlocksAfter: this.getFreeBlockCount(),
      usedInodesAfter: this.inodes.size,
    };
  }

  public getFreeBlockCount(): number {
    let free = 0;
    for (let i = 0; i < this.totalBlocks; i++) {
      if (this.bitmap[i] === 0) free++;
    }
    return free;
  }

  public listDir(path: string): string[] {
    const parts = path.split("/").filter((p) => p.length > 0);
    const dir = this.resolveDir(parts);
    return Array.from(dir.entries?.keys() ?? []).sort();
  }
}
