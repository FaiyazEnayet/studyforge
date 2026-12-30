/**
 * Versioned JSON bundle codec with deterministic SHA-256 integrity checksums.
 */

import { sha256Hex } from "../core/crypto.js";
import type { ScheduledBlock, StudyScenario } from "../core/types.js";
import type { SrsCard, SrsDeck, SrsReviewLog } from "../srs/types.js";

export const BUNDLE_SCHEMA_VERSION = 1;

export interface StudyForgeBundle {
  readonly schemaVersion: number;
  readonly exportedAt: string;
  readonly scenario?: StudyScenario;
  readonly blocks: readonly ScheduledBlock[];
  readonly decks?: readonly SrsDeck[];
  readonly cards?: readonly SrsCard[];
  readonly reviewLogs?: readonly SrsReviewLog[];
  readonly checksum: string;
}

function canonicalPayloadJson(payload: Omit<StudyForgeBundle, "checksum">): string {
  return JSON.stringify(payload);
}

/**
 * Serialize a StudyForge bundle with a SHA-256 integrity checksum.
 */
export function encodeBundle(
  data: {
    readonly scenario?: StudyScenario;
    readonly blocks: readonly ScheduledBlock[];
    readonly decks?: readonly SrsDeck[];
    readonly cards?: readonly SrsCard[];
    readonly reviewLogs?: readonly SrsReviewLog[];
    readonly exportedAt?: string;
  },
  pretty = true,
): string {
  const payload: Omit<StudyForgeBundle, "checksum"> = {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    exportedAt: data.exportedAt ?? new Date().toISOString(),
    scenario: data.scenario,
    blocks: data.blocks,
    decks: data.decks,
    cards: data.cards,
    reviewLogs: data.reviewLogs,
  };
  const checksum = sha256Hex(canonicalPayloadJson(payload));
  const bundle: StudyForgeBundle = { ...payload, checksum };
  return JSON.stringify(bundle, null, pretty ? 2 : undefined);
}

/**
 * Decode and verify checksum integrity for a StudyForge JSON bundle.
 */
export function decodeBundle(
  rawJson: string,
  verifyChecksum = true,
): { readonly ok: true; readonly bundle: StudyForgeBundle } | { readonly ok: false; readonly error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: "Bundle must be a JSON object." };
  }

  const obj = parsed as Partial<StudyForgeBundle>;
  if (typeof obj.schemaVersion !== "number" || obj.schemaVersion > BUNDLE_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported schemaVersion: ${String(obj.schemaVersion)}` };
  }
  if (!Array.isArray(obj.blocks)) {
    return { ok: false, error: "Bundle is missing required blocks array." };
  }
  if (typeof obj.checksum !== "string") {
    return { ok: false, error: "Bundle is missing checksum." };
  }

  if (verifyChecksum) {
    const { checksum, ...rest } = obj as StudyForgeBundle;
    const expected = sha256Hex(canonicalPayloadJson(rest));
    if (checksum !== expected) {
      return { ok: false, error: "Checksum mismatch: bundle may be corrupted or modified." };
    }
  }

  return { ok: true, bundle: obj as StudyForgeBundle };
}
