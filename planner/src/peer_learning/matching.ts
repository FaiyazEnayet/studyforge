/**
 * Study-pair stable matching using the Gale-Shapley deferred acceptance
 * algorithm, compatibility scoring, and balanced group formation.
 */

export interface StudyLearnerProfile {
  readonly id: string;
  readonly timezoneOffsetMinutes: number;
  readonly availableHoursPerWeek: readonly number[];
  readonly strengths: readonly string[];
  readonly needsHelpWith: readonly string[];
  readonly preferredPace: "slow" | "steady" | "fast";
}

export interface CompatibilityBreakdown {
  readonly learnerA: string;
  readonly learnerB: string;
  readonly score: number;
  readonly scheduleOverlapHours: number;
  readonly complementaryTopics: readonly string[];
  readonly timezonePenalty: number;
  readonly paceMatch: boolean;
}

export interface StableMatchResult {
  readonly pairs: readonly [string, string][];
  readonly unmatchedLeft: readonly string[];
  readonly unmatchedRight: readonly string[];
  readonly isStable: boolean;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Score study compatibility between two learners in [0, 100].
 * Rewards overlapping available hours, complementary skill exchanges,
 * compatible pace, and small timezone separation.
 */
export function scoreLearnerCompatibility(
  a: StudyLearnerProfile,
  b: StudyLearnerProfile,
): CompatibilityBreakdown {
  const hoursB = new Set(b.availableHoursPerWeek);
  const overlap = a.availableHoursPerWeek.filter((h) => hoursB.has(h)).length;
  const scheduleScore = Math.min(40, overlap * 5);

  const bNeeds = new Set(b.needsHelpWith.map((t) => t.toLowerCase()));
  const aNeeds = new Set(a.needsHelpWith.map((t) => t.toLowerCase()));
  const aHelpsB = a.strengths.filter((t) => bNeeds.has(t.toLowerCase()));
  const bHelpsA = b.strengths.filter((t) => aNeeds.has(t.toLowerCase()));
  const complementaryTopics = [...new Set([...aHelpsB, ...bHelpsA])];

  const reciprocalBonus = aHelpsB.length > 0 && bHelpsA.length > 0 ? 15 : 0;
  const topicScore = Math.min(40, complementaryTopics.length * 10 + reciprocalBonus);

  const paceMatch = a.preferredPace === b.preferredPace;
  const paceScore = paceMatch ? 12 : 4;

  const tzDiffHours = Math.abs(a.timezoneOffsetMinutes - b.timezoneOffsetMinutes) / 60;
  const timezonePenalty = Math.min(20, tzDiffHours * 2.5);
  const score = Math.max(0, Math.min(100, scheduleScore + topicScore + paceScore + 8 - timezonePenalty));

  return {
    learnerA: a.id,
    learnerB: b.id,
    score: round4(score),
    scheduleOverlapHours: overlap,
    complementaryTopics,
    timezonePenalty: round4(timezonePenalty),
    paceMatch,
  };
}

/**
 * Run Gale-Shapley proposer-optimal stable matching between two disjoint sets.
 */
export function runGaleShapleyMatching(
  leftPreferences: Readonly<Record<string, readonly string[]>>,
  rightPreferences: Readonly<Record<string, readonly string[]>>,
): StableMatchResult {
  const leftIds = Object.keys(leftPreferences);
  const rightIds = Object.keys(rightPreferences);

  const rightRank = new Map<string, Map<string, number>>();
  for (const r of rightIds) {
    const map = new Map<string, number>();
    (rightPreferences[r] ?? []).forEach((l, i) => map.set(l, i));
    rightRank.set(r, map);
  }

  const nextProposal = new Map<string, number>();
  leftIds.forEach((l) => nextProposal.set(l, 0));

  const freeLeft: string[] = [...leftIds];
  const engagedRightToLeft = new Map<string, string>();
  const engagedLeftToRight = new Map<string, string>();

  while (freeLeft.length > 0) {
    const l = freeLeft.shift()!;
    const prefs = leftPreferences[l] ?? [];
    const idx = nextProposal.get(l) ?? 0;
    if (idx >= prefs.length) continue;

    const r = prefs[idx]!;
    nextProposal.set(l, idx + 1);

    const rRanking = rightRank.get(r);
    if (!rRanking || !rRanking.has(l)) {
      freeLeft.push(l);
      continue;
    }

    const currentPartner = engagedRightToLeft.get(r);
    if (!currentPartner) {
      engagedRightToLeft.set(r, l);
      engagedLeftToRight.set(l, r);
    } else {
      const currentRank = rRanking.get(currentPartner) ?? Number.POSITIVE_INFINITY;
      const challengerRank = rRanking.get(l) ?? Number.POSITIVE_INFINITY;
      if (challengerRank < currentRank) {
        engagedRightToLeft.set(r, l);
        engagedLeftToRight.set(l, r);
        engagedLeftToRight.delete(currentPartner);
        freeLeft.push(currentPartner);
      } else {
        freeLeft.push(l);
      }
    }
  }

  const pairs: [string, string][] = [];
  for (const l of leftIds) {
    const r = engagedLeftToRight.get(l);
    if (r) pairs.push([l, r]);
  }

  const unmatchedLeft = leftIds.filter((l) => !engagedLeftToRight.has(l));
  const unmatchedRight = rightIds.filter((r) => !engagedRightToLeft.has(r));

  const isStable = verifyMatchingStability(
    pairs,
    leftPreferences,
    rightPreferences,
  );

  return { pairs, unmatchedLeft, unmatchedRight, isStable };
}

/**
 * Verify that no blocking pair (l, r) exists where both prefer each other
 * over their current assignment (or over being unmatched).
 */
export function verifyMatchingStability(
  pairs: readonly [string, string][],
  leftPreferences: Readonly<Record<string, readonly string[]>>,
  rightPreferences: Readonly<Record<string, readonly string[]>>,
): boolean {
  const leftPartner = new Map<string, string>();
  const rightPartner = new Map<string, string>();
  for (const [l, r] of pairs) {
    leftPartner.set(l, r);
    rightPartner.set(r, l);
  }

  for (const [l, lPrefs] of Object.entries(leftPreferences)) {
    const assignedR = leftPartner.get(l);
    const assignedRankL = assignedR ? lPrefs.indexOf(assignedR) : lPrefs.length;
    const limit = assignedRankL === -1 ? lPrefs.length : assignedRankL;

    for (let i = 0; i < limit; i++) {
      const candR = lPrefs[i]!;
      const rPrefs = rightPreferences[candR] ?? [];
      const lRankInR = rPrefs.indexOf(l);
      if (lRankInR === -1) continue;

      const assignedL = rightPartner.get(candR);
      const assignedRankR = assignedL ? rPrefs.indexOf(assignedL) : rPrefs.length;
      if (lRankInR < (assignedRankR === -1 ? rPrefs.length : assignedRankR)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Build study pairs from a cohort by greedily partitioning into two halves
 * and running Gale-Shapley stable matching over compatibility rankings.
 */
export function matchStudyCohort(
  profiles: readonly StudyLearnerProfile[],
): {
  readonly matches: readonly CompatibilityBreakdown[];
  readonly byeLearnerId: string | null;
  readonly isStable: boolean;
} {
  if (profiles.length < 2) {
    return {
      matches: [],
      byeLearnerId: profiles[0]?.id ?? null,
      isStable: true,
    };
  }

  const ordered = [...profiles].sort((a, b) => a.id.localeCompare(b.id));
  const byeLearnerId = ordered.length % 2 === 1 ? ordered.pop()!.id : null;
  const half = ordered.length / 2;
  const left = ordered.slice(0, half);
  const right = ordered.slice(half);

  const pairScore = new Map<string, CompatibilityBreakdown>();
  const leftPrefs: Record<string, string[]> = {};
  const rightPrefs: Record<string, string[]> = {};

  for (const l of left) {
    const ranked = right
      .map((r) => {
        const bd = scoreLearnerCompatibility(l, r);
        pairScore.set(`${l.id}|${r.id}`, bd);
        return bd;
      })
      .sort((a, b) => b.score - a.score || a.learnerB.localeCompare(b.learnerB));
    leftPrefs[l.id] = ranked.map((x) => x.learnerB);
  }

  for (const r of right) {
    const ranked = left
      .map((l) => pairScore.get(`${l.id}|${r.id}`)!)
      .sort((a, b) => b.score - a.score || a.learnerA.localeCompare(b.learnerA));
    rightPrefs[r.id] = ranked.map((x) => x.learnerA);
  }

  const result = runGaleShapleyMatching(leftPrefs, rightPrefs);
  const matches = result.pairs.map(([l, r]) => pairScore.get(`${l}|${r}`)!);

  return { matches, byeLearnerId, isStable: result.isStable };
}
