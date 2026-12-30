/**
 * Marginal-recall-gain greedy study schedule allocator.
 *
 * Allocates fixed-length sessions across non-rest days while honoring daily
 * budgets, busy windows, exam deadlines, spacing incentives, and prerequisite
 * ordering.
 */

import { roundTo } from "../core/stats.js";
import type {
  ScheduledBlock,
  ScheduledPlanResult,
  SchedulerOptions,
  StudyScenario,
  TopicSpec,
} from "../core/types.js";
import { validateStudyScenario } from "../core/validation.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { projectPlanReadiness, projectTopicRecall } from "../forgetting/recall.js";
import { findNextFreeSlot } from "./constraints.js";

/**
 * Flatten all topics in a scenario ordered by exam day then weight descending.
 */
export function collectScenarioTopics(scenario: StudyScenario): TopicSpec[] {
  const topics: TopicSpec[] = [];
  for (const exam of scenario.exams) {
    for (const topic of exam.topics) {
      topics.push(topic);
    }
  }
  topics.sort(
    (a, b) =>
      a.deadlineDay - b.deadlineDay ||
      b.weight - a.weight ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return topics;
}

/**
 * Compute scalar objective balancing weighted exam recall against load CV.
 */
export function computePlanObjective(
  scenario: StudyScenario,
  blocks: readonly ScheduledBlock[],
  options?: SchedulerOptions,
): number {
  const model = options?.curveModel ?? "exponential";
  const loadWeight = options?.loadBalanceWeight ?? 0.08;
  const readiness = projectPlanReadiness(scenario.exams, blocks, model);
  const diag = diagnoseSchedule(blocks, {
    maxConsecutiveMinutes: options?.maxConsecutiveMinutes ?? 120,
    minBreakMinutes: options?.minBreakMinutes ?? scenario.breakMinutes,
    minDeadlineBufferDays: options?.minDeadlineBufferDays ?? 1,
  });

  const issuePenalty = diag.issues.reduce(
    (acc, issue) => acc + (issue.severity === "error" ? 0.5 : 0.04),
    0,
  );
  return roundTo(readiness.overallWeightedRecall - loadWeight * diag.dailyLoadCv - issuePenalty, 6);
}

/**
 * Run deterministic greedy allocation to construct a clean study schedule.
 */
export function scheduleGreedy(
  scenario: StudyScenario,
  options?: SchedulerOptions,
): ScheduledPlanResult {
  validateStudyScenario(scenario);

  const maxConsecutive = options?.maxConsecutiveMinutes ?? 120;
  const minBreak = options?.minBreakMinutes ?? Math.max(5, scenario.breakMinutes);
  const minBuffer = options?.minDeadlineBufferDays ?? 1;
  const maxPerTopicPerDay = options?.maxSessionsPerTopicPerDay ?? 1;
  const model = options?.curveModel ?? "exponential";
  const respectBusy = options?.respectBusyWindows ?? true;
  const respectPrereqs = options?.respectPrerequisites ?? true;

  const restSet = new Set(scenario.restDays);
  const topics = collectScenarioTopics(scenario);
  const topicById = new Map<string, TopicSpec>();
  for (const t of topics) topicById.set(t.id, t);

  const blocks: ScheduledBlock[] = [];
  const blocksByTopic = new Map<string, ScheduledBlock[]>();
  const countByDayTopic = new Map<string, number>();
  const minutesByDay = new Map<number, number>();
  const firstDayByTopic = new Map<string, number>();

  let seq = 1;
  const sessionLen = scenario.sessionMinutes;
  const maxSessionsPerDay = Math.max(1, Math.floor(scenario.dailyBudgetMinutes / sessionLen));

  const activeDays: number[] = [];
  for (let d = 0; d < scenario.horizonDays; d += 1) {
    if (!restSet.has(d)) activeDays.push(d);
  }

  // First pass: fill day by day picking highest marginal recall gain per minute.
  let totalSlots = 0;
  for (const day of activeDays) {
    const busyForDay = respectBusy ? (scenario.busyWindows ?? []) : [];
    for (let slotIdx = 0; slotIdx < maxSessionsPerDay; slotIdx += 1) {
      const used = minutesByDay.get(day) ?? 0;
      if (used + sessionLen > scenario.dailyBudgetMinutes) break;

      const slot = findNextFreeSlot(
        day,
        sessionLen,
        scenario.dayStartMinute,
        scenario.dayEndMinute,
        blocks,
        busyForDay,
        minBreak,
      );
      if (!slot) break;

      let bestTopic: TopicSpec | null = null;
      let bestScore = -1;

      for (const topic of topics) {
        // Leave at least minBuffer days when possible; hard stop at deadlineDay - 1 for exams.
        if (day > topic.deadlineDay - Math.max(1, minBuffer)) {
          continue;
        }
        const dayKey = `${day}:${topic.id}`;
        const sameDayCount = countByDayTopic.get(dayKey) ?? 0;
        if (sameDayCount >= maxPerTopicPerDay) continue;

        if (respectPrereqs && topic.prerequisites && topic.prerequisites.length > 0) {
          const unmet = topic.prerequisites.some((pid) => {
            const pd = firstDayByTopic.get(pid);
            return pd === undefined || pd > day;
          });
          if (unmet && day < topic.deadlineDay - 2) continue;
        }

        const existing = blocksByTopic.get(topic.id) ?? [];
        const beforeRecall = projectTopicRecall(topic, existing, model).recallProbability;
        const candidateBlock: ScheduledBlock = {
          blockId: `tmp`,
          topicId: topic.id,
          dayIndex: day,
          startMinute: slot.startMinute,
          endMinute: slot.endMinute,
          deadlineDay: topic.deadlineDay,
          difficulty: topic.difficulty,
        };
        const afterRecall = projectTopicRecall(topic, [...existing, candidateBlock], model).recallProbability;
        const gain = Math.max(0.0001, afterRecall - beforeRecall);

        // Mild coverage bonus for unseen topics and spacing bonus away from last review.
        const unseenBoost = existing.length === 0 ? 1.45 : 1.0;
        const lastDay = existing.length > 0 ? existing[existing.length - 1]!.dayIndex : -99;
        const gapDays = existing.length > 0 ? Math.max(0, day - lastDay) : 5;
        const spacingFactor = existing.length === 0 ? 1.0 : Math.min(1.5, 0.75 + 0.18 * gapDays);
        const urgency = 1 + 0.35 / Math.max(1, topic.deadlineDay - day);

        const score = gain * topic.weight * unseenBoost * spacingFactor * urgency;
        if (score > bestScore) {
          bestScore = score;
          bestTopic = topic;
        }
      }

      if (!bestTopic) break;

      const block: ScheduledBlock = {
        blockId: `sf-${String(seq).padStart(4, "0")}`,
        topicId: bestTopic.id,
        examId: bestTopic.examId,
        label: bestTopic.name,
        dayIndex: day,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        deadlineDay: bestTopic.deadlineDay,
        difficulty: bestTopic.difficulty,
        kind: (blocksByTopic.get(bestTopic.id)?.length ?? 0) === 0 ? "study" : "review",
        energyTag: bestTopic.energyTag ?? (bestTopic.difficulty >= 3.5 ? "high" : "medium"),
      };
      seq += 1;
      totalSlots += 1;
      blocks.push(block);

      const list = blocksByTopic.get(bestTopic.id);
      if (list) list.push(block);
      else blocksByTopic.set(bestTopic.id, [block]);

      const dayKey = `${day}:${bestTopic.id}`;
      countByDayTopic.set(dayKey, (countByDayTopic.get(dayKey) ?? 0) + 1);
      minutesByDay.set(day, used + sessionLen);
      if (!firstDayByTopic.has(bestTopic.id)) {
        firstDayByTopic.set(bestTopic.id, day);
      }
    }
  }

  const diagnostics = diagnoseSchedule(blocks, {
    maxConsecutiveMinutes: maxConsecutive,
    minBreakMinutes: minBreak,
    minDeadlineBufferDays: minBuffer,
  });
  const readiness = projectPlanReadiness(scenario.exams, blocks, model);
  const objectiveScore = computePlanObjective(scenario, blocks, options);

  return {
    blocks,
    diagnostics,
    readiness,
    objectiveScore,
    solverName: "greedy_marginal_recall",
    iterations: totalSlots,
    feasible: diagnostics.issues.every((i) => i.severity !== "error"),
    notes: [
      `Allocated ${blocks.length} sessions (${diagnostics.totalMinutes}m) across ${diagnostics.activeDays} active days.`,
      `Mean exam recall: ${(readiness.meanExamRecall * 100).toFixed(1)}%.`,
    ],
  };
}
