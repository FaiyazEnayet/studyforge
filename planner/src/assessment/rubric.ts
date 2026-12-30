/**
 * Multi-criterion rubric scoring, exam blueprint coverage validation, and
 * classical test theory reliability (Cronbach's alpha).
 */

export interface RubricCriterion {
  readonly id: string;
  readonly label: string;
  readonly weight: number;
  readonly maxPoints: number;
}

export interface RubricScoreResult {
  readonly totalWeightedScore: number;
  readonly percentage: number;
  readonly letterGrade: string;
  readonly breakdown: readonly {
    readonly criterionId: string;
    readonly ratio: number;
    readonly weightedContribution: number;
  }[];
}

export interface BlueprintRequirement {
  readonly topicId: string;
  readonly minItems: number;
  readonly targetWeight: number;
}

export interface BlueprintAuditResult {
  readonly isValid: boolean;
  readonly totalItems: number;
  readonly deficits: readonly {
    readonly topicId: string;
    readonly requiredMin: number;
    readonly actual: number;
  }[];
  readonly weightDeviation: number;
}

/**
 * Score a submission against weighted rubric criteria.
 */
export function scoreRubric(
  criteria: readonly RubricCriterion[],
  awardedPoints: Readonly<Record<string, number>>,
): RubricScoreResult {
  let weightSum = 0;
  let weightedSum = 0;
  const breakdown: Array<{ criterionId: string; ratio: number; weightedContribution: number }> = [];

  for (const c of criteria) {
    const raw = awardedPoints[c.id] ?? 0;
    const ratio = c.maxPoints > 0 ? Math.min(1, Math.max(0, raw / c.maxPoints)) : 0;
    const w = Math.max(0, c.weight);
    weightSum += w;
    const contrib = ratio * w;
    weightedSum += contrib;
    breakdown.push({
      criterionId: c.id,
      ratio: Math.round(ratio * 10000) / 10000,
      weightedContribution: Math.round(contrib * 10000) / 10000,
    });
  }

  const normalized = weightSum > 0 ? weightedSum / weightSum : 0;
  const percentage = Math.round(normalized * 10000) / 100;
  const letterGrade =
    percentage >= 93
      ? "A"
      : percentage >= 90
        ? "A-"
        : percentage >= 87
          ? "B+"
          : percentage >= 83
            ? "B"
            : percentage >= 80
              ? "B-"
              : percentage >= 77
                ? "C+"
                : percentage >= 73
                  ? "C"
                  : percentage >= 70
                    ? "C-"
                    : percentage >= 60
                      ? "D"
                      : "F";

  return {
    totalWeightedScore: Math.round(weightedSum * 10000) / 10000,
    percentage,
    letterGrade,
    breakdown,
  };
}

/**
 * Validate an exam item list against topic blueprint minimums and weights.
 */
export function validateExamBlueprint(
  itemTopics: readonly string[],
  requirements: readonly BlueprintRequirement[],
): BlueprintAuditResult {
  const counts = new Map<string, number>();
  for (const t of itemTopics) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const total = Math.max(1, itemTopics.length);
  const deficits: Array<{ topicId: string; requiredMin: number; actual: number }> = [];
  let devSum = 0;

  for (const req of requirements) {
    const actual = counts.get(req.topicId) ?? 0;
    if (actual < req.minItems) {
      deficits.push({ topicId: req.topicId, requiredMin: req.minItems, actual });
    }
    devSum += Math.abs(actual / total - req.targetWeight);
  }

  return {
    isValid: deficits.length === 0,
    totalItems: itemTopics.length,
    deficits,
    weightDeviation: Math.round(devSum * 10000) / 10000,
  };
}

/**
 * Compute Cronbach's alpha internal consistency reliability across a
 * learners-by-items score matrix.
 */
export function computeCronbachAlpha(matrix: readonly (readonly number[])[]): number {
  const nLearners = matrix.length;
  const kItems = matrix[0]?.length ?? 0;
  if (nLearners < 2 || kItems < 2) return 0;

  const variance = (values: readonly number[]): number => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (values.length - 1);
  };

  let itemVarSum = 0;
  for (let j = 0; j < kItems; j += 1) {
    const col = matrix.map((row) => row[j] ?? 0);
    itemVarSum += variance(col);
  }

  const totalScores = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const totalVar = variance(totalScores);
  if (totalVar <= 1e-9) return 0;

  const alpha = (kItems / (kItems - 1)) * (1 - itemVarSum / totalVar);
  return Math.round(Math.min(1, Math.max(-1, alpha)) * 10000) / 10000;
}
