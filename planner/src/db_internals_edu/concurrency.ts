/**
 * Database concurrency control:
 * - Two-Phase Locking (2PL) lock manager with Shared (S) and Exclusive (X) locks
 * - Wait-for graph deadlock cycle detection and youngest-victim selection
 * - Multi-version concurrency control (MVCC) snapshot isolation visibility helper
 */

export type DbLockMode = "S" | "X";

export interface LockGrantResult {
  readonly granted: boolean;
  readonly waitingFor: readonly string[];
  readonly deadlockCycle: readonly string[];
}

interface LockEntry {
  holders: Map<string, DbLockMode>;
  waiters: Array<{ txId: string; mode: DbLockMode }>;
}

/**
 * Lock manager supporting S/X locks, lock upgrades, and wait-for cycle detection.
 */
export class TwoPhaseLockManager {
  private readonly table = new Map<string, LockEntry>();
  private readonly txOrder = new Map<string, number>();
  private nextOrder = 1;

  private ensureTx(txId: string): void {
    if (!this.txOrder.has(txId)) {
      this.txOrder.set(txId, this.nextOrder++);
    }
  }

  private getEntry(resource: string): LockEntry {
    let e = this.table.get(resource);
    if (!e) {
      e = { holders: new Map(), waiters: [] };
      this.table.set(resource, e);
    }
    return e;
  }

  acquire(txId: string, resource: string, mode: DbLockMode): LockGrantResult {
    this.ensureTx(txId);
    const entry = this.getEntry(resource);
    const held = entry.holders.get(txId);

    if (held === "X" || (held === "S" && mode === "S")) {
      return { granted: true, waitingFor: [], deadlockCycle: [] };
    }

    const otherHolders = Array.from(entry.holders.entries()).filter(([t]) => t !== txId);
    const compatible =
      mode === "S"
        ? otherHolders.every(([, m]) => m === "S")
        : otherHolders.length === 0;

    if (compatible) {
      entry.holders.set(txId, mode);
      entry.waiters = entry.waiters.filter((w) => w.txId !== txId);
      return { granted: true, waitingFor: [], deadlockCycle: [] };
    }

    // Add to wait queue if not already present
    if (!entry.waiters.some((w) => w.txId === txId)) {
      entry.waiters.push({ txId, mode });
    }
    const waitingFor = otherHolders.map(([t]) => t);
    const deadlockCycle = this.detectDeadlockCycle();
    return { granted: false, waitingFor, deadlockCycle };
  }

  releaseAll(txId: string): string[] {
    const woken: string[] = [];
    for (const entry of this.table.values()) {
      entry.holders.delete(txId);
      entry.waiters = entry.waiters.filter((w) => w.txId !== txId);

      // Promote compatible waiters in FIFO order
      let idx = 0;
      while (idx < entry.waiters.length) {
        const w = entry.waiters[idx]!;
        const others = Array.from(entry.holders.entries()).filter(([t]) => t !== w.txId);
        const ok =
          w.mode === "S" ? others.every(([, m]) => m === "S") : others.length === 0;
        if (ok) {
          entry.holders.set(w.txId, w.mode);
          entry.waiters.splice(idx, 1);
          woken.push(w.txId);
        } else {
          idx++;
        }
      }
    }
    return woken;
  }

  buildWaitForGraph(): Record<string, string[]> {
    const graph = new Map<string, Set<string>>();
    for (const entry of this.table.values()) {
      const holders = Array.from(entry.holders.keys());
      for (const w of entry.waiters) {
        if (!graph.has(w.txId)) graph.set(w.txId, new Set());
        for (const h of holders) {
          if (h !== w.txId) graph.get(w.txId)!.add(h);
        }
      }
    }
    const out: Record<string, string[]> = {};
    for (const [k, v] of graph.entries()) out[k] = Array.from(v).sort();
    return out;
  }

  detectDeadlockCycle(): string[] {
    const graph = this.buildWaitForGraph();
    const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
    const stack: string[] = [];

    function dfs(u: string): string[] | null {
      state.set(u, 1);
      stack.push(u);
      for (const v of graph[u] ?? []) {
        const sv = state.get(v) ?? 0;
        if (sv === 1) {
          const startIdx = stack.indexOf(v);
          return [...stack.slice(startIdx), v];
        }
        if (sv === 0) {
          const found = dfs(v);
          if (found) return found;
        }
      }
      stack.pop();
      state.set(u, 2);
      return null;
    }

    for (const node of Object.keys(graph)) {
      if ((state.get(node) ?? 0) === 0) {
        const cycle = dfs(node);
        if (cycle) return cycle;
      }
    }
    return [];
  }

  pickDeadlockVictim(cycle: readonly string[]): string | null {
    if (cycle.length === 0) return null;
    const unique = Array.from(new Set(cycle));
    unique.sort((a, b) => (this.txOrder.get(b) ?? 0) - (this.txOrder.get(a) ?? 0));
    return unique[0] ?? null;
  }
}

export interface MvccEduVersion<T> {
  readonly value: T;
  readonly createdByTx: number;
  readonly commitTs: number;
  readonly deletedCommitTs: number | null;
}

/**
 * Checks MVCC snapshot visibility for a read occurring at `snapshotTs`.
 */
export function isMvccVersionVisible<T>(
  version: MvccEduVersion<T>,
  snapshotTs: number,
  activeTxIdsAtSnapshot: ReadonlySet<number>,
): boolean {
  if (version.commitTs > snapshotTs) return false;
  if (activeTxIdsAtSnapshot.has(version.createdByTx)) return false;
  if (version.deletedCommitTs !== null && version.deletedCommitTs <= snapshotTs) {
    return false;
  }
  return true;
}
