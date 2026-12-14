"""Exact solving on small discretized instances (A10, part 2).

The competition instances are already discretized: fixed-size
sessions on whole days, at most two sessions of one topic per
day. On a small enough domain the true optimum is computable by
enumeration, and this adapter exposes the planner's exact oracle
through the part 1 contract: the selected plan is rescored under
the true nonlinear objective through `contract.evaluate`, and the
result states the enumerated domain its optimality applies to.

The bound is genuine and narrow. It covers exactly the candidate
slots and assignment space enumerated for the instance handed in;
it says nothing about larger instances, which is why domains past
the slot or search-space bound are refused by name instead of
approximated, and why a budget too small to cover the enumerated
domain is refused before solving rather than spent on a partial
enumeration that could not support the bound.

Expansions count the work the enumeration actually does: the
per-topic options evaluated plus the complete combinations
reached. The pre-solve budget check uses the domain's full
assignment space plus its option count as an upper bound on that
work, so an accepted budget is never exceeded.
"""
from __future__ import annotations

from dataclasses import dataclass

from ..planner import MAX_PER_TOPIC_PER_DAY, exact_oracle
from .contract import (
    SolverInstance,
    SolverOutcome,
    candidate_slots,
    evaluate,
    normalize_plan,
)

# The adapter's slot bound. The planner oracle defaults to 12
# slots; the competition fixtures reach 13, so the adapter states
# its own bound and keeps the planner search-space bound as the
# binding limit on enumeration size.
MAX_EXACT_ADAPTER_SLOTS = 40


@dataclass(frozen=True)
class ExactAdapterResult:
    """The exact optimum on one enumerated domain, with its scope."""

    instance: str
    fingerprint: str
    plan: dict
    objective: float
    expansions_used: int
    n_slots: int
    search_space: int
    combinations_evaluated: int
    options_evaluated: int
    bound_scope: str
    incumbent_trace: tuple = ()

    def outcome(self) -> SolverOutcome:
        return SolverOutcome(
            plan={name: list(days) for name, days in self.plan.items()},
            expansions_used=self.expansions_used,
            incumbent_trace=self.incumbent_trace)

    def to_dict(self) -> dict:
        return {
            "instance": self.instance,
            "fingerprint": self.fingerprint,
            "plan": {k: list(v) for k, v in self.plan.items()},
            "objective": self.objective,
            "expansions_used": self.expansions_used,
            "n_slots": self.n_slots,
            "search_space": self.search_space,
            "combinations_evaluated": self.combinations_evaluated,
            "options_evaluated": self.options_evaluated,
            "bound_scope": self.bound_scope,
            "incumbent_trace": [list(p) for p in self.incumbent_trace],
        }


def _domain_size(instance: SolverInstance):
    """(slots, assignment space, per-topic option total) for a domain.

    Mirrors the planner oracle's accounting: each topic's options
    are every session count per candidate day, and the assignment
    space is the product of the per-topic option counts.
    """
    slots = candidate_slots(instance)
    days_by_topic = {name: [] for name in
                     sorted(t.name for t in instance.topics)}
    for name, day in slots:
        days_by_topic[name].append(day)
    search_space = 1
    options_total = 0
    for days in days_by_topic.values():
        options = 1
        for day in days:
            options *= min(
                MAX_PER_TOPIC_PER_DAY,
                instance.cap_of(day) // instance.session_min) + 1
        search_space *= options
        options_total += options
    return len(slots), search_space, options_total


def exact_adapter(instance: SolverInstance, budget=None,
                  max_slots: int = MAX_EXACT_ADAPTER_SLOTS
                  ) -> ExactAdapterResult:
    """Solve a small discretized instance exactly, through the contract.

    Refuses, by name, a domain past `max_slots` candidate slots or
    past the planner oracle's search-space bound, and a budget
    that cannot cover the enumerated domain. The returned
    objective is rescored through `contract.evaluate` under the
    true nonlinear objective, never copied from the enumeration's
    internal accounting.
    """
    if isinstance(max_slots, bool) or not isinstance(max_slots, int) \
            or max_slots <= 0:
        raise ValueError(
            f"max_slots must be a positive whole number, got "
            f"{max_slots!r}")
    n_slots, search_space, options_total = _domain_size(instance)
    if n_slots > max_slots:
        raise ValueError(
            f"exact adapter domain too large for {instance.name!r}: "
            f"{n_slots} candidate slots exceeds the bound of "
            f"{max_slots}; the exact bound applies only to small "
            "enumerated domains, so use a competing solver at a "
            "fixed expansion budget for larger instances")
    if budget is not None:
        work_bound = search_space + options_total
        if work_bound > budget.max_expansions:
            raise ValueError(
                f"exact adapter on {instance.name!r} needs a budget "
                f"covering its enumerated domain of {search_space} "
                f"assignments plus {options_total} per-topic "
                f"options, over the budget of "
                f"{budget.max_expansions} expansions; a partial "
                "enumeration cannot support an optimality bound")
    exact = exact_oracle(
        list(instance.topics), instance.horizon, instance.daily_cap,
        instance.session_min, set(instance.rest_days),
        start_day=instance.start_day, as_of=instance.start_day,
        caps=instance.caps_dict() or None, max_slots=max_slots)
    plan = normalize_plan(instance, exact.optimal_plan)
    value = evaluate(instance, plan)
    expansions = exact.options_evaluated + exact.combinations_evaluated
    empty_value = evaluate(instance, {})
    trace = ((0, empty_value), (expansions, value)) \
        if value > empty_value else ((0, value),)
    return ExactAdapterResult(
        instance=instance.name,
        fingerprint=instance.fingerprint(),
        plan=plan,
        objective=value,
        expansions_used=expansions,
        n_slots=exact.n_slots,
        search_space=exact.search_space,
        combinations_evaluated=exact.combinations_evaluated,
        options_evaluated=exact.options_evaluated,
        bound_scope=(
            f"optimal only over the enumerated domain of "
            f"{exact.n_slots} candidate slots and "
            f"{exact.search_space} assignments for instance "
            f"{instance.name!r}; no optimality bound is claimed "
            "for any larger instance"),
        incumbent_trace=trace)


def exact_solver(instance: SolverInstance, budget=None) -> SolverOutcome:
    """The exact adapter as a competing solver under the contract."""
    return exact_adapter(instance, budget=budget).outcome()
