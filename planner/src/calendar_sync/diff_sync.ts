/**
 * CalDAV / iCalendar event diff and three-way sync engine with ETag/CTag
 * conflict detection, field-level merge, and tombstone propagation.
 */

export interface SyncCalendarEvent {
  readonly uid: string;
  readonly etag: string;
  readonly summary: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly location?: string;
  readonly description?: string;
  readonly updatedAtMs: number;
  readonly deleted?: boolean;
}

export interface SyncDiffResult {
  readonly added: readonly SyncCalendarEvent[];
  readonly updated: readonly SyncCalendarEvent[];
  readonly deletedUids: readonly string[];
  readonly unchangedUids: readonly string[];
}

export interface FieldConflict {
  readonly uid: string;
  readonly field: "summary" | "startMs" | "endMs" | "location" | "description" | "deleted";
  readonly baseValue: unknown;
  readonly localValue: unknown;
  readonly remoteValue: unknown;
}

export interface ThreeWaySyncResult {
  readonly merged: readonly SyncCalendarEvent[];
  readonly conflicts: readonly FieldConflict[];
  readonly deletedUids: readonly string[];
}

/**
 * Compute structural diff between a previous snapshot and a current snapshot.
 */
export function diffCalendarSnapshots(
  previous: readonly SyncCalendarEvent[],
  current: readonly SyncCalendarEvent[],
): SyncDiffResult {
  const prevMap = new Map(previous.map((e) => [e.uid, e]));
  const currMap = new Map(current.map((e) => [e.uid, e]));

  const added: SyncCalendarEvent[] = [];
  const updated: SyncCalendarEvent[] = [];
  const unchangedUids: string[] = [];
  const deletedUids: string[] = [];

  for (const [uid, curr] of currMap.entries()) {
    const prev = prevMap.get(uid);
    if (!prev) {
      if (curr.deleted) deletedUids.push(uid);
      else added.push(curr);
      continue;
    }
    if (curr.deleted && !prev.deleted) {
      deletedUids.push(uid);
      continue;
    }
    if (
      prev.etag !== curr.etag ||
      prev.summary !== curr.summary ||
      prev.startMs !== curr.startMs ||
      prev.endMs !== curr.endMs ||
      prev.location !== curr.location ||
      prev.description !== curr.description
    ) {
      updated.push(curr);
    } else {
      unchangedUids.push(uid);
    }
  }

  for (const uid of prevMap.keys()) {
    if (!currMap.has(uid)) deletedUids.push(uid);
  }

  return { added, updated, deletedUids, unchangedUids };
}

/**
 * Three-way field-level merge between base, local, and remote event snapshots.
 * Uses `prefer` strategy to resolve true concurrent conflicts while still
 * returning a full conflict log.
 */
export function threeWaySyncCalendars(
  base: readonly SyncCalendarEvent[],
  local: readonly SyncCalendarEvent[],
  remote: readonly SyncCalendarEvent[],
  prefer: "local" | "remote" | "latest_timestamp" = "latest_timestamp",
): ThreeWaySyncResult {
  const baseMap = new Map(base.map((e) => [e.uid, e]));
  const localMap = new Map(local.map((e) => [e.uid, e]));
  const remoteMap = new Map(remote.map((e) => [e.uid, e]));
  const allUids = [...new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])].sort();

  const merged: SyncCalendarEvent[] = [];
  const conflicts: FieldConflict[] = [];
  const deletedUids: string[] = [];

  for (const uid of allUids) {
    const b = baseMap.get(uid);
    const l = localMap.get(uid);
    const r = remoteMap.get(uid);

    if (!l && !r) continue;
    if (l && !r) {
      if (b && !l.deleted) {
        deletedUids.push(uid);
      } else if (!l.deleted) {
        merged.push(l);
      } else {
        deletedUids.push(uid);
      }
      continue;
    }
    if (r && !l) {
      if (b && !r.deleted) {
        deletedUids.push(uid);
      } else if (!r.deleted) {
        merged.push(r);
      } else {
        deletedUids.push(uid);
      }
      continue;
    }

    const loc = l!;
    const rem = r!;
    const pickLocal =
      prefer === "local"
        ? true
        : prefer === "remote"
          ? false
          : loc.updatedAtMs >= rem.updatedAtMs;

    const pickField = <K extends FieldConflict["field"]>(
      field: K,
      bv: SyncCalendarEvent[K],
      lv: SyncCalendarEvent[K],
      rv: SyncCalendarEvent[K],
    ): SyncCalendarEvent[K] => {
      if (lv === rv) return lv;
      if (b && bv === lv) return rv;
      if (b && bv === rv) return lv;
      conflicts.push({
        uid,
        field,
        baseValue: bv,
        localValue: lv,
        remoteValue: rv,
      });
      return pickLocal ? lv : rv;
    };

    const deleted = pickField("deleted", b?.deleted, loc.deleted, rem.deleted);
    if (deleted) {
      deletedUids.push(uid);
      continue;
    }

    const summary = pickField("summary", b?.summary ?? "", loc.summary, rem.summary);
    const startMs = pickField("startMs", b?.startMs ?? 0, loc.startMs, rem.startMs);
    const endMs = pickField("endMs", b?.endMs ?? 0, loc.endMs, rem.endMs);
    const location = pickField("location", b?.location, loc.location, rem.location);
    const description = pickField("description", b?.description, loc.description, rem.description);

    merged.push({
      uid,
      etag: pickLocal ? loc.etag : rem.etag,
      summary,
      startMs,
      endMs: Math.max(startMs, endMs),
      ...(location !== undefined ? { location } : {}),
      ...(description !== undefined ? { description } : {}),
      updatedAtMs: Math.max(loc.updatedAtMs, rem.updatedAtMs),
    });
  }

  return { merged, conflicts, deletedUids };
}
