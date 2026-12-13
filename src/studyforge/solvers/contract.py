"""The solver competition contract (A10, part 1).

Greedy plus local search can stall in a poor local optimum when
memory transitions are nonlinear and several exams share the same
days. Stronger search strategies (bounded beam search, pair swaps,
lookahead construction, mixed neighborhoods, exact solving on small
discretized instances) are worth adding only if they beat the
current planner on the same instances, scored the same way. This
module pins that comparison down before any new strategy arrives:

- One instance type (`SolverInstance`) carries every input a solver
  may see, with a content fingerprint so a reported number always
  names the exact instance it came from.
- One feasibility check (`check_feasible`) states the constraints
  every plan must obey: the daily minutes cap with per-day
  overrides, rest days, no session before the start day or on or
  after a topic's latest exam day (and none at or past the
  horizon), and at most two sessions of one topic per day.
- One objective evaluator (`evaluate`) scores every plan through
  `planner.objective` itself, as of the start day. A solver never
  reports its own objective: `run_solver` recomputes it, so an
  approximation inside a solver can never leak into the comparison.
  If a future solver optimizes an approximation of the objective,
  its selected plan is still rescored here under the true nonlinear
  objective, and any optimality bound it claims applies only to
  the approximation.
- Budgets are deterministic expansion counts (`ExpansionBudget`),
  never wall-clock stops, and candidate slots have one fixed order
  (`candidate_slots`: topic name, then day), so a budgeted solver
  returns the same plan on every machine. A solver keeps an anytime
  incumbent: the best feasible plan found so far, reported as a
  trace of (expansions used, incumbent objective) pairs whose
  objective never decreases.

Part 1 captures the current planner as the baseline (`greedy` and
the full `planner` pipeline) and promotes nothing new. The
independent brute-force oracle in `solvers.oracle` supplies the
optimum on the small fixed fixtures in `solvers.fixtures`, and
`gap_rows` turns baseline results into the gap-to-oracle matrix.
Optimality statements apply only to the small domains actually
enumerated.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field

from ..planner import (
    MAX_PER_TOPIC_PER_DAY,
    PlanTopic,
    _validate_schedule_args,
    build_plan,
    greedy,
    objective,
)

# Objectives within this distance count as tied, matching the
# planner's own comparison tolerance.
TIE_TOLERANCE = 1e-12


@dataclass(frozen=True)
class SolverInstance:
    """Every input one solver run may see, in immutable form.

    `caps` holds per-day daily-cap overrides as sorted (day,
    minutes) pairs; days not listed use `daily_cap`. The objective
    is evaluated as of `start_day`, matching `build_plan`: only
    exams still in the future at that day participate.
    """

    name: str
    topics: tuple
    horizon: int
    daily_cap: int
    session_min: int
    rest_days: frozenset = frozenset()
    start_day: int = 0
    caps: tuple = ()

    def __post_init__(self):
        topics = tuple(self.topics)
        object.__setattr__(self, "topics", topics)
        object.__setattr__(self, "rest_days", frozenset(self.rest_days))
        object.__setattr__(
            self, "caps", tuple(sorted((int(d), int(c))
                                        for d, c in self.caps)))
        if not isinstance(self.name, str) or not self.name.strip():
            raise ValueError("a solver instance needs a non-empty name")
        names = [t.name for t in topics]
        if len(set(names)) != len(names):
            raise ValueError(
                f"duplicate topic names in instance {self.name!r}: "
                "each topic appears once, with all its exam bindings")
        _validate_schedule_args(
            list(topics), self.horizon, self.daily_cap,
            self.session_min, set(self.rest_days), self.start_day,
            caps=self.caps_dict() or None)

    def cap_of(self, day: int) -> int:
        return dict(self.caps).get(day, self.daily_cap)

    def caps_dict(self) -> dict:
        return dict(self.caps)

    def fingerprint(self) -> str:
        """SHA-256 of the canonical instance description.

        Two instances with the same fingerprint are the same
        problem; any changed weight, stability, cap, or day gives a
        different fingerprint, so benchmark rows can be tied to the
        exact instance that produced them.
        """
        payload = {
            "name": self.name,
            "topics": [
                {
                    "name": t.name,
                    "bindings": [list(b) for b in t.bindings],
                    "S": t.S,
                    "last_review": t.last_review,
                    "difficulty": t.difficulty,
                    "history": (None if t.history is None else
                                [list(h) for h in t.history]),
                }
                for t in sorted(self.topics, key=lambda t: t.name)
            ],
            "horizon": self.horizon,
            "daily_cap": self.daily_cap,
            "session_min": self.session_min,
            "rest_days": sorted(self.rest_days),
            "start_day": self.start_day,
            "caps": [list(c) for c in self.caps],
        }
        text = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class ExpansionBudget:
    """A deterministic work budget: node expansions, not seconds.

    A solver under a budget stops after at most `max_expansions`
    expansions and returns its anytime incumbent, so the same
    budget yields the same plan regardless of machine speed.
    """

    max_expansions: int

    def __post_init__(self):
        if isinstance(self.max_expansions, bool) \
                or not isinstance(self.max_expansions, int) \
                or self.max_expansions <= 0:
            raise ValueError(
                "max_expansions must be a positive whole number, got "
                f"{self.max_expansions!r}")


@dataclass(frozen=True)
class SolverOutcome:
    """What a competing solver returns: a plan and its work record.

    `expansions_used` counts the expansions the solver actually
    spent; `incumbent_trace` records (expansions, objective) each
    time the anytime incumbent improved, in order. The objective
    values in the trace are the solver's own record; the plan
    itself is rescored by `run_solver` under the true objective.
    """

    plan: dict
    expansions_used: int | None = None
    incumbent_trace: tuple = ()


@dataclass(frozen=True)
class SolverResult:
    """One solver's measured result on one instance.

    `objective` is always recomputed through `evaluate`, never
    copied from the solver. `budget_exhausted` is True only when a
    budget was given and the solver spent all of it.
    """

    solver: str
    instance: str
    fingerprint: str
    plan: dict
    objective: float
    feasible: bool
    violations: tuple = ()
    expansions_used: int | None = None
    budget: int | None = None
    budget_exhausted: bool = False
    incumbent_trace: tuple = field(default=())

    def to_dict(self) -> dict:
        return {
            "solver": self.solver,
            "instance": self.instance,
            "fingerprint": self.fingerprint,
            "plan": {k: list(v) for k, v in self.plan.items()},
            "objective": self.objective,
            "feasible": self.feasible,
            "violations": list(self.violations),
            "expansions_used": self.expansions_used,
            "budget": self.budget,
            "budget_exhausted": self.budget_exhausted,
            "incumbent_trace": [list(p) for p in self.incumbent_trace],
        }


def candidate_slots(instance: SolverInstance) -> list:
    """(topic, day) pairs that may carry a session, in fixed order.

    Topic name first, then day ascending: the same deterministic
    order the planner's tie-breaking uses, so every solver expands
    nodes in the same sequence. A day counts only inside the
    planning window, before the topic's latest exam day, off rest
    days, and with a cap that fits at least one session.
    """
    slots = []
    for topic in sorted(instance.topics, key=lambda t: t.name):
        last_day = min(instance.horizon, topic.latest_exam_day)
        for day in range(instance.start_day, last_day):
            if day in instance.rest_days:
                continue
            if instance.cap_of(day) < instance.session_min:
                continue
            slots.append((topic.name, day))
    return slots


def normalize_plan(instance: SolverInstance, plan: dict) -> dict:
    """Every topic present, session days sorted ascending."""
    return {t.name: sorted(plan.get(t.name, []))
            for t in sorted(instance.topics, key=lambda t: t.name)}


def check_feasible(instance: SolverInstance, plan: dict) -> tuple:
    """Every constraint violation in `plan`, as readable strings.

    An empty tuple means feasible. All violations are reported at
    once, so a solver author sees the full list instead of fixing
    them one run at a time.
    """
    violations = []
    by_name = {t.name: t for t in instance.topics}
    used: dict = {}
    for name in sorted(plan):
        days = plan[name]
        if name not in by_name:
            violations.append(f"unknown topic {name!r} in plan")
            continue
        topic = by_name[name]
        counts: dict = {}
        for day in days:
            if isinstance(day, bool) or not isinstance(day, int):
                violations.append(
                    f"session day {day!r} for topic {name!r} is not "
                    "a whole day")
                continue
            counts[day] = counts.get(day, 0) + 1
            used[day] = used.get(day, 0) + instance.session_min
            if day < instance.start_day:
                violations.append(
                    f"session for topic {name!r} on day {day} is "
                    f"before the start day {instance.start_day}")
            if day >= instance.horizon:
                violations.append(
                    f"session for topic {name!r} on day {day} is at "
                    f"or past the horizon {instance.horizon}")
            if day >= topic.latest_exam_day:
                violations.append(
                    f"session for topic {name!r} on day {day} is on "
                    f"or after its latest exam day "
                    f"{topic.latest_exam_day}")
            if day in instance.rest_days:
                violations.append(
                    f"session for topic {name!r} on day {day} falls "
                    "on a rest day")
        for day in sorted(counts):
            if counts[day] > MAX_PER_TOPIC_PER_DAY:
                violations.append(
                    f"topic {name!r} has {counts[day]} sessions on "
                    f"day {day}; at most {MAX_PER_TOPIC_PER_DAY} "
                    "sessions of one topic per day")
    for day in sorted(used):
        cap = instance.cap_of(day)
        if used[day] > cap:
            violations.append(
                f"day {day} holds {used[day]} minutes, over the "
                f"daily cap of {cap}")
    return tuple(violations)


def evaluate(instance: SolverInstance, plan: dict) -> float:
    """The one objective every solver is scored by.

    Scores through `planner.objective` itself, as of the start day,
    so the nonlinear memory transitions and shared-topic bindings
    are exactly the planner's semantics.
    """
    return objective(list(instance.topics),
                     normalize_plan(instance, plan),
                     as_of=instance.start_day)


def run_solver(name, solver, instance: SolverInstance,
               budget: ExpansionBudget | None = None) -> SolverResult:
    """Run one solver under the contract and measure the result.

    The solver receives the instance and the budget (or None) and
    returns a `SolverOutcome`. The contract is enforced, not
    assumed: an infeasible plan, expansions past the budget, or an
    incumbent trace that shrinks or runs backwards in expansions
    raises ValueError naming the breach. The reported objective is
    recomputed through `evaluate`.
    """
    outcome = solver(instance, budget)
    if not isinstance(outcome, SolverOutcome):
        raise ValueError(
            f"solver {name!r} returned {type(outcome).__name__}; "
            "the contract returns a SolverOutcome")
    plan = normalize_plan(instance, outcome.plan)
    violations = check_feasible(instance, outcome.plan)
    if violations:
        raise ValueError(
            f"solver {name!r} returned an infeasible plan on "
            f"{instance.name!r}: " + "; ".join(violations))
    used = outcome.expansions_used
    if used is not None and (isinstance(used, bool)
                             or not isinstance(used, int) or used < 0):
        raise ValueError(
            f"solver {name!r} reported expansions_used={used!r}; "
            "expansions are a nonnegative whole count")
    if budget is not None:
        if used is None:
            raise ValueError(
                f"solver {name!r} ran under a budget of "
                f"{budget.max_expansions} expansions but reported "
                "no expansion count; budgeted solvers count their "
                "expansions")
        if used > budget.max_expansions:
            raise ValueError(
                f"solver {name!r} used {used} expansions, over the "
                f"budget of {budget.max_expansions}")
    trace = tuple((int(e), float(v))
                  for e, v in outcome.incumbent_trace)
    for (e1, v1), (e2, v2) in zip(trace, trace[1:]):
        if e2 < e1:
            raise ValueError(
                f"solver {name!r} incumbent trace runs backwards "
                f"in expansions ({e1} then {e2})")
        if v2 < v1 - TIE_TOLERANCE:
            raise ValueError(
                f"solver {name!r} incumbent objective shrank from "
                f"{v1} to {v2}; an anytime incumbent never gets worse")
    return SolverResult(
        solver=name,
        instance=instance.name,
        fingerprint=instance.fingerprint(),
        plan=plan,
        objective=evaluate(instance, plan),
        feasible=True,
        violations=(),
        expansions_used=used,
        budget=None if budget is None else budget.max_expansions,
        budget_exhausted=bool(budget is not None
                              and used == budget.max_expansions),
        incumbent_trace=trace,
    )


def _greedy_solver(instance: SolverInstance, budget) -> SolverOutcome:
    """Pure greedy: the first baseline, no local search."""
    plan = greedy(list(instance.topics), instance.horizon,
                  instance.daily_cap, instance.session_min,
                  set(instance.rest_days),
                  start_day=instance.start_day,
                  as_of=instance.start_day,
                  caps=instance.caps_dict() or None)
    return SolverOutcome(plan=plan)


def _planner_solver(instance: SolverInstance, budget) -> SolverOutcome:
    """The full current planner: greedy, local search, exchange.

    The expansion count is the search's own candidate evaluation
    count, recorded so stronger solvers can be compared at a
    matched deterministic budget.
    """
    stats: dict = {}
    plan, _ = build_plan(list(instance.topics), instance.horizon,
                         instance.daily_cap, instance.session_min,
                         set(instance.rest_days),
                         start_day=instance.start_day,
                         as_of=instance.start_day,
                         caps=instance.caps_dict() or None,
                         stats=stats)
    return SolverOutcome(plan=plan,
                         expansions_used=stats.get("evaluations"))


# The baseline every competing solver must beat, captured exactly as
# the planner ships today. Nothing here is activated by default;
# build_plan remains the planner entry point.
BASELINE_SOLVERS = {
    "greedy": _greedy_solver,
    "planner": _planner_solver,
}


def capture_baseline(instance: SolverInstance) -> list:
    """Run every baseline solver on `instance`, in fixed order."""
    return [run_solver(name, BASELINE_SOLVERS[name], instance)
            for name in sorted(BASELINE_SOLVERS)]


def gap_rows(instance: SolverInstance, results, oracle) -> list:
    """Gap-to-oracle rows for measured results on one instance.

    `oracle` is a `solvers.oracle.OracleResult`. The relative gap
    is None when the optimum is zero or near zero, where dividing
    by it would not mean anything; the absolute gap is the number
    to use there.
    """
    rows = []
    for result in results:
        absolute = oracle.objective - result.objective
        relative = (absolute / oracle.objective
                    if oracle.objective > TIE_TOLERANCE else None)
        rows.append({
            "instance": instance.name,
            "fingerprint": instance.fingerprint(),
            "solver": result.solver,
            "objective": result.objective,
            "optimal_objective": oracle.objective,
            "absolute_gap": absolute,
            "relative_gap": relative,
            "feasible": result.feasible,
            "sessions": sum(len(v) for v in result.plan.values()),
            "expansions_used": result.expansions_used,
        })
    return rows
