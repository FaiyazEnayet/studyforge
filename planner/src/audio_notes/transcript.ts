import type { SubtitleCue } from "./subtitles.js";

export interface TranscriptChapter {
  index: number;
  startMs: number;
  endMs: number;
  title: string;
  cueCount: number;
  keywords: string[];
  text: string;
}

export interface KeywordFrequency {
  term: string;
  count: number;
  densityPer1000: number;
}

export interface PlaybackEstimate {
  rawDurationMinutes: number;
  effectiveDurationMinutes: number;
  timeSavedMinutes: number;
  speed: number;
  noteBufferMinutes: number;
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "into", "about", "which",
  "your", "have", "been", "were", "they", "them", "then", "than", "just", "like",
  "know", "going", "right", "okay", "yeah", "what", "when", "where", "here", "there",
  "also", "very", "more", "some", "will", "would", "could", "should", "because",
]);

export function extractTranscriptKeywords(
  text: string,
  topN = 10,
): KeywordFrequency[] {
  const matches = text.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  const totalWords = matches.length;
  const counts = new Map<string, number>();

  for (const w of matches) {
    if (STOPWORDS.has(w)) {
      continue;
    }
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, topN)
    .map(([term, count]) => ({
      term,
      count,
      densityPer1000:
        totalWords === 0 ? 0 : Math.round((count / totalWords) * 1000 * 100) / 100,
    }));
}

export function alignTextToTimestamps(
  lines: ReadonlyArray<string>,
  totalDurationMs: number,
): SubtitleCue[] {
  const cleaned = lines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (cleaned.length === 0 || totalDurationMs <= 0) {
    return [];
  }
  const weights = cleaned.map((l) => Math.max(1, l.split(/\s+/).length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const cues: SubtitleCue[] = [];
  let cursor = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const lineText = cleaned[i] ?? "";
    const weight = weights[i] ?? 1;
    const share =
      i === cleaned.length - 1
        ? totalDurationMs - cursor
        : Math.round((totalDurationMs * weight) / totalWeight);
    const endMs = Math.min(totalDurationMs, cursor + Math.max(1, share));
    cues.push({
      index: i + 1,
      startMs: cursor,
      endMs,
      text: lineText,
    });
    cursor = endMs;
  }
  return cues;
}

export function segmentTranscriptChapters(
  cues: ReadonlyArray<SubtitleCue>,
  pauseThresholdMs = 5000,
  minChapterCues = 2,
): TranscriptChapter[] {
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  const firstCue = sorted[0];
  if (!firstCue) {
    return [];
  }
  const groups: SubtitleCue[][] = [[firstCue]];

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const currentGroup = groups[groups.length - 1];
    if (!prev || !curr || !currentGroup) {
      continue;
    }
    const gap = curr.startMs - prev.endMs;
    if (gap >= pauseThresholdMs && currentGroup.length >= minChapterCues) {
      groups.push([curr]);
    } else {
      currentGroup.push(curr);
    }
  }

  return groups.map((group, idx) => {
    const startCue = group[0]!;
    const endCue = group[group.length - 1]!;
    const text = group.map((g) => g.text).join(" ");
    const keywords = extractTranscriptKeywords(text, 4).map((k) => k.term);
    const title = keywords.length > 0 ? keywords.slice(0, 2).join(" / ") : `Chapter ${idx + 1}`;
    return {
      index: idx + 1,
      startMs: startCue.startMs,
      endMs: endCue.endMs,
      title,
      cueCount: group.length,
      keywords,
      text,
    };
  });
}

export function estimatePlaybackTime(
  rawDurationMinutes: number,
  speed: number,
  pauseFactor = 0.12,
): PlaybackEstimate {
  const safeDuration = Math.max(0, rawDurationMinutes);
  const safeSpeed = Math.max(0.5, Math.min(3.5, speed));
  const listeningMinutes = safeDuration / safeSpeed;
  const noteBufferMinutes = safeDuration * Math.max(0, pauseFactor);
  const effectiveDurationMinutes = listeningMinutes + noteBufferMinutes;
  return {
    rawDurationMinutes: Math.round(safeDuration * 100) / 100,
    effectiveDurationMinutes: Math.round(effectiveDurationMinutes * 100) / 100,
    timeSavedMinutes: Math.round((safeDuration - listeningMinutes) * 100) / 100,
    speed: safeSpeed,
    noteBufferMinutes: Math.round(noteBufferMinutes * 100) / 100,
  };
}
