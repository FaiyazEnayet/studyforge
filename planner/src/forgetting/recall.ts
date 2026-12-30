/**
 * Exam-day recall projection and readiness attribution.
 */

import { mean, roundTo } from "../core/stats.js";
import type {
  CurveModelId,
  ExamReadinessProjection,
  ExamSpec,
  PlanReadinessReport,
  ScheduledBlock,
  TopicRecallProjection,
  TopicSpec,
} from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { defaultCurveParams, evaluateRetention } from "./curves.js";
import { simulateTopicStability } from "./stability.js";

function classifyRecallRisk(recall: number): TopicRecallProjection["riskTier"] {
  if (recall >= 0.8) return "strong";
  if (recall >= 0.62) return "moderate";
  if (recall >= 0.45) return "at_risk";
  return "critical";
}

/**
 * Project recall probability for a single topic on its exam day.
 */
export function projectTopicRecall(
  topic: TopicSpec,
  topicBlocks: readonly ScheduledBlock[],
  model: CurveModelId = "exponential",
): TopicRecallProjection {
  const validBlocks = topicBlocks
    .filter((b) => b.dayIndex <= topic.deadlineDay)
    .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute);

  const reviewDays = validBlocks.map((b) => b.dayIndex);
  const durations = validBlocks.map((b) => blockDurationMinutes(b));
  const totalMinutes = durations.reduce((a, b) => a + b, 0);

  if (validBlocks.length === 0) {
    return {
      topicId: topic.id,
      topicName: topic.name,
      examId: topic.examId,
      examName: topic.examName,
      deadlineDay: topic.deadlineDay,
      weight: topic.weight,
      reviewCount: 0,
      totalMinutes: 0,
      stabilityDays: 0,
      recallProbability: 0,
      riskTier: "critical",
    };
  }

  const { finalStability } = simulateTopicStability(
    reviewDays,
    durations,
    topic.difficulty,
    topic.initialStabilityDays,
  );

  const lastDay = reviewDays[reviewDays.length - 1] ?? 0;
  const elapsedToExam = Math.max(0, topic.deadlineDay - lastDay);
  const baseParams = defaultCurveParams(model, topic.difficulty);
  const recall = evaluateRetention(elapsedToExam, {
    ...baseParams,
    stabilityDays: finalStability,
  });

  return {
    topicId: topic.id,
    topicName: topic.name,
    examId: topic.examId,
    examName: topic.examName,
    deadlineDay: topic.deadlineDay,
    weight: topic.weight,
    reviewCount: validBlocks.length,
    totalMinutes,
    stabilityDays: roundTo(finalStability, 3),
    recallProbability: roundTo(recall, 4),
    riskTier: classifyRecallRisk(recall),
  };
}

/**
 * Project readiness across all exams and topics in a study plan.
 */
export function projectPlanReadiness(
  exams: readonly ExamSpec[],
  blocks: readonly ScheduledBlock[],
  model: CurveModelId = "exponential",
): PlanReadinessReport {
  const byTopic = new Map<string, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byTopic.get(blk.topicId);
    if (arr) arr.push(blk);
    else byTopic.set(blk.topicId, [blk]);
  }

  const examProjections: ExamReadinessProjection[] = [];
  const allTopics: TopicRecallProjection[] = [];

  let weightedRecallTotal = 0;
  let totalWeight = 0;

  for (const exam of exams) {
    const topicProjections: TopicRecallProjection[] = [];
    let examWeightedSum = 0;
    let examWeightSum = 0;
    let examMinutes = 0;
    let minRecall = 1;
    let weakestTopicId: string | null = null;

    for (const topic of exam.topics) {
      const proj = projectTopicRecall(topic, byTopic.get(topic.id) ?? [], model);
      topicProjections.push(proj);
      allTopics.push(proj);

      examWeightedSum += proj.weight * proj.recallProbability;
      examWeightSum += proj.weight;
      examMinutes += proj.totalMinutes;

      if (proj.recallProbability < minRecall || weakestTopicId === null) {
        minRecall = proj.recallProbability;
        weakestTopicId = proj.topicId;
      }
    }

    const examWeightedRecall = examWeightSum > 0 ? examWeightedSum / examWeightSum : 0;
    const examImportance = exam.weight ?? 1;
    weightedRecallTotal += examWeightedRecall * examImportance;
    totalWeight += examImportance;

    examProjections.push({
      examId: exam.id,
      examName: exam.name,
      examDay: exam.day,
      weightedRecall: roundTo(examWeightedRecall, 4),
      minTopicRecall: roundTo(minRecall, 4),
      totalStudyMinutes: examMinutes,
      topicCount: exam.topics.length,
      weakestTopicId,
      topics: topicProjections,
    });
  }

  const weakestTopics = [...allTopics]
    .sort((a, b) => a.recallProbability - b.recallProbability)
    .slice(0, 5);

  return {
    overallWeightedRecall: roundTo(totalWeight > 0 ? weightedRecallTotal / totalWeight : 0, 4),
    meanExamRecall: roundTo(mean(examProjections.map((e) => e.weightedRecall)), 4),
    exams: examProjections,
    weakestTopics,
  };
}
