/**
 * Monte Carlo exam-score and readiness simulator for study plans.
 *
 * Models topic recall decay, item difficulty variation, exam-day stress
 * perturbation, and fatigue drag using deterministic seeded sampling.
 */

import { SeededRng } from "../core/prng.js";
import type { ScheduledBlock } from "../core/types.js";

export interface SimTopicSpec {
  readonly topicId: string;
  readonly examWeight: number;
  readonly difficulty: number;
  readonly baseMastery: number;
  readonly targetHours: number;
  readonly decayRatePerDay?: number;
}

export interface MonteCarloConfig {
  readonly examDay: number;
  readonly trials: number;
  readonly seed?: number;
  readonly sleepQuality?: number;
  readonly stressVariance?: number;
  readonly passThreshold?: number;
}

export interface TopicSimulationOutcome {
  readonly topicId: string;
  readonly meanRecall: number;
  readonly stdDevRecall: number;
  readonly p10Recall: number;
  readonly p50Recall: number;
  readonly p90Recall: number;
  readonly riskOfFailure: number;
}

export interface MonteCarloReport {
  readonly trials: number;
  readonly examDay: number;
  readonly meanScore: number;
  readonly stdDevScore: number;
  readonly p10Score: number;
  readonly p25Score: number;
  readonly p50Score: number;
  readonly p75Score: number;
  readonly p90Score: number;
  readonly passProbability: number;
  readonly topicOutcomes: readonly TopicSimulationOutcome[];
  readonly histogram: readonly { readonly binStart: number; readonly binEnd: number; readonly count: number }[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx] ?? 0;
}

function meanAndStd(values: readonly number[]): { readonly mean: number; readonly std: number } {
  if (values.length === 0) return { mean: 0, std: 0 };
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / values.length;
  let sq = 0;
  for (const v of values) {
    const d = v - mean;
    sq += d * d;
  }
  return { mean, std: Math.sqrt(sq / values.length) };
}

function gaussian(rng: SeededRng): number {
  const u1 = Math.max(1e-9, rng.nextFloat());
  const u2 = rng.nextFloat();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Compute per-topic effective recall on `examDay` given scheduled blocks.
 */
export function estimateTopicRecallOnDay(
  topic: SimTopicSpec,
  blocks: readonly ScheduledBlock[],
  examDay: number,
): number {
  const relevant = blocks
    .filter((b) => b.topicId === topic.topicId && b.dayIndex <= examDay && b.kind !== "break")
    .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute);

  const decay = Math.max(0.005, topic.decayRatePerDay ?? 0.06 + topic.difficulty * 0.04);
  const targetMinutes = Math.max(30, topic.targetHours * 60);

  let mastery = clamp01(topic.baseMastery);
  let lastDay = 0;
  const distinctDays = new Set<number>();

  for (const block of relevant) {
    const elapsed = Math.max(0, block.dayIndex - lastDay);
    if (elapsed > 0) {
      mastery *= Math.exp(-decay * elapsed);
    }
    const duration = Math.max(0, block.endMinute - block.startMinute);
    const kindBonus = block.kind === "mock_exam" ? 1.25 : block.kind === "practice" ? 1.15 : 1.0;
    const spacingBonus = distinctDays.has(block.dayIndex) ? 0.85 : 1.1;
    const gain = (duration / targetMinutes) * kindBonus * spacingBonus * (1 - mastery * 0.72);
    mastery = clamp01(mastery + gain);
    distinctDays.add(block.dayIndex);
    lastDay = block.dayIndex;
  }

  const finalGap = Math.max(0, examDay - lastDay);
  const spacingShield = 1 / (1 + 0.12 * Math.max(0, distinctDays.size - 1));
  return clamp01(mastery * Math.exp(-decay * finalGap * spacingShield));
}

/**
 * Run a deterministic Monte Carlo simulation estimating exam score distribution.
 */
export function runMonteCarloExamSim(
  topics: readonly SimTopicSpec[],
  blocks: readonly ScheduledBlock[],
  config: MonteCarloConfig,
): MonteCarloReport {
  const trials = Math.max(10, Math.floor(config.trials));
  const rng = new SeededRng(config.seed ?? 42069);
  const sleepFactor = clamp01(config.sleepQuality ?? 0.85);
  const stressVar = Math.max(0.01, config.stressVariance ?? 0.08);
  const passThreshold = clamp01(config.passThreshold ?? 0.7);

  let weightTotal = 0;
  for (const t of topics) weightTotal += Math.max(0, t.examWeight);
  const normWeight = weightTotal > 0 ? weightTotal : 1;

  const baseRecalls = topics.map((t) => estimateTopicRecallOnDay(t, blocks, config.examDay));
  const perTopicSamples: number[][] = topics.map(() => []);
  const overallScores: number[] = [];
  let passCount = 0;

  for (let trial = 0; trial < trials; trial += 1) {
    const dayNoise = gaussian(rng) * stressVar * 0.65;
    const fatigueFactor = 0.85 + 0.15 * sleepFactor;
    let weightedSum = 0;

    for (let i = 0; i < topics.length; i += 1) {
      const topic = topics[i]!;
      const base = baseRecalls[i] ?? 0;
      const itemNoise = gaussian(rng) * (stressVar + topic.difficulty * 0.05);
      const sample = clamp01((base + dayNoise + itemNoise) * fatigueFactor);
      perTopicSamples[i]!.push(sample);
      weightedSum += sample * Math.max(0, topic.examWeight);
    }

    const score = clamp01(weightedSum / normWeight);
    overallScores.push(score);
    if (score >= passThreshold) passCount += 1;
  }

  const sortedOverall = [...overallScores].sort((a, b) => a - b);
  const overallStats = meanAndStd(overallScores);

  const topicOutcomes: TopicSimulationOutcome[] = topics.map((topic, idx) => {
    const samples = perTopicSamples[idx]!;
    const sorted = [...samples].sort((a, b) => a - b);
    const stats = meanAndStd(samples);
    const failures = samples.filter((s) => s < passThreshold).length;
    return {
      topicId: topic.topicId,
      meanRecall: round4(stats.mean),
      stdDevRecall: round4(stats.std),
      p10Recall: round4(percentile(sorted, 0.1)),
      p50Recall: round4(percentile(sorted, 0.5)),
      p90Recall: round4(percentile(sorted, 0.9)),
      riskOfFailure: round4(failures / trials),
    };
  });

  const bins = 10;
  const counts = new Array<number>(bins).fill(0);
  for (const s of overallScores) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor(s * bins)));
    counts[b] = (counts[b] ?? 0) + 1;
  }
  const histogram = counts.map((count, i) => ({
    binStart: round4(i / bins),
    binEnd: round4((i + 1) / bins),
    count,
  }));

  return {
    trials,
    examDay: config.examDay,
    meanScore: round4(overallStats.mean),
    stdDevScore: round4(overallStats.std),
    p10Score: round4(percentile(sortedOverall, 0.1)),
    p25Score: round4(percentile(sortedOverall, 0.25)),
    p50Score: round4(percentile(sortedOverall, 0.5)),
    p75Score: round4(percentile(sortedOverall, 0.75)),
    p90Score: round4(percentile(sortedOverall, 0.9)),
    passProbability: round4(passCount / trials),
    topicOutcomes,
    histogram,
  };
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}
