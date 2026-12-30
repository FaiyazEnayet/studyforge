/**
 * Types for reusable semester and exam-preparation schedule templates.
 */

export interface TemplateTopic {
  readonly topicId: string;
  readonly label: string;
  readonly weeklyMinutes: number;
  readonly difficulty: number;
  readonly kind: "study" | "review" | "practice" | "mock_exam";
  readonly preferredPartOfDay: "morning" | "afternoon" | "evening";
}

export interface StudyTemplate {
  readonly id: string;
  readonly name: string;
  readonly category: "stem" | "grad_exam" | "language" | "medical" | "custom";
  readonly description: string;
  readonly durationWeeks: number;
  readonly restDayOfWeek: number;
  readonly dailyStartMinute: number;
  readonly minBreakMinutes: number;
  readonly maxSessionMinutes: number;
  readonly topics: readonly TemplateTopic[];
}

export interface InstantiatedTemplateOptions {
  readonly startDayIndex?: number;
  readonly scaleFactor?: number;
  readonly overrideStartMinute?: number;
}
