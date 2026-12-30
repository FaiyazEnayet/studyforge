/**
 * Multiple-choice distractor quality analyzer checking length parity,
 * cue leakage, duplicate options, and absolute-word heuristics.
 */

export interface MultipleChoiceItem {
  readonly question: string;
  readonly correctOption: string;
  readonly distractors: readonly string[];
}

export interface DistractorIssue {
  readonly code:
    | "DUPLICATE_OPTION"
    | "LENGTH_OUTLIER"
    | "CUE_LEAKAGE"
    | "ABSOLUTE_TERM"
    | "TOO_FEW_DISTRACTORS";
  readonly message: string;
  readonly option?: string;
}

export interface DistractorQualityReport {
  readonly qualityScore: number; // 0..100
  readonly issues: readonly DistractorIssue[];
  readonly lengthSpreadRatio: number;
  readonly lexicalOverlapRatio: number;
}

const ABSOLUTE_RE = /\b(always|never|only|guaranteed|impossible|all of the above|none of the above)\b/i;

/**
 * Evaluate the psychometric writing quality of an MCQ's distractors.
 */
export function analyzeDistractorQuality(
  item: MultipleChoiceItem,
): DistractorQualityReport {
  const issues: DistractorIssue[] = [];
  const allOptions = [item.correctOption, ...item.distractors];

  if (item.distractors.length < 3) {
    issues.push({
      code: "TOO_FEW_DISTRACTORS",
      message: `Expected at least 3 distractors, found ${item.distractors.length}`,
    });
  }

  const seen = new Set<string>();
  for (const opt of allOptions) {
    const norm = opt.trim().toLowerCase();
    if (seen.has(norm)) {
      issues.push({
        code: "DUPLICATE_OPTION",
        message: `Duplicate option text detected: '${opt}'`,
        option: opt,
      });
    }
    seen.add(norm);
  }

  const lengths = allOptions.map((o) => Math.max(1, o.trim().length));
  const minLen = Math.min(...lengths);
  const maxLen = Math.max(...lengths);
  const lengthSpreadRatio = Math.round((maxLen / minLen) * 100) / 100;
  if (lengthSpreadRatio > 2.6 && maxLen - minLen > 18) {
    issues.push({
      code: "LENGTH_OUTLIER",
      message: `Option length spread ratio is ${lengthSpreadRatio}; longest choice may give away the answer`,
    });
  }

  for (const d of item.distractors) {
    if (ABSOLUTE_RE.test(d)) {
      issues.push({
        code: "ABSOLUTE_TERM",
        message: "Distractor uses absolute wording that test-takers often eliminate immediately",
        option: d,
      });
    }
  }

  const qTerms = new Set(
    item.question
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length >= 4),
  );
  const cTerms = item.correctOption
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length >= 4);
  const correctOverlap = cTerms.filter((t) => qTerms.has(t)).length;
  const distOverlaps = item.distractors.map(
    (d) =>
      d
        .toLowerCase()
        .split(/\W+/)
        .filter((t) => t.length >= 4 && qTerms.has(t)).length,
  );
  const avgDistOverlap =
    distOverlaps.length === 0
      ? 0
      : distOverlaps.reduce((a, b) => a + b, 0) / distOverlaps.length;

  if (correctOverlap >= 2 && correctOverlap > avgDistOverlap + 1) {
    issues.push({
      code: "CUE_LEAKAGE",
      message: "Correct option shares noticeably more keywords with the stem than distractors",
      option: item.correctOption,
    });
  }

  const lexicalOverlapRatio =
    cTerms.length === 0 ? 0 : Math.round((correctOverlap / cTerms.length) * 100) / 100;
  const penalty = issues.length * 18;
  const qualityScore = Math.max(0, Math.min(100, 100 - penalty));

  return {
    qualityScore,
    issues,
    lengthSpreadRatio,
    lexicalOverlapRatio,
  };
}
