/**
 * Interleaved practice scheduler that alternates topics to reduce blocked
 * repetition, respects context-switch penalties, and targets desirable
 * difficulty recall windows.
 */

export interface PracticeCardItem {
  readonly cardId: string;
  readonly topic: string;
  readonly estimatedRecall: number; // 0..1
  readonly dueUrgency: number; // higher = more urgent
}

export interface InterleavedQueueItem {
  readonly position: number;
  readonly cardId: string;
  readonly topic: string;
  readonly estimatedRecall: number;
  readonly switchedTopic: boolean;
  readonly selectionScore: number;
}

export interface InterleavingSummary {
  readonly queue: readonly InterleavedQueueItem[];
  readonly switchCount: number;
  readonly switchRate: number;
  readonly avgRecallInDesirableBand: number;
}

/**
 * Score desirability of practicing a card given current recall probability.
 * Peaks around recall = 0.72 (desirable difficulty sweet spot).
 */
export function scoreDesirableDifficulty(estimatedRecall: number): number {
  const r = Math.max(0, Math.min(1, estimatedRecall));
  const dist = r - 0.72;
  return Math.round(Math.exp(-(dist * dist) / (2 * 0.18 * 0.18)) * 10000) / 10000;
}

/**
 * Order practice cards to interleave topics while balancing urgency and
 * desirable difficulty.
 */
export function buildInterleavedPracticeQueue(
  cards: readonly PracticeCardItem[],
  options?: {
    readonly maxConsecutiveSameTopic?: number;
    readonly switchBonus?: number;
  },
): InterleavingSummary {
  const maxSame = Math.max(1, options?.maxConsecutiveSameTopic ?? 2);
  const switchBonus = options?.switchBonus ?? 0.35;
  const remaining = [...cards];
  const queue: InterleavedQueueItem[] = [];
  let prevTopic: string | null = null;
  let consecutiveSame = 0;
  let switchCount = 0;
  let bandHits = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i]!;
      const dd = scoreDesirableDifficulty(c.estimatedRecall);
      const isSwitch = prevTopic !== null && c.topic !== prevTopic;
      const overloadPenalty =
        prevTopic === c.topic && consecutiveSame >= maxSame ? -1.5 : 0;
      const score = c.dueUrgency * 0.5 + dd * 0.4 + (isSwitch ? switchBonus : 0) + overloadPenalty;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0]!;
    const switchedTopic = prevTopic !== null && chosen.topic !== prevTopic;
    if (switchedTopic) {
      switchCount++;
      consecutiveSame = 1;
    } else {
      consecutiveSame = prevTopic === null ? 1 : consecutiveSame + 1;
    }
    if (chosen.estimatedRecall >= 0.55 && chosen.estimatedRecall <= 0.85) {
      bandHits++;
    }

    queue.push({
      position: queue.length + 1,
      cardId: chosen.cardId,
      topic: chosen.topic,
      estimatedRecall: chosen.estimatedRecall,
      switchedTopic,
      selectionScore: Math.round(bestScore * 10000) / 10000,
    });
    prevTopic = chosen.topic;
  }

  return {
    queue,
    switchCount,
    switchRate:
      queue.length <= 1
        ? 0
        : Math.round((switchCount / (queue.length - 1)) * 10000) / 10000,
    avgRecallInDesirableBand:
      queue.length === 0 ? 0 : Math.round((bandHits / queue.length) * 10000) / 10000,
  };
}
