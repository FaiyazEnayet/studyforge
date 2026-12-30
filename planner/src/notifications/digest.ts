/**
 * Notification deduplication and digest batcher grouping alerts by course
 * or severity into compact summary payloads.
 */

export interface PlannerNotification {
  readonly id: string;
  readonly dedupeKey: string;
  readonly course: string;
  readonly severity: "info" | "warning" | "critical";
  readonly title: string;
  readonly createdAtMs: number;
}

export interface NotificationDigestGroup {
  readonly course: string;
  readonly highestSeverity: PlannerNotification["severity"];
  readonly count: number;
  readonly titles: readonly string[];
}

const SEVERITY_RANK: Readonly<Record<PlannerNotification["severity"], number>> = {
  info: 1,
  warning: 2,
  critical: 3,
};

/**
 * Collapse duplicate notifications sharing the same `dedupeKey` within
 * `windowMs`, keeping the newest copy.
 */
export function deduplicateNotifications(
  items: readonly PlannerNotification[],
  windowMs = 300_000,
): readonly PlannerNotification[] {
  const ordered = [...items].sort((a, b) => b.createdAtMs - a.createdAtMs);
  const kept: PlannerNotification[] = [];
  const lastSeen = new Map<string, number>();

  for (const item of ordered) {
    const prevTs = lastSeen.get(item.dedupeKey);
    if (prevTs !== undefined && prevTs - item.createdAtMs <= windowMs) {
      continue;
    }
    lastSeen.set(item.dedupeKey, item.createdAtMs);
    kept.push(item);
  }
  return kept.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

/**
 * Group notifications by course for digest emails or summary banners.
 */
export function buildNotificationDigest(
  items: readonly PlannerNotification[],
): readonly NotificationDigestGroup[] {
  const byCourse = new Map<string, PlannerNotification[]>();
  for (const item of items) {
    const arr = byCourse.get(item.course) ?? [];
    arr.push(item);
    byCourse.set(item.course, arr);
  }

  return [...byCourse.entries()]
    .map(([course, list]) => {
      let highestSeverity: PlannerNotification["severity"] = "info";
      for (const n of list) {
        if (SEVERITY_RANK[n.severity] > SEVERITY_RANK[highestSeverity]) {
          highestSeverity = n.severity;
        }
      }
      return {
        course,
        highestSeverity,
        count: list.length,
        titles: list.map((n) => n.title),
      };
    })
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.highestSeverity] - SEVERITY_RANK[a.highestSeverity] ||
        a.course.localeCompare(b.course),
    );
}
