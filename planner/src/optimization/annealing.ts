/**
 * Deterministic simulated annealing and tabu search metaheuristics for
 * refining study schedules (balancing daily load, eliminating overlaps, and
 * respecting deadlines).
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { SeededRng } from "../core/prng.js";
import type { ScheduledBlock } from "../core/types.js";

export interface MetaheuristicOptions {
  readonly iterations?: number;
  readonly seed?: number;
  readonly maxDayIndex?: number;
  readonly dayStartMinute?: number;
  readonly dayEndMinute?: number;
  readonly minBreakMinutes?: number;
  readonly slotStepMinutes?: number;
  readonly initialTemperature?: number;
  readonly coolingRate?: number;
  readonly tabuTenure?: number;
}

export interface OptimizationRunResult {
  readonly blocks: readonly ScheduledBlock[];
  readonly initialCost: number;
  readonly finalCost: number;
  readonly improvement: number;
  readonly iterationsRun: number;
  readonly acceptedMoves: number;
  readonly costHistory: readonly number[];
}

/**
 * Scalar cost function (lower is better) penalizing overlaps, fatigue runs,
 * missed/tight deadlines, and uneven daily load variance.
 */
export function computeScheduleCost(
  blocks: readonly ScheduledBlock[],
  minBreakMinutes = 10,
): number {
  const report = diagnoseSchedule(blocks, { minBreakMinutes });
  let cost = report.dailyLoadCv * 25;

  for (const issue of report.issues) {
    switch (issue.kind) {
      case "overlap": cost += 200; break;
      case "missed_deadline": cost += 120; break;
      case "fatigue_run": cost += 45; break;
      case "tight_deadline": cost += 25; break;
    }
  }

  return Math.round(cost * 1000) / 1000;
}

function proposeNeighbor(
  current: readonly ScheduledBlock[],
  rng: SeededRng,
  opts: Required<
    Pick<
      MetaheuristicOptions,
      "maxDayIndex" | "dayStartMinute" | "dayEndMinute" | "slotStepMinutes"
    >
  >,
): { readonly next: ScheduledBlock[]; readonly moveKey: string } {
  const unlockedIndices: number[] = [];
  for (let i = 0; i < current.length; i += 1) {
    const b = current[i]!;
    if (!b.locked && !b.completed && b.kind !== "break") unlockedIndices.push(i);
  }
  if (unlockedIndices.length === 0) {
    return { next: [...current], moveKey: "noop" };
  }

  const next = current.map((b) => ({ ...b }));
  const mode = rng.nextFloat();

  if (mode < 0.65 || unlockedIndices.length < 2) {
    const idx = unlockedIndices[rng.nextInt(0, unlockedIndices.length - 1)]!;
    const blk = next[idx]!;
    const dur = Math.max(15, blk.endMinute - blk.startMinute);
    const maxDay = blk.deadlineDay !== null && blk.deadlineDay !== undefined
      ? Math.max(0, Math.min(opts.maxDayIndex, blk.deadlineDay))
      : opts.maxDayIndex;
    const newDay = rng.nextInt(0, maxDay);
    const maxStart = Math.max(opts.dayStartMinute, opts.dayEndMinute - dur);
    const steps = Math.max(
      1,
      Math.floor((maxStart - opts.dayStartMinute) / opts.slotStepMinutes),
    );
    const newStart = opts.dayStartMinute + rng.nextInt(0, steps) * opts.slotStepMinutes;
    next[idx] = { ...blk, dayIndex: newDay, startMinute: newStart, endMinute: newStart + dur };
    return { next, moveKey: `move:${blk.blockId}:${newDay}:${newStart}` };
  }

  const aPos = rng.nextInt(0, unlockedIndices.length - 1);
  let bPos = rng.nextInt(0, unlockedIndices.length - 1);
  if (bPos === aPos) bPos = (aPos + 1) % unlockedIndices.length;
  const idxA = unlockedIndices[aPos]!;
  const idxB = unlockedIndices[bPos]!;
  const a = next[idxA]!;
  const b = next[idxB]!;
  const durA = a.endMinute - a.startMinute;
  const durB = b.endMinute - b.startMinute;

  next[idxA] = { ...a, dayIndex: b.dayIndex, startMinute: b.startMinute, endMinute: b.startMinute + durA };
  next[idxB] = { ...b, dayIndex: a.dayIndex, startMinute: a.startMinute, endMinute: a.startMinute + durB };
  return { next, moveKey: `swap:${a.blockId}:${b.blockId}` };
}

/**
 * Run deterministic simulated annealing over unlocked study blocks.
 */
export function runSimulatedAnnealing(
  blocks: readonly ScheduledBlock[],
  options?: MetaheuristicOptions,
): OptimizationRunResult {
  const iterations = Math.max(10, Math.floor(options?.iterations ?? 250));
  const rng = new SeededRng(options?.seed ?? 2026);
  const minBreakMinutes = options?.minBreakMinutes ?? 10;
  const maxDayIndex =
    options?.maxDayIndex ??
    Math.max(0, ...blocks.map((b) => Math.max(b.dayIndex, b.deadlineDay ?? 0)));
  const dayStartMinute = options?.dayStartMinute ?? 8 * 60;
  const dayEndMinute = options?.dayEndMinute ?? 21 * 60;
  const slotStepMinutes = Math.max(5, options?.slotStepMinutes ?? 15);
  let temperature = Math.max(1, options?.initialTemperature ?? 80);
  const coolingRate = Math.min(0.999, Math.max(0.85, options?.coolingRate ?? 0.97));

  let current = [...blocks];
  let currentCost = computeScheduleCost(current, minBreakMinutes);
  let best = current;
  let bestCost = currentCost;
  const initialCost = currentCost;
  let acceptedMoves = 0;
  const costHistory: number[] = [initialCost];

  for (let i = 0; i < iterations; i += 1) {
    const { next } = proposeNeighbor(current, rng, {
      maxDayIndex,
      dayStartMinute,
      dayEndMinute,
      slotStepMinutes,
    });
    const nextCost = computeScheduleCost(next, minBreakMinutes);
    const delta = nextCost - currentCost;

    if (delta <= 0 || rng.nextFloat() < Math.exp(-delta / Math.max(0.05, temperature))) {
      current = next;
      currentCost = nextCost;
      acceptedMoves += 1;
      if (currentCost < bestCost) {
        best = current;
        bestCost = currentCost;
      }
    }

    temperature *= coolingRate;
    if (i % 10 === 0 || i === iterations - 1) {
      costHistory.push(bestCost);
    }
  }

  return {
    blocks: best,
    initialCost,
    finalCost: bestCost,
    improvement: Math.round((initialCost - bestCost) * 1000) / 1000,
    iterationsRun: iterations,
    acceptedMoves,
    costHistory,
  };
}

/**
 * Run deterministic tabu search keeping a FIFO tenure list of recently tried moves
 * while permitting aspiration overrides that improve the global incumbent.
 */
export function runTabuSearch(
  blocks: readonly ScheduledBlock[],
  options?: MetaheuristicOptions,
): OptimizationRunResult {
  const iterations = Math.max(10, Math.floor(options?.iterations ?? 120));
  const rng = new SeededRng(options?.seed ?? 777);
  const minBreakMinutes = options?.minBreakMinutes ?? 10;
  const maxDayIndex =
    options?.maxDayIndex ??
    Math.max(0, ...blocks.map((b) => Math.max(b.dayIndex, b.deadlineDay ?? 0)));
  const dayStartMinute = options?.dayStartMinute ?? 8 * 60;
  const dayEndMinute = options?.dayEndMinute ?? 21 * 60;
  const slotStepMinutes = Math.max(5, options?.slotStepMinutes ?? 15);
  const tabuTenure = Math.max(3, options?.tabuTenure ?? 14);
  const candidateSampleSize = 8;

  let current = [...blocks];
  let best = current;
  const initialCost = computeScheduleCost(current, minBreakMinutes);
  let bestCost = initialCost;
  const tabuList: string[] = [];
  const tabuSet = new Set<string>();
  let acceptedMoves = 0;
  const costHistory: number[] = [initialCost];

  for (let i = 0; i < iterations; i += 1) {
    let bestCand: ScheduledBlock[] | null = null;
    let bestCandCost = Number.POSITIVE_INFINITY;
    let bestCandKey = "";

    for (let k = 0; k < candidateSampleSize; k += 1) {
      const { next, moveKey } = proposeNeighbor(current, rng, {
        maxDayIndex,
        dayStartMinute,
        dayEndMinute,
        slotStepMinutes,
      });
      const candCost = computeScheduleCost(next, minBreakMinutes);
      const isTabu = tabuSet.has(moveKey);
      const aspirated = candCost < bestCost;
      if (isTabu && !aspirated) continue;
      if (candCost < bestCandCost) {
        bestCand = next;
        bestCandCost = candCost;
        bestCandKey = moveKey;
      }
    }

    if (bestCand) {
      current = bestCand;
      acceptedMoves += 1;
      tabuList.push(bestCandKey);
      tabuSet.add(bestCandKey);
      while (tabuList.length > tabuTenure) {
        const evicted = tabuList.shift();
        if (evicted !== undefined) tabuSet.delete(evicted);
      }
      if (bestCandCost < bestCost) {
        best = bestCand;
        bestCost = bestCandCost;
      }
    }

    if (i % 10 === 0 || i === iterations - 1) {
      costHistory.push(bestCost);
    }
  }

  return {
    blocks: best,
    initialCost,
    finalCost: bestCost,
    improvement: Math.round((initialCost - bestCost) * 1000) / 1000,
    iterationsRun: iterations,
    acceptedMoves,
    costHistory,
  };
}
