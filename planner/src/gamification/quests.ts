/**
 * Balanced achievement/quest evaluator, seasonal study challenges, and
 * burnout-safe rest-day recovery bonuses.
 */

export interface LearnerActivityStats {
  readonly totalMinutesStudied: number;
  readonly completedSessions: number;
  readonly spacedReviewsCompleted: number;
  readonly distinctCoursesCovered: number;
  readonly activeDays: number;
  readonly intentionalRestDays: number;
  readonly maxConsecutiveStudyDays: number;
}

export interface QuestDefinition {
  readonly id: string;
  readonly title: string;
  readonly category: "consistency" | "mastery" | "breadth" | "recovery";
  readonly metric: keyof LearnerActivityStats;
  readonly targetValue: number;
  readonly xpReward: number;
}

export interface QuestStatus {
  readonly questId: string;
  readonly title: string;
  readonly category: QuestDefinition["category"];
  readonly currentValue: number;
  readonly targetValue: number;
  readonly completed: boolean;
  readonly progressRatio: number;
  readonly xpReward: number;
}

export interface SeasonalChallengeSummary {
  readonly seasonName: string;
  readonly completedQuests: number;
  readonly totalQuests: number;
  readonly totalXpEarned: number;
  readonly restBonusUnlocked: boolean;
  readonly statuses: readonly QuestStatus[];
}

export const DEFAULT_SEASON_QUESTS: readonly QuestDefinition[] = [
  {
    id: "q_focus_600",
    title: "Ten Hours of Focused Work",
    category: "consistency",
    metric: "totalMinutesStudied",
    targetValue: 600,
    xpReward: 250,
  },
  {
    id: "q_reviews_100",
    title: "Century of Active Recall",
    category: "mastery",
    metric: "spacedReviewsCompleted",
    targetValue: 100,
    xpReward: 200,
  },
  {
    id: "q_breadth_3",
    title: "Cross-Course Balance",
    category: "breadth",
    metric: "distinctCoursesCovered",
    targetValue: 3,
    xpReward: 150,
  },
  {
    id: "q_recovery_2",
    title: "Sustainable Rest Days",
    category: "recovery",
    metric: "intentionalRestDays",
    targetValue: 2,
    xpReward: 180,
  },
];

/**
 * Evaluate a list of quests against a learner's activity snapshot.
 */
export function evaluateQuests(
  stats: LearnerActivityStats,
  quests: readonly QuestDefinition[] = DEFAULT_SEASON_QUESTS,
): readonly QuestStatus[] {
  return quests.map((q) => {
    const currentValue = Math.max(0, stats[q.metric]);
    const completed = currentValue >= q.targetValue;
    return {
      questId: q.id,
      title: q.title,
      category: q.category,
      currentValue,
      targetValue: q.targetValue,
      completed,
      progressRatio:
        q.targetValue <= 0
          ? 1
          : Math.round(Math.min(1, currentValue / q.targetValue) * 10000) / 10000,
      xpReward: q.xpReward,
    };
  });
}

/**
 * Evaluate a seasonal study challenge and check whether balanced rest-day
 * recovery bonus is unlocked.
 */
export function evaluateSeasonalChallenge(
  seasonName: string,
  stats: LearnerActivityStats,
  quests: readonly QuestDefinition[] = DEFAULT_SEASON_QUESTS,
): SeasonalChallengeSummary {
  const statuses = evaluateQuests(stats, quests);
  const completed = statuses.filter((s) => s.completed);
  const restBonusUnlocked =
    stats.intentionalRestDays >= 1 && stats.maxConsecutiveStudyDays <= 6;
  const totalXpEarned =
    completed.reduce((s, q) => s + q.xpReward, 0) + (restBonusUnlocked ? 100 : 0);

  return {
    seasonName,
    completedQuests: completed.length,
    totalQuests: quests.length,
    totalXpEarned,
    restBonusUnlocked,
    statuses,
  };
}
