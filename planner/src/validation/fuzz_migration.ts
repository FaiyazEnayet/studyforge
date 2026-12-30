/**
 * Deterministic fuzz-input generator for property testing and migration
 * compatibility auditor classifying schema evolution as safe or breaking.
 */

import { SeededRng } from "../core/prng.js";
import type { ScheduledBlock } from "../core/types.js";

export interface SchemaFieldSpec {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly deprecated?: boolean;
}

export interface MigrationCompatibilityReport {
  readonly compatible: boolean;
  readonly breakingChanges: readonly string[];
  readonly additiveChanges: readonly string[];
  readonly deprecatedFields: readonly string[];
}

/**
 * Generate a deterministic batch of random valid non-overlapping study blocks
 * for fuzz and property tests.
 */
export function generateFuzzScheduleBlocks(
  seed: number,
  days = 5,
  blocksPerDay = 3,
): readonly ScheduledBlock[] {
  const rng = new SeededRng(seed);
  const topics = ["algo", "math", "systems", "db", "ml", "networks"];
  const blocks: ScheduledBlock[] = [];
  let seq = 0;

  for (let d = 0; d < days; d++) {
    let cursor = 480 + rng.nextInt(0, 60);
    for (let i = 0; i < blocksPerDay; i++) {
      const dur = 30 + rng.nextInt(0, 4) * 15;
      if (cursor + dur > 1320) break;
      seq++;
      blocks.push({
        blockId: `fz_${seed}_${seq}`,
        topicId: topics[rng.nextInt(0, topics.length - 1)]!,
        dayIndex: d,
        startMinute: cursor,
        endMinute: cursor + dur,
        kind: "study",
        difficulty: Math.round((0.2 + rng.nextFloat() * 0.7) * 100) / 100,
      });
      cursor += dur + 15 + rng.nextInt(0, 3) * 15;
    }
  }
  return blocks;
}

/**
 * Generate adversarial edge-case strings for parser and serializer fuzzing.
 */
export function generateEdgeCaseStrings(): readonly string[] {
  return [
    "",
    "   ",
    "plain text",
    "line1\nline2\r\nline3",
    "semi;colon,comma\\backslash",
    "<script>alert(1)</script>",
    "a".repeat(256),
    "2026-02-29",
    "caf\u00e9 \u4e2d\u6587 \u09ac\u09be\u0982\u09b2\u09be",
  ];
}

/**
 * Audit backward compatibility between two schema field snapshots.
 */
export function auditMigrationCompatibility(
  oldFields: readonly SchemaFieldSpec[],
  newFields: readonly SchemaFieldSpec[],
): MigrationCompatibilityReport {
  const oldMap = new Map(oldFields.map((f) => [f.name, f]));
  const newMap = new Map(newFields.map((f) => [f.name, f]));

  const breakingChanges: string[] = [];
  const additiveChanges: string[] = [];
  const deprecatedFields: string[] = [];

  for (const [name, oldF] of oldMap.entries()) {
    const newF = newMap.get(name);
    if (!newF) {
      breakingChanges.push(`Removed field '${name}'`);
      continue;
    }
    if (oldF.type !== newF.type) {
      breakingChanges.push(`Changed type of '${name}' from '${oldF.type}' to '${newF.type}'`);
    }
    if (!oldF.required && newF.required) {
      breakingChanges.push(`Field '${name}' tightened from optional to required`);
    }
    if (newF.deprecated) {
      deprecatedFields.push(name);
    }
  }

  for (const [name, newF] of newMap.entries()) {
    if (!oldMap.has(name)) {
      if (newF.required) {
        breakingChanges.push(`Added new required field '${name}' without default`);
      } else {
        additiveChanges.push(`Added optional field '${name}' (${newF.type})`);
      }
      if (newF.deprecated) deprecatedFields.push(name);
    }
  }

  return {
    compatible: breakingChanges.length === 0,
    breakingChanges,
    additiveChanges,
    deprecatedFields,
  };
}
