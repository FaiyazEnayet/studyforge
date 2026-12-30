/**
 * Study effort estimator with difficulty scaling, context-switching cost,
 * and review vs. new-material ratios.
 */

import { roundTo } from "../core/stats.js";
import type { ExamSpec, StudyScenario, TopicSpec } from "../core/types.js";
import { packFocusSessions } from "./pomodoro.js";

export interface TopicEffortEstimate {
  readonly topicId: string;
  readonly topicName: string;
  readonly baseStudyMinutes: number;
  readonly reviewMinutes: number;
  readonly practiceMinutes: number;
  readonly totalStudyMinutes: number;
  readonly recommendedSessions: number;
  readonly wallMinutesWithBreaks: number;
}

export interface ScenarioEffortSummary {
  readonly totalStudyMinutes: number;
  readonly totalWallMinutes: number;
  readonly availableStudyMinutes: number;
  readonly capacityUtilization: number;
  readonly contextSwitchOverheadMinutes: number;
  readonly feasibleWithinBudget: boolean;
  readonly surplusOrDeficitMinutes: number;
  readonly protocolId: string;
  readonly topics: readonly TopicEffortEstimate[];
}

/**
 * Estimate effort breakdown for a single topic.
 */
export function estimateTopicEffort(
  topic: TopicSpec,
  sessionMinutes = 25,
  protocolId = "pomodoro",
): TopicEffortEstimate {
  const base =
    topic.estimatedMinutes ??
    Math.round((35 + topic.difficulty * 22) * (0.7 + topic.weight * 2.1));
  const review = Math.round(base * (0.28 + 0.06 * topic.difficulty));
  const practice = Math.round(base * (0.25 + 0.08 * topic.difficulty));
  const total = base + review + practice;
  const recommendedSessions = Math.max(1, Math.ceil(total / Math.max(10, sessionMinutes)));
  const packed = packFocusSessions(0, 540, total, protocolId);

  return {
    topicId: topic.id,
    topicName: topic.name,
    baseStudyMinutes: base,
    reviewMinutes: review,
    practiceMinutes: practice,
    totalStudyMinutes: total,
    recommendedSessions,
    wallMinutesWithBreaks: packed.totalWorkMinutes + packed.totalBreakMinutes,
  };
}

/**
 * Estimate total effort across a full exam list.
 */
export function estimateExamEffort(
  exam: ExamSpec,
  sessionMinutes = 25,
  protocolId = "pomodoro",
): {
  readonly examId: string;
  readonly examName: string;
  readonly totalStudyMinutes: number;
  readonly totalWallMinutes: number;
  readonly topics: readonly TopicEffortEstimate[];
} {
  const topics = exam.topics.map((t) => estimateTopicEffort(t, sessionMinutes, protocolId));
  return {
    examId: exam.id,
    examName: exam.name,
    totalStudyMinutes: topics.reduce((a, b) => a + b.totalStudyMinutes, 0),
    totalWallMinutes: topics.reduce((a, b) => a + b.wallMinutesWithBreaks, 0),
    topics,
  };
}

/**
 * Estimate total effort vs available scenario capacity.
 */
export function estimateScenarioEffort(
  scenario: StudyScenario,
  protocolId = "pomodoro",
  switchesPerDay = 2,
): ScenarioEffortSummary {
  const topics: TopicEffortEstimate[] = [];
  for (const exam of scenario.exams) {
    for (const topic of exam.topics) {
      topics.push(estimateTopicEffort(topic, scenario.sessionMinutes, protocolId));
    }
  }

  const restSet = new Set(scenario.restDays);
  let activeDays = 0;
  for (let d = 0; d < scenario.horizonDays; d += 1) {
    if (!restSet.has(d)) activeDays += 1;
  }

  const rawStudy = topics.reduce((a, b) => a + b.totalStudyMinutes, 0);
  const rawWall = topics.reduce((a, b) => a + b.wallMinutesWithBreaks, 0);
  const switchOverhead = Math.max(0, activeDays * switchesPerDay * 4);
  const totalStudyMinutes = rawStudy + switchOverhead;
  const available = activeDays * scenario.dailyBudgetMinutes;
  const util = available > 0 ? totalStudyMinutes / available : 0;

  return {
    totalStudyMinutes,
    totalWallMinutes: rawWall + switchOverhead,
    availableStudyMinutes: available,
    capacityUtilization: roundTo(util, 3),
    contextSwitchOverheadMinutes: switchOverhead,
    feasibleWithinBudget: totalStudyMinutes <= available,
    surplusOrDeficitMinutes: available - totalStudyMinutes,
    protocolId,
    topics,
  };
}
