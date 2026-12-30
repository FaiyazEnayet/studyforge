/**
 * Deterministic test-case runner interface and edge-case integer-array
 * generator for coding practice verification.
 */

import { SeededRng } from "../core/prng.js";

export interface PracticeTestCase<TIn, TOut> {
  readonly id: string;
  readonly input: TIn;
  readonly expected: TOut;
  readonly isEdgeCase?: boolean;
}

export interface TestCaseOutcome<TOut> {
  readonly id: string;
  readonly passed: boolean;
  readonly actual?: TOut;
  readonly error?: string;
}

export interface TestSuiteOutcome<TOut> {
  readonly passedCount: number;
  readonly totalCount: number;
  readonly allPassed: boolean;
  readonly outcomes: readonly TestCaseOutcome<TOut>[];
}

/**
 * Run a user solution function against a list of deterministic test cases.
 */
export function runPracticeTestCases<TIn, TOut>(
  solution: (input: TIn) => TOut,
  cases: readonly PracticeTestCase<TIn, TOut>[],
  equals: (a: TOut, b: TOut) => boolean = (a, b) => JSON.stringify(a) === JSON.stringify(b),
): TestSuiteOutcome<TOut> {
  const outcomes: TestCaseOutcome<TOut>[] = [];
  let passedCount = 0;

  for (const tc of cases) {
    try {
      const actual = solution(tc.input);
      const passed = equals(actual, tc.expected);
      if (passed) passedCount++;
      outcomes.push({ id: tc.id, passed, actual });
    } catch (err) {
      outcomes.push({
        id: tc.id,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    passedCount,
    totalCount: cases.length,
    allPassed: passedCount === cases.length,
    outcomes,
  };
}

/**
 * Generate seeded integer arrays covering empty, singleton, duplicates,
 * negative values, and general random arrays.
 */
export function generateEdgeIntArrays(
  seed: number,
  randomCount = 5,
  maxLength = 12,
): readonly (readonly number[])[] {
  const rng = new SeededRng(seed);
  const out: (readonly number[])[] = [[], [0], [-5], [3, 3, 3], [-10, -2, 0, 2, 10]];
  for (let i = 0; i < randomCount; i++) {
    const len = rng.nextInt(1, Math.max(1, maxLength));
    const arr: number[] = [];
    for (let j = 0; j < len; j++) {
      arr.push(rng.nextInt(-25, 25));
    }
    out.push(arr);
  }
  return out;
}
