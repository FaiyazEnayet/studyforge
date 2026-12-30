/**
 * Prerequisite-coupled BKT mastery propagation over curriculum graphs.
 */

import { buildAdjacency } from "../graph/topology.js";
import type { CurriculumGraph } from "../graph/types.js";
import { createBktState, DEFAULT_BKT_PARAMS, updateBktState, type BktParams, type BktSkillState } from "./model.js";

export interface CoupledBktUpdate {
  readonly primarySkillId: string;
  readonly primaryState: BktSkillState;
  readonly updatedMap: Map<string, BktSkillState>;
  readonly propagatedSkillIds: readonly string[];
}

/**
 * Initialize BKT states for every node in a curriculum graph using each node's
 * optional mastery hint as initial prior.
 */
export function initBktFromGraph(
  graph: CurriculumGraph,
  baseParams: BktParams = DEFAULT_BKT_PARAMS,
): Map<string, BktSkillState> {
  const states = new Map<string, BktSkillState>();
  for (const node of graph.nodes) {
    const pInit = node.mastery !== undefined ? Math.min(0.95, Math.max(0.05, node.mastery)) : baseParams.pInit;
    states.set(node.id, createBktState(node.id, { ...baseParams, pInit }));
  }
  return states;
}

/**
 * Update a target skill with an observed outcome and gently propagate evidence
 * backward to direct prerequisites (positive evidence raises confidence,
 * repeated failures flag weak prerequisites).
 */
export function updateCoupledBkt(
  graph: CurriculumGraph,
  states: ReadonlyMap<string, BktSkillState>,
  skillId: string,
  isCorrect: boolean,
  propagationStrength = 0.2,
): CoupledBktUpdate {
  const adj = buildAdjacency(graph, new Set(["prerequisite", "reinforces"]));
  const updatedMap = new Map(states);
  const current = updatedMap.get(skillId) ?? createBktState(skillId);
  const primaryRes = updateBktState(current, isCorrect);
  updatedMap.set(skillId, primaryRes.state);

  const propagatedSkillIds: string[] = [];
  const delta = (primaryRes.state.pKnown - current.pKnown) * Math.min(0.5, Math.max(0, propagationStrength));

  for (const edge of adj.incoming.get(skillId) ?? []) {
    const prereq = updatedMap.get(edge.from);
    if (!prereq) continue;
    const shift = delta * Math.min(1, Math.max(0.1, edge.weight));
    const nextKnown = Math.min(0.999, Math.max(0.001, prereq.pKnown + shift));
    updatedMap.set(edge.from, {
      ...prereq,
      pKnown: Math.round(nextKnown * 100000) / 100000,
    });
    propagatedSkillIds.push(edge.from);
  }

  return {
    primarySkillId: skillId,
    primaryState: primaryRes.state,
    updatedMap,
    propagatedSkillIds: propagatedSkillIds.sort(),
  };
}

/**
 * Extract a plain mastery map (`nodeId -> pKnown`) for graph readiness checks.
 */
export function bktStatesToMasteryMap(states: ReadonlyMap<string, BktSkillState>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, st] of states.entries()) {
    out.set(id, st.pKnown);
  }
  return out;
}
