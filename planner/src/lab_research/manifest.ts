/**
 * Reproducibility manifest builder hashing experiment parameters, code revision,
 * dataset fingerprints, and random seeds into a deterministic checksum.
 */

import { sha256Hex } from "../core/crypto.js";

export interface ReproducibilityManifest {
  readonly runId: string;
  readonly gitCommit: string;
  readonly seed: number;
  readonly datasetHash: string;
  readonly config: Readonly<Record<string, string | number | boolean>>;
  readonly createdAtIso: string;
  readonly manifestSha256: string;
}

export function buildReproducibilityManifest(input: {
  readonly runId: string;
  readonly gitCommit: string;
  readonly seed: number;
  readonly datasetHash: string;
  readonly config: Readonly<Record<string, string | number | boolean>>;
  readonly createdAtIso: string;
}): ReproducibilityManifest {
  const sortedConfig: Record<string, string | number | boolean> = {};
  for (const k of Object.keys(input.config).sort()) {
    sortedConfig[k] = input.config[k]!;
  }
  const canonical = JSON.stringify({
    runId: input.runId,
    gitCommit: input.gitCommit,
    seed: input.seed,
    datasetHash: input.datasetHash,
    config: sortedConfig,
  });
  return {
    ...input,
    config: sortedConfig,
    manifestSha256: sha256Hex(canonical),
  };
}
