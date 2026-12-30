/**
 * Reading speed (WPM) calibrator and chapter/page pacing planner accounting
 * for text density (narrative vs textbook vs academic paper).
 */

export type ReadingGenre = "narrative" | "nonfiction" | "textbook" | "paper";

export interface ReadingSample {
  readonly wordsRead: number;
  readonly minutesElapsed: number;
  readonly genre: ReadingGenre;
}

export interface ChapterTarget {
  readonly id: string;
  readonly title: string;
  readonly pages: number;
  readonly wordsPerPage?: number;
  readonly genre: ReadingGenre;
}

export interface ChapterPacePlan {
  readonly chapterId: string;
  readonly title: string;
  readonly estimatedMinutes: number;
  readonly assignedStartDay: number;
  readonly assignedEndDay: number;
}

const GENRE_MULTIPLIER: Readonly<Record<ReadingGenre, number>> = {
  narrative: 1.0,
  nonfiction: 0.85,
  textbook: 0.55,
  paper: 0.45,
};

/**
 * Calibrate effective WPM from observed reading samples normalized to narrative speed.
 */
export function calibrateBaselineWpm(samples: readonly ReadingSample[]): number {
  const valid = samples.filter((s) => s.wordsRead > 0 && s.minutesElapsed > 0);
  if (valid.length === 0) return 240;
  let totalNormalized = 0;
  for (const s of valid) {
    const rawWpm = s.wordsRead / s.minutesElapsed;
    totalNormalized += rawWpm / GENRE_MULTIPLIER[s.genre];
  }
  return Math.round(totalNormalized / valid.length);
}

/**
 * Estimate reading time in minutes for a chapter given baseline narrative WPM.
 */
export function estimateChapterMinutes(
  chapter: ChapterTarget,
  baselineWpm = 240,
): number {
  const wpp = chapter.wordsPerPage ?? (chapter.genre === "paper" ? 650 : 320);
  const effWpm = Math.max(60, baselineWpm * GENRE_MULTIPLIER[chapter.genre]);
  return Math.max(5, Math.round((chapter.pages * wpp) / effWpm));
}

/**
 * Assign chapters sequentially across days under a daily reading minute cap.
 */
export function planChapterReadingSchedule(
  chapters: readonly ChapterTarget[],
  dailyCapMinutes: number,
  baselineWpm = 240,
  startDay = 0,
): readonly ChapterPacePlan[] {
  const cap = Math.max(15, dailyCapMinutes);
  const plans: ChapterPacePlan[] = [];
  let day = startDay;
  let remainingToday = cap;

  for (const ch of chapters) {
    const est = estimateChapterMinutes(ch, baselineWpm);
    const assignedStartDay = day;
    let left = est;
    while (left > remainingToday) {
      left -= remainingToday;
      day += 1;
      remainingToday = cap;
    }
    remainingToday -= left;
    const assignedEndDay = day;
    if (remainingToday <= 0) {
      day += 1;
      remainingToday = cap;
    }
    plans.push({
      chapterId: ch.id,
      title: ch.title,
      estimatedMinutes: est,
      assignedStartDay,
      assignedEndDay,
    });
  }

  return plans;
}
