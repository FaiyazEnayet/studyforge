/**
 * Study-group dynamics helpers: equitable role rotation, workload Gini index,
 * meeting agenda builder, and contribution fairness summary.
 */

export type GroupRole = "facilitator" | "scribe" | "timekeeper" | "challenger" | "summarizer";

export interface GroupRoleAssignment {
  readonly sessionNumber: number;
  readonly assignments: Readonly<Record<GroupRole, string>>;
}

export interface GroupWorkloadSummary {
  readonly memberTotals: Readonly<Record<string, number>>;
  readonly totalMinutes: number;
  readonly meanMinutes: number;
  readonly giniCoefficient: number;
  readonly balanced: boolean;
  readonly overContributingIds: readonly string[];
  readonly underContributingIds: readonly string[];
}

export interface StudyAgendaItem {
  readonly minuteOffset: number;
  readonly durationMinutes: number;
  readonly phase: "check_in" | "concept_review" | "problem_solving" | "peer_quiz" | "wrap_up";
  readonly prompt: string;
}

const DEFAULT_ROLES: readonly GroupRole[] = [
  "facilitator",
  "scribe",
  "timekeeper",
  "challenger",
  "summarizer",
];

/**
 * Rotate group roles fairly across sessions using modular indexing.
 */
export function buildRoleRotationSchedule(
  memberIds: readonly string[],
  sessionCount: number,
  roles: readonly GroupRole[] = DEFAULT_ROLES,
): readonly GroupRoleAssignment[] {
  if (memberIds.length === 0) return [];
  const schedule: GroupRoleAssignment[] = [];
  for (let s = 0; s < Math.max(0, sessionCount); s++) {
    const assignments = {} as Record<GroupRole, string>;
    roles.forEach((role, rIdx) => {
      assignments[role] = memberIds[(s + rIdx) % memberIds.length]!;
    });
    schedule.push({ sessionNumber: s + 1, assignments });
  }
  return schedule;
}

/**
 * Compute the Gini coefficient of member workload minutes in [0, 1].
 * 0 indicates perfectly equal contributions.
 */
export function computeWorkloadGini(values: readonly number[]): number {
  const clean = values.map((v) => Math.max(0, v)).sort((a, b) => a - b);
  const n = clean.length;
  if (n <= 1) return 0;
  const sum = clean.reduce((s, v) => s + v, 0);
  if (sum <= 0) return 0;
  let weighted = 0;
  for (let i = 0; i < n; i++) {
    weighted += (2 * (i + 1) - n - 1) * clean[i]!;
  }
  return Math.round((weighted / (n * sum)) * 10000) / 10000;
}

/**
 * Summarize group workload balance and flag outliers (> 1.4x or < 0.6x mean).
 */
export function summarizeGroupWorkload(
  memberTotals: Readonly<Record<string, number>>,
  giniThreshold = 0.25,
): GroupWorkloadSummary {
  const entries = Object.entries(memberTotals);
  const values = entries.map(([, v]) => Math.max(0, v));
  const totalMinutes = values.reduce((s, v) => s + v, 0);
  const meanMinutes = entries.length === 0 ? 0 : totalMinutes / entries.length;
  const giniCoefficient = computeWorkloadGini(values);

  const overContributingIds =
    meanMinutes > 0
      ? entries.filter(([, v]) => v > meanMinutes * 1.4).map(([id]) => id)
      : [];
  const underContributingIds =
    meanMinutes > 0
      ? entries.filter(([, v]) => v < meanMinutes * 0.6).map(([id]) => id)
      : [];

  return {
    memberTotals: { ...memberTotals },
    totalMinutes,
    meanMinutes: Math.round(meanMinutes * 100) / 100,
    giniCoefficient,
    balanced: giniCoefficient <= giniThreshold,
    overContributingIds,
    underContributingIds,
  };
}

/**
 * Generate a timed study-group meeting agenda scaled to `totalMinutes`.
 */
export function buildGroupStudyAgenda(
  totalMinutes: number,
  topicTitle: string,
): readonly StudyAgendaItem[] {
  const dur = Math.max(20, Math.round(totalMinutes));
  const checkIn = Math.max(3, Math.round(dur * 0.08));
  const wrapUp = Math.max(4, Math.round(dur * 0.1));
  const core = dur - checkIn - wrapUp;
  const review = Math.round(core * 0.3);
  const solve = Math.round(core * 0.45);
  const quiz = core - review - solve;

  return [
    {
      minuteOffset: 0,
      durationMinutes: checkIn,
      phase: "check_in",
      prompt: `Confirm goals and blockers for ${topicTitle}.`,
    },
    {
      minuteOffset: checkIn,
      durationMinutes: review,
      phase: "concept_review",
      prompt: `Walk through key definitions and theorems for ${topicTitle}.`,
    },
    {
      minuteOffset: checkIn + review,
      durationMinutes: solve,
      phase: "problem_solving",
      prompt: `Work through graded practice problems collaboratively.`,
    },
    {
      minuteOffset: checkIn + review + solve,
      durationMinutes: quiz,
      phase: "peer_quiz",
      prompt: `Run rapid-fire active-recall prompts without notes.`,
    },
    {
      minuteOffset: checkIn + review + solve + quiz,
      durationMinutes: wrapUp,
      phase: "wrap_up",
      prompt: `Assign next-session prep and record unresolved questions.`,
    },
  ];
}
