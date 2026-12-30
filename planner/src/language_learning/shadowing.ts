/**
 * Shadowing and listening session timer generating listen/repeat/review
 * segment timelines from clip durations.
 */

export interface ShadowingSegment {
  readonly index: number;
  readonly clipId: string;
  readonly phase: "listen" | "shadow_repeat" | "pause_recall";
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
}

export interface ShadowingSessionPlan {
  readonly segments: readonly ShadowingSegment[];
  readonly totalDurationSec: number;
  readonly clipCount: number;
}

export function buildShadowingSessionPlan(
  clips: readonly { readonly id: string; readonly durationSec: number }[],
  repeatsPerClip = 2,
  recallPauseFactor = 0.5,
): ShadowingSessionPlan {
  const segments: ShadowingSegment[] = [];
  let cursor = 0;
  let index = 0;

  for (const clip of clips) {
    const dur = Math.max(1, clip.durationSec);
    segments.push({
      index: ++index,
      clipId: clip.id,
      phase: "listen",
      startSec: cursor,
      endSec: cursor + dur,
      durationSec: dur,
    });
    cursor += dur;

    for (let r = 0; r < Math.max(1, repeatsPerClip); r++) {
      segments.push({
        index: ++index,
        clipId: clip.id,
        phase: "shadow_repeat",
        startSec: cursor,
        endSec: cursor + dur,
        durationSec: dur,
      });
      cursor += dur;
    }

    const pause = Math.round(dur * Math.max(0, recallPauseFactor) * 10) / 10;
    if (pause > 0) {
      segments.push({
        index: ++index,
        clipId: clip.id,
        phase: "pause_recall",
        startSec: cursor,
        endSec: cursor + pause,
        durationSec: pause,
      });
      cursor += pause;
    }
  }

  return {
    segments,
    totalDurationSec: Math.round(cursor * 10) / 10,
    clipCount: clips.length,
  };
}
