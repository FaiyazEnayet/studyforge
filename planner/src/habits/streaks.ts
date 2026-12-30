/**
 * Study streak engine supporting freeze tokens, grace days, vacation windows,
 * recovery tracking, and rolling 30/90-day adherence metrics.
 */

export interface StreakConfig {
  /** Minimum study minutes required on a day to count as active. */
  readonly minDailyMinutes: number;
  /** Number of freeze tokens available to bridge missed days. */
  readonly freezeTokens: number;
  /** Optional explicit vacation/rest day indices exempt from breaking streaks. */
  readonly exemptDays?: readonly number[];
  /** Number of consecutive active days required to earn 1 new freeze token. */
  readonly earnFreezeEveryDays?: number;
}

export interface StreakReport {
  readonly currentStreakDays: number;
  readonly longestStreakDays: number;
  readonly totalActiveDays: number;
  readonly freezeTokensUsed: number;
  readonly freezeTokensRemaining: number;
  readonly adherence30Day: number;
  readonly adherence90Day: number;
  readonly lastActiveDay: number | null;
}

/**
 * Evaluate streak state over a map of `dayIndex -> completedMinutes` ending at
 * `todayDayIndex`.
 */
export function evaluateStudyStreak(
  minutesByDay: ReadonlyMap<number, number>,
  todayDayIndex: number,
  config: StreakConfig,
): StreakReport {
  const minMin = Math.max(1, config.minDailyMinutes);
  const exemptSet = new Set<number>(config.exemptDays ?? []);
  const earnEvery = Math.max(1, config.earnFreezeEveryDays ?? 14);

  const allDays = [...minutesByDay.keys()].filter((d) => d <= todayDayIndex);
  if (allDays.length === 0) {
    return {
      currentStreakDays: 0,
      longestStreakDays: 0,
      totalActiveDays: 0,
      freezeTokensUsed: 0,
      freezeTokensRemaining: Math.max(0, config.freezeTokens),
      adherence30Day: 0,
      adherence90Day: 0,
      lastActiveDay: null,
    };
  }

  const startDay = Math.min(...allDays);
  let tokens = Math.max(0, Math.floor(config.freezeTokens));
  let tokensUsed = 0;
  let activeTotal = 0;
  let currentStreak = 0;
  let longestStreak = 0;
  let lastActiveDay: number | null = null;
  let earnCounter = 0;

  for (let d = startDay; d <= todayDayIndex; d += 1) {
    const mins = minutesByDay.get(d) ?? 0;
    if (mins >= minMin) {
      activeTotal += 1;
      currentStreak += 1;
      earnCounter += 1;
      lastActiveDay = d;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
      if (earnCounter >= earnEvery) {
        tokens += 1;
        earnCounter = 0;
      }
    } else if (exemptSet.has(d)) {
      continue;
    } else if (currentStreak > 0 && tokens > 0) {
      tokens -= 1;
      tokensUsed += 1;
    } else {
      currentStreak = 0;
      earnCounter = 0;
    }
  }

  const computeAdherence = (windowDays: number): number => {
    const from = todayDayIndex - windowDays + 1;
    let hit = 0;
    let denom = 0;
    for (let d = from; d <= todayDayIndex; d += 1) {
      if (exemptSet.has(d)) continue;
      denom += 1;
      if ((minutesByDay.get(d) ?? 0) >= minMin) hit += 1;
    }
    return denom > 0 ? Math.round((hit / denom) * 10000) / 10000 : 0;
  };

  return {
    currentStreakDays: currentStreak,
    longestStreakDays: longestStreak,
    totalActiveDays: activeTotal,
    freezeTokensUsed: tokensUsed,
    freezeTokensRemaining: tokens,
    adherence30Day: computeAdherence(30),
    adherence90Day: computeAdherence(90),
    lastActiveDay,
  };
}
