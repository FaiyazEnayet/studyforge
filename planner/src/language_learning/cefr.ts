/**
 * Vocabulary frequency tiering and CEFR proficiency level estimator
 * (A1, A2, B1, B2, C1, C2).
 */

export type CefrLevel = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export interface VocabItem {
  readonly lemma: string;
  readonly frequencyRank: number; // 1 = most frequent
  readonly mastered: boolean;
}

export interface FrequencyTierSummary {
  readonly cefr: CefrLevel;
  readonly total: number;
  readonly mastered: number;
  readonly masteryRatio: number;
}

/**
 * Map corpus frequency rank to approximate CEFR tier.
 */
export function frequencyRankToCefr(rank: number): CefrLevel {
  if (rank <= 500) return "A1";
  if (rank <= 1500) return "A2";
  if (rank <= 3000) return "B1";
  if (rank <= 5500) return "B2";
  if (rank <= 9000) return "C1";
  return "C2";
}

/**
 * Summarize mastery across CEFR tiers and estimate current active level.
 */
export function estimateCefrProfile(vocab: readonly VocabItem[]): {
  readonly estimatedLevel: CefrLevel;
  readonly tiers: readonly FrequencyTierSummary[];
} {
  const order: readonly CefrLevel[] = ["A1", "A2", "B1", "B2", "C1", "C2"];
  const map = new Map<CefrLevel, { total: number; mastered: number }>();
  order.forEach((lvl) => map.set(lvl, { total: 0, mastered: 0 }));

  for (const item of vocab) {
    const lvl = frequencyRankToCefr(Math.max(1, item.frequencyRank));
    const row = map.get(lvl)!;
    row.total += 1;
    if (item.mastered) row.mastered += 1;
  }

  const tiers: FrequencyTierSummary[] = order.map((cefr) => {
    const row = map.get(cefr)!;
    return {
      cefr,
      total: row.total,
      mastered: row.mastered,
      masteryRatio:
        row.total === 0 ? 0 : Math.round((row.mastered / row.total) * 10000) / 10000,
    };
  });

  let estimatedLevel: CefrLevel = "A1";
  for (const t of tiers) {
    if (t.total > 0 && t.masteryRatio >= 0.75) {
      estimatedLevel = t.cefr;
    } else if (t.total > 0) {
      break;
    }
  }
  return { estimatedLevel, tiers };
}
