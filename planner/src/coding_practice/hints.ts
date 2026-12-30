/**
 * Hint-ladder progression engine revealing progressively stronger nudges
 * while tracking autonomy penalty.
 */

export interface HintStep {
  readonly tier: number;
  readonly label: "observation" | "data_structure" | "invariant" | "pseudocode";
  readonly text: string;
  readonly scorePenalty: number; // 0..1
}

export interface HintLadderState {
  readonly problemId: string;
  readonly steps: readonly HintStep[];
  readonly revealedCount: number;
  readonly currentPenalty: number;
  readonly autonomyScore: number;
}

export function createHintLadder(
  problemId: string,
  steps: readonly HintStep[],
): HintLadderState {
  const ordered = [...steps].sort((a, b) => a.tier - b.tier);
  return {
    problemId,
    steps: ordered,
    revealedCount: 0,
    currentPenalty: 0,
    autonomyScore: 1,
  };
}

export function revealNextHint(state: HintLadderState): {
  readonly state: HintLadderState;
  readonly revealed: HintStep | null;
} {
  if (state.revealedCount >= state.steps.length) {
    return { state, revealed: null };
  }
  const next = state.steps[state.revealedCount]!;
  const revealedCount = state.revealedCount + 1;
  const currentPenalty = Math.min(
    1,
    Math.round((state.currentPenalty + next.scorePenalty) * 100) / 100,
  );
  return {
    state: {
      ...state,
      revealedCount,
      currentPenalty,
      autonomyScore: Math.round((1 - currentPenalty) * 100) / 100,
    },
    revealed: next,
  };
}
