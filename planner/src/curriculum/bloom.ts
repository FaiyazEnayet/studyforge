/**
 * Bloom's taxonomy cognitive-level mapper and study-activity recommender for
 * course learning outcomes.
 */

export type BloomLevel =
  | "remember"
  | "understand"
  | "apply"
  | "analyze"
  | "evaluate"
  | "create";

export interface BloomClassification {
  readonly statement: string;
  readonly level: BloomLevel;
  readonly rank: 1 | 2 | 3 | 4 | 5 | 6;
  readonly matchedVerb: string | null;
  readonly recommendedMethods: readonly string[];
}

const BLOOM_VERBS: ReadonlyArray<{
  readonly level: BloomLevel;
  readonly rank: 1 | 2 | 3 | 4 | 5 | 6;
  readonly verbs: readonly string[];
  readonly methods: readonly string[];
}> = [
  {
    level: "create",
    rank: 6,
    verbs: ["design", "construct", "develop", "formulate", "author", "synthesize", "invent", "propose"],
    methods: ["capstone prototype", "original derivation", "open-ended project"],
  },
  {
    level: "evaluate",
    rank: 5,
    verbs: ["evaluate", "critique", "justify", "defend", "assess", "judge", "appraise", "benchmark"],
    methods: ["peer critique", "trade-off memo", "ablation review"],
  },
  {
    level: "analyze",
    rank: 4,
    verbs: ["analyze", "compare", "contrast", "differentiate", "decompose", "diagnose", "examine", "debug"],
    methods: ["case-study breakdown", "concept map", "error-analysis log"],
  },
  {
    level: "apply",
    rank: 3,
    verbs: ["apply", "solve", "implement", "compute", "execute", "demonstrate", "use", "calculate"],
    methods: ["timed problem sets", "worked-example fading", "lab implementation"],
  },
  {
    level: "understand",
    rank: 2,
    verbs: ["explain", "summarize", "interpret", "classify", "describe", "paraphrase", "illustrate"],
    methods: ["Feynman explanation", "self-explanation notes", "diagram sketching"],
  },
  {
    level: "remember",
    rank: 1,
    verbs: ["define", "list", "recall", "identify", "state", "name", "memorize", "recognize"],
    methods: ["spaced-repetition flashcards", "cloze deletions", "active recall drills"],
  },
];

/**
 * Classify a learning-outcome statement onto Bloom's revised taxonomy.
 */
export function classifyBloomOutcome(statement: string): BloomClassification {
  const words = statement
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const tier of BLOOM_VERBS) {
    for (const verb of tier.verbs) {
      if (words.includes(verb)) {
        return {
          statement,
          level: tier.level,
          rank: tier.rank,
          matchedVerb: verb,
          recommendedMethods: tier.methods,
        };
      }
    }
  }

  return {
    statement,
    level: "understand",
    rank: 2,
    matchedVerb: null,
    recommendedMethods: ["Feynman explanation", "self-explanation notes", "diagram sketching"],
  };
}

/**
 * Compute distribution of learning outcomes across the six Bloom tiers.
 */
export function summarizeBloomDistribution(
  statements: readonly string[],
): Readonly<Record<BloomLevel, number>> {
  const counts: Record<BloomLevel, number> = {
    remember: 0,
    understand: 0,
    apply: 0,
    analyze: 0,
    evaluate: 0,
    create: 0,
  };
  for (const s of statements) {
    const cls = classifyBloomOutcome(s);
    counts[cls.level] += 1;
  }
  return counts;
}
