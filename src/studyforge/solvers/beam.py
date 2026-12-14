"""Competing search strategies (A10, part 2).

Part 1 pinned the competition contract and captured the baseline:
on the solvable fixtures the full planner already reaches the
optimum, and pure greedy leaves up to 11.0 percent on the
adversarial fixture. This module adds the stronger strategies the
contract was built for, each as an opt-in solver under the same
rules: feasible plans throughout, one shared objective evaluator,
deterministic node ordering (candidate slots in topic-name then
day order, sessions in topic-name then day order, ties keeping
the first candidate), fixed expansion-count budgets rather than
wall-clock stops, and an anytime incumbent that never shrinks.

An expansion is one candidate plan scored. Scoring uses the
objective's per-topic decomposition: the legacy objective is a
sum over topics, so a candidate is scored as the sum of its
topics' contributions, each contribution computed through
`planner.objective` itself for that topic alone and cached by
(topic, session days). The contract still rescores every returned
plan through the full evaluator, so no internal score is ever
reported on trust.

Strategies:

- `beam_search`: bounded beam search over session additions. Each
  level adds one session to every state in the beam, exact
  duplicate plans merge, and the best `beam_width` distinct plans
  survive. Partial plans are feasible plans, so the incumbent is
  meaningful at any budget.
- `lookahead_construction`: greedy construction that scores the
  best follow-up session for each of the strongest first moves
  and commits the best pair, so a first pick that blocks a better
  spacing is priced before it is taken.
- `pair_swap_search`: greedy construction, then deterministic
  best-improvement pair swaps (two sessions from different topics
  exchange days) interleaved with re-augmentation adds.
- `mixed_neighborhood_search`: greedy construction, then cycles
  of best-improvement neighborhoods in a fixed order: adds,
  relocations, pair swaps, drops. A neighborhood that improves
  the plan restarts the cycle; the search ends when no
  neighborhood improves or the expansion budget is spent.

A second session of one topic on one day is a no-op in the memory
model (a same-day repeat changes neither stability nor the last
review day), so no strategy here ever places one; that exclusion
cannot lower the objective of any plan it returns.

Nothing here is activated by default. `build_plan` remains the
planner entry point, and these solvers compete against the
captured baseline in `benchmarks/optimizer_quality.py` before any
promotion is considered.
"""
from __future__ import annotations

import itertools

from ..planner import objective
from .contract import (
    TIE_TOLERANCE,
    SolverInstance,
    SolverOutcome,
    candidate_slots,
)


def _require_width(value, label):
    if isinstance(value, bool) or not isinstance(value, int) \
            or value <= 0:
        raise ValueError(
            f"{label} must be a positive whole number, got {value!r}")
    return value


class _SearchCore:
    """Shared scoring, budget, and incumbent bookkeeping.

    Plans are dicts of topic name to a tuple of session days.
    `expansions` counts candidate plans scored; the empty plan's
    value seeds the incumbent without counting as an expansion,
    matching the baseline, whose recorded evaluations are its
    candidate gains. Every scored candidate that beats the
    incumbent replaces it, so a budget that runs out mid-scan
    still returns the best feasible plan actually found.
    """

    def __init__(self, instance: SolverInstance, budget):
        self.instance = instance
        self.limit = None if budget is None else budget.max_expansions
        self.expansions = 0
        self.names = sorted(t.name for t in instance.topics)
        self.topics = {t.name: t for t in instance.topics}
        self.slots = candidate_slots(instance)
        self.slot_set = set(self.slots)
        self._contrib_cache = {}
        empty = self.empty_plan()
        self.incumbent = empty
        self.incumbent_value = self.score(empty)
        self.trace = [(0, self.incumbent_value)]

    def empty_plan(self):
        return {name: () for name in self.names}

    def plan_key(self, plan):
        return tuple(plan[name] for name in self.names)

    def contribution(self, name, days):
        key = (name, days)
        value = self._contrib_cache.get(key)
        if value is None:
            value = objective([self.topics[name]],
                              {name: list(days)},
                              as_of=self.instance.start_day)
            self._contrib_cache[key] = value
        return value

    def score(self, plan):
        return sum(self.contribution(name, plan[name])
                   for name in self.names)

    def budget_left(self):
        return self.limit is None or self.expansions < self.limit

    def score_candidate(self, plan):
        """Score one candidate plan: one expansion, incumbent kept."""
        self.expansions += 1
        value = self.score(plan)
        if value > self.incumbent_value + TIE_TOLERANCE:
            self.incumbent = {name: plan[name] for name in self.names}
            self.incumbent_value = value
            self.trace.append((self.expansions, value))
        return value

    def outcome(self) -> SolverOutcome:
        return SolverOutcome(
            plan={name: list(self.incumbent[name])
                  for name in self.names},
            expansions_used=self.expansions,
            incumbent_trace=tuple(self.trace))

    def used_minutes(self, plan):
        used = {}
        for days in plan.values():
            for day in days:
                used[day] = used.get(day, 0) + self.instance.session_min
        return used

    def can_add(self, plan, used, name, day):
        return day not in plan[name] and \
            used.get(day, 0) + self.instance.session_min \
            <= self.instance.cap_of(day)

    @staticmethod
    def added(plan, name, day):
        child = dict(plan)
        child[name] = tuple(sorted(plan[name] + (day,)))
        return child

    @staticmethod
    def removed(plan, name, day):
        child = dict(plan)
        days = list(plan[name])
        days.remove(day)
        child[name] = tuple(days)
        return child

    def sessions(self, plan):
        return sorted((name, day) for name in self.names
                      for day in plan[name])


def _greedy_construction(core: _SearchCore):
    """Counted greedy construction, planner tie-breaking.

    The same rule as `planner.greedy`: repeatedly add the session
    with the largest marginal gain, ties keeping the first slot in
    topic-name then day order. Every candidate add scored counts
    as an expansion, so a search that starts from greedy pays for
    its starting plan inside the same budget. Returns
    (plan, value); a budget that runs out mid-scan returns the
    best plan found so far through the core incumbent.
    """
    plan = core.empty_plan()
    value = core.score(plan)
    while core.budget_left():
        used = core.used_minutes(plan)
        best = None
        for name, day in core.slots:
            if not core.budget_left():
                break
            if not core.can_add(plan, used, name, day):
                continue
            child = core.added(plan, name, day)
            child_value = core.score_candidate(child)
            if child_value > value + TIE_TOLERANCE and (
                    best is None
                    or child_value > best[0] + TIE_TOLERANCE):
                best = (child_value, child)
        if best is None:
            break
        value, plan = best
    return plan, value


def beam_search(instance: SolverInstance, budget=None,
                beam_width: int = 8) -> SolverOutcome:
    """Bounded beam search over session additions.

    Each level expands every state in the beam by one feasible
    session, merges exact duplicate plans, and keeps the best
    `beam_width` distinct plans (ties toward the lexicographically
    smallest plan). Only additions that improve their parent
    survive, matching greedy's stopping rule. The incumbent is the
    best feasible plan scored at any point, so a fixed expansion
    budget returns the strongest plan found within it.
    """
    _require_width(beam_width, "beam_width")
    core = _SearchCore(instance, budget)
    states = [(core.incumbent_value, core.empty_plan())]
    while core.budget_left():
        candidates = {}
        for parent_value, state in states:
            used = core.used_minutes(state)
            for name, day in core.slots:
                if not core.budget_left():
                    break
                if not core.can_add(state, used, name, day):
                    continue
                child = core.added(state, name, day)
                value = core.score_candidate(child)
                if value <= parent_value + TIE_TOLERANCE:
                    continue
                key = core.plan_key(child)
                if key not in candidates:
                    candidates[key] = (value, child)
            if not core.budget_left():
                break
        if not candidates:
            break
        ranked = sorted(
            candidates.values(),
            key=lambda item: (-item[0], core.plan_key(item[1])))
        states = ranked[:beam_width]
    return core.outcome()


def lookahead_construction(instance: SolverInstance, budget=None,
                           lookahead_width: int = 4) -> SolverOutcome:
    """Lookahead-aware construction: commit the best pair of adds.

    Each round scores every feasible first session, takes the
    `lookahead_width` strongest, scores every feasible follow-up
    session for each, and commits both sessions of the pair whose
    combined plan scores highest. A first pick that blocks a
    better spacing therefore has to win on the pair, not on its
    own marginal gain. When no follow-up improves on the first
    session alone, only the first session is committed. Every
    candidate scored counts as an expansion.
    """
    _require_width(lookahead_width, "lookahead_width")
    core = _SearchCore(instance, budget)
    plan = core.empty_plan()
    value = core.score(plan)
    while core.budget_left():
        used = core.used_minutes(plan)
        first_moves = []
        for index, (name, day) in enumerate(core.slots):
            if not core.budget_left():
                break
            if not core.can_add(plan, used, name, day):
                continue
            child = core.added(plan, name, day)
            child_value = core.score_candidate(child)
            if child_value > value + TIE_TOLERANCE:
                first_moves.append((child_value, index, child))
        if not first_moves or not core.budget_left():
            break
        first_moves.sort(key=lambda item: (-item[0], item[1]))
        best_pair = None
        for first_value, index, child in first_moves[:lookahead_width]:
            pair_value = first_value
            pair_plan = child
            child_used = core.used_minutes(child)
            for name, day in core.slots:
                if not core.budget_left():
                    break
                if not core.can_add(child, child_used, name, day):
                    continue
                grandchild = core.added(child, name, day)
                grandchild_value = core.score_candidate(grandchild)
                if grandchild_value > pair_value + TIE_TOLERANCE:
                    pair_value = grandchild_value
                    pair_plan = grandchild
            if best_pair is None or pair_value > best_pair[0] \
                    + TIE_TOLERANCE:
                best_pair = (pair_value, pair_plan)
            if not core.budget_left():
                break
        if best_pair is None or best_pair[0] <= value + TIE_TOLERANCE:
            break
        value, plan = best_pair
    return core.outcome()


def _neighbors(core: _SearchCore, plan, kind):
    """Feasible neighbors of `plan` in one neighborhood, in order."""
    sessions = core.sessions(plan)
    if kind == "add":
        used = core.used_minutes(plan)
        for name, day in core.slots:
            if core.can_add(plan, used, name, day):
                yield core.added(plan, name, day)
    elif kind == "drop":
        for name, day in sessions:
            yield core.removed(plan, name, day)
    elif kind == "relocate":
        for name, day in sessions:
            base = core.removed(plan, name, day)
            used = core.used_minutes(base)
            for name2, day2 in core.slots:
                if (name2, day2) == (name, day):
                    continue
                if core.can_add(base, used, name2, day2):
                    yield core.added(base, name2, day2)
    elif kind == "swap":
        for (name1, day1), (name2, day2) in \
                itertools.combinations(sessions, 2):
            if name1 == name2 or day1 == day2:
                continue
            if (name1, day2) not in core.slot_set:
                continue
            if (name2, day1) not in core.slot_set:
                continue
            if day2 in plan[name1] or day1 in plan[name2]:
                continue
            child = core.removed(plan, name1, day1)
            child = core.removed(child, name2, day2)
            child = core.added(child, name1, day2)
            child = core.added(child, name2, day1)
            yield child
    else:  # pragma: no cover - internal kinds are fixed
        raise ValueError(f"unknown neighborhood {kind!r}")


def _best_improvement(core: _SearchCore, plan, value, kind):
    """The best improving neighbor in one neighborhood, or None.

    The whole neighborhood is scanned in deterministic order and
    the single best improvement wins, ties keeping the first. A
    budget that runs out mid-scan still accepts the best
    improvement actually scored; the core incumbent already holds
    it either way.
    """
    best = None
    for candidate in _neighbors(core, plan, kind):
        if not core.budget_left():
            break
        candidate_value = core.score_candidate(candidate)
        if candidate_value > value + TIE_TOLERANCE and (
                best is None
                or candidate_value > best[0] + TIE_TOLERANCE):
            best = (candidate_value, candidate)
    return best


def _local_search(core: _SearchCore, plan, value, kinds):
    """Cycle neighborhoods in fixed order until none improves."""
    while core.budget_left():
        improved = False
        for kind in kinds:
            best = _best_improvement(core, plan, value, kind)
            if best is not None:
                value, plan = best
                improved = True
                break
            if not core.budget_left():
                break
        if not improved:
            break
    return plan, value


def pair_swap_search(instance: SolverInstance,
                     budget=None) -> SolverOutcome:
    """Greedy construction plus deterministic pair swaps.

    After the counted greedy construction, best-improvement pair
    swaps (two sessions from different topics exchange days, so
    daily totals never change) alternate with re-augmentation
    adds until neither improves the plan or the budget is spent.
    """
    core = _SearchCore(instance, budget)
    plan, value = _greedy_construction(core)
    _local_search(core, plan, value, ("add", "swap"))
    return core.outcome()


def mixed_neighborhood_search(instance: SolverInstance,
                              budget=None) -> SolverOutcome:
    """Greedy construction plus mixed-neighborhood local search.

    Neighborhoods cycle in a fixed order (adds, relocations, pair
    swaps, drops), each scanned for its single best improvement;
    an improvement restarts the cycle from the first neighborhood.
    The search ends when a full cycle finds no improvement or the
    expansion budget is spent, returning the anytime incumbent.
    """
    core = _SearchCore(instance, budget)
    plan, value = _greedy_construction(core)
    _local_search(core, plan, value,
                  ("add", "relocate", "swap", "drop"))
    return core.outcome()
