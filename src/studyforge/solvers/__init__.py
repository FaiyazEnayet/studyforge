"""Solver competition: contract, baseline, fixtures, oracle, search.

Part 1 pinned the contract every competing solver must meet (one
instance type, one feasibility check, one objective evaluator,
deterministic expansion budgets, an anytime incumbent), captured
the current planner as the baseline, and added fixed
oracle-solvable fixtures with an independent brute-force oracle.

Part 2 adds the competing strategies: bounded beam search,
lookahead-aware construction, deterministic pair swaps, and
mixed-neighborhood local search in `solvers.beam`, plus an exact
adapter for small discretized instances in
`solvers.exact_adapter` whose optimality bound names the
enumerated domain it applies to. Larger fixed instances in
`solvers.fixtures` carry the matched-budget competition where no
oracle exists. Nothing here changes the default planner: stronger
solvers compete against the captured baseline before anything is
promoted.
"""
from .beam import (
    beam_search,
    lookahead_construction,
    mixed_neighborhood_search,
    pair_swap_search,
)
from .contract import (
    BASELINE_SOLVERS,
    ExpansionBudget,
    SolverInstance,
    SolverOutcome,
    SolverResult,
    candidate_slots,
    capture_baseline,
    check_feasible,
    evaluate,
    gap_rows,
    normalize_plan,
    run_solver,
)
from .exact_adapter import (
    MAX_EXACT_ADAPTER_SLOTS,
    ExactAdapterResult,
    exact_adapter,
    exact_solver,
)
from .fixtures import competition_fixtures, larger_instances
from .oracle import MAX_ORACLE_ASSIGNMENTS, OracleResult, brute_force_oracle

# The opt-in competing solvers, keyed by reporting name. The exact
# solver refuses domains past its enumerated bound; the others
# return an anytime incumbent at any fixed expansion budget.
COMPETING_SOLVERS = {
    "beam": beam_search,
    "exact": exact_solver,
    "lookahead": lookahead_construction,
    "mixed": mixed_neighborhood_search,
    "pair_swap": pair_swap_search,
}

__all__ = [
    "BASELINE_SOLVERS",
    "COMPETING_SOLVERS",
    "ExactAdapterResult",
    "ExpansionBudget",
    "MAX_EXACT_ADAPTER_SLOTS",
    "MAX_ORACLE_ASSIGNMENTS",
    "OracleResult",
    "SolverInstance",
    "SolverOutcome",
    "SolverResult",
    "beam_search",
    "brute_force_oracle",
    "candidate_slots",
    "capture_baseline",
    "check_feasible",
    "competition_fixtures",
    "evaluate",
    "exact_adapter",
    "exact_solver",
    "gap_rows",
    "larger_instances",
    "lookahead_construction",
    "mixed_neighborhood_search",
    "normalize_plan",
    "pair_swap_search",
    "run_solver",
]
