/**
 * Domain types for the StudyForge spaced-repetition engine (FSRS, SM-2, Leitner).
 */

export type SrsAlgorithm = "fsrs" | "sm2" | "leitner";

/**
 * Review quality grade: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy.
 */
export type ReviewRating = 1 | 2 | 3 | 4;

/**
 * Learning lifecycle state for a flashcard or concept prompt.
 */
export type CardPhase = "new" | "learning" | "review" | "relearning";

/**
 * FSRS-4.5 tunable parameter weights (17 weights matching the standard curve).
 */
export interface FsrsParams {
  readonly requestRetention: number;
  readonly maximumIntervalDays: number;
  readonly enableFuzz: boolean;
  readonly weights: readonly number[];
  readonly learningStepsMinutes: readonly number[];
  readonly relearningStepsMinutes: readonly number[];
}

/**
 * Classic SM-2 scheduling state.
 */
export interface Sm2State {
  readonly repetitions: number;
  readonly easeFactor: number;
  readonly intervalDays: number;
  readonly lapses: number;
  readonly stepIndex: number;
}

/**
 * Leitner box scheduling state.
 */
export interface LeitnerState {
  readonly box: number;
  readonly maxBoxes: number;
  readonly streak: number;
  readonly lapses: number;
}

/**
 * FSRS memory state.
 */
export interface FsrsState {
  readonly stabilityDays: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly reps: number;
  readonly lapses: number;
  readonly stepIndex: number;
}

/**
 * Full persistent card record managed by the deck scheduler.
 */
export interface SrsCard {
  readonly id: string;
  readonly deckId: string;
  readonly topicId: string;
  readonly front: string;
  readonly back: string;
  readonly tags: readonly string[];
  readonly phase: CardPhase;
  readonly dueDay: number;
  readonly lastReviewDay: number | null;
  readonly createdDay: number;
  readonly suspended: boolean;
  readonly buriedUntilDay: number | null;
  readonly algorithm: SrsAlgorithm;
  readonly fsrs: FsrsState;
  readonly sm2: Sm2State;
  readonly leitner: LeitnerState;
  readonly isCloze?: boolean;
  readonly notes?: string;
}

/**
 * Immutable audit log entry recorded on every card review.
 */
export interface SrsReviewLog {
  readonly logId: string;
  readonly cardId: string;
  readonly deckId: string;
  readonly topicId: string;
  readonly algorithm: SrsAlgorithm;
  readonly rating: ReviewRating;
  readonly reviewDay: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly previousPhase: CardPhase;
  readonly nextPhase: CardPhase;
  readonly previousStability: number;
  readonly nextStability: number;
  readonly previousDifficulty: number;
  readonly nextDifficulty: number;
  readonly responseTimeMs: number;
  readonly reviewHour?: number;
}

/**
 * Preview result returned by scheduling a card across all 4 rating buttons.
 */
export interface SchedulingPreview {
  readonly rating: ReviewRating;
  readonly label: "Again" | "Hard" | "Good" | "Easy";
  readonly card: SrsCard;
  readonly log: SrsReviewLog;
  readonly intervalDays: number;
  readonly retrievability: number;
}

/**
 * Deck configuration limits and algorithm selection.
 */
export interface SrsDeck {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly algorithm: SrsAlgorithm;
  readonly newCardsPerDay: number;
  readonly maxReviewsPerDay: number;
  readonly leechThreshold: number;
  readonly requestRetention: number;
  readonly examId?: string;
  readonly examDay?: number;
}

/**
 * Daily review forecast point for workload projection charts.
 */
export interface SrsForecastPoint {
  readonly dayOffset: number;
  readonly dueNew: number;
  readonly dueLearning: number;
  readonly dueReview: number;
  readonly totalDue: number;
  readonly estimatedMinutes: number;
  readonly projectedRetention: number;
}

/**
 * Summary breakdown of a deck's current state.
 */
export interface DeckHealthSummary {
  readonly deckId: string;
  readonly totalCards: number;
  readonly newCount: number;
  readonly learningCount: number;
  readonly youngCount: number;
  readonly matureCount: number;
  readonly suspendedCount: number;
  readonly leechCount: number;
  readonly averageStabilityDays: number;
  readonly averageDifficulty: number;
  readonly averageEaseFactor: number;
  readonly dueNowCount: number;
}

/**
 * Retention and velocity statistics derived from review history logs.
 */
export interface SrsAnalyticsReport {
  readonly totalReviews: number;
  readonly uniqueCardsReviewed: number;
  readonly passRate: number;
  readonly lapseRate: number;
  readonly ratingCounts: Readonly<Record<ReviewRating, number>>;
  readonly currentStreakDays: number;
  readonly longestStreakDays: number;
  readonly averageResponseTimeMs: number;
  readonly totalReviewMinutes: number;
  readonly retentionByIntervalBucket: readonly {
    readonly bucket: string;
    readonly count: number;
    readonly passRate: number;
  }[];
  readonly retentionByHour: readonly {
    readonly hour: number;
    readonly count: number;
    readonly passRate: number;
  }[];
  readonly difficultyHistogram: readonly {
    readonly bucket: string;
    readonly count: number;
  }[];
}
