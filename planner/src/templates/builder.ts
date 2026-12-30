/**
 * Template validator and deterministic `ScheduledBlock[]` instantiator.
 */

import type { ScheduledBlock } from "../core/types.js";
import type { InstantiatedTemplateOptions, StudyTemplate } from "./types.js";

export interface TemplateValidationResult {
  readonly isValid: boolean;
  readonly errors: readonly string[];
  readonly totalWeeklyMinutes: number;
}

/**
 * Validate structural and scheduling soundness of a `StudyTemplate`.
 */
export function validateStudyTemplate(template: StudyTemplate): TemplateValidationResult {
  const errors: string[] = [];
  if (!template.id.trim()) errors.push("Template id must be non-empty");
  if (!template.name.trim()) errors.push("Template name must be non-empty");
  if (template.durationWeeks <= 0) errors.push("durationWeeks must be positive");
  if (template.maxSessionMinutes < 15) errors.push("maxSessionMinutes must be >= 15");
  if (template.minBreakMinutes < 0) errors.push("minBreakMinutes must be >= 0");
  if (template.topics.length === 0) errors.push("Template must include at least one topic");

  const seen = new Set<string>();
  let totalWeeklyMinutes = 0;
  for (const topic of template.topics) {
    if (seen.has(topic.topicId)) {
      errors.push(`Duplicate topicId '${topic.topicId}'`);
    }
    seen.add(topic.topicId);
    if (topic.weeklyMinutes <= 0) {
      errors.push(`Topic '${topic.topicId}' weeklyMinutes must be positive`);
    }
    totalWeeklyMinutes += Math.max(0, topic.weeklyMinutes);
  }

  return {
    isValid: errors.length === 0,
    errors,
    totalWeeklyMinutes,
  };
}

/**
 * Instantiate a `StudyTemplate` into conflict-free `ScheduledBlock[]` across
 * the configured duration, respecting rest days, breaks, and session caps.
 */
export function instantiateStudyTemplate(
  template: StudyTemplate,
  options?: InstantiatedTemplateOptions,
): ScheduledBlock[] {
  const startDay = options?.startDayIndex ?? 0;
  const scale = Math.max(0.25, Math.min(2.5, options?.scaleFactor ?? 1));
  const dailyStart = options?.overrideStartMinute ?? template.dailyStartMinute;
  const activeDaysPerWeek = template.restDayOfWeek >= 0 && template.restDayOfWeek <= 6 ? 6 : 7;

  const blocks: ScheduledBlock[] = [];
  let seq = 1;

  for (let week = 0; week < template.durationWeeks; week += 1) {
    const dayCursors = new Map<number, number>();
    const activeDayIndices: number[] = [];
    for (let dow = 0; dow < 7; dow += 1) {
      if (dow === template.restDayOfWeek) continue;
      activeDayIndices.push(startDay + week * 7 + dow);
    }

    let topicIdx = 0;
    for (const topic of template.topics) {
      const targetWeekMinutes = Math.max(15, Math.round(topic.weeklyMinutes * scale));
      const sessions = Math.max(1, Math.ceil(targetWeekMinutes / template.maxSessionMinutes));
      let remaining = targetWeekMinutes;

      for (let s = 0; s < sessions; s += 1) {
        const dur = Math.min(remaining, Math.max(15, Math.ceil(remaining / (sessions - s))));
        remaining -= dur;

        const slotDay = activeDayIndices[(topicIdx + s) % activeDaysPerWeek]!;
        const cursor = dayCursors.get(slotDay) ?? dailyStart;
        const startMinute = cursor;
        const endMinute = startMinute + dur;
        if (endMinute > 24 * 60) continue;

        blocks.push({
          blockId: `${template.id}_w${week + 1}_${seq}`,
          topicId: topic.topicId,
          dayIndex: slotDay,
          startMinute,
          endMinute,
          deadlineDay: startDay + template.durationWeeks * 7 - 1,
          label: topic.label,
          difficulty: topic.difficulty,
          kind: topic.kind,
          completed: false,
        });

        dayCursors.set(slotDay, endMinute + template.minBreakMinutes);
        seq += 1;
      }
      topicIdx += 1;
    }
  }

  return blocks.sort(
    (a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute || a.blockId.localeCompare(b.blockId),
  );
}
