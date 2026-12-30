/**
 * Configuration profile manager (inheritance/layering, diffing, redaction)
 * and dry-run / undo command journal.
 */

export interface PlannerConfigProfile {
  readonly name: string;
  readonly extends?: string;
  readonly values: Readonly<Record<string, string | number | boolean>>;
}

export interface CommandJournalEntry {
  readonly seq: number;
  readonly command: string;
  readonly dryRun: boolean;
  readonly timestampMs: number;
  readonly beforeSnapshot: Readonly<Record<string, unknown>>;
  readonly afterSnapshot: Readonly<Record<string, unknown>>;
  readonly undone: boolean;
}

const SECRET_KEY_RE = /token|secret|password|api[_-]?key|auth/i;

/**
 * Resolve a profile with recursive `extends` inheritance. Detects cycles.
 */
export function resolveConfigProfile(
  profiles: readonly PlannerConfigProfile[],
  targetName: string,
): Record<string, string | number | boolean> {
  const byName = new Map(profiles.map((p) => [p.name, p]));
  const visiting = new Set<string>();

  const load = (name: string): Record<string, string | number | boolean> => {
    if (visiting.has(name)) {
      throw new Error(`Circular profile inheritance detected involving '${name}'`);
    }
    const profile = byName.get(name);
    if (!profile) {
      throw new Error(`Config profile not found: '${name}'`);
    }
    visiting.add(name);
    const base = profile.extends ? load(profile.extends) : {};
    visiting.delete(name);
    return { ...base, ...profile.values };
  };

  return load(targetName);
}

/**
 * Redact sensitive keys before printing or exporting a resolved profile.
 */
export function redactProfileValues(
  values: Readonly<Record<string, string | number | boolean>>,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(values)) {
    out[k] = SECRET_KEY_RE.test(k) ? "[REDACTED]" : v;
  }
  return out;
}

/**
 * Compute key-level diff between two resolved profiles.
 */
export function diffProfiles(
  left: Readonly<Record<string, string | number | boolean>>,
  right: Readonly<Record<string, string | number | boolean>>,
): readonly {
  readonly key: string;
  readonly leftValue: string | number | boolean | undefined;
  readonly rightValue: string | number | boolean | undefined;
}[] {
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  const diffs: {
    key: string;
    leftValue: string | number | boolean | undefined;
    rightValue: string | number | boolean | undefined;
  }[] = [];
  for (const key of keys) {
    if (left[key] !== right[key]) {
      diffs.push({ key, leftValue: left[key], rightValue: right[key] });
    }
  }
  return diffs;
}

/**
 * Journal recording command executions for auditability, dry-run inspection,
 * and LIFO undo rollback.
 */
export class CommandJournal {
  private readonly entries: CommandJournalEntry[] = [];
  private seq = 0;

  record(
    command: string,
    beforeSnapshot: Readonly<Record<string, unknown>>,
    afterSnapshot: Readonly<Record<string, unknown>>,
    dryRun = false,
    timestampMs = Date.now(),
  ): CommandJournalEntry {
    this.seq += 1;
    const entry: CommandJournalEntry = {
      seq: this.seq,
      command,
      dryRun,
      timestampMs,
      beforeSnapshot: { ...beforeSnapshot },
      afterSnapshot: { ...afterSnapshot },
      undone: false,
    };
    this.entries.push(entry);
    return entry;
  }

  undoLast(): CommandJournalEntry | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (!e.dryRun && !e.undone) {
        const updated: CommandJournalEntry = { ...e, undone: true };
        this.entries[i] = updated;
        return updated;
      }
    }
    return null;
  }

  getEntries(): readonly CommandJournalEntry[] {
    return [...this.entries];
  }
}
