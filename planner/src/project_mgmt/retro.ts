/**
 * Sprint retrospective aggregator tallying went-well, improve, and action items
 * with duplicate theme grouping and vote ranking.
 */

export interface RetroItem {
  readonly id: string;
  readonly category: "went_well" | "to_improve" | "action";
  readonly theme: string;
  readonly text: string;
  readonly votes: number;
}

export function aggregateRetrospective(
  items: readonly RetroItem[],
): {
  readonly topActions: readonly RetroItem[];
  readonly themeCounts: ReadonlyMap<string, number>;
  readonly totalVotes: number;
} {
  const themeCounts = new Map<string, number>();
  let totalVotes = 0;
  for (const item of items) {
    totalVotes += Math.max(0, item.votes);
    const k = item.theme.toLowerCase();
    themeCounts.set(k, (themeCounts.get(k) ?? 0) + 1);
  }
  const topActions = items
    .filter((i) => i.category === "action")
    .sort((a, b) => b.votes - a.votes || a.id.localeCompare(b.id));

  return { topActions, themeCounts, totalVotes };
}
