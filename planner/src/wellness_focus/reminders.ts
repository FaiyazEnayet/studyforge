/**
 * Hydration, movement/posture, and eye-rest (20-20-20) break reminder scheduler.
 */

export interface WellnessReminder {
  readonly minuteOffset: number;
  readonly kind: "eye_rest" | "hydration" | "posture_stretch";
  readonly message: string;
}

export function buildWellnessReminderSchedule(
  sessionMinutes: number,
  options?: {
    readonly eyeRestEveryMin?: number;
    readonly hydrationEveryMin?: number;
    readonly postureEveryMin?: number;
  },
): readonly WellnessReminder[] {
  const dur = Math.max(0, Math.round(sessionMinutes));
  const eye = Math.max(10, options?.eyeRestEveryMin ?? 20);
  const hydro = Math.max(20, options?.hydrationEveryMin ?? 45);
  const posture = Math.max(25, options?.postureEveryMin ?? 60);

  const out: WellnessReminder[] = [];
  for (let m = eye; m < dur; m += eye) {
    out.push({
      minuteOffset: m,
      kind: "eye_rest",
      message: "Look 20 feet away for 20 seconds.",
    });
  }
  for (let m = hydro; m < dur; m += hydro) {
    out.push({
      minuteOffset: m,
      kind: "hydration",
      message: "Drink a glass of water.",
    });
  }
  for (let m = posture; m < dur; m += posture) {
    out.push({
      minuteOffset: m,
      kind: "posture_stretch",
      message: "Stand, roll shoulders, and stretch for 2 minutes.",
    });
  }
  return out.sort((a, b) => a.minuteOffset - b.minuteOffset || a.kind.localeCompare(b.kind));
}
