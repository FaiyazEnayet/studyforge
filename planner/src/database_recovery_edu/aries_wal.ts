/**
 * ARIES write-ahead logging (WAL) crash recovery engine:
 * Analysis pass (Dirty Page Table & Transaction Table reconstruction),
 * Redo pass (repeating history from min RecLSN), and Undo pass with CLRs.
 */

export type AriesRecordType = "BEGIN" | "UPDATE" | "COMMIT" | "ABORT" | "END" | "CLR";

export interface AriesLogRecord {
  readonly lsn: number;
  readonly txId: number;
  readonly type: AriesRecordType;
  readonly prevLsn: number;
  readonly pageId?: string;
  readonly beforeImage?: number;
  readonly afterImage?: number;
  readonly undoNextLsn?: number;
}

export interface AriesRecoveryResult {
  readonly dirtyPageTable: Readonly<Record<string, number>>;
  readonly winnerTxIds: readonly number[];
  readonly loserTxIds: readonly number[];
  readonly redoneLsns: readonly number[];
  readonly undoneLsns: readonly number[];
  readonly clrRecords: readonly AriesLogRecord[];
  readonly finalPages: Readonly<Record<string, number>>;
  readonly pageLsns: Readonly<Record<string, number>>;
}

/**
 * In-memory ARIES WAL manager recording transaction updates and executing
 * full Analysis -> Redo -> Undo crash recovery.
 */
export class AriesWalEngine {
  private readonly log: AriesLogRecord[] = [];
  private readonly pages = new Map<string, number>();
  private readonly pageLsns = new Map<string, number>();
  private readonly txLastLsn = new Map<number, number>();
  private nextLsn = 1;

  public getLog(): readonly AriesLogRecord[] {
    return this.log;
  }

  public setFlushedPage(pageId: string, value: number, pageLsn = 0): void {
    this.pages.set(pageId, value);
    this.pageLsns.set(pageId, pageLsn);
  }

  public beginTx(txId: number): AriesLogRecord {
    const rec: AriesLogRecord = {
      lsn: this.nextLsn++,
      txId,
      type: "BEGIN",
      prevLsn: 0,
    };
    this.log.push(rec);
    this.txLastLsn.set(txId, rec.lsn);
    return rec;
  }

  public logUpdate(
    txId: number,
    pageId: string,
    beforeImage: number,
    afterImage: number
  ): AriesLogRecord {
    const prevLsn = this.txLastLsn.get(txId) ?? 0;
    const rec: AriesLogRecord = {
      lsn: this.nextLsn++,
      txId,
      type: "UPDATE",
      prevLsn,
      pageId,
      beforeImage,
      afterImage,
    };
    this.log.push(rec);
    this.txLastLsn.set(txId, rec.lsn);
    return rec;
  }

  public commitTx(txId: number): AriesLogRecord {
    const prevLsn = this.txLastLsn.get(txId) ?? 0;
    const commitRec: AriesLogRecord = {
      lsn: this.nextLsn++,
      txId,
      type: "COMMIT",
      prevLsn,
    };
    this.log.push(commitRec);
    const endRec: AriesLogRecord = {
      lsn: this.nextLsn++,
      txId,
      type: "END",
      prevLsn: commitRec.lsn,
    };
    this.log.push(endRec);
    this.txLastLsn.set(txId, endRec.lsn);
    return commitRec;
  }

  /**
   * Simulate crash recovery against a snapshot of on-disk pages and pageLSNs.
   */
  public recover(
    diskPages: Readonly<Record<string, number>>,
    diskPageLsns: Readonly<Record<string, number>>
  ): AriesRecoveryResult {
    const recoveredPages = new Map<string, number>(Object.entries(diskPages));
    const recoveredPageLsns = new Map<string, number>(Object.entries(diskPageLsns));
    const byLsn = new Map<number, AriesLogRecord>();
    for (const r of this.log) byLsn.set(r.lsn, r);

    // Phase 1: Analysis
    const dirtyPageTable = new Map<string, number>();
    const activeTx = new Map<number, { status: "running" | "committing"; lastLsn: number }>();
    const committedTxs = new Set<number>();
    const endedTxs = new Set<number>();

    for (const rec of this.log) {
      if (rec.type === "BEGIN") {
        activeTx.set(rec.txId, { status: "running", lastLsn: rec.lsn });
      } else if (rec.type === "UPDATE" || rec.type === "CLR") {
        activeTx.set(rec.txId, { status: "running", lastLsn: rec.lsn });
        if (rec.pageId && !dirtyPageTable.has(rec.pageId)) {
          dirtyPageTable.set(rec.pageId, rec.lsn);
        }
      } else if (rec.type === "COMMIT") {
        committedTxs.add(rec.txId);
        activeTx.set(rec.txId, { status: "committing", lastLsn: rec.lsn });
      } else if (rec.type === "END") {
        endedTxs.add(rec.txId);
        activeTx.delete(rec.txId);
      }
    }

    const winnerTxIds = Array.from(committedTxs).sort((a, b) => a - b);
    const loserTxIds = Array.from(activeTx.keys())
      .filter((id) => !committedTxs.has(id) && !endedTxs.has(id))
      .sort((a, b) => a - b);

    // Phase 2: Redo (repeat history starting from min recLSN in DPT)
    const redoneLsns: number[] = [];
    const minRecLsn =
      dirtyPageTable.size > 0 ? Math.min(...Array.from(dirtyPageTable.values())) : Number.POSITIVE_INFINITY;

    for (const rec of this.log) {
      if (rec.lsn < minRecLsn) continue;
      if ((rec.type !== "UPDATE" && rec.type !== "CLR") || !rec.pageId) continue;
      const dptRecLsn = dirtyPageTable.get(rec.pageId);
      if (dptRecLsn === undefined || rec.lsn < dptRecLsn) continue;
      const diskLsn = recoveredPageLsns.get(rec.pageId) ?? 0;
      if (diskLsn >= rec.lsn) continue;

      if (rec.afterImage !== undefined) {
        recoveredPages.set(rec.pageId, rec.afterImage);
        recoveredPageLsns.set(rec.pageId, rec.lsn);
        redoneLsns.push(rec.lsn);
      }
    }

    // Phase 3: Undo losers in reverse LSN order, writing Compensation Log Records (CLRs).
    const undoneLsns: number[] = [];
    const clrRecords: AriesLogRecord[] = [];
    const undoQueue: number[] = [];
    for (const txId of loserTxIds) {
      const info = activeTx.get(txId);
      if (info && info.lastLsn > 0) undoQueue.push(info.lastLsn);
    }

    let synthLsn = this.nextLsn;
    while (undoQueue.length > 0) {
      undoQueue.sort((a, b) => b - a);
      const lsn = undoQueue.shift()!;
      const rec = byLsn.get(lsn);
      if (!rec) continue;

      if (rec.type === "CLR") {
        if (rec.undoNextLsn && rec.undoNextLsn > 0) {
          undoQueue.push(rec.undoNextLsn);
        }
        continue;
      }

      if (rec.type === "UPDATE" && rec.pageId && rec.beforeImage !== undefined) {
        const clr: AriesLogRecord = {
          lsn: synthLsn++,
          txId: rec.txId,
          type: "CLR",
          prevLsn: rec.lsn,
          pageId: rec.pageId,
          afterImage: rec.beforeImage,
          undoNextLsn: rec.prevLsn,
        };
        clrRecords.push(clr);
        recoveredPages.set(rec.pageId, rec.beforeImage);
        recoveredPageLsns.set(rec.pageId, clr.lsn);
        undoneLsns.push(rec.lsn);
      }

      if (rec.prevLsn > 0) {
        undoQueue.push(rec.prevLsn);
      }
    }

    return {
      dirtyPageTable: Object.fromEntries(dirtyPageTable.entries()),
      winnerTxIds,
      loserTxIds,
      redoneLsns,
      undoneLsns,
      clrRecords,
      finalPages: Object.fromEntries(recoveredPages.entries()),
      pageLsns: Object.fromEntries(recoveredPageLsns.entries()),
    };
  }
}
