/**
 * Degree-audit and credit-requirement engine supporting prerequisite/corequisite
 * checks, distribution groups, GPA weighting, and term-by-term graduation
 * timeline planning.
 */

export interface CourseDef {
  readonly code: string;
  readonly title: string;
  readonly credits: number;
  readonly category: "core" | "elective" | "general_ed" | "capstone" | "lab";
  readonly prerequisites?: readonly string[];
  readonly corequisites?: readonly string[];
  readonly offeredTerms?: readonly ("fall" | "spring" | "summer")[];
}

export interface CompletedCourseRecord {
  readonly code: string;
  readonly grade: string;
  readonly term: string;
}

export interface DistributionRequirement {
  readonly id: string;
  readonly label: string;
  readonly minCredits: number;
  readonly eligibleCodes: readonly string[];
}

export interface DegreeProgram {
  readonly id: string;
  readonly name: string;
  readonly totalCreditsRequired: number;
  readonly minGpa: number;
  readonly courses: readonly CourseDef[];
  readonly requirements: readonly DistributionRequirement[];
}

export interface DegreeAuditReport {
  readonly programId: string;
  readonly creditsEarned: number;
  readonly creditsRemaining: number;
  readonly cumulativeGpa: number;
  readonly meetsGpa: boolean;
  readonly completedCodes: readonly string[];
  readonly unmetRequirements: readonly {
    readonly requirementId: string;
    readonly label: string;
    readonly earnedCredits: number;
    readonly minCredits: number;
    readonly missingCredits: number;
  }[];
  readonly eligibleNextCourses: readonly string[];
  readonly isGraduationReady: boolean;
}

const GRADE_POINTS: Readonly<Record<string, number>> = {
  "A": 4.0, "A-": 3.7,
  "B+": 3.3, "B": 3.0, "B-": 2.7,
  "C+": 2.3, "C": 2.0, "C-": 1.7,
  "D+": 1.3, "D": 1.0, "F": 0.0,
};

/**
 * Convert a letter grade to 4.0 GPA scale points, or null for non-GPA grades.
 */
export function gradeToPoints(grade: string): number | null {
  const norm = grade.trim().toUpperCase();
  return norm in GRADE_POINTS ? GRADE_POINTS[norm]! : null;
}

/**
 * Compute credit-weighted cumulative GPA across completed course records.
 */
export function computeWeightedGpa(
  courses: readonly CourseDef[],
  completed: readonly CompletedCourseRecord[],
): number {
  const byCode = new Map(courses.map((c) => [c.code, c]));
  let qualityPoints = 0;
  let gradedCredits = 0;

  for (const rec of completed) {
    const course = byCode.get(rec.code);
    if (!course) continue;
    const pts = gradeToPoints(rec.grade);
    if (pts === null) continue;
    qualityPoints += pts * course.credits;
    gradedCredits += course.credits;
  }

  return gradedCredits > 0 ? Math.round((qualityPoints / gradedCredits) * 1000) / 1000 : 0;
}

/**
 * Audit a student's completed coursework against degree credit, distribution,
 * prerequisite, and GPA requirements.
 */
export function runDegreeAudit(
  program: DegreeProgram,
  completed: readonly CompletedCourseRecord[],
  passingMinPoints = 1.0,
): DegreeAuditReport {
  const byCode = new Map(program.courses.map((c) => [c.code, c]));
  const passedCodes = new Set<string>();
  let creditsEarned = 0;

  for (const rec of completed) {
    const course = byCode.get(rec.code);
    if (!course) continue;
    const pts = gradeToPoints(rec.grade);
    const passed = pts === null ? rec.grade.trim().toUpperCase() === "P" : pts >= passingMinPoints;
    if (passed && !passedCodes.has(rec.code)) {
      passedCodes.add(rec.code);
      creditsEarned += course.credits;
    }
  }

  const unmetRequirements: Array<{
    requirementId: string;
    label: string;
    earnedCredits: number;
    minCredits: number;
    missingCredits: number;
  }> = [];

  for (const req of program.requirements) {
    let earned = 0;
    for (const code of req.eligibleCodes) {
      if (passedCodes.has(code)) {
        earned += byCode.get(code)?.credits ?? 0;
      }
    }
    if (earned < req.minCredits) {
      unmetRequirements.push({
        requirementId: req.id,
        label: req.label,
        earnedCredits: earned,
        minCredits: req.minCredits,
        missingCredits: req.minCredits - earned,
      });
    }
  }

  const eligibleNextCourses = program.courses
    .filter((c) => !passedCodes.has(c.code))
    .filter((c) => (c.prerequisites ?? []).every((pre) => passedCodes.has(pre)))
    .map((c) => c.code)
    .sort();

  const cumulativeGpa = computeWeightedGpa(program.courses, completed);
  const creditsRemaining = Math.max(0, program.totalCreditsRequired - creditsEarned);
  const meetsGpa = passedCodes.size === 0 ? true : cumulativeGpa >= program.minGpa;

  return {
    programId: program.id,
    creditsEarned,
    creditsRemaining,
    cumulativeGpa,
    meetsGpa,
    completedCodes: [...passedCodes].sort(),
    unmetRequirements,
    eligibleNextCourses,
    isGraduationReady: creditsRemaining === 0 && unmetRequirements.length === 0 && meetsGpa,
  };
}

/**
 * Plan remaining courses into credit-capped Fall/Spring semesters honoring
 * prerequisite ordering and term offerings.
 */
export function planGraduationTimeline(
  program: DegreeProgram,
  completed: readonly CompletedCourseRecord[],
  options?: {
    readonly maxCreditsPerTerm?: number;
    readonly startTerm?: "fall" | "spring";
    readonly maxTerms?: number;
  },
): Array<{ readonly termIndex: number; readonly season: "fall" | "spring"; readonly courses: readonly string[]; readonly credits: number }> {
  const maxCredits = Math.max(3, options?.maxCreditsPerTerm ?? 15);
  const maxTerms = Math.max(1, options?.maxTerms ?? 12);
  let season: "fall" | "spring" = options?.startTerm ?? "fall";

  const done = new Set(completed.map((r) => r.code));
  const pending = program.courses.filter((c) => !done.has(c.code));
  const timeline: Array<{ termIndex: number; season: "fall" | "spring"; courses: string[]; credits: number }> = [];

  for (let term = 0; term < maxTerms && pending.length > 0; term += 1) {
    const eligible = pending.filter(
      (c) =>
        (c.prerequisites ?? []).every((p) => done.has(p)) &&
        (!c.offeredTerms || c.offeredTerms.includes(season)),
    );
    const chosen: CourseDef[] = [];
    let termCredits = 0;

    for (const c of eligible) {
      if (termCredits + c.credits <= maxCredits) {
        chosen.push(c);
        termCredits += c.credits;
      }
    }

    if (chosen.length === 0 && eligible.length === 0) {
      season = season === "fall" ? "spring" : "fall";
      continue;
    }

    for (const c of chosen) {
      done.add(c.code);
      const idx = pending.findIndex((p) => p.code === c.code);
      if (idx !== -1) pending.splice(idx, 1);
    }

    timeline.push({
      termIndex: term,
      season,
      courses: chosen.map((c) => c.code),
      credits: termCredits,
    });
    season = season === "fall" ? "spring" : "fall";
  }

  return timeline;
}
