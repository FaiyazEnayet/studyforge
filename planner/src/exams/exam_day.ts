/**
 * Exam-day pacing and check-in scheduler: allocates per-section time budgets,
 * reserves review buffers, and emits midpoint/cutoff checkpoint alerts.
 */

export interface ExamSectionSpec {
  readonly id: string;
  readonly title: string;
  readonly points: number;
  readonly questionCount: number;
  readonly difficultyMultiplier?: number;
}

export interface SectionPaceAllocation {
  readonly sectionId: string;
  readonly title: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly allocatedMinutes: number;
  readonly minutesPerQuestion: number;
  readonly checkpointMinute: number;
}

export interface ExamPacingPlan {
  readonly totalMinutes: number;
  readonly readingMinutes: number;
  readonly reviewBufferMinutes: number;
  readonly allocations: readonly SectionPaceAllocation[];
  readonly checkpoints: readonly { readonly minute: number; readonly note: string }[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Build an exam-day pacing timeline weighted by point value and difficulty.
 */
export function buildExamPacingPlan(
  totalMinutes: number,
  sections: readonly ExamSectionSpec[],
  options?: {
    readonly readingMinutes?: number;
    readonly reviewBufferMinutes?: number;
  },
): ExamPacingPlan {
  const readingMinutes = Math.max(0, Math.min(totalMinutes * 0.15, options?.readingMinutes ?? 5));
  const reviewBufferMinutes = Math.max(
    0,
    Math.min(totalMinutes * 0.25, options?.reviewBufferMinutes ?? Math.round(totalMinutes * 0.1)),
  );
  const workingMinutes = Math.max(0, totalMinutes - readingMinutes - reviewBufferMinutes);

  const weights = sections.map((s) => Math.max(0.1, s.points) * (s.difficultyMultiplier ?? 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const allocations: SectionPaceAllocation[] = [];
  const checkpoints: { minute: number; note: string }[] = [];

  if (readingMinutes > 0) {
    checkpoints.push({
      minute: round2(readingMinutes),
      note: "Finish scanning exam paper; begin Section 1.",
    });
  }

  let cursor = readingMinutes;
  sections.forEach((sec, idx) => {
    const rawAlloc = (weights[idx]! / totalWeight) * workingMinutes;
    const allocatedMinutes = round2(rawAlloc);
    const startMinute = round2(cursor);
    const endMinute = round2(cursor + allocatedMinutes);
    const checkpointMinute = round2(startMinute + allocatedMinutes * 0.5);
    const minutesPerQuestion =
      sec.questionCount > 0 ? round2(allocatedMinutes / sec.questionCount) : allocatedMinutes;

    allocations.push({
      sectionId: sec.id,
      title: sec.title,
      startMinute,
      endMinute,
      allocatedMinutes,
      minutesPerQuestion,
      checkpointMinute,
    });

    checkpoints.push({
      minute: checkpointMinute,
      note: `Midpoint check for ${sec.title}: aim for half done.`,
    });
    checkpoints.push({
      minute: endMinute,
      note: `Hard cutoff for ${sec.title}: move on to next section.`,
    });

    cursor += allocatedMinutes;
  });

  if (reviewBufferMinutes > 0) {
    checkpoints.push({
      minute: totalMinutes,
      note: "Exam end: finish final sanity check and sign sheet.",
    });
  }

  return {
    totalMinutes,
    readingMinutes: round2(readingMinutes),
    reviewBufferMinutes: round2(reviewBufferMinutes),
    allocations,
    checkpoints,
  };
}
