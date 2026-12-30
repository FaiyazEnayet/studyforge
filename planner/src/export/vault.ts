/**
 * Obsidian and Notion-compatible Markdown vault generator producing YAML
 * frontmatter notes, `[[wikilinks]]`, topic Maps of Content (MOCs), and daily
 * study logs.
 */

import { formatMinutesAsClock } from "../core/clock.js";
import type { ScheduledBlock } from "../core/types.js";

export interface VaultFile {
  readonly path: string;
  readonly content: string;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "topic";
}

/**
 * Generate an in-memory map of Markdown files ready to write to an Obsidian
 * vault or import into Notion.
 */
export function generateStudyVault(
  blocks: readonly ScheduledBlock[],
  vaultTitle = "StudyForge Vault",
): VaultFile[] {
  const files: VaultFile[] = [];
  const byTopic = new Map<string, ScheduledBlock[]>();
  const byDay = new Map<number, ScheduledBlock[]>();

  for (const b of blocks) {
    if (b.kind === "break") continue;
    const tList = byTopic.get(b.topicId) ?? [];
    tList.push(b);
    byTopic.set(b.topicId, tList);

    const dList = byDay.get(b.dayIndex) ?? [];
    dList.push(b);
    byDay.set(b.dayIndex, dList);
  }

  const topicLinks = [...byTopic.keys()].sort().map((id) => `- [[topics/${slugify(id)}|${id}]]`);
  const dayLinks = [...byDay.keys()].sort((a, b) => a - b).map((d) => `- [[days/day-${d}|Day ${d}]]`);

  files.push({
    path: "INDEX.md",
    content: [
      `---`,
      `title: "${vaultTitle}"`,
      `type: moc`,
      `topics: ${byTopic.size}`,
      `days: ${byDay.size}`,
      `---`,
      ``,
      `# ${vaultTitle}`,
      ``,
      `## Topics`,
      ...topicLinks,
      ``,
      `## Daily Schedule Notes`,
      ...dayLinks,
    ].join("\n"),
  });

  for (const [topicId, list] of [...byTopic.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const totalMin = list.reduce((sum, b) => sum + Math.max(0, b.endMinute - b.startMinute), 0);
    const doneCount = list.filter((b) => b.completed).length;
    const lines = [
      `---`,
      `topic: "${topicId}"`,
      `type: topic`,
      `planned_minutes: ${totalMin}`,
      `sessions: ${list.length}`,
      `completed_sessions: ${doneCount}`,
      `tags: [studyforge, topic]`,
      `---`,
      ``,
      `# ${topicId}`,
      ``,
      `Back to [[INDEX]].`,
      ``,
      `## Scheduled Sessions`,
      ...list
        .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute)
        .map((b) => {
          const check = b.completed ? "x" : " ";
          return `- [${check}] [[days/day-${b.dayIndex}|Day ${b.dayIndex}]] ${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)} (${b.kind ?? "study"})`;
        }),
    ];
    files.push({ path: `topics/${slugify(topicId)}.md`, content: lines.join("\n") });
  }

  for (const [day, list] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
    const totalMin = list.reduce((sum, b) => sum + Math.max(0, b.endMinute - b.startMinute), 0);
    const lines = [
      `---`,
      `day: ${day}`,
      `type: daily`,
      `planned_minutes: ${totalMin}`,
      `tags: [studyforge, daily]`,
      `---`,
      ``,
      `# Day ${day}`,
      ``,
      `Back to [[INDEX]].`,
      ``,
      `## Blocks`,
      ...list
        .sort((a, b) => a.startMinute - b.startMinute)
        .map((b) => {
          const check = b.completed ? "x" : " ";
          return `- [${check}] ${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)} [[topics/${slugify(b.topicId)}|${b.label ?? b.topicId}]]`;
        }),
    ];
    files.push({ path: `days/day-${day}.md`, content: lines.join("\n") });
  }

  return files;
}
