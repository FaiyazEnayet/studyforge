/**
 * Delimited (CSV/TSV) and JSONL/NDJSON transform pipeline helpers with
 * RFC-4180 quote handling and deterministic row mapping.
 */

export function parseDelimitedRecords(
  raw: string,
  delimiter: "," | "\t" = ",",
): readonly Record<string, string>[] {
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return [];
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        cells.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur);
    return cells;
  };

  const headers = parseLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const vals = parseLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = vals[i] ?? "";
    });
    return row;
  });
}

export function parseJsonlRecords<T = Record<string, unknown>>(
  raw: string,
): { readonly records: readonly T[]; readonly errors: readonly { readonly line: number; readonly error: string }[] } {
  const records: T[] = [];
  const errors: { line: number; error: string }[] = [];
  const lines = raw.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      records.push(JSON.parse(trimmed) as T);
    } catch (err) {
      errors.push({ line: idx + 1, error: err instanceof Error ? err.message : String(err) });
    }
  });

  return { records, errors };
}

export function serializeJsonlRecords(records: readonly unknown[]): string {
  return records.map((r) => JSON.stringify(r)).join("\n");
}
