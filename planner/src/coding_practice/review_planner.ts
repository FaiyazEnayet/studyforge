/**
 * Spaced-coding review planner that schedules re-solves of algorithm problems
 * based on solve autonomy (independent vs hinted vs solution-viewed) and time.
 */

export type SolveOutcome = "clean_independent" | "slow_independent" | "used_hint" | "viewed_solution";

export interface CodingAttemptRecord {
  readonly problemId: string;
  readonly attemptedDay: number;
  readonly durationMinutes: number;
  readonly targetMinutes: number;
  readonly outcome: SolveOutcome;
  readonly consecutiveClean: number;
}

export interface NextCodingReview {
  readonly problemId: string;
  readonly nextDueDay: number;
  readonly intervalDays: number;
  readonly nextConsecutiveClean: number;
  readonly mode: "cold_solve" | "pattern_explain" | "speed_drill";
}

const BASE_INTERVALS: readonly number[] = [1, 3, 7, 14, 30, 60];

/**
 * Compute the next spaced re-solve schedule for a coding problem.
 */
export function scheduleNextCodingReview(attempt: CodingAttemptRecord): NextCodingReview {
  let nextClean = attempt.consecutiveClean;
  let intervalDays = 1;
  let mode: NextCodingReview["mode"] = "cold_solve";

  if (attempt.outcome === "viewed_solution") {
    nextClean = 0;
    intervalDays = 1;
    mode = "cold_solve";
  } else if (attempt.outcome === "used_hint") {
    nextClean = 0;
    intervalDays = 2;
    mode = "pattern_explain";
  } else if (attempt.outcome === "slow_independent") {
    nextClean = Math.max(1, attempt.consecutiveClean);
    intervalDays = Math.min(14, BASE_INTERVALS[Math.min(nextClean - 1, 3)] ?? 4);
    mode = "speed_drill";
  } else {
    nextClean = attempt.consecutiveClean + 1;
    const idx = Math.min(BASE_INTERVALS.length - 1, nextClean - 1);
    const overTime = attempt.durationMinutes > attempt.targetMinutes * 1.25;
    intervalDays = overTime
      ? Math.max(1, Math.round(BASE_INTERVALS[idx]! * 0.7))
      : BASE_INTERVALS[idx]!;
    mode = nextClean >= 3 ? "speed_drill" : "cold_solve";
  }

  return {
    problemId: attempt.problemId,
    nextDueDay: attempt.attemptedDay + intervalDays,
    intervalDays,
    nextConsecutiveClean: nextClean,
    mode,
  };
}
