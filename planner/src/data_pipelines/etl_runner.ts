/**
 * Checkpointable ETL batch runner supporting resume-from-offset and
 * deterministic batch SHA-256 verification.
 */

import { sha256Hex } from "../core/crypto.js";

export interface EtlCheckpoint {
  readonly nextIndex: number;
  readonly processedCount: number;
  readonly batchHashes: readonly string[];
}

export function computeBatchHash(items: readonly unknown[]): string {
  return sha256Hex(JSON.stringify(items));
}

export function runCheckpointedEtl<TIn, TOut>(
  items: readonly TIn[],
  batchSize: number,
  transform: (item: TIn) => TOut,
  resumeFrom?: EtlCheckpoint,
): {
  readonly outputs: readonly TOut[];
  readonly checkpoint: EtlCheckpoint;
} {
  const size = Math.max(1, Math.floor(batchSize));
  const start = Math.max(0, resumeFrom?.nextIndex ?? 0);
  const outputs: TOut[] = [];
  const hashes: string[] = [...(resumeFrom?.batchHashes ?? [])];
  let processed = resumeFrom?.processedCount ?? 0;

  for (let i = start; i < items.length; i += size) {
    const slice = items.slice(i, i + size);
    const mapped = slice.map(transform);
    outputs.push(...mapped);
    hashes.push(computeBatchHash(mapped));
    processed += slice.length;
  }

  return {
    outputs,
    checkpoint: {
      nextIndex: items.length,
      processedCount: processed,
      batchHashes: hashes,
    },
  };
}
