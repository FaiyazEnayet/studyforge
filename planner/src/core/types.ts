/**
 * Core domain types for the StudyForge TypeScript schedule planner.
 *
 * These types mirror the Python models in `studyforge.schedule_diagnostics`
 * and `studyforge.icalendar` while extending them with exam planning,
 * forgetting-curve state, constraint rules, focus profiles, and UI state.
 */

export type DiagnosticKind = "overlap" | "fatigue_run" | "missed_deadline" | "tight_deadline";

export type DiagnosticSeverity = "error" | "warning";

/**
 * Single scheduled study session in minutes since day start.
 * Matches `studyforge.schedule_diagnostics.ScheduledBlock`.
 */
export interface ScheduledBlock {
  readonly blockId: string;
  readonly topicId: string;
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly deadlineDay?: number | null;
  readonly examId?: string;
  readonly label?: string;
  readonly difficulty?: number;
  readonly locked?: boolean;
  readonly completed?: boolean;
  readonly kind?: "study" | "review" | "practice" | "mock_exam" | "break";
  readonly energyTag?: EnergyLevel;
  readonly notes?: string;
}

/**
 * Single detected conflict, fatigue violation, or deadline warning.
 * Matches `studyforge.schedule_diagnostics.ScheduleIssue`.
 */
export interface ScheduleIssue {
  readonly kind: DiagnosticKind;
  readonly severity: DiagnosticSeverity;
  readonly dayIndex: number;
  readonly blockIds: readonly string[];
  readonly detail: string;
}

/**
 * Diagnostic summary across a scheduled study plan.
 * Matches `studyforge.schedule_diagnostics.ScheduleDiagnosticsReport`.
 */
export interface ScheduleDiagnosticsReport {
  readonly nBlocks: number;
  readonly totalMinutes: number;
  readonly activeDays: number;
  readonly maxDailyMinutes: number;
  readonly dailyLoadCv: number;
  readonly issues: readonly ScheduleIssue[];
  readonly isClean: boolean;
}

/**
 * Options controlling `diagnoseSchedule`.
 */
export interface DiagnoseOptions {
  readonly maxConsecutiveMinutes?: number;
  readonly minBreakMinutes?: number;
  readonly minDeadlineBufferDays?: number;
}

/**
 * One planned session to place on an iCalendar `.ics` export.
 * Matches `studyforge.icalendar.CalendarSession`.
 */
export interface CalendarSession {
  readonly day: number;
  readonly topic: string;
  readonly minutes: number;
  readonly exams?: readonly string[];
}

/**
 * Options controlling `buildICalendar`.
 */
export interface ICalendarExportOptions {
  /** Calendar date for plan day 0 in YYYY-MM-DD format. */
  readonly day0: string;
  /** Daily start time in 24-hour HH:MM format. Defaults to "09:00". */
  readonly startTime?: string;
  /** Break minutes inserted between consecutive sessions on a day. Defaults to 5. */
  readonly breakMinutes?: number;
  /** Explicit UTC timestamp (Date or ISO string) for deterministic DTSTAMP output. */
  readonly dtstamp?: Date | string;
  /** Display name written to X-WR-CALNAME. */
  readonly calendarName?: string;
}

/**
 * Parsed VEVENT from an imported RFC 5545 `.ics` file.
 */
export interface ParsedCalendarEvent {
  readonly uid: string;
  readonly summary: string;
  readonly description: string;
  readonly dtstart: string;
  readonly dtend: string;
  readonly dtstamp: string;
  readonly categories: readonly string[];
  readonly status: string;
  readonly transp: string;
  readonly sequence: number;
  readonly rrule?: string;
  readonly location?: string;
  readonly rawProperties: Readonly<Record<string, string>>;
}

/**
 * Parsed VCALENDAR container from an imported RFC 5545 `.ics` file.
 */
export interface ParsedCalendar {
  readonly version: string;
  readonly prodId: string;
  readonly calScale: string;
  readonly method: string;
  readonly calendarName: string;
  readonly events: readonly ParsedCalendarEvent[];
  readonly warnings: readonly string[];
}

/**
 * Recurrence rule components supported by the RRULE expander.
 */
export type RecurrenceFreq = "DAILY" | "WEEKLY" | "MONTHLY";

export type WeekdayCode = "SU" | "MO" | "TU" | "WE" | "TH" | "FR" | "SA";

export interface RecurrenceRule {
  readonly freq: RecurrenceFreq;
  readonly interval: number;
  readonly count?: number;
  readonly until?: string;
  readonly byDay: readonly WeekdayCode[];
  readonly byMonthDay: readonly number[];
}

/**
 * ISO calendar date tuple with 1-based month and day.
 */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/**
 * 24-hour wall clock time tuple.
 */
export interface ClockTime {
  readonly hour: number;
  readonly minute: number;
}

/**
 * Topic inside an exam syllabus.
 */
export interface TopicSpec {
  readonly id: string;
  readonly name: string;
  readonly examId: string;
  readonly examName: string;
  readonly difficulty: number;
  readonly weight: number;
  readonly deadlineDay: number;
  readonly prerequisites?: readonly string[];
  readonly initialStabilityDays?: number;
  readonly estimatedMinutes?: number;
  readonly energyTag?: EnergyLevel;
  readonly tags?: readonly string[];
}

/**
 * Exam specification mirroring StudyForge's `exams.yaml`.
 */
export interface ExamSpec {
  readonly id: string;
  readonly name: string;
  readonly day: number;
  readonly topics: readonly TopicSpec[];
  readonly color?: string;
  readonly weight?: number;
}

/**
 * Study scenario configuration loaded from presets or YAML.
 */
export interface StudyScenario {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly dailyBudgetMinutes: number;
  readonly sessionMinutes: number;
  readonly breakMinutes: number;
  readonly restDays: readonly number[];
  readonly dayStartMinute: number;
  readonly dayEndMinute: number;
  readonly horizonDays: number;
  readonly exams: readonly ExamSpec[];
  readonly busyWindows?: readonly BusyWindow[];
  readonly energyProfile?: EnergyProfileId;
}

/**
 * Unavailable time window on a specific day (class, work shift, sleep).
 */
export interface BusyWindow {
  readonly id: string;
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly label: string;
  readonly recurring?: boolean;
}

/**
 * Retention curve family identifiers.
 */
export type CurveModelId = "exponential" | "power" | "ebbinghaus" | "double_exponential";

/**
 * Parameters for a single topic's forgetting curve.
 */
export interface CurveParams {
  readonly model: CurveModelId;
  /** Primary stability parameter in days (higher means slower decay). */
  readonly stabilityDays: number;
  /** Power-law exponent or double-exponential fast decay multiplier. */
  readonly shape?: number;
  /** Floor asymptote retention probability in [0, 0.5]. */
  readonly floor?: number;
  /** Blend weight for double-exponential model in [0, 1]. */
  readonly fastWeight?: number;
}

/**
 * Historical recall observation used to calibrate stability.
 */
export interface RecallObservation {
  readonly topicId: string;
  readonly elapsedDays: number;
  readonly recalled: number;
  readonly difficulty?: number;
  readonly reviewCount?: number;
  readonly weight?: number;
}

/**
 * Result of calibrating forgetting-curve stability on observations.
 */
export interface CalibrationResult {
  readonly model: CurveModelId;
  readonly stabilityDays: number;
  readonly shape: number;
  readonly brierScore: number;
  readonly logLoss: number;
  readonly rmse: number;
  readonly observationCount: number;
  readonly converged: boolean;
  readonly iterations: number;
}

/**
 * Per-topic projected recall score on its exam day.
 */
export interface TopicRecallProjection {
  readonly topicId: string;
  readonly topicName: string;
  readonly examId: string;
  readonly examName: string;
  readonly deadlineDay: number;
  readonly weight: number;
  readonly reviewCount: number;
  readonly totalMinutes: number;
  readonly stabilityDays: number;
  readonly recallProbability: number;
  readonly riskTier: "strong" | "moderate" | "at_risk" | "critical";
}

/**
 * Per-exam aggregated readiness projection.
 */
export interface ExamReadinessProjection {
  readonly examId: string;
  readonly examName: string;
  readonly examDay: number;
  readonly weightedRecall: number;
  readonly minTopicRecall: number;
  readonly totalStudyMinutes: number;
  readonly topicCount: number;
  readonly weakestTopicId: string | null;
  readonly topics: readonly TopicRecallProjection[];
}

/**
 * Full forgetting-curve readiness snapshot for a study plan.
 */
export interface PlanReadinessReport {
  readonly overallWeightedRecall: number;
  readonly meanExamRecall: number;
  readonly exams: readonly ExamReadinessProjection[];
  readonly weakestTopics: readonly TopicRecallProjection[];
}

/**
 * Cognitive energy level descriptor.
 */
export type EnergyLevel = "low" | "medium" | "high" | "peak";

/**
 * Supported circadian focus profiles.
 */
export type EnergyProfileId = "morning_lark" | "balanced" | "night_owl" | "split_shift";

/**
 * Hourly energy score profile across 24 hours.
 */
export interface EnergyProfile {
  readonly id: EnergyProfileId;
  readonly name: string;
  readonly description: string;
  readonly hourlyScores: readonly number[];
  readonly peakWindow: readonly [number, number];
}

/**
 * Pomodoro or deep-work block preset.
 */
export interface FocusProtocol {
  readonly id: string;
  readonly name: string;
  readonly workMinutes: number;
  readonly shortBreakMinutes: number;
  readonly longBreakMinutes: number;
  readonly cyclesBeforeLongBreak: number;
  readonly description: string;
}

/**
 * Result of packing a study budget into Pomodoro/focus blocks.
 */
export interface PackedFocusSession {
  readonly index: number;
  readonly dayIndex: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly durationMinutes: number;
  readonly type: "work" | "short_break" | "long_break";
  readonly cycle: number;
}

/**
 * Result of running a scheduler algorithm.
 */
export interface ScheduledPlanResult {
  readonly blocks: readonly ScheduledBlock[];
  readonly diagnostics: ScheduleDiagnosticsReport;
  readonly readiness: PlanReadinessReport;
  readonly objectiveScore: number;
  readonly solverName: string;
  readonly iterations: number;
  readonly feasible: boolean;
  readonly notes: readonly string[];
}

/**
 * Options for the greedy and local search schedulers.
 */
export interface SchedulerOptions {
  readonly maxConsecutiveMinutes?: number;
  readonly minBreakMinutes?: number;
  readonly minDeadlineBufferDays?: number;
  readonly maxSessionsPerTopicPerDay?: number;
  readonly spacingPenaltyWeight?: number;
  readonly loadBalanceWeight?: number;
  readonly seed?: number;
  readonly localSearchIterations?: number;
  readonly curveModel?: CurveModelId;
  readonly respectBusyWindows?: boolean;
  readonly respectPrerequisites?: boolean;
}

/**
 * Schedule diff summary comparing baseline vs candidate plans.
 */
export interface ScheduleDiff {
  readonly added: readonly ScheduledBlock[];
  readonly removed: readonly ScheduledBlock[];
  readonly moved: readonly BlockMove[];
  readonly resized: readonly BlockResize[];
  readonly unchangedCount: number;
  readonly totalMinutesDelta: number;
  readonly activeDaysDelta: number;
  readonly issueCountDelta: number;
  readonly errorCountDelta: number;
  readonly warningCountDelta: number;
  readonly dailyLoadCvDelta: number;
}

export interface BlockMove {
  readonly blockId: string;
  readonly fromDay: number;
  readonly toDay: number;
  readonly fromStart: number;
  readonly toStart: number;
  readonly fromEnd: number;
  readonly toEnd: number;
}

export interface BlockResize {
  readonly blockId: string;
  readonly dayIndex: number;
  readonly fromDuration: number;
  readonly toDuration: number;
}

/**
 * Theme palette descriptor for SVG/HTML renderers.
 */
export type ThemeId = "light" | "dark" | "high_contrast" | "paper";

export interface ThemePalette {
  readonly id: ThemeId;
  readonly name: string;
  readonly background: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly border: string;
  readonly text: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly error: string;
  readonly errorSoft: string;
  readonly warning: string;
  readonly warningSoft: string;
  readonly success: string;
  readonly successSoft: string;
  readonly examColors: readonly string[];
  readonly gridLine: string;
  readonly restHatch: string;
}

/**
 * Filters applied to the interactive UI schedule view.
 */
export interface ScheduleFilterState {
  readonly query: string;
  readonly examIds: readonly string[];
  readonly severities: readonly DiagnosticSeverity[];
  readonly dayStart: number | null;
  readonly dayEnd: number | null;
  readonly showCompleted: boolean;
  readonly showLockedOnly: boolean;
  readonly sortBy: "chronological" | "duration" | "topic" | "deadline";
}

/**
 * Complete immutable state managed by the browser planner store.
 */
export interface PlannerUiState {
  readonly scenarioId: string;
  readonly blocks: readonly ScheduledBlock[];
  readonly busyWindows: readonly BusyWindow[];
  readonly restDays: readonly number[];
  readonly selectedBlockId: string | null;
  readonly day0: string;
  readonly dailyBudgetMinutes: number;
  readonly maxConsecutiveMinutes: number;
  readonly minBreakMinutes: number;
  readonly minDeadlineBufferDays: number;
  readonly theme: ThemeId;
  readonly activeTab: "calendar" | "balance" | "retention" | "diagnostics" | "timeline";
  readonly filters: ScheduleFilterState;
  readonly dirty: boolean;
}
