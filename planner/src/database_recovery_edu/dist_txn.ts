/**
 * Sharded distributed KV transaction simulator combining Two-Phase Commit (2PC)
 * with Serializable Snapshot Isolation (SSI) conflict detection (rw-antidependency).
 */

export interface KvShard {
  readonly shardId: number;
  readonly data: Map<string, { value: string; commitTs: number }>;
  readonly preparedLocks: Map<string, number>;
}

export interface DistTxnState {
  readonly txId: number;
  readonly startTs: number;
  readonly readSet: Map<string, number>;
  readonly writeSet: Map<string, string>;
  status: "active" | "prepared" | "committed" | "aborted";
  commitTs?: number;
  abortReason?: string;
}

export interface TwoPcOutcome {
  readonly txId: number;
  readonly status: "committed" | "aborted";
  readonly participants: readonly number[];
  readonly commitTs?: number;
  readonly abortReason?: string;
}

export class DistributedKvCoordinator {
  private readonly shards: KvShard[];
  private readonly activeTxns = new Map<number, DistTxnState>();
  private readonly commitHistory: Array<{
    txId: number;
    startTs: number;
    commitTs: number;
    readKeys: Set<string>;
    writeKeys: Set<string>;
  }> = [];
  private tsClock = 1;
  private nextTxId = 1;

  constructor(shardCount = 4) {
    this.shards = Array.from({ length: shardCount }, (_, i) => ({
      shardId: i,
      data: new Map(),
      preparedLocks: new Map(),
    }));
  }

  public shardForKey(key: string): number {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    }
    return hash % this.shards.length;
  }

  public begin(): DistTxnState {
    const tx: DistTxnState = {
      txId: this.nextTxId++,
      startTs: this.tsClock++,
      readSet: new Map(),
      writeSet: new Map(),
      status: "active",
    };
    this.activeTxns.set(tx.txId, tx);
    return tx;
  }

  public read(txId: number, key: string): string | undefined {
    const tx = this.activeTxns.get(txId);
    if (!tx || tx.status !== "active") {
      throw new Error(`Transaction ${txId} is not active`);
    }
    if (tx.writeSet.has(key)) {
      return tx.writeSet.get(key);
    }
    const shard = this.shards[this.shardForKey(key)]!;
    const version = shard.data.get(key);
    if (version && version.commitTs <= tx.startTs) {
      tx.readSet.set(key, version.commitTs);
      return version.value;
    }
    tx.readSet.set(key, 0);
    return undefined;
  }

  public write(txId: number, key: string, value: string): void {
    const tx = this.activeTxns.get(txId);
    if (!tx || tx.status !== "active") {
      throw new Error(`Transaction ${txId} is not active`);
    }
    tx.writeSet.set(key, value);
  }

  /**
   * Execute 2PC prepare + SSI validation + commit/abort across involved shards.
   */
  public commit(txId: number, failShardId?: number): TwoPcOutcome {
    const tx = this.activeTxns.get(txId);
    if (!tx || tx.status !== "active") {
      throw new Error(`Transaction ${txId} is not active`);
    }

    const participantSet = new Set<number>();
    for (const key of tx.writeSet.keys()) {
      participantSet.add(this.shardForKey(key));
    }
    const participants = Array.from(participantSet).sort((a, b) => a - b);

    // Phase 1: Prepare & acquire write locks on each participant shard
    const acquired: Array<{ shard: KvShard; key: string }> = [];
    const abort = (reason: string): TwoPcOutcome => {
      for (const lock of acquired) {
        if (lock.shard.preparedLocks.get(lock.key) === tx.txId) {
          lock.shard.preparedLocks.delete(lock.key);
        }
      }
      tx.status = "aborted";
      tx.abortReason = reason;
      this.activeTxns.delete(tx.txId);
      return { txId: tx.txId, status: "aborted", participants, abortReason: reason };
    };

    for (const shardId of participants) {
      if (failShardId !== undefined && shardId === failShardId) {
        return abort(`Shard ${shardId} voted ABORT during 2PC prepare`);
      }
    }

    for (const [key] of tx.writeSet.entries()) {
      const shard = this.shards[this.shardForKey(key)]!;
      const holder = shard.preparedLocks.get(key);
      if (holder !== undefined && holder !== tx.txId) {
        return abort(`Write lock conflict on key '${key}' held by tx ${holder}`);
      }
      shard.preparedLocks.set(key, tx.txId);
      acquired.push({ shard, key });
    }

    // SSI / First-Committer-Wins check against concurrent commits after tx.startTs.
    const txReadKeys = new Set(tx.readSet.keys());
    const txWriteKeys = new Set(tx.writeSet.keys());

    for (const hist of this.commitHistory) {
      if (hist.commitTs <= tx.startTs) continue;

      // Write-write conflict (first-committer-wins)
      for (const wk of txWriteKeys) {
        if (hist.writeKeys.has(wk)) {
          return abort(`Write-write conflict on '${wk}' with tx ${hist.txId}`);
        }
      }

      // Dangerous rw-antidependency cycle (write skew prevention)
      let iReadWhatTheyWrote = false;
      for (const rk of txReadKeys) {
        if (hist.writeKeys.has(rk)) {
          iReadWhatTheyWrote = true;
          break;
        }
      }
      let theyReadWhatIWrote = false;
      for (const wk of txWriteKeys) {
        if (hist.readKeys.has(wk)) {
          theyReadWhatIWrote = true;
          break;
        }
      }
      if (iReadWhatTheyWrote && theyReadWhatIWrote) {
        return abort(`SSI rw-antidependency cycle detected with tx ${hist.txId}`);
      }
    }

    // Phase 2: Commit atomically across all participant shards
    const commitTs = this.tsClock++;
    tx.status = "committed";
    tx.commitTs = commitTs;

    for (const [key, value] of tx.writeSet.entries()) {
      const shard = this.shards[this.shardForKey(key)]!;
      shard.data.set(key, { value, commitTs });
      shard.preparedLocks.delete(key);
    }

    this.commitHistory.push({
      txId: tx.txId,
      startTs: tx.startTs,
      commitTs,
      readKeys: txReadKeys,
      writeKeys: txWriteKeys,
    });
    this.activeTxns.delete(tx.txId);

    return { txId: tx.txId, status: "committed", participants, commitTs };
  }

  public getCommittedValue(key: string): string | undefined {
    const shard = this.shards[this.shardForKey(key)]!;
    return shard.data.get(key)?.value;
  }
}
