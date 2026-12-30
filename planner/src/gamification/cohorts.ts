/**
 * Privacy-preserving leaderboard cohorts using anonymized handles, opt-in
 * brackets, and percentile bands instead of raw public rankings.
 */

import { sha256Hex } from "../core/crypto.js";

export interface CohortParticipant {
  readonly userId: string;
  readonly optedIn: boolean;
  readonly weeklyScore: number;
  readonly bracket: "bronze" | "silver" | "gold" | "platinum";
}

export interface AnonymizedLeaderboardRow {
  readonly alias: string;
  readonly bracket: CohortParticipant["bracket"];
  readonly percentileBand: "top_10" | "top_25" | "top_50" | "building";
  readonly scoreBucket: string;
}

export interface CohortSummary {
  readonly bracket: CohortParticipant["bracket"];
  readonly participantCount: number;
  readonly suppressedForPrivacy: boolean;
  readonly rows: readonly AnonymizedLeaderboardRow[];
}

/**
 * Derive a deterministic pseudonymous alias for a cohort participant.
 */
export function anonymizeParticipantHandle(userId: string, salt: string): string {
  const digest = sha256Hex(`${salt}:${userId}`);
  return `learner-${digest.slice(0, 6)}`;
}

/**
 * Build a privacy-preserving cohort leaderboard. If a bracket has fewer than
 * `minCohortSize` opted-in learners, individual rows are suppressed to prevent
 * re-identification.
 */
export function buildPrivacyCohortLeaderboard(
  participants: readonly CohortParticipant[],
  bracket: CohortParticipant["bracket"],
  salt: string,
  minCohortSize = 5,
): CohortSummary {
  const eligible = participants
    .filter((p) => p.optedIn && p.bracket === bracket)
    .sort((a, b) => b.weeklyScore - a.weeklyScore || a.userId.localeCompare(b.userId));

  if (eligible.length < minCohortSize) {
    return {
      bracket,
      participantCount: eligible.length,
      suppressedForPrivacy: true,
      rows: [],
    };
  }

  const rows: AnonymizedLeaderboardRow[] = eligible.map((p, idx) => {
    const pct = (idx + 1) / eligible.length;
    let percentileBand: AnonymizedLeaderboardRow["percentileBand"] = "building";
    if (pct <= 0.1) percentileBand = "top_10";
    else if (pct <= 0.25) percentileBand = "top_25";
    else if (pct <= 0.5) percentileBand = "top_50";

    const lower = Math.floor(p.weeklyScore / 50) * 50;
    const scoreBucket = `${lower}-${lower + 49}`;

    return {
      alias: anonymizeParticipantHandle(p.userId, salt),
      bracket,
      percentileBand,
      scoreBucket,
    };
  });

  return {
    bracket,
    participantCount: eligible.length,
    suppressedForPrivacy: false,
    rows,
  };
}
