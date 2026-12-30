/**
 * Exam grade-boundary solver, GPA what-if simulator, and blueprint coverage
 * checker for course assessment planning.
 */

export interface CourseAssessmentItem {
  readonly id: string;
  readonly label: string;
  readonly weightPercent: number;
  readonly scorePercent?: number;
}

export interface TargetGradeResult {
  readonly currentWeightedPoints: number;
  readonly remainingWeightPercent: number;
  readonly requiredAverageOnRemaining: number | null;
  readonly achievable: boolean;
  readonly letterTarget: string;
}

export interface CourseCreditPlan {
  readonly code: string;
  readonly credits: number;
  readonly gradePoints: number;
}

export interface GpaWhatIfSummary {
  readonly currentGpa: number;
  readonly currentCredits: number;
  readonly projectedGpa: number;
  readonly projectedCredits: number;
  readonly deltaGpa: number;
}

export const STANDARD_LETTER_THRESHOLDS: Readonly<Record<string, number>> = {
  "A": 93,
  "A-": 90,
  "B+": 87,
  "B": 83,
  "B-": 80,
  "C+": 77,
  "C": 73,
  "C-": 70,
  "D": 60,
  "F": 0,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compute the average score required across remaining ungraded assessments
 * to hit a target overall course percentage.
 */
export function solveRequiredExamScore(
  items: readonly CourseAssessmentItem[],
  targetPercent: number,
  letterTarget = "A-",
): TargetGradeResult {
  let earnedPoints = 0;
  let remainingWeight = 0;

  for (const item of items) {
    if (item.scorePercent !== undefined) {
      earnedPoints += (item.scorePercent * item.weightPercent) / 100;
    } else {
      remainingWeight += item.weightPercent;
    }
  }

  if (remainingWeight <= 0) {
    return {
      currentWeightedPoints: round2(earnedPoints),
      remainingWeightPercent: 0,
      requiredAverageOnRemaining: null,
      achievable: earnedPoints >= targetPercent,
      letterTarget,
    };
  }

  const neededPoints = targetPercent - earnedPoints;
  const required = (neededPoints * 100) / remainingWeight;
  return {
    currentWeightedPoints: round2(earnedPoints),
    remainingWeightPercent: round2(remainingWeight),
    requiredAverageOnRemaining: round2(Math.max(0, required)),
    achievable: required <= 100,
    letterTarget,
  };
}

/**
 * Compute required remaining scores across all standard letter grade thresholds.
 */
export function buildGradeBoundaryTable(
  items: readonly CourseAssessmentItem[],
  thresholds: Readonly<Record<string, number>> = STANDARD_LETTER_THRESHOLDS,
): readonly TargetGradeResult[] {
  return Object.entries(thresholds).map(([letter, minPct]) =>
    solveRequiredExamScore(items, minPct, letter),
  );
}

/**
 * Simulate projected cumulative GPA after adding planned course grades.
 */
export function simulateGpaWhatIf(
  currentGpa: number,
  currentCredits: number,
  plannedCourses: readonly CourseCreditPlan[],
): GpaWhatIfSummary {
  const baseCredits = Math.max(0, currentCredits);
  const baseQuality = Math.max(0, currentGpa) * baseCredits;
  const addedCredits = plannedCourses.reduce((s, c) => s + Math.max(0, c.credits), 0);
  const addedQuality = plannedCourses.reduce(
    (s, c) => s + Math.max(0, c.credits) * Math.max(0, Math.min(4, c.gradePoints)),
    0,
  );
  const totalCredits = baseCredits + addedCredits;
  const projectedGpa = totalCredits > 0 ? totalCredits === 0 ? 0 : (baseQuality + addedQuality) / totalCredits : 0;

  return {
    currentGpa: round2(currentGpa),
    currentCredits: round2(baseCredits),
    projectedGpa: round2(projectedGpa),
    projectedCredits: round2(totalCredits),
    deltaGpa: round2(projectedGpa - currentGpa),
  };
}
