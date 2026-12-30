/**
 * Past-paper error taxonomy analyzer: classifies missed points by root cause,
 * computes Pareto priorities, and prescribes targeted drill actions.
 */

export type ErrorCategory =
  | "conceptual"
  | "calculation"
  | "reading"
  | "time_pressure"
  | "strategy"
  | "memory_lapse";

export interface ExamMistakeRecord {
  readonly questionId: string;
  readonly topic: string;
  readonly category: ErrorCategory;
  readonly pointsLost: number;
  readonly maxPoints: number;
  readonly note?: string;
}

export interface CategoryParetoRow {
  readonly category: ErrorCategory;
  readonly count: number;
  readonly pointsLost: number;
  readonly shareOfLoss: number;
  readonly cumulativeShare: number;
  readonly recommendedDrill: string;
}

export interface TopicLossRow {
  readonly topic: string;
  readonly count: number;
  readonly pointsLost: number;
  readonly dominantCategory: ErrorCategory;
}

export interface ErrorTaxonomyReport {
  readonly totalQuestionsMissed: number;
  readonly totalPointsLost: number;
  readonly byCategory: readonly CategoryParetoRow[];
  readonly byTopic: readonly TopicLossRow[];
  readonly topPriorityDrill: string;
}

const DRILL_MAP: Readonly<Record<ErrorCategory, string>> = {
  conceptual: "Re-derive core principles and write a Feynman summary before retrying.",
  calculation: "Run timed arithmetic/algebra accuracy sets with explicit sign checks.",
  reading: "Underline constraints and units before sketching any solution step.",
  time_pressure: "Practice paced mini-mocks with strict per-question cutoff alerts.",
  strategy: "Compare 2 solution paths post-solve to recognize faster heuristics.",
  memory_lapse: "Add targeted spaced-repetition flashcards for the missed fact/formula.",
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Analyze a set of exam mistakes into a Pareto breakdown by error category
 * and by topic, sorted by recoverable points lost.
 */
export function analyzeErrorTaxonomy(
  records: readonly ExamMistakeRecord[],
): ErrorTaxonomyReport {
  const totalPointsLost = round4(
    records.reduce((s, r) => s + Math.max(0, r.pointsLost), 0),
  );
  if (records.length === 0 || totalPointsLost === 0) {
    return {
      totalQuestionsMissed: 0,
      totalPointsLost: 0,
      byCategory: [],
      byTopic: [],
      topPriorityDrill: "No point losses recorded; maintain timed review practice.",
    };
  }

  const catMap = new Map<ErrorCategory, { count: number; lost: number }>();
  const topicMap = new Map<
    string,
    { count: number; lost: number; catLoss: Map<ErrorCategory, number> }
  >();

  for (const r of records) {
    const loss = Math.max(0, r.pointsLost);
    const c = catMap.get(r.category) ?? { count: 0, lost: 0 };
    c.count++;
    c.lost += loss;
    catMap.set(r.category, c);

    const t = topicMap.get(r.topic) ?? {
      count: 0,
      lost: 0,
      catLoss: new Map<ErrorCategory, number>(),
    };
    t.count++;
    t.lost += loss;
    t.catLoss.set(r.category, (t.catLoss.get(r.category) ?? 0) + loss);
    topicMap.set(r.topic, t);
  }

  const sortedCats = [...catMap.entries()].sort(
    (a, b) => b[1].lost - a[1].lost || b[1].count - a[1].count,
  );
  let cumulative = 0;
  const byCategory: CategoryParetoRow[] = sortedCats.map(([category, stats]) => {
    const share = stats.lost / totalPointsLost;
    cumulative = Math.min(1, cumulative + share);
    return {
      category,
      count: stats.count,
      pointsLost: round4(stats.lost),
      shareOfLoss: round4(share),
      cumulativeShare: round4(cumulative),
      recommendedDrill: DRILL_MAP[category],
    };
  });

  const byTopic: TopicLossRow[] = [...topicMap.entries()]
    .map(([topic, stats]) => {
      let dominantCategory: ErrorCategory = "conceptual";
      let best = -1;
      for (const [cat, loss] of stats.catLoss.entries()) {
        if (loss > best) {
          best = loss;
          dominantCategory = cat;
        }
      }
      return {
        topic,
        count: stats.count,
        pointsLost: round4(stats.lost),
        dominantCategory,
      };
    })
    .sort((a, b) => b.pointsLost - a.pointsLost || b.count - a.count);

  return {
    totalQuestionsMissed: records.length,
    totalPointsLost,
    byCategory,
    byTopic,
    topPriorityDrill: byCategory[0]!.recommendedDrill,
  };
}
