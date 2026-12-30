/**
 * Figure/caption registry and searchable lab-notebook log indexer.
 */

export interface FigureRegistryEntry {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly caption: string;
  readonly sourceRunId: string;
}

export interface LabLogEntry {
  readonly id: string;
  readonly dateIso: string;
  readonly tag: "setup" | "observation" | "anomaly" | "decision";
  readonly text: string;
}

export function validateFigureRegistry(
  entries: readonly FigureRegistryEntry[],
): readonly string[] {
  const issues: string[] = [];
  const seenIds = new Set<string>();
  const seenNums = new Set<number>();

  for (const e of entries) {
    if (seenIds.has(e.id)) issues.push(`Duplicate figure id: ${e.id}`);
    seenIds.add(e.id);
    if (seenNums.has(e.number)) issues.push(`Duplicate figure number: ${e.number}`);
    seenNums.add(e.number);
    if (!e.caption.trim()) issues.push(`Figure ${e.id} is missing a caption`);
  }
  return issues;
}

export function searchLabLogs(
  logs: readonly LabLogEntry[],
  query: string,
  tag?: LabLogEntry["tag"],
): readonly LabLogEntry[] {
  const q = query.trim().toLowerCase();
  return logs.filter((l) => {
    if (tag && l.tag !== tag) return false;
    if (!q) return true;
    return l.text.toLowerCase().includes(q) || l.dateIso.includes(q);
  });
}
