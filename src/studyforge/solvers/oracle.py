"""Independent brute-force oracle for the solver competition.

The planner already ships an exact small-instance oracle
(`planner.exact_oracle`) built on per-topic options, contribution
caching, and branch and bound. A competition needs an optimum that
shares no search code with the thing being measured, so this oracle
is deliberately plain: it enumerates every session count for every
candidate slot, checks the daily caps with its own tally, and
scores each complete feasible assignment through the shared
evaluator (`contract.evaluate`, which is `planner.objective`
itself). No decomposition, no cache, no pruning bound that could
quietly drop the best plan.

The price is size: the domain is refused past a stated assignment
bound instead of approximated, and the optimum applies only to the
small domain actually enumerated. Ties break toward the
lexicographically smallest plan (topics in name order, session
days ascending), the same rule the planner oracle uses, so the two
can be cross-checked plan for plan as well as value for value.
"""
from __future__ import annotations

import itertools
from dataclasses import dataclass

from ..planner import MAX_PER_TOPIC_PER_DAY
from .contract import (
    TIE_TOLERANCE,
    SolverInstance,
    candidate_slots,
    evaluate,
    normalize_plan,
)

# The largest assignment product this oracle will enumerate. The
# fixed competition fixtures sit far below it; the bound exists so
# a too-large domain is refused by name instead of hanging.
MAX_ORACLE_ASSIGNMENTS = 250_000


@dataclass(frozen=True)
class OracleResult:
    """The true optimum on one small enumerated domain."""

    instance: str
    fingerprint: str
    plan: dict
    objective: float
    n_slots: int
    search_space: int
    assignments_considered: int
    feasible_assignments: int

    def to_dict(self) -> dict:
        return {
            "instance": self.instance,
            "fingerprint": self.fingerprint,
            "plan": {k: list(v) for k, v in self.plan.items()},
            "objective": self.objective,
            "n_slots": self.n_slots,
            "search_space": self.search_space,
            "assignments_considered": self.assignments_considered,
            "feasible_assignments": self.feasible_assignments,
        }


def brute_force_oracle(
        instance: SolverInstance,
        max_assignments: int = MAX_ORACLE_ASSIGNMENTS) -> OracleResult:
    """Enumerate every feasible schedule and return the optimum.

    Each candidate slot may hold 0 up to the smaller of two
    sessions and what the day's cap fits. A domain whose assignment
    product passes `max_assignments` raises ValueError naming the
    bound and the actual size.
    """
    if isinstance(max_assignments, bool) \
            or not isinstance(max_assignments, int) \
            or max_assignments <= 0:
        raise ValueError(
            "max_assignments must be a positive whole number, got "
            f"{max_assignments!r}")
    slots = candidate_slots(instance)
    count_ranges = [
        range(min(MAX_PER_TOPIC_PER_DAY,
                  instance.cap_of(day) // instance.session_min) + 1)
        for _, day in slots
    ]
    search_space = 1
    for counts in count_ranges:
        search_space *= len(counts)
    if search_space > max_assignments:
        raise ValueError(
            f"oracle domain too large for {instance.name!r}: "
            f"{search_space} assignments over {len(slots)} slots "
            f"exceeds the bound of {max_assignments}; use a smaller "
            "instance with fewer topics or days")

    ordered_names = sorted(t.name for t in instance.topics)
    best_value = None
    best_plan = None
    best_key = None
    considered = 0
    feasible = 0
    for counts in itertools.product(*count_ranges) if slots else [()]:
        considered += 1
        plan = {name: [] for name in ordered_names}
        used: dict = {}
        ok = True
        for (name, day), count in zip(slots, counts):
            if not count:
                continue
            used[day] = used.get(day, 0) + count * instance.session_min
            if used[day] > instance.cap_of(day):
                ok = False
                break
            plan[name].extend([day] * count)
        if not ok:
            continue
        feasible += 1
        value = evaluate(instance, plan)
        key = tuple(tuple(plan[name]) for name in ordered_names)
        if best_value is None \
                or value > best_value + TIE_TOLERANCE \
                or (abs(value - best_value) <= TIE_TOLERANCE
                    and key < best_key):
            best_value = value
            best_plan = normalize_plan(instance, plan)
            best_key = key
    return OracleResult(
        instance=instance.name,
        fingerprint=instance.fingerprint(),
        plan=best_plan,
        objective=best_value,
        n_slots=len(slots),
        search_space=search_space,
        assignments_considered=considered,
        feasible_assignments=feasible,
    )
