/**
 * Deterministic local-search optimizer improving greedy schedules.
 *
 * Applies topic-swap and topic-reassignment moves across candidate sessions
 * while maintaining zero overlaps, budget caps, and rest-day adherence.
 */

import { SeededRng } from "../core/prng.js";
import type {
  ScheduledBlock,
  ScheduledPlanResult,
  SchedulerOptions,
  StudyScenario,
} from "../core/types.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { projectPlanReadiness } from "../forgetting/recall.js";
import { collectScenarioTopics, computePlanObjective, scheduleGreedy } from "./greedy.js";

/**
 * Run deterministic hill-climbing local search starting from an initial schedule.
 */
export function optimizeLocalSearch(
  scenario: StudyScenario,
  initialBlocks?: readonly ScheduledBlock[],
  options?: SchedulerOptions,
): ScheduledPlanResult {
  const base = initialBlocks ?? scheduleGreedy(scenario, options).blocks;
  const maxIter = Math.max(0, options?.localSearchIterations ?? 120);
  const rng = new SeededRng(options?.seed ?? 42);
  const model = options?.curveModel ?? "exponential";
  const maxConsecutive = options?.maxConsecutiveMinutes ?? 120;
  const minBreak = options?.minBreakMinutes ?? Math.max(5, scenario.breakMinutes);
  const minBuffer = options?.minDeadlineBufferDays ?? 1;

  const topics = collectScenarioTopics(scenario);
  let current: ScheduledBlock[] = base.map((b) => ({ ...b }));
  let currentObj = computePlanObjective(scenario, current, options);
  let acceptedMoves = 0;

  if (current.length >= 2 && topics.length >= 2) {
    for (let iter = 0; iter < maxIter; iter += 1) {
      const moveType = rng.chance(0.55) ? "swap" : "reassign";

      if (moveType === "swap") {
        const i = rng.nextInt(0, current.length - 1);
        const j = rng.nextInt(0, current.length - 1);
        if (i === j) continue;
        const a = current[i]!;
        const b = current[j]!;
        if (a.locked || b.locked || a.topicId === b.topicId) continue;
        // Respect both deadlines strictly.
        if (a.deadlineDay !== undefined && a.deadlineDay !== null && b.dayIndex > a.deadlineDay - minBuffer) continue;
        if (b.deadlineDay !== undefined && b.deadlineDay !== null && a.dayIndex > b.deadlineDay - minBuffer) continue;

        const candidate = [...current];
        candidate[i] = {
          ...a,
          topicId: b.topicId,
          examId: b.examId,
          label: b.label,
          deadlineDay: b.deadlineDay,
          difficulty: b.difficulty,
          energyTag: b.energyTag,
        };
        candidate[j] = {
          ...b,
          topicId: a.topicId,
          examId: a.examId,
          label: a.label,
          deadlineDay: a.deadlineDay,
          difficulty: a.difficulty,
          energyTag: a.energyTag,
        };

        const candObj = computePlanObjective(scenario, candidate, options);
        if (candObj > currentObj + 1e-6) {
          current = candidate;
          currentObj = candObj;
          acceptedMoves += 1;
        }
      } else {
        const idx = rng.nextInt(0, current.length - 1);
        const blk = current[idx]!;
        if (blk.locked) continue;

        const eligible = topics.filter(
          (t) => t.id !== blk.topicId && blk.dayIndex <= t.deadlineDay - minBuffer,
        );
        if (eligible.length === 0) continue;
        const target = rng.pick(eligible);

        const candidate = [...current];
        candidate[idx] = {
          ...blk,
          topicId: target.id,
          examId: target.examId,
          label: target.name,
          deadlineDay: target.deadlineDay,
          difficulty: target.difficulty,
          energyTag: target.energyTag,
        };

        const candObj = computePlanObjective(scenario, candidate, options);
        if (candObj > currentObj + 1e-6) {
          current = candidate;
          currentObj = candObj;
          acceptedMoves += 1;
        }
      }
    }
  }

  const diagnostics = diagnoseSchedule(current, {
    maxConsecutiveMinutes: maxConsecutive,
    minBreakMinutes: minBreak,
    minDeadlineBufferDays: minBuffer,
  });
  const readiness = projectPlanReadiness(scenario.exams, current, model);

  return {
    blocks: current,
    diagnostics,
    readiness,
    objectiveScore: currentObj,
    solverName: "local_search_swap_reassign",
    iterations: maxIter,
    feasible: diagnostics.issues.every((i) => i.severity !== "error"),
    notes: [
      `Accepted ${acceptedMoves} improving move(s) over ${maxIter} iterations.`,
      `Final objective: ${currentObj.toFixed(4)} (mean recall ${(readiness.meanExamRecall * 100).toFixed(1)}%).`,
    ],
  };
}
