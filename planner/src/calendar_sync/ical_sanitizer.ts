/**
 * External iCalendar sanitizer and deduplicator: normalizes line endings,
 * strips unsafe control characters, deduplicates VEVENT records by UID/start,
 * and summarizes cleanup statistics.
 */

import type { SyncCalendarEvent } from "./diff_sync.js";

export interface SanitizeStats {
  readonly normalizedLineEndings: boolean;
  readonly removedControlChars: number;
  readonly strippedLines: number;
}

export interface DeduplicateEventsResult {
  readonly unique: readonly SyncCalendarEvent[];
  readonly droppedDuplicates: readonly string[];
}

/**
 * Sanitize raw external iCalendar text by normalizing CRLF line endings,
 * removing stray control characters, and stripping unknown blank/corrupt lines.
 */
export function sanitizeIcsPayload(raw: string): {
  readonly sanitized: string;
  readonly stats: SanitizeStats;
} {
  const hadBareLf = /[^\r]\n/.test(raw);
  const hadBareCr = /\r[^\n]/.test(raw);
  let removedControlChars = 0;
  let strippedLines = 0;

  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, () => {
    removedControlChars++;
    return "";
  });

  const normalized = cleaned.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const kept: string[] = [];

  for (const line of lines) {
    if (line.trim() === "") {
      strippedLines++;
      continue;
    }
    kept.push(line);
  }

  return {
    sanitized: kept.join("\r\n"),
    stats: {
      normalizedLineEndings: hadBareLf || hadBareCr,
      removedControlChars,
      strippedLines,
    },
  };
}

/**
 * Deduplicate synced calendar events by `(uid, startMs)`, retaining the copy
 * with the most recent `updatedAtMs`.
 */
export function deduplicateCalendarEvents(
  events: readonly SyncCalendarEvent[],
): DeduplicateEventsResult {
  const bestByKey = new Map<string, SyncCalendarEvent>();
  const droppedDuplicates: string[] = [];

  for (const ev of events) {
    const key = `${ev.uid}::${ev.startMs}`;
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, ev);
      continue;
    }
    if (ev.updatedAtMs > existing.updatedAtMs) {
      droppedDuplicates.push(existing.uid);
      bestByKey.set(key, ev);
    } else {
      droppedDuplicates.push(ev.uid);
    }
  }

  return {
    unique: [...bestByKey.values()].sort((a, b) => a.startMs - b.startMs || a.uid.localeCompare(b.uid)),
    droppedDuplicates,
  };
}
