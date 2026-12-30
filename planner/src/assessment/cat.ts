/**
 * Computerized Adaptive Testing (CAT) item selection and stopping-rule engine.
 */

import { SeededRng } from "../core/prng.js";
import { estimateThetaEap, irtFisherInformation, type IrtItem, type IrtResponse, type ThetaEstimate } from "./irt.js";

export interface CatConfig {
  readonly minItems: number;
  readonly maxItems: number;
  readonly targetSe: number;
  readonly randomesqueTopK?: number;
  readonly seed?: number;
  readonly topicTargets?: Readonly<Record<string, number>>;
}

export interface CatSessionState {
  readonly administered: readonly IrtResponse[];
  readonly estimate: ThetaEstimate;
  readonly stopped: boolean;
  readonly stopReason?: "max_items" | "target_se" | "bank_exhausted";
}

/**
 * Select the next highest-information item respecting topic blueprint ratios
 * and optional randomesque top-K exposure control.
 */
export function selectNextCatItem(
  bank: readonly IrtItem[],
  state: CatSessionState,
  config: CatConfig,
): IrtItem | null {
  const usedIds = new Set(state.administered.map((r) => r.item.id));
  const remaining = bank.filter((item) => !usedIds.has(item.id));
  if (remaining.length === 0) return null;

  const topicCounts = new Map<string, number>();
  for (const r of state.administered) {
    topicCounts.set(r.item.topicId, (topicCounts.get(r.item.topicId) ?? 0) + 1);
  }

  let eligible = remaining;
  if (config.topicTargets && Object.keys(config.topicTargets).length > 0) {
    const totalDone = Math.max(1, state.administered.length);
    const underrepresented = remaining.filter((item) => {
      const targetRatio = config.topicTargets![item.topicId];
      if (targetRatio === undefined) return false;
      const actualRatio = (topicCounts.get(item.topicId) ?? 0) / totalDone;
      return actualRatio < targetRatio;
    });
    if (underrepresented.length > 0) eligible = underrepresented;
  }

  const scored = eligible
    .map((item) => ({ item, info: irtFisherInformation(state.estimate.theta, item) }))
    .sort((a, b) => b.info - a.info || a.item.id.localeCompare(b.item.id));

  const k = Math.max(1, Math.min(scored.length, config.randomesqueTopK ?? 1));
  if (k === 1) return scored[0]!.item;

  const rng = new SeededRng((config.seed ?? 42) + state.administered.length * 31);
  return scored[rng.nextInt(0, k - 1)]!.item;
}

/**
 * Initialize a fresh CAT session state.
 */
export function createCatSession(priorMean = 0): CatSessionState {
  return {
    administered: [],
    estimate: {
      theta: priorMean,
      standardError: 1,
      method: "eap",
      logLikelihood: 0,
      reliability: 0,
    },
    stopped: false,
  };
}

/**
 * Record an item response, re-estimate theta via EAP, and evaluate stopping rules.
 */
export function stepCatSession(
  state: CatSessionState,
  item: IrtItem,
  correct: boolean,
  bankSize: number,
  config: CatConfig,
): CatSessionState {
  const administered = [...state.administered, { item, correct }];
  const estimate = estimateThetaEap(administered);
  const count = administered.length;

  let stopped = false;
  let stopReason: CatSessionState["stopReason"];
  if (count >= config.maxItems) {
    stopped = true;
    stopReason = "max_items";
  } else if (count >= bankSize) {
    stopped = true;
    stopReason = "bank_exhausted";
  } else if (count >= config.minItems && estimate.standardError <= config.targetSe) {
    stopped = true;
    stopReason = "target_se";
  }

  return {
    administered,
    estimate,
    stopped,
    stopReason,
  };
}
