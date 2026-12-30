/**
 * Versioned schema migration runner for StudyForge persisted state snapshots.
 */

export interface StateEnvelope {
  readonly schemaVersion: number;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface MigrationStep {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly description: string;
  readonly up: (data: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

export interface MigrationResult {
  readonly envelope: StateEnvelope;
  readonly appliedSteps: readonly number[];
}

/**
 * Apply ordered forward migrations until `targetVersion` is reached.
 */
export function runMigrations(
  envelope: StateEnvelope,
  steps: readonly MigrationStep[],
  targetVersion: number,
): MigrationResult {
  let version = envelope.schemaVersion;
  let data: Record<string, unknown> = { ...envelope.data };
  const appliedSteps: number[] = [];

  if (version > targetVersion) {
    throw new Error(`Cannot downgrade schema from v${version} to v${targetVersion}`);
  }

  const byFrom = new Map<number, MigrationStep>();
  for (const step of steps) {
    byFrom.set(step.fromVersion, step);
  }

  let guard = 0;
  while (version < targetVersion && guard < 100) {
    const step = byFrom.get(version);
    if (!step) {
      throw new Error(`Missing migration step from schema v${version} toward v${targetVersion}`);
    }
    data = step.up(data);
    version = step.toVersion;
    appliedSteps.push(step.toVersion);
    guard += 1;
  }

  return {
    envelope: { schemaVersion: version, data },
    appliedSteps,
  };
}
