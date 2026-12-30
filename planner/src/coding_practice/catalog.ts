/**
 * Algorithm problem catalog, metadata filtering, pattern coverage summaries,
 * and balanced practice-set selection.
 */

export type ProblemDifficulty = "easy" | "medium" | "hard";

export type AlgorithmPattern =
  | "arrays"
  | "two_pointers"
  | "sliding_window"
  | "binary_search"
  | "stack"
  | "linked_list"
  | "trees"
  | "graphs"
  | "dp"
  | "greedy"
  | "backtracking"
  | "heap"
  | "union_find"
  | "trie"
  | "math";

export interface CodingProblem {
  readonly id: string;
  readonly title: string;
  readonly difficulty: ProblemDifficulty;
  readonly patterns: readonly AlgorithmPattern[];
  readonly targetTimeMinutes: number;
  readonly expectedTimeComplexity: string;
  readonly expectedSpaceComplexity: string;
  readonly frequencyScore: number; // 0..100
}

export interface PatternCoverageRow {
  readonly pattern: AlgorithmPattern;
  readonly totalProblems: number;
  readonly solvedCount: number;
  readonly coverageRatio: number;
}

export const CORE_PROBLEM_CATALOG: readonly CodingProblem[] = [
  {
    id: "two-sum",
    title: "Two Sum",
    difficulty: "easy",
    patterns: ["arrays"],
    targetTimeMinutes: 15,
    expectedTimeComplexity: "O(n)",
    expectedSpaceComplexity: "O(n)",
    frequencyScore: 98,
  },
  {
    id: "valid-palindrome",
    title: "Valid Palindrome",
    difficulty: "easy",
    patterns: ["two_pointers"],
    targetTimeMinutes: 15,
    expectedTimeComplexity: "O(n)",
    expectedSpaceComplexity: "O(1)",
    frequencyScore: 86,
  },
  {
    id: "longest-unique-substring",
    title: "Longest Substring Without Repeating Characters",
    difficulty: "medium",
    patterns: ["sliding_window"],
    targetTimeMinutes: 25,
    expectedTimeComplexity: "O(n)",
    expectedSpaceComplexity: "O(min(n, sigma))",
    frequencyScore: 95,
  },
  {
    id: "koko-eating-bananas",
    title: "Binary Search on Answer Rate",
    difficulty: "medium",
    patterns: ["binary_search"],
    targetTimeMinutes: 25,
    expectedTimeComplexity: "O(n log M)",
    expectedSpaceComplexity: "O(1)",
    frequencyScore: 88,
  },
  {
    id: "daily-temperatures",
    title: "Daily Temperatures",
    difficulty: "medium",
    patterns: ["stack"],
    targetTimeMinutes: 20,
    expectedTimeComplexity: "O(n)",
    expectedSpaceComplexity: "O(n)",
    frequencyScore: 90,
  },
  {
    id: "course-schedule",
    title: "Course Schedule Cycle Check",
    difficulty: "medium",
    patterns: ["graphs"],
    targetTimeMinutes: 30,
    expectedTimeComplexity: "O(V + E)",
    expectedSpaceComplexity: "O(V + E)",
    frequencyScore: 94,
  },
  {
    id: "coin-change",
    title: "Minimum Coin Change",
    difficulty: "medium",
    patterns: ["dp"],
    targetTimeMinutes: 30,
    expectedTimeComplexity: "O(n * A)",
    expectedSpaceComplexity: "O(A)",
    frequencyScore: 92,
  },
  {
    id: "merge-k-lists",
    title: "Merge K Sorted Lists",
    difficulty: "hard",
    patterns: ["heap", "linked_list"],
    targetTimeMinutes: 40,
    expectedTimeComplexity: "O(N log k)",
    expectedSpaceComplexity: "O(k)",
    frequencyScore: 91,
  },
];

/**
 * Filter problems by difficulty, pattern, and minimum frequency score.
 */
export function filterProblemCatalog(
  catalog: readonly CodingProblem[],
  filters: {
    readonly difficulty?: ProblemDifficulty;
    readonly pattern?: AlgorithmPattern;
    readonly minFrequency?: number;
  },
): readonly CodingProblem[] {
  return catalog.filter((p) => {
    if (filters.difficulty && p.difficulty !== filters.difficulty) return false;
    if (filters.pattern && !p.patterns.includes(filters.pattern)) return false;
    if (filters.minFrequency !== undefined && p.frequencyScore < filters.minFrequency) return false;
    return true;
  });
}

/**
 * Compute per-pattern solved coverage from a catalog and solved problem IDs.
 */
export function summarizePatternCoverage(
  catalog: readonly CodingProblem[],
  solvedIds: readonly string[],
): readonly PatternCoverageRow[] {
  const solved = new Set(solvedIds);
  const map = new Map<AlgorithmPattern, { total: number; done: number }>();

  for (const p of catalog) {
    for (const pat of p.patterns) {
      const row = map.get(pat) ?? { total: 0, done: 0 };
      row.total += 1;
      if (solved.has(p.id)) row.done += 1;
      map.set(pat, row);
    }
  }

  return [...map.entries()]
    .map(([pattern, row]) => ({
      pattern,
      totalProblems: row.total,
      solvedCount: row.done,
      coverageRatio: Math.round((row.done / row.total) * 10000) / 10000,
    }))
    .sort((a, b) => a.coverageRatio - b.coverageRatio || a.pattern.localeCompare(b.pattern));
}
