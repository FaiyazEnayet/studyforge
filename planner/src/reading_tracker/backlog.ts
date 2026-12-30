/**
 * Reading-list backlog prioritizer scoring unread books/papers by deadline
 * urgency, relevance, and page-cost efficiency.
 */

export interface ReadingBacklogItem {
  readonly id: string;
  readonly title: string;
  readonly estimatedMinutes: number;
  readonly relevance: number; // 1..5
  readonly dueDay?: number | null;
  readonly status: "unread" | "reading" | "finished";
}

export function rankReadingBacklog(
  items: readonly ReadingBacklogItem[],
  currentDay: number,
): readonly { readonly id: string; readonly title: string; readonly priorityScore: number }[] {
  return items
    .filter((i) => i.status !== "finished")
    .map((i) => {
      const urgency =
        i.dueDay !== undefined && i.dueDay !== null
          ? Math.max(0, 10 - Math.max(0, i.dueDay - currentDay))
          : 2;
      const continueBonus = i.status === "reading" ? 3 : 0;
      const efficiency = 60 / Math.max(20, i.estimatedMinutes);
      const score = i.relevance * 2.2 + urgency * 1.4 + continueBonus + efficiency;
      return {
        id: i.id,
        title: i.title,
        priorityScore: Math.round(score * 100) / 100,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore || a.id.localeCompare(b.id));
}
