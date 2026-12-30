/**
 * Append-only Write-Ahead Log (WAL) with CRC32 integrity checksums, sequential
 * LSN tracking, and corruption-safe crash recovery.
 */

export interface WalRecord<TPayload = unknown> {
  readonly lsn: number;
  readonly timestampMs: number;
  readonly op: "put" | "delete" | "checkpoint";
  readonly key: string;
  readonly payload: TPayload;
  readonly checksum: string;
}

export interface WalReplayReport<TPayload = unknown> {
  readonly applied: readonly WalRecord<TPayload>[];
  readonly corruptedLines: readonly number[];
  readonly lastValidLsn: number;
  readonly state: ReadonlyMap<string, TPayload>;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Compute standard IEEE 802.3 CRC32 hex digest for a UTF-8 string.
 */
export function crc32Hex(input: string): string {
  let crc = 0xffffffff;
  const encoder = new TextEncoder();
  const bytes = encoder.encode(input);
  for (const b of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ b) & 0xff]!;
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

function recordChecksumPayload(
  lsn: number,
  timestampMs: number,
  op: WalRecord["op"],
  key: string,
  payload: unknown,
): string {
  return JSON.stringify([lsn, timestampMs, op, key, payload]);
}

/**
 * In-memory newline-delimited WAL serializer and recovery verifier.
 */
export class WriteAheadLog<TPayload = unknown> {
  private nextLsn = 1;
  private readonly lines: string[] = [];

  append(
    op: WalRecord<TPayload>["op"],
    key: string,
    payload: TPayload,
    timestampMs = Date.now(),
  ): WalRecord<TPayload> {
    const lsn = this.nextLsn;
    this.nextLsn += 1;
    const checksum = crc32Hex(recordChecksumPayload(lsn, timestampMs, op, key, payload));
    const record: WalRecord<TPayload> = { lsn, timestampMs, op, key, payload, checksum };
    this.lines.push(JSON.stringify(record));
    return record;
  }

  serialize(): string {
    return this.lines.join("\n");
  }

  recordCount(): number {
    return this.lines.length;
  }

  /**
   * Replay a serialized WAL string, skipping tampered or truncated lines while
   * reconstructing the latest key-value state.
   */
  static replay<T = unknown>(rawLog: string): WalReplayReport<T> {
    const applied: WalRecord<T>[] = [];
    const corruptedLines: number[] = [];
    const state = new Map<string, T>();
    let lastValidLsn = 0;

    if (!rawLog.trim()) {
      return { applied, corruptedLines, lastValidLsn, state };
    }

    const lines = rawLog.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!.trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as WalRecord<T>;
        const expected = crc32Hex(
          recordChecksumPayload(
            parsed.lsn,
            parsed.timestampMs,
            parsed.op,
            parsed.key,
            parsed.payload,
          ),
        );
        if (expected !== parsed.checksum) {
          corruptedLines.push(i);
          continue;
        }
        applied.push(parsed);
        if (parsed.lsn > lastValidLsn) lastValidLsn = parsed.lsn;
        if (parsed.op === "put") {
          state.set(parsed.key, parsed.payload);
        } else if (parsed.op === "delete") {
          state.delete(parsed.key);
        }
      } catch {
        corruptedLines.push(i);
      }
    }

    return { applied, corruptedLines, lastValidLsn, state };
  }
}
