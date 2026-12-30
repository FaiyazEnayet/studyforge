/**
 * Runtime validation helpers mirroring StudyForge Python preconditions.
 *
 * All validation errors throw standard `Error` or `RangeError` / `TypeError`
 * instances with descriptive messages matching the Python diagnostics and
 * iCalendar contracts.
 */

import type {
  BusyWindow,
  CalendarSession,
  DiagnoseOptions,
  ExamSpec,
  ScheduledBlock,
  StudyScenario,
  TopicSpec,
} from "./types.js";

/**
 * Custom error class thrown when schedule or scenario input violates invariants.
 */
export class ValidationError extends Error {
  public readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
  }
}

/**
 * Assert that a value is a safe finite integer (excluding booleans/NaN/Infinity).
 */
export function assertInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ValidationError(field, `${field} must be an integer, got ${String(value)}`);
  }
  return value;
}

/**
 * Assert that a value is a non-negative integer (>= 0).
 */
export function assertNonNegativeInteger(value: unknown, field: string): number {
  const n = assertInteger(value, field);
  if (n < 0) {
    throw new ValidationError(field, `${field} must be a non-negative integer, got ${n}`);
  }
  return n;
}

/**
 * Assert that a value is a strictly positive integer (> 0).
 */
export function assertPositiveInteger(value: unknown, field: string): number {
  const n = assertInteger(value, field);
  if (n <= 0) {
    throw new ValidationError(field, `${field} must be a positive integer, got ${n}`);
  }
  return n;
}

/**
 * Assert that a value is an integer inside [min, max] inclusive.
 */
export function assertIntegerRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  const n = assertInteger(value, field);
  if (n < min || n > max) {
    throw new ValidationError(field, `${field} must be between ${min} and ${max}, got ${n}`);
  }
  return n;
}

/**
 * Assert that a value is a finite number.
 */
export function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(field, `${field} must be a finite number, got ${String(value)}`);
  }
  return value;
}

/**
 * Assert that a value is a finite number inside [min, max] inclusive.
 */
export function assertNumberRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  const n = assertFiniteNumber(value, field);
  if (n < min || n > max) {
    throw new ValidationError(field, `${field} must be between ${min} and ${max}, got ${n}`);
  }
  return n;
}

/**
 * Assert that a value is a non-empty string after trimming whitespace.
 */
export function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(field, `${field} must be non-empty`);
  }
  return value;
}

/**
 * Validate a single `ScheduledBlock` matching `ScheduledBlock.__post_init__`.
 */
export function validateScheduledBlock(block: ScheduledBlock): ScheduledBlock {
  assertNonEmptyString(block.blockId, "block_id");
  assertNonEmptyString(block.topicId, "topic_id");
  assertNonNegativeInteger(block.dayIndex, "day_index");
  assertInteger(block.startMinute, "start_minute");
  assertInteger(block.endMinute, "end_minute");
  if (block.startMinute < 0 || block.endMinute <= block.startMinute) {
    throw new ValidationError(
      "start_minute",
      "block must satisfy 0 <= start_minute < end_minute",
    );
  }
  if (block.deadlineDay !== undefined && block.deadlineDay !== null) {
    assertNonNegativeInteger(block.deadlineDay, "deadline_day");
  }
  if (block.difficulty !== undefined) {
    assertNumberRange(block.difficulty, "difficulty", 0.1, 10);
  }
  return block;
}

/**
 * Validate an array of scheduled blocks including duplicate ID detection.
 */
export function validateScheduledBlocks(blocks: readonly ScheduledBlock[]): readonly ScheduledBlock[] {
  const seen = new Set<string>();
  for (const blk of blocks) {
    validateScheduledBlock(blk);
    if (seen.has(blk.blockId)) {
      throw new ValidationError("block_id", `duplicate block_id: ${blk.blockId}`);
    }
    seen.add(blk.blockId);
  }
  return blocks;
}

/**
 * Validate diagnostic options matching `diagnose_schedule` checks.
 */
export function validateDiagnoseOptions(options?: DiagnoseOptions): Required<DiagnoseOptions> {
  const maxConsecutiveMinutes = options?.maxConsecutiveMinutes ?? 120;
  const minBreakMinutes = options?.minBreakMinutes ?? 10;
  const minDeadlineBufferDays = options?.minDeadlineBufferDays ?? 1;

  assertPositiveInteger(maxConsecutiveMinutes, "max_consecutive_minutes");
  assertNonNegativeInteger(minBreakMinutes, "min_break_minutes");
  assertNonNegativeInteger(minDeadlineBufferDays, "min_deadline_buffer_days");

  return {
    maxConsecutiveMinutes,
    minBreakMinutes,
    minDeadlineBufferDays,
  };
}

/**
 * Validate a `CalendarSession` matching `studyforge.icalendar.CalendarSession`.
 */
export function validateCalendarSession(session: CalendarSession): CalendarSession {
  const day = assertInteger(session.day, "day");
  if (day < 0) {
    throw new ValidationError("day", `day must be 0 or later, got ${day}`);
  }
  assertNonEmptyString(session.topic, "topic");
  const minutes = assertInteger(session.minutes, "minutes");
  if (minutes <= 0) {
    throw new ValidationError("minutes", `minutes must be positive, got ${minutes}`);
  }
  const exams = session.exams ?? [];
  for (const exam of exams) {
    assertNonEmptyString(exam, "exam");
  }
  return {
    day,
    topic: session.topic,
    minutes,
    exams: [...exams],
  };
}

/**
 * Validate a busy window interval.
 */
export function validateBusyWindow(window: BusyWindow): BusyWindow {
  assertNonEmptyString(window.id, "busy_window.id");
  assertNonNegativeInteger(window.dayIndex, "busy_window.day_index");
  assertInteger(window.startMinute, "busy_window.start_minute");
  assertInteger(window.endMinute, "busy_window.end_minute");
  if (window.startMinute < 0 || window.endMinute <= window.startMinute || window.endMinute > 1440) {
    throw new ValidationError(
      "busy_window",
      `busy window ${window.id} must satisfy 0 <= start < end <= 1440`,
    );
  }
  assertNonEmptyString(window.label, "busy_window.label");
  return window;
}

/**
 * Validate a topic specification inside an exam.
 */
export function validateTopicSpec(topic: TopicSpec): TopicSpec {
  assertNonEmptyString(topic.id, "topic.id");
  assertNonEmptyString(topic.name, "topic.name");
  assertNonEmptyString(topic.examId, "topic.examId");
  assertNonEmptyString(topic.examName, "topic.examName");
  assertNumberRange(topic.difficulty, "topic.difficulty", 0.5, 5);
  assertNumberRange(topic.weight, "topic.weight", 0.001, 100);
  assertNonNegativeInteger(topic.deadlineDay, "topic.deadlineDay");
  if (topic.initialStabilityDays !== undefined) {
    assertNumberRange(topic.initialStabilityDays, "topic.initialStabilityDays", 0.1, 365);
  }
  if (topic.estimatedMinutes !== undefined) {
    assertPositiveInteger(topic.estimatedMinutes, "topic.estimatedMinutes");
  }
  return topic;
}

/**
 * Validate an exam specification and its topics.
 */
export function validateExamSpec(exam: ExamSpec): ExamSpec {
  assertNonEmptyString(exam.id, "exam.id");
  assertNonEmptyString(exam.name, "exam.name");
  assertNonNegativeInteger(exam.day, "exam.day");
  if (exam.topics.length === 0) {
    throw new ValidationError("exam.topics", `exam ${exam.name} must contain at least one topic`);
  }
  const topicIds = new Set<string>();
  for (const topic of exam.topics) {
    validateTopicSpec(topic);
    if (topicIds.has(topic.id)) {
      throw new ValidationError("topic.id", `duplicate topic id ${topic.id} in exam ${exam.id}`);
    }
    topicIds.add(topic.id);
  }
  return exam;
}

/**
 * Validate an entire `StudyScenario` including rest days, exams, and prerequisites.
 */
export function validateStudyScenario(scenario: StudyScenario): StudyScenario {
  assertNonEmptyString(scenario.id, "scenario.id");
  assertNonEmptyString(scenario.title, "scenario.title");
  assertPositiveInteger(scenario.dailyBudgetMinutes, "scenario.dailyBudgetMinutes");
  assertPositiveInteger(scenario.sessionMinutes, "scenario.sessionMinutes");
  assertIntegerRange(scenario.breakMinutes, "scenario.breakMinutes", 0, 240);
  assertIntegerRange(scenario.dayStartMinute, "scenario.dayStartMinute", 0, 1439);
  assertIntegerRange(scenario.dayEndMinute, "scenario.dayEndMinute", 1, 1440);
  if (scenario.dayEndMinute <= scenario.dayStartMinute) {
    throw new ValidationError(
      "scenario.dayEndMinute",
      "dayEndMinute must be greater than dayStartMinute",
    );
  }
  assertPositiveInteger(scenario.horizonDays, "scenario.horizonDays");

  for (const restDay of scenario.restDays) {
    assertNonNegativeInteger(restDay, "scenario.restDays");
  }

  if (scenario.exams.length === 0) {
    throw new ValidationError("scenario.exams", "scenario must contain at least one exam");
  }

  const allTopicIds = new Set<string>();
  const examIds = new Set<string>();
  for (const exam of scenario.exams) {
    validateExamSpec(exam);
    if (examIds.has(exam.id)) {
      throw new ValidationError("exam.id", `duplicate exam id: ${exam.id}`);
    }
    examIds.add(exam.id);
    for (const topic of exam.topics) {
      if (allTopicIds.has(topic.id)) {
        throw new ValidationError("topic.id", `duplicate global topic id: ${topic.id}`);
      }
      allTopicIds.add(topic.id);
    }
  }

  for (const exam of scenario.exams) {
    for (const topic of exam.topics) {
      for (const prereq of topic.prerequisites ?? []) {
        if (!allTopicIds.has(prereq)) {
          throw new ValidationError(
            "topic.prerequisites",
            `unknown prerequisite ${prereq} referenced by ${topic.id}`,
          );
        }
        if (prereq === topic.id) {
          throw new ValidationError(
            "topic.prerequisites",
            `topic ${topic.id} cannot depend on itself`,
          );
        }
      }
    }
  }

  for (const win of scenario.busyWindows ?? []) {
    validateBusyWindow(win);
  }

  return scenario;
}

/**
 * Duration in minutes for a validated scheduled block.
 */
export function blockDurationMinutes(block: ScheduledBlock): number {
  return block.endMinute - block.startMinute;
}

/**
 * Return true if two blocks on the same day strictly overlap in time.
 */
export function blocksOverlap(a: ScheduledBlock, b: ScheduledBlock): boolean {
  if (a.dayIndex !== b.dayIndex) {
    return false;
  }
  return a.startMinute < b.endMinute && b.startMinute < a.endMinute;
}

/**
 * Deterministic comparator matching Python's `(start_minute, end_minute, block_id)`.
 */
export function compareBlocks(a: ScheduledBlock, b: ScheduledBlock): number {
  if (a.dayIndex !== b.dayIndex) {
    return a.dayIndex - b.dayIndex;
  }
  if (a.startMinute !== b.startMinute) {
    return a.startMinute - b.startMinute;
  }
  if (a.endMinute !== b.endMinute) {
    return a.endMinute - b.endMinute;
  }
  if (a.blockId < b.blockId) return -1;
  if (a.blockId > b.blockId) return 1;
  return 0;
}
