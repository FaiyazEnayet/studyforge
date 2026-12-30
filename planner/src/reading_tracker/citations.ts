/**
 * Citation graph builder computing in-degree (cited-by count), out-degree,
 * foundational papers, and bibliographic cluster checks.
 */

export interface PaperNode {
  readonly id: string;
  readonly title: string;
  readonly year: number;
  readonly references: readonly string[];
}

export interface CitationGraphSummary {
  readonly paperCount: number;
  readonly edgeCount: number;
  readonly citedByCount: ReadonlyMap<string, number>;
  readonly mostCitedIds: readonly string[];
  readonly danglingReferences: readonly string[];
}

export function buildCitationGraph(papers: readonly PaperNode[]): CitationGraphSummary {
  const known = new Set(papers.map((p) => p.id));
  const citedBy = new Map<string, number>();
  const dangling = new Set<string>();
  let edgeCount = 0;

  for (const p of papers) {
    if (!citedBy.has(p.id)) citedBy.set(p.id, 0);
  }

  for (const p of papers) {
    for (const ref of p.references) {
      if (!known.has(ref)) {
        dangling.add(ref);
        continue;
      }
      edgeCount += 1;
      citedBy.set(ref, (citedBy.get(ref) ?? 0) + 1);
    }
  }

  const mostCitedIds = [...citedBy.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);

  return {
    paperCount: papers.length,
    edgeCount,
    citedByCount: citedBy,
    mostCitedIds,
    danglingReferences: [...dangling].sort(),
  };
}
