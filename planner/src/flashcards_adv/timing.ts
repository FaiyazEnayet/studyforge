/**
 * Audio and phonetic flashcard timing planner for listening drills,
 * shadowing cycles, pause buffers, and session duration estimation.
 */

export interface AudioCardItem {
  readonly cardId: string;
  readonly promptText: string;
  readonly answerText: string;
  readonly audioDurationSec?: number;
  readonly syllableCount?: number;
  readonly difficulty?: number;
}

export interface AudioTimingPolicy {
  readonly wordsPerMinute: number;
  readonly playbackRate: number;
  readonly thinkPauseSec: number;
  readonly shadowingRepeats: number;
  readonly shadowGapFactor: number;
  readonly transitionGapSec: number;
}

export interface CardTimingPlan {
  readonly cardId: string;
  readonly promptSec: number;
  readonly thinkPauseSec: number;
  readonly answerSec: number;
  readonly shadowingSec: number;
  readonly totalSec: number;
}

export interface AudioSessionTimingSummary {
  readonly cards: readonly CardTimingPlan[];
  readonly totalSeconds: number;
  readonly totalMinutes: number;
  readonly fitsBudget: boolean;
  readonly selectedCount: number;
  readonly deferredCardIds: readonly string[];
}

export const DEFAULT_AUDIO_TIMING_POLICY: AudioTimingPolicy = {
  wordsPerMinute: 135,
  playbackRate: 1.0,
  thinkPauseSec: 3.0,
  shadowingRepeats: 1,
  shadowGapFactor: 1.15,
  transitionGapSec: 1.0,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

/**
 * Estimate spoken duration in seconds for a text segment.
 */
export function estimateSpokenDurationSec(
  text: string,
  wordsPerMinute = 135,
  playbackRate = 1.0,
): number {
  const words = countWords(text);
  if (words === 0) return 0;
  const wpm = Math.max(40, wordsPerMinute);
  const rate = Math.max(0.5, Math.min(3.0, playbackRate));
  const raw = (words / wpm) * 60;
  return round2(Math.max(0.6, raw / rate));
}

/**
 * Compute per-card timing segments including think pause and shadowing repeats.
 */
export function planAudioCardTiming(
  card: AudioCardItem,
  policy: AudioTimingPolicy = DEFAULT_AUDIO_TIMING_POLICY,
): CardTimingPlan {
  const promptSec =
    card.audioDurationSec !== undefined
      ? round2(Math.max(0.5, card.audioDurationSec / Math.max(0.5, policy.playbackRate)))
      : estimateSpokenDurationSec(card.promptText, policy.wordsPerMinute, policy.playbackRate);

  const answerSec = estimateSpokenDurationSec(
    card.answerText,
    policy.wordsPerMinute,
    policy.playbackRate,
  );

  const diffScale = 1 + Math.max(0, Math.min(1, card.difficulty ?? 0.3)) * 0.5;
  const thinkPauseSec = round2(policy.thinkPauseSec * diffScale);
  const repeats = Math.max(0, Math.floor(policy.shadowingRepeats));
  const shadowingSec = round2(repeats * answerSec * policy.shadowGapFactor);
  const totalSec = round2(promptSec + thinkPauseSec + answerSec + shadowingSec + policy.transitionGapSec);

  return {
    cardId: card.cardId,
    promptSec,
    thinkPauseSec,
    answerSec,
    shadowingSec,
    totalSec,
  };
}

/**
 * Pack audio cards into a time budget (in minutes) and report deferred cards.
 */
export function planAudioStudySession(
  cards: readonly AudioCardItem[],
  budgetMinutes: number,
  policy: AudioTimingPolicy = DEFAULT_AUDIO_TIMING_POLICY,
): AudioSessionTimingSummary {
  const budgetSec = Math.max(0, budgetMinutes * 60);
  const planned: CardTimingPlan[] = [];
  const deferredCardIds: string[] = [];
  let running = 0;

  for (const card of cards) {
    const timing = planAudioCardTiming(card, policy);
    if (running + timing.totalSec <= budgetSec) {
      planned.push(timing);
      running += timing.totalSec;
    } else {
      deferredCardIds.push(card.cardId);
    }
  }

  return {
    cards: planned,
    totalSeconds: round2(running),
    totalMinutes: round2(running / 60),
    fitsBudget: deferredCardIds.length === 0,
    selectedCount: planned.length,
    deferredCardIds,
  };
}
