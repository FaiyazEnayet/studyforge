"""Solver competition: contract, baseline, fixtures, oracle.

Part 1 of the scalable search work. The contract in
`solvers.contract` is what every competing solver must meet (one
instance type, one feasibility check, one objective evaluator,
deterministic expansion budgets, an anytime incumbent); the
fixtures are fixed and oracle-solvable; the oracle shares no
search code with the planner. Nothing here changes the default
planner: stronger solvers compete against the captured baseline
before anything is promoted.
"""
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
from .fixtures import competition_fixtures
from .oracle import MAX_ORACLE_ASSIGNMENTS, OracleResult, brute_force_oracle

__all__ = [
    "BASELINE_SOLVERS",
    "ExpansionBudget",
    "MAX_ORACLE_ASSIGNMENTS",
    "OracleResult",
    "SolverInstance",
    "SolverOutcome",
    "SolverResult",
    "brute_force_oracle",
    "candidate_slots",
    "capture_baseline",
    "check_feasible",
    "competition_fixtures",
    "evaluate",
    "gap_rows",
    "normalize_plan",
    "run_solver",
]
