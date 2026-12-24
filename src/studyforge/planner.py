"""Study planner: greedy allocation plus local search.

Problem
-------
Choose study sessions (topic, day) to maximize::

    sum over topics of weight * R(exam_day)

where R(exam_day) is predicted recall at exam time after simulating all
planned reviews through the memory model. Constraints: a daily minutes
cap, no sessions on rest days or on/after a topic's exam day, and at most
two sessions of one topic per day (a spacing guardrail against cramming).

Which sum is maximized is the objective policy (`ObjectivePolicy`,
legacy by default): the original weight times recall sum, a
normalized sum that rescales each exam's topic weights to one and
weights exams by an explicit priority, or one of the fairness
modes (min-readiness, lexicographic) that lift the weakest exam
first. A fairness floor option keeps a weak exam from silently
getting nothing. `compare_policies` builds the plan under each
policy on the same instance so the tradeoff is measured, not
assumed.

Evaluation is as-of disciplined: each exam's recall is computed from
the memory state as of that exam's day (logged reviews are replayed,
never borrowed from a later day), and planning objectives take an
explicit as-of day so only exams still in the future participate in
forward replanning.

Algorithm
---------
1. Greedy: repeatedly add the single session with the largest marginal
   gain in the objective. Ties break by topic name then day, so the
   result is fully deterministic. The seed parameter is accepted for
   interface stability; the algorithm uses no randomness.
2. Local search: repeatedly apply the single best session move
   (relocate a session to another topic/day, or drop it) until no move
   improves the objective. After each accepted relocation, the freed
   capacity is refilled by deterministic re-augmentation (best
   positive-gain sessions first).
3. Exchange search: when the oracle gap justifies it, bounded
   two-session swaps (two sessions exchange days) are evaluated and
   the single best improving swap is applied, followed by a settle
   pass of local search plus re-augmentation.

4. Exact small-instance oracle: `exact_oracle` enumerates every
   feasible schedule on a precisely bounded small domain and returns
   the true optimum, and `compare_to_exact` measures the greedy
   plan (and the full greedy plus local search plan) against it.
   The oracle evaluates each candidate with the same `simulate` and
   `objective` semantics as the planner, so the gap it reports
   measures the planner, not a different model. Domains larger than
   the stated bound are refused, never approximated, and the gap
   applies only to the small domain actually searched.

5. Uncertain review success, scored offline: a completed session
   can produce an effective review (memory updates exactly as the
   deterministic simulation plans) or an ineffective review (no
   update), and a missed day produces no session at all. The
   success probability is an explicit offline assumption, kept
   distinct from predicted recall, which measures remembering
   before restudy rather than whether a completed session takes.
   `evaluate_plans_uncertainty`
   scores candidate plans under the same outcome scenarios, by
   fixed scenario enumeration within a stated bound or by
   explicitly seeded simulation with common random numbers, and
   reports expected utility, lower-quantile utility, expected
   shortfall in the tail, and expected and lower-quantile
   readiness per exam. Every number is a model estimate from an
   offline experiment, never a measured improvement.
   `build_plan_uncertain` builds one candidate plan per objective
   policy, scores them under the same scenarios, and returns a
   single deterministic deployed plan; `build_plan` itself is
   unchanged and nothing activates by default.

Speed comes from delta scoring, not from changing what is optimized.
A session added to, dropped from, or moved between topics changes
only the involved topics' contributions, so every candidate gain is
computed from those topics alone. Per-topic trajectories are cached
as chronological snapshots (the state after each effective review, in
day order) keyed by the full session list, so repeated evaluations of
the same plan reuse the same snapshots instead of replaying history.
The cache is owned by one search run and invalidated explicitly;
``objective`` itself still recomputes from scratch and stays the
independent check that delta totals match full recomputation.

Sessions are fixed size chunks (default 25 minutes). The planner never
splits a chunk. That fixed chunk is the legacy mode and stays the
default. The opt-in heterogeneous mode (point 6 in the code below)
gives each kind of task its own duration, setup cost, and dose bounds
under a per-day availability calendar, and compares gain-per-minute
selection with direct absolute-gain selection and an exact
small-instance oracle on the same candidates, so the cost of an
inexpensive task and an expensive task is explicit and density
greedy is measured rather than assumed best.
"""

from __future__ import annotations

import itertools
import math
import random
import time
from dataclasses import dataclass

from .models import ExponentialModel, get_model

# The model used whenever none is chosen: the unchanged baseline.
_DEFAULT_MODEL = ExponentialModel()

MAX_PER_TOPIC_PER_DAY = 2
MIN_GAIN = 1e-12
MAX_PASSES = 100
# A two-session exchange phase runs only when the oracle reference
# says meaningful headroom remains: the relative gap (oracle minus
# achieved, over the oracle) must clear this threshold.
EXCHANGE_GAP_THRESHOLD = 0.01
MAX_EXCHANGE_ROUNDS = 5
MAX_EXCHANGE_EVALS = 5000
MAX_SETTLE_ROUNDS = 3
# The exact oracle searches only precisely bounded small domains.
# MAX_EXACT_SLOTS caps the number of (topic, day) pairs that may
# carry a session, and MAX_EXACT_SEARCH_SPACE caps the product of
# the per-topic option counts, so the enumeration always finishes
# quickly. A domain past either bound is refused with an error
# naming the bound, never silently approximated.
MAX_EXACT_SLOTS = 12
MAX_EXACT_SEARCH_SPACE = 250_000
# A relative gap divides by the optimal objective, which is
# meaningless when the optimum is at (or near) zero.
_RELATIVE_GAP_FLOOR = 1e-12
# Uncertain review success (ST5). A completed session produces one
# of these outcomes: an effective review, where memory updates
# exactly as the deterministic simulation plans (acquisition on a
# never-reviewed topic included), or an ineffective review, where
# nothing updates. A missed day produces no session. Scenario
# enumeration is exact but grows with the session count, so it is
# bounded here and refused past the bound; larger plans use
# explicitly seeded simulation.
SESSION_OUTCOMES = ("effective", "ineffective", "missed")
MAX_UNCERTAINTY_SCENARIOS = 16384
DEFAULT_UNCERTAINTY_SIMULATIONS = 2000

# Objective policies (A08). The planner used to score every plan
# with one fixed sum, weight times recall over every binding, so an
# exam whose topic weights summed to five quietly dominated one
# whose weights summed to one. A policy now says explicitly how
# exam utility is scored:
#   legacy: the original sum, weight times recall per binding.
#   normalized: per-exam normalized topic weights q (each exam's
#     weights rescaled to sum to one) times an explicit exam
#     priority p, J = sum_e p_e sum_t q_{e,t} R_{e,t}. Rescaling
#     the weights inside one exam cannot change the plan; raising
#     an exam's priority can.
#   min_readiness: J is the lowest per-exam readiness (normalized
#     weighted recall), so the plan lifts the weakest exam first.
#   lexicographic: J is the sorted readiness vector, weakest
#     first, scored with steep base-100 weights, so the plan
#     raises exams in order from weakest upward. The weights are
#     normalized (weakest at full weight, the next at one
#     hundredth, and so on), which keeps J in a readable range
#     near [0, 1]. The steep weights make the weakest exam
#     dominate the tradeoff: a gain on a weaker exam is refused
#     only when it is smaller than one hundredth of what a
#     stronger exam loses, which is the resolution the search
#     treats as a tie.
# Legacy is the default, and older configs and states without a
# policy keep planning exactly as before.
OBJECTIVE_MODES = ("legacy", "normalized", "min_readiness",
                   "lexicographic")
OBJECTIVE_POLICY_VERSION = 1
# The fairness-floor loop doubles the weakest exam's priority this
# many times at most before reporting the floor unmet.
MAX_FLOOR_ROUNDS = 8
# Full-recompute search (used by the non-additive policies, whose
# objective does not split per topic) caps its local search passes
# here: each pass rescores the whole plan, so unbounded passes
# would be slow on large schedules.
MAX_FULL_SEARCH_PASSES = 10
# The min-readiness search scores the minimum plus this fraction
# of total readiness. A bare minimum has no gradient from an empty
# plan: one session cannot lift the minimum while another exam
# still sits at zero, so greedy would stop before starting. The
# small total-readiness term gives every session a gradient while
# keeping the minimum dominant (a minimum gap above this fraction
# of the readiness range can never be traded away), and the
# reported objective stays the plain minimum.
MIN_SEARCH_TIEBREAK = 0.001
# The lexicographic weights: each exam in the sorted readiness
# order counts this many times less than the one before it, so the
# weakest exam dominates the tradeoff up to a one-hundredth
# resolution.
LEXICOGRAPHIC_BASE = 100.0


@dataclass(frozen=True)
class ObjectivePolicy:
    """How the planner scores a plan, in versioned form.

    `mode` is one of OBJECTIVE_MODES. `priorities` maps exam names
    to their priority (default 1.0 for an exam not listed); only
    the normalized mode uses them, since legacy scores raw weights
    and the fairness modes optimize readiness directly. A priority
    must be finite and greater than zero. `fairness_floor` is an
    optional readiness floor in [0, 1]: with an additive mode the
    planner boosts the weakest exam's priority until every exam
    reaches it (or the round cap is hit); the fairness modes
    already maximize the weakest exam, so the floor is only
    reported there, never boosted. `version` tags the policy
    shape, so a stored policy from an unknown version fails
    loudly instead of being read as something else.
    """

    mode: str = "legacy"
    priorities: tuple[tuple[str, float], ...] = ()
    fairness_floor: float | None = None
    version: int = OBJECTIVE_POLICY_VERSION

    def __post_init__(self):
        if self.mode not in OBJECTIVE_MODES:
            raise ValueError(
                f"unknown objective mode {self.mode!r}; choose one of "
                f"{list(OBJECTIVE_MODES)}"
            )
        if self.version != OBJECTIVE_POLICY_VERSION:
            raise ValueError(
                f"unsupported objective policy version {self.version!r}; "
                f"this build understands version "
                f"{OBJECTIVE_POLICY_VERSION}"
            )
        cleaned = []
        for exam, value in self.priorities:
            if not isinstance(exam, str) or not exam.strip():
                raise ValueError(
                    "an exam priority needs a non-empty exam name, got "
                    f"{exam!r}"
                )
            v = _require_finite(value, f"priority for exam {exam!r}")
            if v <= 0:
                raise ValueError(
                    f"priority for exam {exam!r} must be greater than 0, "
                    f"got {v}"
                )
            cleaned.append((exam, v))
        object.__setattr__(
            self, "priorities",
            tuple(sorted(cleaned, key=lambda pair: pair[0])))
        if self.fairness_floor is not None:
            floor = _require_finite(self.fairness_floor, "fairness floor")
            if not 0.0 <= floor <= 1.0:
                raise ValueError(
                    f"fairness floor must be between 0 and 1, got {floor}"
                )
            object.__setattr__(self, "fairness_floor", floor)

    def priority(self, exam: str) -> float:
        """The priority for one exam (1.0 when not listed)."""
        for name, value in self.priorities:
            if name == exam:
                return value
        return 1.0

    @property
    def is_additive(self) -> bool:
        """True when the objective splits into per-topic shares.

        Only the additive modes run through the delta-scored
        search: a topic's contribution is a fixed coefficient
        times recall. The fairness modes score whole exams, so
        they search by full recompute instead.
        """
        return self.mode in ("legacy", "normalized")

    def with_priority(self, exam: str, value: float) -> "ObjectivePolicy":
        """A copy with one exam's priority replaced."""
        rest = tuple((n, v) for n, v in self.priorities if n != exam)
        return ObjectivePolicy(
            mode=self.mode, priorities=rest + ((exam, value),),
            fairness_floor=self.fairness_floor, version=self.version)

    def to_dict(self) -> dict:
        """A plain dict copy, for states and reports."""
        return {
            "mode": self.mode,
            "version": self.version,
            "priorities": {name: value
                           for name, value in self.priorities},
            "fairness_floor": self.fairness_floor,
        }

    @classmethod
    def from_dict(cls, data) -> "ObjectivePolicy":
        """Rebuild a policy from `to_dict` output (or a state file)."""
        if not isinstance(data, dict):
            raise ValueError(
                f"objective policy must be an object, got "
                f"{type(data).__name__}"
            )
        priorities = data.get("priorities", {})
        if isinstance(priorities, dict):
            pairs = tuple(sorted(priorities.items()))
        elif isinstance(priorities, (list, tuple)):
            pairs = tuple((name, value) for name, value in priorities)
        else:
            raise ValueError(
                "objective policy priorities must be a mapping of exam "
                f"name to priority, got {priorities!r}"
            )
        return cls(
            mode=data.get("mode", "legacy"),
            priorities=pairs,
            fairness_floor=data.get("fairness_floor"),
            version=data.get("version", OBJECTIVE_POLICY_VERSION),
        )

    @classmethod
    def legacy(cls) -> "ObjectivePolicy":
        """The original weighted sum, unchanged."""
        return cls(mode="legacy")

    @classmethod
    def normalized(cls, priorities=(), fairness_floor=None
                   ) -> "ObjectivePolicy":
        """Normalized topic weights with explicit exam priorities."""
        if isinstance(priorities, dict):
            priorities = tuple(sorted(priorities.items()))
        return cls(mode="normalized", priorities=tuple(priorities),
                   fairness_floor=fairness_floor)


def _coerce_policy(policy) -> ObjectivePolicy:
    """None means legacy; a dict is read as a stored policy."""
    if policy is None:
        return ObjectivePolicy.legacy()
    if isinstance(policy, dict):
        return ObjectivePolicy.from_dict(policy)
    if isinstance(policy, ObjectivePolicy):
        return policy
    raise ValueError(
        f"objective policy must be an ObjectivePolicy or a dict, got "
        f"{type(policy).__name__}"
    )


def _validate_policy_for_topics(policy, topics) -> None:
    """A policy may only prioritize exams the topics bind to."""
    known = {exam for tp in topics for exam, _, _ in tp.bindings}
    for exam, _ in policy.priorities:
        if exam not in known:
            raise ValueError(
                f"unknown exam {exam!r} in objective policy priorities; "
                f"the plan binds these exams: {sorted(known)}"
            )


def _scoped_policy(policy, topics) -> ObjectivePolicy:
    """`policy` with priorities kept only for exams these topics bind.

    The oracle gap plans each topic alone, so its solo calls see a
    one-topic list: priorities for the other exams are not wrong
    there, just out of scope for that call. Scoping keeps the solo
    topic's own exam priority (its scale still counts) and drops
    the rest instead of failing the reference computation.
    """
    known = {exam for tp in topics for exam, _, _ in tp.bindings}
    return ObjectivePolicy(
        mode=policy.mode,
        priorities=tuple((n, v) for n, v in policy.priorities
                         if n in known),
        fairness_floor=policy.fairness_floor,
        version=policy.version)


def _exam_readiness_values(topics, plan, as_of=None, model=None,
                           simulate_fn=None):
    """Per-exam readiness: normalized weighted recall at exam day.

    For each exam, readiness is sum(weight * recall) over its
    available bindings divided by the sum of those bindings'
    weights, so the weights inside one exam always count relative
    to each other, never against another exam's weight scale. A
    binding whose recall is unavailable contributes nothing and
    its weight leaves the denominator, so the available bindings
    still sum to one. An exam with no available binding maps to
    None instead of an invented number. Bindings at or before
    `as_of` are past exams and never count.
    """
    if simulate_fn is None:
        def simulate_fn(tp, days):
            return simulate(tp, days, model=model)
    num: dict[str, float] = {}
    den: dict[str, float] = {}
    seen: dict[str, int] = {}
    for tp in topics:
        _, recalls = simulate_fn(tp, plan.get(tp.name, []))
        for (exam, w, exam_day), R in zip(tp.bindings, recalls):
            if as_of is not None and exam_day <= as_of:
                continue
            seen[exam] = exam_day
            if R is None:
                continue
            num[exam] = num.get(exam, 0.0) + w * R
            den[exam] = den.get(exam, 0.0) + w
    return {exam: (num[exam] / den[exam] if den.get(exam) else None)
            for exam in seen}


def exam_readiness(topics, plan, as_of=None, model=None
                   ) -> dict[str, float | None]:
    """Per-exam readiness for a plan, by exam name.

    Readiness is the normalized weighted recall at each exam's
    day: the same number whatever the objective policy or the raw
    weight scale, so plans built under different policies compare
    on one scale. None marks an exam whose recall cannot be
    reconstructed from the recorded history.
    """
    return _exam_readiness_values(topics, plan, as_of=as_of, model=model)


def _available_weight_totals(topics, as_of=None, model=None
                             ) -> dict[str, float]:
    """Sum of available binding weights per exam.

    Availability depends only on the recorded history and the
    as-of day, never on the plan's sessions, so the totals are
    computed once from empty plans and reused. The normalized
    mode divides by these totals, which keeps each exam's
    available weights summing to one.
    """
    totals: dict[str, float] = {}
    for tp in topics:
        _, recalls = simulate(tp, [], model=model)
        for (exam, w, exam_day), R in zip(tp.bindings, recalls):
            if R is None:
                continue
            if as_of is not None and exam_day <= as_of:
                continue
            totals[exam] = totals.get(exam, 0.0) + w
    return totals


def _policy_score_from_readiness(policy, readiness) -> float:
    """The fairness-mode objective from per-exam readiness."""
    values = [v for v in readiness.values() if v is not None]
    if not values:
        return 0.0
    if policy.mode == "min_readiness":
        return min(values)
    ordered = sorted(values)
    return sum(v * (LEXICOGRAPHIC_BASE ** -i)
               for i, v in enumerate(ordered))


def _resolve_model(model, topic=None):
    """The model for a computation: explicit, then the topic's, then default."""
    if model is not None:
        return model
    if topic is not None and getattr(topic, "model", None) is not None:
        return topic.model
    return _DEFAULT_MODEL


def _require_int(value, label: str) -> int:
    """A whole-number input, or a ValueError naming the fix."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(
            f"{label} must be a whole number, got {value!r}; "
            "use a plain number without quotes or a decimal point"
        )
    return value


def _require_positive_int(value, label: str) -> int:
    """A whole number greater than zero, or a ValueError naming the fix."""
    v = _require_int(value, label)
    if v <= 0:
        raise ValueError(
            f"{label} must be greater than 0, got {v}; "
            "use a positive number"
        )
    return v


def _require_finite(value, label: str) -> float:
    """A finite number, or a ValueError naming the fix."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(
            f"{label} must be a number, got {value!r}; "
            "use a plain number without quotes"
        )
    f = float(value)
    if not math.isfinite(f):
        raise ValueError(
            f"{label} must be finite, got {value!r}; "
            "replace it with an ordinary number"
        )
    return f


def _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=None, caps=None,
                            max_passes=None):
    """Check the scheduling parameters shared by greedy and local search.

    Zero or negative session lengths and daily caps, a negative horizon
    or start day, and non-positive per-day caps are rejected with an
    explicit error naming the bad value.
    """
    if not isinstance(topics, (list, tuple)) or not topics:
        raise ValueError(
            "build a plan for at least one topic: the topic list is empty"
        )
    horizon = _require_int(horizon, "horizon")
    if horizon < 0:
        raise ValueError(
            f"horizon must be 0 or later, got {horizon}; use the latest "
            "exam day as the horizon"
        )
    _require_positive_int(daily_cap, "daily_cap")
    _require_positive_int(session_min, "session_min")
    start_day = _require_int(start_day, "start_day")
    if start_day < 0:
        raise ValueError(
            f"start_day must be 0 or later, got {start_day}; days count "
            "forward from today (day 0)"
        )
    if rest_days is not None:
        for d in rest_days:
            dv = _require_int(d, "rest day")
            if dv < 0:
                raise ValueError(
                    f"rest day must be 0 or later, got {dv}"
                )
    if as_of is not None:
        as_of = _require_int(as_of, "as_of")
        if as_of < 0:
            raise ValueError(
                f"as_of must be 0 or later, got {as_of}"
            )
    if caps is not None:
        for day, cap in caps.items():
            dv = _require_int(day, "cap day")
            if dv < 0:
                raise ValueError(f"cap day must be 0 or later, got {dv}")
            _require_positive_int(cap, f"cap for day {dv}")
    if max_passes is not None:
        _require_positive_int(max_passes, "max_passes")


class PlanTopic:
    """One knowledge topic with its exam bindings.

    A topic shared by several exams keeps one memory state (S,
    last_review) but contributes weight * recall at EACH bound exam's
    deadline to the objective. `bindings` is a list of
    (exam_name, weight, exam_day) tuples.

    `history` optionally carries the topic's logged events as
    (day, observed_recall_or_None) pairs, optionally extended with
    the activity kind and the session minutes:
    (day, recall, kind, minutes). A kinded entry replays under the
    activity rules (acquisition establishes, a successful retrieval
    grows stability, feedback, a reread, an unknown outcome, and a
    failed retrieval change nothing); a kindless entry is a plain
    review from before activity kinds were recorded and replays as
    one. `difficulty` is the 1-5 rating. Together they let simulate
    rebuild the memory state as of an earlier exam day by event
    replay when the current state already includes reviews logged
    after that exam (see _asof_base). Topics built without them
    simply mark such an estimate unavailable.
    """

    def __init__(
        self,
        name: str,
        bindings: list[tuple[str, float, int]],
        S: float,
        last_review: int | None,
        difficulty: int | None = None,
        history: list[tuple[int, float | None]] | None = None,
        model=None,
    ) -> None:
        if not bindings:
            raise ValueError(
                f"topic {name!r} needs at least one exam binding: bind "
                "it to an exam with a weight and an exam day"
            )
        seen_exams: set[str] = set()
        for e, w, d in bindings:
            if not isinstance(e, str) or not e.strip():
                raise ValueError(
                    f"each binding for topic {name!r} needs a non-empty "
                    "exam name"
                )
            if e in seen_exams:
                raise ValueError(
                    f"duplicate binding for exam {e!r} on topic {name!r}: "
                    "bind the topic to each exam once"
                )
            seen_exams.add(e)
            wv = _require_finite(
                w, f"weight for topic {name!r} in exam {e!r}")
            if wv <= 0:
                raise ValueError(
                    f"weight for topic {name!r} in exam {e!r} must be "
                    f"greater than 0, got {wv}"
                )
            dv = _require_int(
                d, f"exam day for topic {name!r} in exam {e!r}")
            if dv < 0:
                raise ValueError(
                    f"exam day for topic {name!r} in exam {e!r} must be "
                    f"0 or later, got {dv}"
                )
        s_val = _require_finite(S, f"stability for topic {name!r}")
        if s_val <= 0:
            raise ValueError(
                f"stability for topic {name!r} must be greater than 0, "
                f"got {s_val}; stability comes from the difficulty "
                "rating or a fitted value"
            )
        if last_review is not None:
            lr = _require_int(last_review, f"last_review for topic {name!r}")
            if lr < 0:
                raise ValueError(
                    f"last_review for topic {name!r} must be 0 or later, "
                    f"got {lr}"
                )
        if difficulty is not None:
            diff = _require_int(difficulty, f"difficulty for topic {name!r}")
            if not 1 <= diff <= 5:
                raise ValueError(
                    f"difficulty for topic {name!r} must be between 1 "
                    f"and 5, got {diff}"
                )
        normalized_history = None
        if history is not None:
            from .activities import ACTIVITY_KINDS

            normalized_history = []
            for entry in history:
                if not isinstance(entry, (tuple, list)) \
                        or not 2 <= len(entry) <= 4:
                    raise ValueError(
                        f"history entries for topic {name!r} are "
                        "(day, recall) pairs, optionally with the "
                        f"activity kind and minutes, got {entry!r}"
                    )
                d, r = entry[0], entry[1]
                kind = entry[2] if len(entry) > 2 else None
                minutes = entry[3] if len(entry) > 3 else 0
                dv = _require_int(d, f"review day for topic {name!r}")
                if dv < 0:
                    raise ValueError(
                        f"review day for topic {name!r} must be 0 or "
                        f"later, got {dv}"
                    )
                if r is not None:
                    rv = _require_finite(r, f"recall for topic {name!r}")
                    if not 0.0 <= rv <= 1.0:
                        raise ValueError(
                            f"recall for topic {name!r} must be between 0 "
                            f"and 1, got {rv}; log the fraction actually "
                            "remembered"
                        )
                if kind is not None and kind not in ACTIVITY_KINDS:
                    raise ValueError(
                        f"activity kind for topic {name!r} must be one "
                        f"of {list(ACTIVITY_KINDS)}, got {kind!r}"
                    )
                mv = _require_int(
                    minutes, f"session minutes for topic {name!r}")
                if mv < 0:
                    raise ValueError(
                        f"session minutes for topic {name!r} must be 0 "
                        f"or later, got {mv}"
                    )
                normalized_history.append(
                    (dv, None if r is None else float(r), kind, mv))
            # Canonical event order, matching the ledger replay: day,
            # then acquisition before the retrieval family and
            # feedback last, then kind, minutes, and recall. A
            # kindless entry ranks by its outcome, as a derived kind
            # would. The key never compares a recall against None, so
            # a same-day learn and retrieval sort instead of crashing.
            rank = {"learn": 0, "worked-example": 0, "retrieval": 1,
                    "explain": 1, "practice-problem": 1, "feedback": 2}
            normalized_history.sort(key=lambda e: (
                e[0],
                rank[e[2]] if e[2] is not None
                else (1 if e[1] is not None else 0),
                e[2] or "",
                e[3],
                (0, e[1]) if e[1] is not None else (1, 0.0),
            ))
        self.name = name
        self.bindings = [(str(e), float(w), int(d)) for e, w, d in bindings]
        self.S = float(S)
        self.last_review = last_review
        self.difficulty = difficulty
        self.history = normalized_history
        # The memory model this topic is evaluated with. None means
        # the default exponential model, so existing callers change
        # nothing by leaving it out.
        self.model = model

    @property
    def latest_exam_day(self) -> int:
        return max(d for _, _, d in self.bindings)


def _asof_base(
    topic: PlanTopic, exam_day: int, model=None
) -> tuple[float, int | None] | None:
    """Memory state (S, last_review) as of `exam_day`, or None.

    Only logged events strictly before the exam day may inform an
    estimate for that day. If every logged review precedes the exam,
    the topic's current state already is the as-of state. Otherwise
    the state is rebuilt by replaying the topic's recorded history
    from its initial stability, crediting each event only with what
    it can support: an acquisition that establishes the topic stamps
    the day at the initial stability, a successful retrieval grows
    stability through the model, and feedback alone, a reread, an
    unknown outcome, a failed retrieval, and a same-day repeat
    change nothing. A kindless entry is a plain review from before
    activity kinds were recorded and transitions as one. The
    stability refit over the pre-exam intervals, measured from the
    last effective review, then applies exactly as it did to the
    stored state at the time, so the as-of state is the state the
    topic actually carried into the exam. The returned stability is
    in StudyForge units whatever model ran the replay.

    Returns None when the recorded history does not cover the current
    state (no history was supplied, or its latest event predates
    last_review, as in a migrated legacy state whose history names
    topics by display name): the as-of state is then unavailable, and
    the caller must mark the estimate unavailable instead of
    evaluating it from today's state.
    """
    model = _resolve_model(model, topic)
    lr = topic.last_review
    if lr is None or lr < exam_day:
        return topic.S, lr
    if topic.history is None or topic.difficulty is None:
        return None
    if not topic.history or max(d for d, *_ in topic.history) < lr:
        return None
    from dataclasses import replace

    from .memory import fit_stability, initial_stability

    state = model.from_stability(
        initial_stability(topic.difficulty), None, topic.difficulty)
    pairs: list[tuple[int | None, float | None]] = []
    effective_day: int | None = None
    for d, r, kind, _minutes in topic.history:
        if d >= exam_day:
            break
        interval = None if effective_day is None else d - effective_day
        pairs.append((interval, r))
        if kind is None:
            # A plain review: the model transition, with a failed
            # retrieval (observed zero) stamping nothing.
            state = model.transition(state, d, outcome=r)
            if r is None or r > 0.0:
                effective_day = d
            continue
        if state.last_review is not None and d == state.last_review:
            continue  # a same-day repeat proves nothing new
        if kind in ("learn", "worked-example"):
            if state.last_review is None:
                state = replace(state, last_review=d)
                effective_day = d
            continue
        if kind == "feedback" or r is None or r == 0.0:
            continue
        state = model.transition(state, d, outcome=r)
        effective_day = d
    S = model.to_stability(state)
    S_fit = fit_stability(pairs)
    if S_fit is not None:
        S = S_fit
    return S, state.last_review


def _replay(model, base_state, days, upto=None):
    """Chronological replay of planned sessions from ``base_state``.

    Returns the snapshot list: ``(day, state)`` after each effective
    transition, in day order. A session on or before the last review
    day is a no-op and leaves no snapshot; replay stops at ``upto``.
    The states are the model's own immutable states, so a snapshot
    stays valid for as long as its inputs do. The skip rule and the
    transition order are exactly the ones ``simulate`` has always
    used, so replaying from a snapshot gives the same state as
    replaying from the base.
    """
    snaps = []
    state = base_state
    S, lr = model.to_stability(state), state.last_review
    for d in days:
        if upto is not None and d >= upto:
            break
        if lr is not None and (d <= lr or S <= 0):
            continue
        state = model.transition(state, d)
        S, lr = model.to_stability(state), state.last_review
        snaps.append((d, state))
    return snaps


def _state_at(snaps, base_state, day):
    """The state after all sessions before ``day``.

    The last snapshot strictly before ``day``, or the base state when
    no session precedes it.
    """
    state = base_state
    for d, s in snaps:
        if d >= day:
            break
        state = s
    return state


def simulate(
    topic: PlanTopic, session_days: list[int], model=None
) -> tuple[float, list[float | None]]:
    """Simulate reviews on the given days.

    Returns (final S, recalls): recalls[i] is the predicted recall at
    bindings[i]'s exam day, using only sessions and logged reviews
    before that day. The logged state is taken as of the exam day
    (see _asof_base), never from a later day, so a shared topic
    evaluated at an earlier exam cannot see reviews logged for a
    later one. recalls[i] is None when that as-of state cannot be
    reconstructed from the recorded history: the estimate is
    unavailable, not fabricated. A topic never reviewed as of an exam
    day has recall zero there. Its first review is treated as full
    learning (R = 0 at review, so stability doubles), regardless of
    which day it falls on. The final S is in StudyForge units.

    `model` selects the memory model (a model instance, or a registry
    name); with none given the topic's model applies, else the
    default exponential model, so existing callers see the unchanged
    baseline behavior.
    """
    if isinstance(model, str):
        model = get_model(model)
    model = _resolve_model(model, topic)
    S, lr = topic.S, topic.last_review
    for d in session_days:
        dv = _require_int(d, f"session day for topic {topic.name!r}")
        if dv < 0:
            raise ValueError(
                f"session day for topic {topic.name!r} must be 0 or "
                f"later, got {dv}"
            )
    days = sorted(session_days)
    difficulty = topic.difficulty or 3
    # chronological pass over planned sessions for the final S
    base_state = model.from_stability(S, lr, difficulty)
    snaps = _replay(model, base_state, days)
    if snaps:
        S = model.to_stability(snaps[-1][1])
    recalls: list[float | None] = []
    for _, _, exam_day in topic.bindings:
        base = _asof_base(topic, exam_day, model)
        if base is None:
            recalls.append(None)
            continue
        S_e, lr_e = base
        state_e = model.from_stability(S_e, lr_e, difficulty)
        snaps_e = _replay(model, state_e, days, upto=exam_day)
        if snaps_e:
            state_e = snaps_e[-1][1]
            S_e, lr_e = model.to_stability(state_e), state_e.last_review
        if lr_e is None or S_e <= 0:
            recalls.append(0.0)
        else:
            recalls.append(model.predict(state_e, exam_day - lr_e))
    return S, recalls


def objective(
    topics: list[PlanTopic],
    plan: dict[str, list[int]],
    as_of: int | None = None,
    model=None,
    policy=None,
) -> float:
    """Score a plan under an objective policy (legacy by default).

    Legacy scores the original sum over topics and their exam
    bindings of weight times recall. Normalized scores J = sum_e
    p_e sum_t q_{e,t} R_{e,t}: each exam's topic weights are
    normalized to sum to one inside that exam, then weighted by
    the exam's priority. Min-readiness scores the lowest per-exam
    readiness, and lexicographic scores the sorted readiness
    vector weakest first. With `as_of` given, only bindings whose
    exam day is after the as-of day contribute: a past exam's
    outcome can no longer be changed by planning, so forward
    replanning must not count (or chase) it. Bindings whose
    as-of recall is unavailable (None) never contribute. `model`
    selects the memory model; with none given each topic's own
    model applies, else the default.
    """
    if as_of is not None:
        as_of = _require_int(as_of, "as_of")
        if as_of < 0:
            raise ValueError(f"as_of must be 0 or later, got {as_of}")
    policy = _coerce_policy(policy)
    _validate_policy_for_topics(policy, topics)
    if policy.mode == "legacy":
        total = 0.0
        for tp in topics:
            _, Rs = simulate(tp, plan.get(tp.name, []), model=model)
            for (_, w, exam_day), R in zip(tp.bindings, Rs):
                if R is None:
                    continue
                if as_of is not None and exam_day <= as_of:
                    continue
                total += w * R
        return total
    readiness = _exam_readiness_values(topics, plan, as_of=as_of,
                                       model=model)
    if policy.mode == "normalized":
        return sum(policy.priority(exam) * value
                   for exam, value in readiness.items()
                   if value is not None)
    return _policy_score_from_readiness(policy, readiness)


def _day_has_room(
    used: dict[int, int],
    day: int,
    session_min: int,
    daily_cap: int,
    rest_days: set[int],
) -> bool:
    return day not in rest_days and used.get(day, 0) + session_min <= daily_cap


class _ObjectiveCache:
    """Per-topic trajectory cache for one search run.

    Three memo tables, all keyed by values that fully determine the
    result, so a cached entry can never go stale while its inputs
    live: the as-of base per (topic, exam day, model), the
    chronological snapshot list per (topic, base state, session
    list, model), and the whole simulate result per (topic, session
    list, model). Topics are fixed for the run, so the topic name
    identifies the topic. ``invalidate`` drops a topic's entries (or
    all of them) explicitly; it exists so a caller that replaces a
    topic's data can force a recompute instead of trusting the key.
    ``hits`` and ``misses`` count simulate-level lookups.
    """

    def __init__(self):
        self._asof: dict = {}
        self._trajectories: dict = {}
        self._simulate: dict = {}
        self.hits = 0
        self.misses = 0

    @property
    def entries(self) -> int:
        return len(self._asof) + len(self._trajectories) + len(self._simulate)

    def invalidate(self, name: str | None = None) -> None:
        """Drop cached entries for one topic, or all of them."""
        if name is None:
            self._asof.clear()
            self._trajectories.clear()
            self._simulate.clear()
            return
        for table in (self._asof, self._trajectories, self._simulate):
            for key in [k for k in table if k[0] == name]:
                del table[key]

    def asof_base(self, topic: PlanTopic, exam_day: int, model):
        key = (topic.name, exam_day, id(model))
        if key not in self._asof:
            self._asof[key] = _asof_base(topic, exam_day, model)
        return self._asof[key]

    def trajectory(self, topic: PlanTopic, base_state, days, model):
        """Chronological snapshots from ``base_state`` over ``days``."""
        key = (topic.name, base_state, tuple(days), id(model))
        snaps = self._trajectories.get(key)
        if snaps is None:
            snaps = _replay(model, base_state, list(days))
            self._trajectories[key] = snaps
        return snaps

    def simulate(self, topic: PlanTopic, days, model=None):
        """The topic's simulate result, memoized for this run."""
        if isinstance(model, str):
            model = get_model(model)
        model = _resolve_model(model, topic)
        key = (topic.name, tuple(sorted(days)), id(model))
        hit = self._simulate.get(key)
        if hit is not None:
            self.hits += 1
            return hit[0], list(hit[1])
        self.misses += 1
        for d in days:
            dv = _require_int(d, f"session day for topic {topic.name!r}")
            if dv < 0:
                raise ValueError(
                    f"session day for topic {topic.name!r} must be 0 or "
                    f"later, got {dv}"
                )
        days_sorted = sorted(days)
        difficulty = topic.difficulty or 3
        base_state = model.from_stability(
            topic.S, topic.last_review, difficulty)
        snaps = self.trajectory(topic, base_state, days_sorted, model)
        S = model.to_stability(snaps[-1][1]) if snaps else topic.S
        recalls: list[float | None] = []
        for _, _, exam_day in topic.bindings:
            base = self.asof_base(topic, exam_day, model)
            if base is None:
                recalls.append(None)
                continue
            S_e, lr_e = base
            state_e = model.from_stability(S_e, lr_e, difficulty)
            snaps_e = self.trajectory(topic, state_e, days_sorted, model)
            state_e = _state_at(snaps_e, state_e, exam_day)
            S_e, lr_e = model.to_stability(state_e), state_e.last_review
            if lr_e is None or S_e <= 0:
                recalls.append(0.0)
            else:
                recalls.append(model.predict(state_e, exam_day - lr_e))
        result = (S, tuple(recalls))
        self._simulate[key] = result
        return result[0], list(result[1])

    def contribution(self, topic: PlanTopic, days, as_of=None, model=None,
                     policy=None, weight_totals=None):
        """The topic's share of the objective for ``days``.

        Only the additive policies split per topic. Legacy shares
        are weight times recall; normalized shares are the exam
        priority times the topic's normalized weight (its weight
        over the exam's available weight total, passed in as
        `weight_totals` so one run computes the totals once).
        """
        policy = _coerce_policy(policy)
        if not policy.is_additive:
            raise ValueError(
                f"objective mode {policy.mode!r} does not split into "
                "per-topic shares; score the whole plan instead"
            )
        _, recalls = self.simulate(topic, days, model)
        total = 0.0
        for (exam, w, exam_day), R in zip(topic.bindings, recalls):
            if R is None:
                continue
            if as_of is not None and exam_day <= as_of:
                continue
            if policy.mode == "legacy":
                total += w * R
            else:
                total += (policy.priority(exam)
                          * w / weight_totals[exam] * R)
        return total


class _SearchRun:
    """Delta-evaluated search state for one greedy/local-search run.

    Holds the plan, each topic's current contribution (kept current
    as the plan changes), the per-day minutes used, and the
    trajectory cache. Adding, dropping, or moving a session changes
    only the involved topics' contributions, so every candidate gain
    is computed from those topics alone and never needs a full
    objective recompute. ``evaluations`` counts candidate gains.
    """

    def __init__(self, topics, plan=None, as_of=None, model=None,
                 session_min=25, policy=None):
        self.topics = sorted(topics, key=lambda t: t.name)
        self.by_name = {t.name: t for t in self.topics}
        self.as_of = as_of
        self.model = model
        self.policy = _coerce_policy(policy)
        _validate_policy_for_topics(self.policy, self.topics)
        # Normalized shares divide by each exam's available weight
        # total, computed once here from the topics (availability
        # never depends on the plan's sessions).
        self.weight_totals = (
            _available_weight_totals(self.topics, as_of, model)
            if self.policy.mode == "normalized" else None)
        self.session_min = session_min
        self.cache = _ObjectiveCache()
        self.plan: dict[str, list[int]] = {
            k: sorted(v) for k, v in (plan or {}).items()
        }
        for tp in self.topics:
            self.plan.setdefault(tp.name, [])
        self.contrib = {
            tp.name: self.cache.contribution(
                tp, self.plan[tp.name], as_of, model, self.policy,
                self.weight_totals)
            for tp in self.topics
        }
        self.used: dict[int, int] = {}
        for days in self.plan.values():
            for d in days:
                self.used[d] = self.used.get(d, 0) + session_min
        self.evaluations = 0

    def total(self) -> float:
        return sum(self.contrib.values())

    def _refresh(self, name: str) -> None:
        self.contrib[name] = self.cache.contribution(
            self.by_name[name], self.plan[name], self.as_of, self.model,
            self.policy, self.weight_totals)

    def add_gain(self, name: str, day: int) -> float:
        self.evaluations += 1
        tp = self.by_name[name]
        days = sorted(self.plan[name] + [day])
        return (self.cache.contribution(tp, days, self.as_of, self.model,
                                       self.policy, self.weight_totals)
                - self.contrib[name])

    def drop_gain(self, name: str, day: int) -> float:
        self.evaluations += 1
        tp = self.by_name[name]
        days = list(self.plan[name])
        days.remove(day)
        return (self.cache.contribution(tp, days, self.as_of, self.model,
                                       self.policy, self.weight_totals)
                - self.contrib[name])

    def move_gain(self, name: str, day: int, name2: str, day2: int) -> float:
        self.evaluations += 1
        if name2 == name:
            tp = self.by_name[name]
            days = list(self.plan[name])
            days.remove(day)
            days.append(day2)
            return (self.cache.contribution(tp, days, self.as_of,
                                           self.model, self.policy,
                                           self.weight_totals)
                    - self.contrib[name])
        tp = self.by_name[name]
        tp2 = self.by_name[name2]
        days = list(self.plan[name])
        days.remove(day)
        days2 = sorted(self.plan[name2] + [day2])
        return ((self.cache.contribution(tp, days, self.as_of, self.model,
                                        self.policy, self.weight_totals)
                 - self.contrib[name])
                + (self.cache.contribution(tp2, days2, self.as_of,
                                          self.model, self.policy,
                                          self.weight_totals)
                   - self.contrib[name2]))

    def swap_gain(self, n1: str, d1: int, n2: str, d2: int) -> float:
        """Gain of exchanging the days of two sessions at once."""
        self.evaluations += 1
        tp1 = self.by_name[n1]
        tp2 = self.by_name[n2]
        days1 = list(self.plan[n1])
        days1.remove(d1)
        days1.append(d2)
        days2 = list(self.plan[n2])
        days2.remove(d2)
        days2.append(d1)
        return ((self.cache.contribution(tp1, days1, self.as_of,
                                        self.model, self.policy,
                                        self.weight_totals)
                 - self.contrib[n1])
                + (self.cache.contribution(tp2, days2, self.as_of,
                                          self.model, self.policy,
                                          self.weight_totals)
                   - self.contrib[n2]))

    def apply_add(self, name: str, day: int) -> None:
        self.plan[name].append(day)
        self.plan[name].sort()
        self._refresh(name)
        self.used[day] = self.used.get(day, 0) + self.session_min

    def apply_drop(self, name: str, day: int) -> None:
        self.plan[name].remove(day)
        self._refresh(name)
        self.used[day] -= self.session_min
        if self.used[day] <= 0:
            del self.used[day]

    def apply_move(self, name: str, day: int, name2: str, day2: int) -> None:
        self.apply_drop(name, day)
        self.apply_add(name2, day2)

    def apply_swap(self, n1: str, d1: int, n2: str, d2: int) -> None:
        self.plan[n1].remove(d1)
        self.plan[n2].remove(d2)
        self.plan[n1].append(d2)
        self.plan[n2].append(d1)
        self.plan[n1].sort()
        self.plan[n2].sort()
        self._refresh(n1)
        self._refresh(n2)
        # per-day totals are identical after a swap, so used is unchanged

    def reaugment(self, horizon, daily_cap, session_min=None,
                  rest_days=(), start_day=0, caps=None) -> int:
        """Greedily add the best positive-gain session until none helps.

        Deterministic: the same topic/day order and tie rule as
        greedy. Returns the number of sessions added.
        """
        if session_min is None:
            session_min = self.session_min
        self.session_min = session_min
        return _add_best_loop(self, horizon, daily_cap, session_min,
                              set(rest_days), start_day, caps)


def _add_best_loop(run, horizon, daily_cap, session_min, rest_days,
                   start_day, caps=None):
    """Add the best positive-gain session until none helps.

    The shared add loop for greedy and re-augmentation: topics in
    name order, days ascending, ties keep the first candidate whose
    gain clears the current best by more than MIN_GAIN. Returns the
    number of sessions added.
    """
    added = 0
    while True:
        best = None
        for tp in run.topics:
            last_day = min(horizon, tp.latest_exam_day)
            for d in range(start_day, last_day):
                cap = caps.get(d, daily_cap) if caps else daily_cap
                if not _day_has_room(run.used, d, session_min, cap,
                                     rest_days):
                    continue
                if run.plan[tp.name].count(d) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                gain = run.add_gain(tp.name, d)
                if gain > MIN_GAIN and (best is None
                                        or gain > best[0] + MIN_GAIN):
                    best = (gain, tp.name, d)
        if best is None:
            return added
        _, name, d = best
        run.apply_add(name, d)
        added += 1


def _local_search_loop(run, horizon, daily_cap, session_min, rest_days,
                       start_day=0, max_passes=MAX_PASSES, caps=None):
    """Best-improvement moves until convergence, on ``run``.

    After each accepted relocation the freed capacity is refilled by
    deterministic re-augmentation, so a move never leaves usable
    minutes empty. Drops never open a useful slot on their own, but
    the same refill runs after them for uniformity.
    """

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    for _ in range(max_passes):
        used = dict(run.used)
        best = None
        sessions = sorted((n, d) for n, ds in run.plan.items()
                          for d in ds if n in run.by_name)
        for name, d in sessions:
            # candidate 1: drop the session
            gain = run.drop_gain(name, d)
            if gain > MIN_GAIN and (best is None
                                    or gain > best[0] + MIN_GAIN):
                best = (gain, ("drop", name, d))
            # candidate 2: move it to another (topic, day)
            for tp2 in run.topics:
                last_day = min(horizon, tp2.latest_exam_day)
                for d2 in range(start_day, last_day):
                    if (tp2.name, d2) == (name, d):
                        continue
                    if d2 in rest_days:
                        continue
                    room = used.get(d2, 0) + (0 if d2 == d else session_min)
                    if room > cap_of(d2):
                        continue
                    if tp2.name == name:
                        cnt = run.plan[name].count(d2)
                    else:
                        cnt = run.plan[tp2.name].count(d2)
                    if cnt >= MAX_PER_TOPIC_PER_DAY:
                        continue
                    gain = run.move_gain(name, d, tp2.name, d2)
                    if gain > MIN_GAIN and (best is None
                                            or gain > best[0] + MIN_GAIN):
                        best = (gain, ("move", name, d, tp2.name, d2))
        if best is None:
            return
        _, action = best
        if action[0] == "drop":
            _, name, d = action
            run.apply_drop(name, d)
        else:
            _, name, d, name2, d2 = action
            run.apply_move(name, d, name2, d2)
        run.reaugment(horizon, daily_cap, session_min, rest_days,
                      start_day, caps=caps)


def _exchange_search(run, max_rounds=MAX_EXCHANGE_ROUNDS,
                     max_evals=MAX_EXCHANGE_EVALS):
    """Apply improving two-session swaps until none remains.

    A swap exchanges the days of two sessions from different topics.
    Per-day totals never change, so daily caps are preserved; the
    per-topic-per-day cap and each topic's exam day are checked
    explicitly. Only the two topics involved change contribution, so
    the gain is an exact affected-topic delta. Deterministic order:
    sessions sorted by (topic, day), pairs in lexicographic order,
    the single best swap per round, ties keep the first. Returns
    (rounds, swaps).
    """
    rounds = 0
    swaps = 0
    for _ in range(max_rounds):
        sessions = sorted((n, d) for n, ds in run.plan.items()
                          for d in ds if n in run.by_name)
        best = None
        evaluated = 0
        stop = False
        for i in range(len(sessions)):
            for j in range(i + 1, len(sessions)):
                if evaluated >= max_evals:
                    stop = True
                    break
                (n1, d1), (n2, d2) = sessions[i], sessions[j]
                if n1 == n2 or d1 == d2:
                    continue
                if run.plan[n1].count(d2) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                if run.plan[n2].count(d1) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                if d2 >= run.by_name[n1].latest_exam_day:
                    continue
                if d1 >= run.by_name[n2].latest_exam_day:
                    continue
                evaluated += 1
                gain = run.swap_gain(n1, d1, n2, d2)
                if gain > MIN_GAIN and (best is None
                                        or gain > best[0] + MIN_GAIN):
                    best = (gain, n1, d1, n2, d2)
            if stop:
                break
        if best is None:
            break
        _, n1, d1, n2, d2 = best
        run.apply_swap(n1, d1, n2, d2)
        rounds += 1
        swaps += 1
    return rounds, swaps


class _PolicyScorer:
    """Whole-plan scoring for policies that do not split per topic.

    Min-readiness and lexicographic objectives score exams, not
    topics, so no per-topic contribution exists to delta-score
    against. The scorer keeps the trajectory cache across
    candidate evaluations (each candidate rescore is then mostly
    cache lookups plus arithmetic) and scores a plan with the same
    semantics as `objective`, except for one search-only
    adjustment: the min-readiness search adds MIN_SEARCH_TIEBREAK
    times total readiness to the minimum, so a single session has
    a gradient from an empty plan. The reported objective stays
    the plain minimum; the tie-break term only orders the search.
    """

    def __init__(self, topics, as_of=None, model=None, policy=None):
        self.topics = sorted(topics, key=lambda t: t.name)
        self.as_of = as_of
        self.model = model
        self.policy = _coerce_policy(policy)
        _validate_policy_for_topics(self.policy, self.topics)
        self.cache = _ObjectiveCache()
        self.weight_totals = (
            _available_weight_totals(self.topics, as_of, model)
            if self.policy.mode == "normalized" else None)

    def readiness(self, plan):
        """Per-exam readiness for `plan` (see `exam_readiness`)."""
        return _exam_readiness_values(
            self.topics, plan, as_of=self.as_of, model=self.model,
            simulate_fn=lambda tp, days: self.cache.simulate(
                tp, days, self.model))

    def score(self, plan) -> float:
        """The policy objective for `plan`, as `objective` scores it."""
        if self.policy.is_additive:
            total = 0.0
            for tp in self.topics:
                total += self.cache.contribution(
                    tp, plan.get(tp.name, []), self.as_of, self.model,
                    self.policy, self.weight_totals)
            return total
        readiness = self.readiness(plan)
        values = [v for v in readiness.values() if v is not None]
        if not values:
            return 0.0
        if self.policy.mode == "min_readiness":
            return min(values) + MIN_SEARCH_TIEBREAK * sum(values)
        return _policy_score_from_readiness(self.policy, readiness)


def _add_best_full_loop(scorer, plan, used, horizon, daily_cap,
                        session_min, rest_days, start_day, caps=None):
    """Greedy adds under whole-plan scoring until none helps.

    The full-recompute twin of `_add_best_loop`: topics in name
    order, days ascending, ties keep the first candidate whose
    gain clears the current best by more than MIN_GAIN. Returns
    the number of sessions added.
    """
    added = 0
    while True:
        current = scorer.score(plan)
        best = None
        for tp in scorer.topics:
            last_day = min(horizon, tp.latest_exam_day)
            for d in range(start_day, last_day):
                cap = caps.get(d, daily_cap) if caps else daily_cap
                if not _day_has_room(used, d, session_min, cap,
                                     rest_days):
                    continue
                if plan[tp.name].count(d) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                trial = {k: list(v) for k, v in plan.items()}
                trial[tp.name].append(d)
                gain = scorer.score(trial) - current
                if gain > MIN_GAIN and (best is None
                                        or gain > best[0] + MIN_GAIN):
                    best = (gain, tp.name, d)
        if best is None:
            return added
        _, name, d = best
        plan[name].append(d)
        plan[name].sort()
        used[d] = used.get(d, 0) + session_min
        added += 1


def _greedy_full(topics, horizon, daily_cap, session_min, rest_days,
                 start_day=0, as_of=None, model=None, policy=None,
                 caps=None):
    """Greedy allocation scored whole-plan per candidate."""
    scorer = _PolicyScorer(topics, as_of, model, policy)
    plan = {tp.name: [] for tp in scorer.topics}
    used: dict[int, int] = {}
    _add_best_full_loop(scorer, plan, used, horizon, daily_cap,
                        session_min, set(rest_days), start_day, caps)
    return plan


def _local_search_full(topics, plan, horizon, daily_cap, session_min,
                       rest_days, start_day=0, max_passes=MAX_PASSES,
                       caps=None, as_of=None, model=None, policy=None):
    """Best-improvement moves under whole-plan scoring.

    The full-recompute twin of `_local_search_loop`: the best
    drop, move, or displaced add per pass, with the freed capacity
    refilled by greedy re-augmentation after each accepted move.
    A displaced add matters for the fairness modes: greedy takes
    the single best session first, which can spend the last useful
    day on a strong exam and leave a fast-forgetting exam no day
    that helps it, and no single drop or move recovers that day.
    Dropping one session to fit a better one on the same day is
    evaluated jointly, so the search can trade a strong exam's
    late day for a weak exam's late day when the policy says the
    trade is worth it. Passes are capped at MAX_FULL_SEARCH_PASSES,
    since every candidate here rescores the whole plan.
    """
    scorer = _PolicyScorer(topics, as_of, model, policy)
    plan = {tp.name: sorted(plan.get(tp.name, []))
            for tp in scorer.topics}
    used: dict[int, int] = {}
    for days in plan.values():
        for d in days:
            used[d] = used.get(d, 0) + session_min

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    rest = set(rest_days or ())
    for _ in range(min(max_passes, MAX_FULL_SEARCH_PASSES)):
        current = scorer.score(plan)
        best = None
        sessions = sorted((n, d) for n, ds in plan.items()
                          for d in ds)
        for name, d in sessions:
            trial = {k: list(v) for k, v in plan.items()}
            trial[name].remove(d)
            gain = scorer.score(trial) - current
            if gain > MIN_GAIN and (best is None
                                    or gain > best[0] + MIN_GAIN):
                best = (gain, ("drop", name, d))
            for tp2 in scorer.topics:
                last_day = min(horizon, tp2.latest_exam_day)
                for d2 in range(start_day, last_day):
                    if (tp2.name, d2) == (name, d):
                        continue
                    if d2 in rest:
                        continue
                    room = used.get(d2, 0) + (0 if d2 == d else session_min)
                    if room > cap_of(d2):
                        continue
                    cnt = plan[tp2.name].count(d2)
                    if tp2.name == name:
                        cnt = plan[name].count(d2)
                    if cnt >= MAX_PER_TOPIC_PER_DAY:
                        continue
                    trial = {k: list(v) for k, v in plan.items()}
                    trial[name].remove(d)
                    trial[tp2.name].append(d2)
                    trial[tp2.name].sort()
                    gain = scorer.score(trial) - current
                    if gain > MIN_GAIN and (best is None
                                            or gain > best[0] + MIN_GAIN):
                        best = (gain, ("move", name, d, tp2.name, d2))
        # Displaced adds: a session that only fits on a full day,
        # evaluated jointly with dropping one session from that day.
        for tp2 in scorer.topics:
            last_day = min(horizon, tp2.latest_exam_day)
            for d2 in range(start_day, last_day):
                if d2 in rest:
                    continue
                if used.get(d2, 0) + session_min <= cap_of(d2):
                    continue
                if plan[tp2.name].count(d2) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                for other in sorted({n for n, d in sessions
                                     if d == d2 and n != tp2.name}):
                    trial = {k: list(v) for k, v in plan.items()}
                    trial[other].remove(d2)
                    trial[tp2.name].append(d2)
                    trial[tp2.name].sort()
                    gain = scorer.score(trial) - current
                    if gain > MIN_GAIN and (best is None
                                            or gain > best[0] + MIN_GAIN):
                        best = (gain, ("displace", other, d2,
                                       tp2.name))
        if best is None:
            return plan
        _, action = best
        if action[0] == "drop":
            _, name, d = action
            plan[name].remove(d)
            used[d] -= session_min
            if used[d] <= 0:
                del used[d]
        elif action[0] == "move":
            _, name, d, name2, d2 = action
            plan[name].remove(d)
            used[d] -= session_min
            if used[d] <= 0:
                del used[d]
            plan[name2].append(d2)
            plan[name2].sort()
            used[d2] = used.get(d2, 0) + session_min
        else:
            _, name, d, name2 = action
            plan[name].remove(d)
            plan[name2].append(d)
            plan[name2].sort()
            # Same day, same minutes: the per-day total is unchanged.
        _add_best_full_loop(scorer, plan, used, horizon, daily_cap,
                            session_min, rest, start_day, caps)
    return plan


def oracle_gap(topics, plan, horizon, session_min, rest_days,
               start_day=0, as_of=None, model=None, policy=None):
    """Reference oracle gap for a plan.

    The oracle is the sum over topics of the solo greedy objective:
    each topic planned alone with an unbounded daily cap, so it never
    competes for shared minutes. It is a reference, not a rigorous
    upper bound: solo greedy is itself heuristic, so the gap can in
    principle be negative on unusual inputs, and it is reported as
    measured. Returns (oracle, achieved, gap).

    For a rigorous optimum on a small domain, see `exact_oracle`:
    it enumerates every feasible schedule instead of planning each
    topic alone.
    """
    policy = _coerce_policy(policy)
    achieved = objective(topics, plan, as_of=as_of, model=model,
                         policy=policy)
    oracle = 0.0
    for tp in topics:
        solo_policy = _scoped_policy(policy, [tp])
        solo = greedy([tp], horizon, daily_cap=10 ** 9,
                      session_min=session_min, rest_days=set(rest_days),
                      start_day=start_day, as_of=as_of, model=model,
                      policy=solo_policy)
        oracle += objective([tp], solo, as_of=as_of, model=model,
                            policy=solo_policy)
    return oracle, achieved, oracle - achieved


@dataclass(frozen=True)
class ExactOracleResult:
    """The true optimum on one small, precisely bounded domain.

    `optimal_plan` is the best feasible schedule found by exact
    enumeration, with ties broken deterministically: among plans
    with the same objective (within 1e-12), the lexicographically
    smallest plan wins, comparing topics in name order and each
    topic's session days in ascending order. `feasible` says whether
    any non-empty feasible schedule exists at all: the empty plan is
    always feasible, so an infeasible result means no session can be
    placed under the daily cap, rest days, and exam deadlines, and
    the optimal objective is then the no-session baseline.
    `search_space` is the product of the per-topic option counts,
    the full size of the domain before branch-and-bound pruning;
    `combinations_evaluated` counts the complete assignments the
    search actually reached. `elapsed_seconds` is the wall-clock
    time the enumeration took. The gap this optimum supports
    applies only to this domain; it says nothing about larger
    schedules.
    """

    optimal_plan: dict
    optimal_objective: float
    feasible: bool
    n_topics: int
    n_days: int
    n_slots: int
    search_space: int
    combinations_evaluated: int
    options_evaluated: int
    elapsed_seconds: float

    def to_dict(self) -> dict:
        """A plain dict copy, for reports and JSON output."""
        return {
            "optimal_plan": {k: list(v)
                             for k, v in self.optimal_plan.items()},
            "optimal_objective": self.optimal_objective,
            "feasible": self.feasible,
            "n_topics": self.n_topics,
            "n_days": self.n_days,
            "n_slots": self.n_slots,
            "search_space": self.search_space,
            "combinations_evaluated": self.combinations_evaluated,
            "options_evaluated": self.options_evaluated,
            "elapsed_seconds": self.elapsed_seconds,
        }


@dataclass(frozen=True)
class ExactComparison:
    """A planner plan measured against the exact small oracle.

    `absolute_gap` is optimal minus achieved, and `relative_gap`
    is that gap divided by the optimal objective. When the optimal
    objective is zero (or near zero) the relative gap is None and
    `relative_gap_note` says why: dividing by zero would not mean
    anything, so the absolute gap is the number to use.
    `greedy_*` measures the pure greedy plan on the same domain,
    while `plan` is the full greedy plus local search plan (or a
    caller-supplied plan). `is_optimal` is True when the full
    plan's absolute gap is at most 1e-9. `domain_note` states the
    scope plainly: the gap was measured only on this small domain
    and must not be read as optimality on larger schedules.
    """

    plan: dict
    plan_objective: float
    greedy_plan: dict
    greedy_objective: float
    greedy_absolute_gap: float
    greedy_relative_gap: float | None
    optimal_plan: dict
    optimal_objective: float
    absolute_gap: float
    relative_gap: float | None
    relative_gap_note: str
    feasible: bool
    is_optimal: bool
    exact_runtime_seconds: float
    combinations_evaluated: int
    options_evaluated: int
    search_space: int
    n_topics: int
    n_days: int
    n_slots: int
    domain_note: str

    def to_dict(self) -> dict:
        """A plain dict copy, for reports and JSON output."""
        return {
            "plan": {k: list(v) for k, v in self.plan.items()},
            "plan_objective": self.plan_objective,
            "greedy_plan": {k: list(v)
                            for k, v in self.greedy_plan.items()},
            "greedy_objective": self.greedy_objective,
            "greedy_absolute_gap": self.greedy_absolute_gap,
            "greedy_relative_gap": self.greedy_relative_gap,
            "optimal_plan": {k: list(v)
                             for k, v in self.optimal_plan.items()},
            "optimal_objective": self.optimal_objective,
            "absolute_gap": self.absolute_gap,
            "relative_gap": self.relative_gap,
            "relative_gap_note": self.relative_gap_note,
            "feasible": self.feasible,
            "is_optimal": self.is_optimal,
            "exact_runtime_seconds": self.exact_runtime_seconds,
            "combinations_evaluated": self.combinations_evaluated,
            "options_evaluated": self.options_evaluated,
            "search_space": self.search_space,
            "n_topics": self.n_topics,
            "n_days": self.n_days,
            "n_slots": self.n_slots,
            "domain_note": self.domain_note,
        }


def _relative_gap(optimal: float, gap: float):
    """(relative gap, note) for an absolute gap against an optimum.

    The relative gap divides by the optimal objective. When the
    optimum is zero or near zero that division has no meaning, so
    the value is None and the note says to use the absolute gap.
    """
    if optimal > _RELATIVE_GAP_FLOOR:
        return gap / optimal, (
            "relative gap is the absolute gap divided by the "
            "optimal objective"
        )
    return None, (
        "relative gap is undefined here: the optimal objective is "
        "zero (or near zero), so dividing by it would not mean "
        "anything; use the absolute gap"
    )


def _exact_candidate_days(topic, horizon, start_day, rest_days, caps,
                          daily_cap, session_min):
    """Days on which `topic` may hold a session, in ascending order.

    A day counts only when it is inside the planning window, before
    the topic's latest exam day, not a rest day, and its daily cap
    fits at least one session. This is exactly the day set the
    greedy planner considers for the same topic.
    """
    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    last_day = min(horizon, topic.latest_exam_day)
    return [d for d in range(start_day, last_day)
            if d not in rest_days and cap_of(d) >= session_min]


def exact_oracle(topics, horizon, daily_cap, session_min, rest_days,
                 start_day=0, as_of=None, model=None, caps=None,
                 max_slots=MAX_EXACT_SLOTS, policy=None):
    """The true optimum over every feasible schedule, on a small domain.

    Enumerates all feasible schedules for the given topics under
    the same constraints the planner obeys: fixed-size sessions,
    the daily minutes cap (with per-day `caps` overrides), rest
    days, no session on or after a topic's latest exam day, and at
    most two sessions of one topic per day. Each candidate is
    scored with the same `simulate` and `objective` semantics as
    the planner (the same nonlinear recall model, the same
    shared-topic bindings, the same as-of filtering), so the
    optimum is directly comparable with any plan the planner
    produces. Ties break deterministically toward the
    lexicographically smallest plan (topics in name order, session
    days ascending).

    The search enumerates per-topic options and combines them with
    branch and bound: a partial assignment is abandoned when its
    contribution plus the best each remaining topic could ever
    contribute cannot beat the best plan found so far. The bound
    is an upper bound only, so pruning never drops a better plan.
    That decomposition needs an additive objective, so the
    min-readiness and lexicographic policies are refused here
    with an error instead of an approximate answer: those
    objectives score whole exams and do not split per topic.

    The domain is precisely bounded: at most `max_slots`
    (topic, day) pairs, and a search space (the product of the
    per-topic option counts) of at most MAX_EXACT_SEARCH_SPACE.
    A larger domain raises ValueError naming the bound and the
    actual size instead of returning an approximation. The result
    carries the domain size, the number of combinations actually
    evaluated, and the runtime, so a caller can see what was
    searched. `feasible` is False when no session can be placed
    at all; the optimal plan is then empty and its objective is
    the no-session baseline.
    """
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps)
    policy = _coerce_policy(policy)
    _validate_policy_for_topics(policy, topics)
    if not policy.is_additive:
        raise ValueError(
            f"exact oracle needs an additive objective, but the "
            f"policy mode is {policy.mode!r}: min-readiness and "
            "lexicographic objectives score whole exams and do not "
            "split into per-topic contributions"
        )
    if isinstance(max_slots, bool) or not isinstance(max_slots, int) \
            or max_slots <= 0:
        raise ValueError(
            f"max_slots must be a positive whole number, got "
            f"{max_slots!r}"
        )
    started = time.monotonic()
    rest = set(rest_days or ())
    weight_totals = (
        _available_weight_totals(topics, as_of, model)
        if policy.mode == "normalized" else None)

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    ordered = sorted(topics, key=lambda t: t.name)
    days_by_topic = {
        tp.name: _exact_candidate_days(tp, horizon, start_day, rest,
                                       caps, daily_cap, session_min)
        for tp in ordered
    }
    n_slots = sum(len(ds) for ds in days_by_topic.values())
    if n_slots > max_slots:
        raise ValueError(
            f"exact oracle domain too large: {n_slots} (topic, day) "
            f"slots exceeds the bound of {max_slots}; use a smaller "
            "domain with fewer topics or days"
        )
    n_days = len({d for ds in days_by_topic.values() for d in ds})

    cache = _ObjectiveCache()
    # Per-topic options: every (days, contribution, minutes per day).
    topic_options = []
    options_evaluated = 0
    for tp in ordered:
        days = days_by_topic[tp.name]
        counts = [range(min(MAX_PER_TOPIC_PER_DAY,
                            cap_of(d) // session_min) + 1)
                  for d in days]
        options = []
        for combo in itertools.product(*counts) if days else [()]:
            plan_days = []
            used = {}
            for d, c in zip(days, combo):
                if c:
                    plan_days.extend([d] * c)
                    used[d] = c * session_min
            options.append((plan_days,
                            cache.contribution(tp, plan_days, as_of,
                                               model, policy,
                                               weight_totals),
                            used))
            options_evaluated += 1
        topic_options.append(options)
    search_space = 1
    for options in topic_options:
        search_space *= len(options)
    if search_space > MAX_EXACT_SEARCH_SPACE:
        raise ValueError(
            f"exact oracle domain too large: search space "
            f"{search_space} (product of per-topic option counts) "
            f"exceeds the bound of {MAX_EXACT_SEARCH_SPACE}; use a "
            "smaller domain with fewer topics or days"
        )

    topic_max = [max(c for _, c, _ in options)
                 for options in topic_options]
    suffix_max = [0.0] * (len(ordered) + 1)
    for i in range(len(ordered) - 1, -1, -1):
        suffix_max[i] = suffix_max[i + 1] + topic_max[i]

    best_value = -math.inf
    best_plan = None
    best_key = None
    combinations_evaluated = 0

    def plan_key(plan):
        return tuple(tuple(sorted(plan[tp.name])) for tp in ordered)

    def dfs(index, used, value, plan):
        nonlocal best_value, best_plan, best_key, combinations_evaluated
        if value + suffix_max[index] < best_value - 1e-12:
            return
        if index == len(ordered):
            combinations_evaluated += 1
            key = plan_key(plan)
            if (value > best_value + 1e-12
                    or (best_plan is not None
                        and abs(value - best_value) <= 1e-12
                        and key < best_key)):
                best_value = value
                best_plan = {k: list(v) for k, v in plan.items()}
                best_key = key
            return
        tp = ordered[index]
        for plan_days, contrib, opt_used in topic_options[index]:
            if any(used.get(d, 0) + m > cap_of(d)
                   for d, m in opt_used.items()):
                continue
            for d, m in opt_used.items():
                used[d] = used.get(d, 0) + m
            plan[tp.name] = plan_days
            dfs(index + 1, used, value + contrib, plan)
            for d, m in opt_used.items():
                used[d] -= m
                if used[d] <= 0:
                    del used[d]
            plan[tp.name] = []

    dfs(0, {}, 0.0, {tp.name: [] for tp in ordered})
    elapsed = time.monotonic() - started
    optimal_plan = {tp.name: sorted(best_plan[tp.name])
                    for tp in ordered}
    # The reported optimum is recomputed through objective itself,
    # so it uses exactly the planner's scoring, not just the cache.
    optimal_objective = objective(topics, optimal_plan, as_of=as_of,
                                  model=model, policy=policy)
    feasible = any(optimal_plan[tp.name] for tp in ordered)
    return ExactOracleResult(
        optimal_plan=optimal_plan,
        optimal_objective=optimal_objective,
        feasible=feasible,
        n_topics=len(ordered),
        n_days=n_days,
        n_slots=n_slots,
        search_space=search_space,
        combinations_evaluated=combinations_evaluated,
        options_evaluated=options_evaluated,
        elapsed_seconds=elapsed,
    )


def compare_to_exact(topics, horizon, daily_cap, session_min, rest_days,
                     start_day=0, as_of=None, model=None, caps=None,
                     max_slots=MAX_EXACT_SLOTS, plan=None, policy=None):
    """Measure a plan against the exact small oracle.

    Runs the exact oracle on the given small domain and reports
    the absolute and relative gaps between the optimum and the
    plan under test. With no `plan` given, the plan is the full
    planner output (`build_plan`: greedy plus local search), and
    the pure greedy plan is reported alongside it so both stages
    are measured on the same domain. A caller-supplied plan is
    measured as given.

    All three plans (full, greedy, optimal) are scored with the
    same `objective` semantics and the same effective as-of day:
    when `as_of` is not given, planning starts at `start_day`,
    so only exams after that day count, matching `build_plan`.
    The returned `domain_note` states the scope: the gap was
    measured only on this small domain and must not be read as
    optimality on larger schedules.
    """
    effective_as_of = start_day if as_of is None else as_of
    oracle = exact_oracle(topics, horizon, daily_cap, session_min,
                          rest_days, start_day=start_day,
                          as_of=effective_as_of, model=model, caps=caps,
                          max_slots=max_slots, policy=policy)
    if plan is None:
        plan, _ = build_plan(topics, horizon, daily_cap, session_min,
                             rest_days, start_day=start_day,
                             as_of=effective_as_of, model=model,
                             caps=caps, policy=policy)
        greedy_plan = greedy(topics, horizon, daily_cap, session_min,
                             rest_days, start_day=start_day,
                             as_of=effective_as_of, model=model,
                             caps=caps, policy=policy)
    else:
        greedy_plan = greedy(topics, horizon, daily_cap, session_min,
                             rest_days, start_day=start_day,
                             as_of=effective_as_of, model=model,
                             caps=caps, policy=policy)
    plan = {tp.name: sorted(plan.get(tp.name, [])) for tp in topics}
    greedy_plan = {tp.name: sorted(greedy_plan.get(tp.name, []))
                   for tp in topics}
    plan_objective = objective(topics, plan, as_of=effective_as_of,
                               model=model, policy=policy)
    greedy_objective = objective(topics, greedy_plan,
                                 as_of=effective_as_of, model=model,
                                 policy=policy)
    optimal = oracle.optimal_objective
    absolute_gap = optimal - plan_objective
    greedy_absolute_gap = optimal - greedy_objective
    relative_gap, note = _relative_gap(optimal, absolute_gap)
    greedy_relative_gap, _ = _relative_gap(optimal,
                                           greedy_absolute_gap)
    domain_note = (
        "This gap was measured only on the small domain searched "
        f"here ({oracle.n_topics} topics, {oracle.n_days} days, "
        f"{oracle.n_slots} (topic, day) slots, search space "
        f"{oracle.search_space}); it does not show the planner is "
        "optimal on larger schedules."
    )
    return ExactComparison(
        plan=plan,
        plan_objective=plan_objective,
        greedy_plan=greedy_plan,
        greedy_objective=greedy_objective,
        greedy_absolute_gap=greedy_absolute_gap,
        greedy_relative_gap=greedy_relative_gap,
        optimal_plan=oracle.optimal_plan,
        optimal_objective=optimal,
        absolute_gap=absolute_gap,
        relative_gap=relative_gap,
        relative_gap_note=note,
        feasible=oracle.feasible,
        is_optimal=absolute_gap <= 1e-9,
        exact_runtime_seconds=oracle.elapsed_seconds,
        combinations_evaluated=oracle.combinations_evaluated,
        options_evaluated=oracle.options_evaluated,
        search_space=oracle.search_space,
        n_topics=oracle.n_topics,
        n_days=oracle.n_days,
        n_slots=oracle.n_slots,
        domain_note=domain_note,
    )


def greedy(
    topics: list[PlanTopic],
    horizon: int,
    daily_cap: int,
    session_min: int,
    rest_days: set[int],
    start_day: int = 0,
    as_of: int | None = None,
    model=None,
    caps: dict[int, int] | None = None,
    policy=None,
) -> dict[str, list[int]]:
    """Greedily add the highest marginal gain session until none helps.

    Delta-evaluated: adding a session to one topic changes only that
    topic's contribution, so each candidate's gain comes from the
    trajectory cache instead of a full objective recompute. Selection
    order and tie-breaking are unchanged, so the plan is identical to
    the full-recompute version. `caps` optionally overrides the daily
    cap per day (used by what-if replanning). `policy` selects the
    objective; the fairness modes score whole exams, so they run
    the full-recompute search instead of the delta-scored one.
    """
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps)
    policy = _coerce_policy(policy)
    if not policy.is_additive:
        return _greedy_full(topics, horizon, daily_cap, session_min,
                            set(rest_days), start_day, as_of=as_of,
                            model=model, policy=policy, caps=caps)
    run = _SearchRun(topics, as_of=as_of, model=model,
                     session_min=session_min, policy=policy)
    _add_best_loop(run, horizon, daily_cap, session_min, set(rest_days),
                   start_day, caps)
    return run.plan


def local_search(
    topics: list[PlanTopic],
    plan: dict[str, list[int]],
    horizon: int,
    daily_cap: int,
    session_min: int,
    rest_days: set[int],
    start_day: int = 0,
    max_passes: int = MAX_PASSES,
    caps: dict[int, int] | None = None,
    as_of: int | None = None,
    model=None,
    policy=None,
) -> dict[str, list[int]]:
    """Best improvement moves until convergence. Deterministic.

    Delta-evaluated: a drop or move changes only the involved
    topics' contributions. After each accepted relocation the freed
    capacity is refilled by deterministic re-augmentation, so a move
    never leaves usable minutes empty. `policy` selects the
    objective; the fairness modes score whole exams, so they run
    the full-recompute search instead of the delta-scored one.
    """
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps,
                            max_passes=max_passes)
    for name, days in plan.items():
        for d in days:
            dv = _require_int(d, f"planned day for topic {name!r}")
            if dv < 0:
                raise ValueError(
                    f"planned day for topic {name!r} must be 0 or later, "
                    f"got {dv}"
                )
    policy = _coerce_policy(policy)
    if not policy.is_additive:
        return _local_search_full(topics, plan, horizon, daily_cap,
                                  session_min, set(rest_days),
                                  start_day, max_passes, caps,
                                  as_of=as_of, model=model, policy=policy)
    run = _SearchRun(topics, plan=plan, as_of=as_of, model=model,
                     session_min=session_min, policy=policy)
    _local_search_loop(run, horizon, daily_cap, session_min,
                       set(rest_days), start_day, max_passes, caps)
    return run.plan


def _build_plan_additive(topics, horizon, daily_cap, session_min, rest,
                         start_day, as_of, model, policy, stats, caps):
    """Greedy plus local search plus exchange, for additive policies.

    The pipeline `build_plan` has always run, now under the given
    policy's per-topic shares. Returns the plan; `stats`, when
    given, is filled with the run's cache counters, evaluation
    counts, the oracle gap, and the exchange rounds applied.
    """
    run = _SearchRun(topics, as_of=as_of, model=model,
                     session_min=session_min, policy=policy)
    _add_best_loop(run, horizon, daily_cap, session_min, rest, start_day,
                   caps=caps)
    _local_search_loop(run, horizon, daily_cap, session_min, rest,
                       start_day, caps=caps)
    oracle, achieved, gap = oracle_gap(
        topics, run.plan, horizon, session_min, rest, start_day,
        as_of=as_of, model=model, policy=policy)
    exchanged = (0, 0)
    if oracle > 0 and gap / oracle > EXCHANGE_GAP_THRESHOLD:
        exchanged = _exchange_search(run)
        for _ in range(MAX_SETTLE_ROUNDS):
            before = {k: list(v) for k, v in run.plan.items()}
            _local_search_loop(run, horizon, daily_cap, session_min,
                               rest, start_day, caps=caps)
            added = run.reaugment(horizon, daily_cap, session_min, rest,
                                  start_day, caps=caps)
            if run.plan == before and added == 0:
                break
    if stats is not None:
        stats.update({
            "cache_hits": run.cache.hits,
            "cache_misses": run.cache.misses,
            "cache_entries": run.cache.entries,
            "evaluations": run.evaluations,
            "oracle": oracle,
            "oracle_gap": gap,
            "exchange_rounds": exchanged[0],
            "exchange_swaps": exchanged[1],
        })
    return run.plan


def _floor_status(topics, plan, as_of, model):
    """(lowest readiness, every exam readable) for a plan.

    Readiness is policy-free, so one scorer-free read serves every
    policy. An unreadable exam counts as zero readiness: it cannot
    be shown to meet a floor.
    """
    readiness = _exam_readiness_values(topics, plan, as_of=as_of,
                                       model=model)
    values = [v if v is not None else 0.0
              for v in readiness.values()]
    lowest = min(values) if values else 0.0
    return lowest, all(v is not None for v in readiness.values())


def _apply_fairness_floor(topics, plan, horizon, daily_cap, session_min,
                          rest, start_day, as_of, model, policy, caps):
    """Boost the weakest exam until the floor is met, or report it.

    With an additive policy and a fairness floor, the plan is
    rebuilt with the weakest exam's priority doubled, round after
    round, until every exam's readiness reaches the floor or the
    round cap is hit. The best plan seen (by lowest readiness) is
    kept, so an unreachable floor still returns the fairest plan
    found instead of the last attempt. Returns (plan, floor_stats).
    """
    floor = policy.fairness_floor
    lowest, readable = _floor_status(topics, plan, as_of, model)
    rounds = 0
    best_plan, best_lowest, best_readable = plan, lowest, readable
    effective = policy
    while (best_lowest < floor - 1e-12
           and rounds < MAX_FLOOR_ROUNDS):
        readiness = _exam_readiness_values(topics, best_plan, as_of=as_of,
                                           model=model)
        weakest = min(
            readiness,
            key=lambda e: (readiness[e]
                           if readiness[e] is not None else 0.0, e))
        effective = effective.with_priority(
            weakest, effective.priority(weakest) * 2.0)
        candidate = _build_plan_additive(
            topics, horizon, daily_cap, session_min, rest, start_day,
            as_of, model, effective, None, caps)
        rounds += 1
        cand_lowest, cand_readable = _floor_status(
            topics, candidate, as_of, model)
        if cand_lowest > best_lowest + 1e-12:
            best_plan, best_lowest, best_readable = (
                candidate, cand_lowest, cand_readable)
        if best_lowest >= floor - 1e-12:
            break
    return best_plan, {
        "fairness_floor": floor,
        "floor_met": bool(best_readable
                          and best_lowest >= floor - 1e-9),
        "floor_rounds": rounds,
        "min_readiness": best_lowest,
    }


def _apply_knowledge_gate(topics, plan, horizon, daily_cap,
                          session_min, rest, start_day, caps,
                          knowledge, knowledge_history, stats):
    """Gate-repair a built plan, recording the report in stats.

    No knowledge graph means no change at all: the legacy plan and
    its stats keep exactly their previous shape.
    """
    if knowledge is None:
        return plan
    gated, report = knowledge.apply_gate_to_plan(
        plan, knowledge_history, horizon=horizon,
        daily_cap=daily_cap, session_min=session_min,
        rest_days=rest, start_day=start_day, caps=caps,
        latest_day_by_topic={t.name: t.latest_exam_day
                             for t in topics})
    if stats is not None:
        stats["knowledge_gate"] = report
    return gated


def build_plan(
    topics: list[PlanTopic],
    horizon: int,
    daily_cap: int,
    session_min: int,
    rest_days: set[int] | None = None,
    start_day: int = 0,
    seed: int = 0,
    as_of: int | None = None,
    model=None,
    stats: dict | None = None,
    caps: dict[int, int] | None = None,
    policy=None,
    knowledge=None,
    knowledge_history=(),
) -> tuple[dict[str, list[int]], float]:
    """Greedy allocation followed by local search.

    Returns (plan, objective value). Deterministic for a given seed;
    the seed is accepted for interface stability and the algorithm uses
    no randomness. After local search, a bounded two-session exchange
    phase runs when the oracle gap justifies it, followed by a settle
    pass of local search plus re-augmentation. `stats`, when given,
    is filled with the run's cache counters, evaluation counts, the
    oracle gap, the exchange rounds applied, and the fairness-floor
    outcome (lowest readiness, whether the floor was met, and how
    many boost rounds ran).

    `caps`, when given, maps day -> daily minutes for that day and
    overrides `daily_cap` on those days (the what-if path). Every
    phase of the search, greedy, local search, exchange, and settle,
    runs under the same caps, so a what-if plan and the standard plan
    are built by the same pipeline.

    The objective is evaluated as of `as_of` (default: `start_day`,
    the day planning starts): only exams still in the future at that
    day participate, so replanning never counts or chases a past
    exam's contribution. `model` selects the memory model; with none
    given each topic's own model applies, else the default.

    `policy` selects the objective (legacy by default, so existing
    callers change nothing). The additive modes run the pipeline
    above under the policy's per-topic shares; with a fairness
    floor the weakest exam's priority is doubled round after round
    until the floor is met or the round cap is hit. The fairness
    modes run a full-recompute greedy plus local search instead
    (their objective scores whole exams), skip the exchange phase,
    and report the floor as met or not without boosting, since
    they already maximize the weakest exam.

    `knowledge`, when given, is a declared prerequisite graph
    (`studyforge.knowledge.KnowledgeGraph`) and turns on the
    conservative planner gate: a session on a topic bound to a
    skill is allowed only when every prerequisite ancestor skill
    already has the stated minimum activity from
    `knowledge_history` or sessions on strictly earlier days.
    Gated sessions defer, gate-satisfied sessions pull forward
    into slots the gate would leave empty, and sessions with no
    feasible day drop, all reported under `stats["knowledge_gate"]`.
    Evidence gates timing only; no cross-skill benefit is modeled.
    With no knowledge graph the plan is exactly the legacy plan.
    """
    _ = seed
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of,
                            caps=caps)
    policy = _coerce_policy(policy)
    _validate_policy_for_topics(policy, topics)
    rest = set(rest_days or ())
    if as_of is None:
        as_of = start_day
    if not policy.is_additive:
        plan = _greedy_full(topics, horizon, daily_cap, session_min,
                            rest, start_day, as_of=as_of, model=model,
                            policy=policy, caps=caps)
        plan = _local_search_full(topics, plan, horizon, daily_cap,
                                  session_min, rest, start_day,
                                  as_of=as_of, model=model, policy=policy,
                                  caps=caps)
        plan = _apply_knowledge_gate(
            topics, plan, horizon, daily_cap, session_min, rest,
            start_day, caps, knowledge, knowledge_history, stats)
        oracle, achieved, gap = oracle_gap(
            topics, plan, horizon, session_min, rest, start_day,
            as_of=as_of, model=model, policy=policy)
        if stats is not None:
            lowest, readable = _floor_status(topics, plan, as_of, model)
            stats.update({
                "cache_hits": None,
                "cache_misses": None,
                "cache_entries": None,
                "evaluations": None,
                "oracle": oracle,
                "oracle_gap": gap,
                "exchange_rounds": 0,
                "exchange_swaps": 0,
                "fairness_floor": policy.fairness_floor,
                "floor_met": (
                    None if policy.fairness_floor is None else bool(
                        readable
                        and lowest >= policy.fairness_floor - 1e-9)),
                "floor_rounds": 0,
                "min_readiness": lowest,
            })
        return plan, objective(topics, plan, as_of=as_of, model=model,
                               policy=policy)
    plan = _build_plan_additive(topics, horizon, daily_cap, session_min,
                                rest, start_day, as_of, model, policy,
                                stats, caps)
    if policy.fairness_floor is not None:
        plan, floor_stats = _apply_fairness_floor(
            topics, plan, horizon, daily_cap, session_min, rest,
            start_day, as_of, model, policy, caps)
        if stats is not None:
            stats.update(floor_stats)
    elif stats is not None:
        lowest, _ = _floor_status(topics, plan, as_of, model)
        stats.update({
            "fairness_floor": None,
            "floor_met": None,
            "floor_rounds": 0,
            "min_readiness": lowest,
        })
    plan = _apply_knowledge_gate(
        topics, plan, horizon, daily_cap, session_min, rest,
        start_day, caps, knowledge, knowledge_history, stats)
    if knowledge is not None and stats is not None \
            and "min_readiness" in stats:
        # Readiness stats describe the plan actually returned.
        lowest, readable = _floor_status(topics, plan, as_of, model)
        stats["min_readiness"] = lowest
        if policy.fairness_floor is not None:
            stats["floor_met"] = bool(
                readable
                and lowest >= policy.fairness_floor - 1e-9)
    return plan, objective(topics, plan, as_of=as_of, model=model,
                           policy=policy)


def evaluate_plan_under_caps(topics, plan, horizon, daily_cap,
                             session_min, rest_days, start_day=0,
                             as_of=None, model=None, caps=None,
                             policy=None):
    """Score one plan under per-day caps, or None when infeasible.

    The one evaluator every what-if comparison shares: a plan is
    feasible when every session names a known topic, lands on or
    after `start_day` and before both the horizon and that topic's
    latest exam day, avoids rest days however large their cap, keeps
    at most `MAX_PER_TOPIC_PER_DAY` sessions of one topic on a day,
    and keeps each day's minutes within `caps[day]` (or `daily_cap`
    where no override is given). A feasible plan scores through
    `objective` itself under the same model and policy, so an
    incumbent and a candidate are always judged on one scale.
    """
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of,
                            caps=caps)
    policy = _coerce_policy(policy)
    _validate_policy_for_topics(policy, topics)
    rest = set(rest_days or ())
    by_name = {tp.name: tp for tp in topics}
    used: dict[int, int] = {}
    for name, days in plan.items():
        tp = by_name.get(name)
        if tp is None:
            return None
        per_day: dict[int, int] = {}
        for day in days:
            day = _require_int(day, f"planned day for topic {name!r}")
            if day < start_day or day >= min(horizon,
                                             tp.latest_exam_day):
                return None
            if day in rest:
                return None
            per_day[day] = per_day.get(day, 0) + 1
            if per_day[day] > MAX_PER_TOPIC_PER_DAY:
                return None
            used[day] = used.get(day, 0) + session_min
    for day, minutes in used.items():
        cap = caps.get(day, daily_cap) if caps else daily_cap
        if minutes > cap:
            return None
    effective_as_of = start_day if as_of is None else as_of
    normalized = {tp.name: sorted(plan.get(tp.name, []))
                  for tp in topics}
    return objective(topics, normalized, as_of=effective_as_of,
                     model=model, policy=policy)


def select_what_if_plan(topics, incumbent, candidate, horizon,
                        daily_cap, session_min, rest_days,
                        start_day=0, as_of=None, model=None,
                        caps=None, policy=None):
    """Keep the incumbent unless the candidate strictly improves it.

    Both plans score through `evaluate_plan_under_caps` under the
    scenario caps. The candidate is accepted only when it is
    feasible and its model objective beats the feasible incumbent
    by more than `MIN_GAIN`; ties and near-ties keep the incumbent,
    deterministically. An incumbent that is infeasible under the
    scenario caps is never retained, and when neither plan is
    feasible the comparison is refused by name instead of reporting
    a score no feasible plan earns. Returns a fresh
    (plan, objective) pair with every topic present and days sorted.
    """
    kw = dict(horizon=horizon, daily_cap=daily_cap,
              session_min=session_min, rest_days=rest_days,
              start_day=start_day, as_of=as_of, model=model,
              caps=caps, policy=policy)
    incumbent_obj = evaluate_plan_under_caps(topics, incumbent, **kw)
    candidate_obj = evaluate_plan_under_caps(topics, candidate, **kw)
    if incumbent_obj is None and candidate_obj is None:
        raise ValueError(
            "neither the incumbent nor the candidate plan is feasible "
            "under the scenario caps; no what-if score can be "
            "reported for an infeasible plan"
        )
    if candidate_obj is not None and (
            incumbent_obj is None
            or candidate_obj > incumbent_obj + MIN_GAIN):
        chosen, chosen_obj = candidate, candidate_obj
    else:
        chosen, chosen_obj = incumbent, incumbent_obj
    plan = {tp.name: sorted(chosen.get(tp.name, [])) for tp in topics}
    return plan, chosen_obj


def build_what_if_plan(topics, horizon, daily_cap, session_min,
                       rest_days, start_day=0, seed=0, as_of=None,
                       model=None, caps=None, policy=None,
                       incumbent=None, knowledge=None,
                       knowledge_history=()):
    """Rebuild under expanded caps with the incumbent guarantee.

    The candidate comes from the same `build_plan` pipeline under
    the per-day `caps`. The incumbent is the baseline feasible plan:
    pass the exact plan a caller reports as its baseline, or leave
    it out and the baseline is built here under the plain daily
    cap. Expanded capacity keeps that baseline feasible, and
    `select_what_if_plan` accepts the candidate only when its model
    objective improves, so a nonnegative capacity change never
    reports a score below the retained baseline. Identical caps
    reproduce the baseline exactly, and extra minutes on a rest day
    change no feasible plan, so the incumbent is retained.
    """
    if incumbent is None:
        incumbent, _ = build_plan(
            topics, horizon, daily_cap, session_min, rest_days,
            start_day=start_day, seed=seed, as_of=as_of, model=model,
            policy=policy, knowledge=knowledge,
            knowledge_history=knowledge_history)
    candidate, _ = build_plan(
        topics, horizon, daily_cap, session_min, rest_days,
        start_day=start_day, seed=seed, as_of=as_of, model=model,
        caps=caps, policy=policy, knowledge=knowledge,
        knowledge_history=knowledge_history)
    return select_what_if_plan(
        topics, incumbent, candidate, horizon, daily_cap,
        session_min, rest_days, start_day=start_day, as_of=as_of,
        model=model, caps=caps, policy=policy)


def knowledge_ablation(topics, horizon, daily_cap, session_min,
                       rest_days, start_day=0, as_of=None, model=None,
                       caps=None, policy=None, knowledge=None,
                       knowledge_history=(), held_out_items=()):
    """Offline ablation: gated planner vs independent-topic model.

    Both sides plan identical topics under identical caps and
    history. The independent-topic side is the same planner with
    no knowledge graph, so topics are scheduled as if unrelated;
    the gated side applies the conservative prerequisite gate.
    Held-out items are evaluated only: for each, the first planned
    session on the item's bound topic (or, unbound, on a topic
    bound to one of its tagged skills) is checked against the
    item gate on history plus strictly earlier planned days. The
    result is labelled fixture/offline, reports each side's
    objective exactly as measured, and models no cross-skill
    benefit. A DAS3H-style baseline needs item-level logs and
    sufficient data; without them none is invented, and the
    result says so.
    """
    if knowledge is None:
        raise ValueError(
            "knowledge_ablation needs a declared knowledge graph; "
            "without one there is no gate to ablate")
    known_items = {item.id for item in knowledge.items}
    held_out = list(held_out_items or ())
    unknown = [i for i in held_out if i not in known_items]
    if unknown:
        raise ValueError(
            f"held-out items {unknown} are not declared in the "
            "knowledge block; name declared items to hold out")
    if as_of is None:
        as_of = start_day
    history = [h for h in (knowledge_history or ())
               if isinstance(h, dict)]

    def side(plan, value):
        held = {}
        violations = 0
        for item_id in held_out:
            item = next(i for i in knowledge.items
                        if i.id == item_id)
            bound_topics = {item.topic} if item.topic else {
                s.topic for s in knowledge.skills
                if s.id in item.skills and s.topic}
            days = sorted(
                d for topic in bound_topics
                for d in plan.get(topic, []))
            if not days:
                held[item_id] = {
                    "first_session_day": None,
                    "gate_satisfied": None, "missing": []}
                continue
            first = days[0]
            earlier = history + [
                {"topic": topic, "knowledge_item": None}
                for topic, plan_days in plan.items()
                for d in plan_days if d < first]
            gate = knowledge.gate(item_id, earlier)
            if not gate["allowed"]:
                violations += 1
            held[item_id] = {
                "first_session_day": first,
                "gate_satisfied": gate["allowed"],
                "missing": gate["missing"]}
        return {
            "plan": {t.name: sorted(plan.get(t.name, []))
                     for t in topics},
            "objective": value,
            "sessions": sum(len(v) for v in plan.values()),
            "gate_violations": len(knowledge.plan_gate_violations(
                plan, history)),
            "held_out": held,
            "held_out_violations": violations,
        }

    independent_plan, independent_value = build_plan(
        topics, horizon, daily_cap, session_min, rest_days,
        start_day=start_day, as_of=as_of, model=model, caps=caps,
        policy=policy)
    stats = {}
    gated_plan, gated_value = build_plan(
        topics, horizon, daily_cap, session_min, rest_days,
        start_day=start_day, as_of=as_of, model=model, caps=caps,
        policy=policy, knowledge=knowledge,
        knowledge_history=history, stats=stats)
    return {
        "label": "fixture_offline",
        "held_out_items": held_out,
        "independent_topic": side(independent_plan,
                                  independent_value),
        "gated": side(gated_plan, gated_value),
        "gate_report": stats.get("knowledge_gate"),
        "cross_skill_benefit": None,
        "das3h_baseline": None,
        "das3h_note": (
            "no DAS3H-style baseline: it needs item-level logs "
            "and sufficient data, which do not exist here, so "
            "none is invented"),
    }


def compare_policies(topics, horizon, daily_cap, session_min,
                     rest_days, start_day=0, as_of=None, model=None,
                     caps=None, policies=None, seed: int = 0) -> dict:
    """Build the plan under each objective policy, same instance.

    Every policy plans the same topics under the same caps and
    start day, so the tradeoff is measured, not assumed. Each
    entry reports the plan, the objective under its own policy,
    per-exam readiness (the one scale every policy shares),
    sessions per exam (a topic shared by several exams counts
    toward each of them), and the plan's objective under every
    policy in the comparison, so a plan can be judged by a
    rival policy's lights too. With no `policies` given, all four
    modes run with default priorities. Returns a plain dict with
    `policies` (keyed by mode), `exams` (by day, then name), and
    the effective `as_of` day. The `seed` is accepted for
    interface stability; the search uses no randomness.
    """
    _ = seed
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps)
    if policies is None:
        policies = [ObjectivePolicy.legacy(),
                    ObjectivePolicy.normalized(),
                    ObjectivePolicy(mode="min_readiness"),
                    ObjectivePolicy(mode="lexicographic")]
    policies = [_coerce_policy(p) for p in policies]
    for pol in policies:
        _validate_policy_for_topics(pol, topics)
    effective_as_of = start_day if as_of is None else as_of
    rest = set(rest_days or ())
    entries: dict[str, dict] = {}
    for pol in policies:
        plan, value = build_plan(
            topics, horizon, daily_cap, session_min, rest,
            start_day=start_day, as_of=effective_as_of, model=model,
            caps=caps, policy=pol)
        plan = {tp.name: sorted(plan.get(tp.name, [])) for tp in topics}
        readiness = exam_readiness(topics, plan,
                                   as_of=effective_as_of, model=model)
        sessions_per_exam: dict[str, int] = {}
        for tp in topics:
            for exam, _, _ in tp.bindings:
                sessions_per_exam[exam] = (
                    sessions_per_exam.get(exam, 0) + len(plan[tp.name]))
        entries[pol.mode] = {
            "policy": pol.to_dict(),
            "mode": pol.mode,
            "plan": plan,
            "objective": value,
            "readiness": readiness,
            "sessions_per_exam": sessions_per_exam,
            "objectives": {
                other.mode: objective(
                    topics, plan, as_of=effective_as_of, model=model,
                    policy=other)
                for other in policies
            },
        }
    by_day: dict[str, int] = {}
    for tp in topics:
        for exam, _, day in tp.bindings:
            by_day[exam] = min(day, by_day.get(exam, day))
    exams = sorted(by_day, key=lambda e: (by_day[e], e))
    return {"policies": entries, "exams": exams,
            "as_of": effective_as_of}


@dataclass(frozen=True)
class UncertaintyResult:
    """Offline score of one plan under uncertain review success.

    Every number is a model estimate: `estimate_kind` says so and
    `offline` marks the experiment as offline, so a report built
    from this result cannot present the figures as measured
    improvements. `method` is "enumeration" (fixed scenario
    enumeration, exact under the stated outcome model) or
    "simulation" (explicitly seeded, with `seed` recorded).
    `expected_utility` is the scenario-weighted objective under
    the chosen policy, `utility_quantile` its lower quantile at
    `quantile`, and `utility_expected_shortfall` the mean utility
    in the worst `quantile` share of scenario mass (the tail
    risk). Readiness is per exam, expected and at the same lower
    quantile, on the one scale every policy shares; None marks an
    exam whose recall cannot be reconstructed.
    """

    method: str
    scenarios: int
    seed: int | None
    success_probability: float
    missed_probability: float
    quantile: float
    expected_utility: float
    utility_quantile: float
    utility_expected_shortfall: float
    min_utility: float
    expected_readiness: dict
    readiness_quantile: dict
    estimate_kind: str = "model_estimate"
    offline: bool = True

    def to_dict(self) -> dict:
        """A plain dict copy, labels included."""
        return {
            "method": self.method,
            "scenarios": self.scenarios,
            "seed": self.seed,
            "success_probability": self.success_probability,
            "missed_probability": self.missed_probability,
            "quantile": self.quantile,
            "expected_utility": self.expected_utility,
            "utility_quantile": self.utility_quantile,
            "utility_expected_shortfall":
                self.utility_expected_shortfall,
            "min_utility": self.min_utility,
            "expected_readiness": dict(self.expected_readiness),
            "readiness_quantile": dict(self.readiness_quantile),
            "estimate_kind": self.estimate_kind,
            "offline": self.offline,
        }


@dataclass(frozen=True)
class UncertainPlanResult:
    """One deterministic deployed plan chosen under uncertainty.

    `plan` is a plain topic-to-days dict with no randomness left
    in it: the scenarios only scored the candidates offline.
    `candidates` holds each candidate policy's UncertaintyResult
    under the same scenarios, `candidate_plans` the plans
    themselves, and `criterion_score` the winning value of
    (1 - risk_weight) * expected utility + risk_weight * expected
    shortfall.
    """

    plan: dict
    chosen_policy: str
    criterion_score: float
    risk_weight: float
    candidates: dict
    candidate_plans: dict

    def to_dict(self) -> dict:
        """A plain dict copy, candidate labels included."""
        return {
            "plan": {k: list(v) for k, v in self.plan.items()},
            "chosen_policy": self.chosen_policy,
            "criterion_score": self.criterion_score,
            "risk_weight": self.risk_weight,
            "candidates": {label: result.to_dict()
                           for label, result in self.candidates.items()},
            "candidate_plans": {
                label: {k: list(v) for k, v in plan.items()}
                for label, plan in self.candidate_plans.items()},
            "estimate_kind": "model_estimate",
            "offline": True,
        }


def _validate_uncertainty_args(success_probability, missed_probability,
                               quantile, method, seed, n_simulations,
                               max_scenarios):
    success = _require_finite(success_probability, "success_probability")
    if not 0.0 <= success <= 1.0:
        raise ValueError(
            f"success_probability must be between 0 and 1, got {success}")
    q = _require_finite(missed_probability, "missed_probability")
    if not 0.0 <= q <= 1.0:
        raise ValueError(
            f"missed_probability must be between 0 and 1, got {q}")
    alpha = _require_finite(quantile, "quantile")
    if not 0.0 < alpha < 1.0:
        raise ValueError(
            f"quantile must be between 0 and 1, got {alpha}; use a "
            "lower-tail share such as 0.1")
    if method not in ("auto", "enumeration", "simulation"):
        raise ValueError(
            f"unknown uncertainty method {method!r}; choose 'auto', "
            "'enumeration', or 'simulation'")
    if seed is not None:
        seed = _require_int(seed, "seed")
    if n_simulations is not None:
        n_simulations = _require_positive_int(
            n_simulations, "n_simulations")
    max_scenarios = _require_positive_int(max_scenarios, "max_scenarios")
    return success, q, alpha, seed, n_simulations, max_scenarios


def _clean_uncertainty_plan(topics, plan, label):
    """A validated topic-to-sorted-days copy of one candidate plan."""
    if not isinstance(plan, dict):
        raise ValueError(
            f"candidate plan {label!r} must be a dict of topic to "
            f"session days, got {type(plan).__name__}")
    known = {tp.name for tp in topics}
    cleaned = {tp.name: [] for tp in topics}
    for name, days in plan.items():
        if name not in known:
            raise ValueError(
                f"candidate plan {label!r} names unknown topic "
                f"{name!r}; the plan binds these topics: "
                f"{sorted(known)}")
        for d in days:
            dv = _require_int(d, f"planned day for topic {name!r}")
            if dv < 0:
                raise ValueError(
                    f"planned day for topic {name!r} must be 0 or "
                    f"later, got {dv}")
            cleaned[name].append(dv)
    for days in cleaned.values():
        days.sort()
    return cleaned


def _uncertainty_slots(topics, plans, as_of):
    """Session slots that can change a counted exam's recall.

    A slot is (topic, day, occurrence) so two sessions of one topic
    on one day stay distinct. Sessions on or after every counted
    exam day for their topic cannot change any scored recall and
    are left out of the scenario space.
    """
    counted_until = {}
    for tp in topics:
        days = [exam_day for _, _, exam_day in tp.bindings
                if as_of is None or exam_day > as_of]
        counted_until[tp.name] = max(days) if days else None
    slots = set()
    for plan in plans.values():
        for name, days in plan.items():
            limit = counted_until[name]
            if limit is None:
                continue
            seen: dict[int, int] = {}
            for d in days:
                occurrence = seen.get(d, 0)
                seen[d] = occurrence + 1
                if d < limit:
                    slots.add((name, d, occurrence))
    return sorted(slots)


def _scenario_recalls(topics, plan, assignment, uniforms,
                      success_probability, missed_probability,
                      as_of, model):
    """(weight, recalls per topic) for one outcome scenario.

    Exactly one of `assignment` (enumerated outcome per slot) and
    `uniforms` (one shared uniform per slot, thresholded by each
    plan's own success probability) drives the scenario, so every
    candidate plan faces the same simulated outcomes. The weight
    is the scenario probability under this plan for enumeration
    and 1 for simulation. A completed session is effective with
    the stated success probability, updating memory exactly as
    the deterministic simulation plans, and ineffective otherwise,
    updating nothing. The missed probability applies before
    either. Predicted recall is deliberately not the success
    probability: it measures remembering before restudy, and using
    it here would penalize the spaced sessions where the planned
    update is largest.
    """
    q = missed_probability
    success = success_probability
    weight = 1.0
    recalls_by_topic: dict[str, list] = {}
    for tp in topics:
        tp_model = _resolve_model(model, tp)
        difficulty = tp.difficulty or 3
        state = tp_model.from_stability(tp.S, tp.last_review, difficulty)
        seen: dict[int, int] = {}
        snapshots = []
        resolved: dict[tuple, str] = {}
        for d in plan[tp.name]:
            occurrence = seen.get(d, 0)
            seen[d] = occurrence + 1
            slot = (tp.name, d, occurrence)
            if state.last_review is not None and d <= state.last_review:
                # Same-day repeat after a review that landed: a
                # no-op, exactly as in simulate. Its enumerated
                # branches carry equal weight and the scenario
                # weights are normalized at the end.
                resolved[slot] = "missed"
                snapshots.append((d, state))
                continue
            if assignment is not None:
                kind = assignment.get(slot)
                if kind is None:
                    snapshots.append((d, state))
                    continue
                if kind == "missed":
                    weight *= q
                    resolved[slot] = "missed"
                    snapshots.append((d, state))
                    continue
                if kind == "ineffective":
                    weight *= (1.0 - q) * (1.0 - success)
                    resolved[slot] = "ineffective"
                    snapshots.append((d, state))
                    continue
                weight *= (1.0 - q) * success
            else:
                u = uniforms.get(slot)
                if u is None:
                    snapshots.append((d, state))
                    continue
                if u < q:
                    resolved[slot] = "missed"
                    snapshots.append((d, state))
                    continue
                if u >= q + (1.0 - q) * success:
                    resolved[slot] = "ineffective"
                    snapshots.append((d, state))
                    continue
                kind = "effective"
            resolved[slot] = kind
            state = tp_model.transition(state, d, outcome=None)
            snapshots.append((d, state))
        recalls: list[float | None] = []
        for _, _, exam_day in tp.bindings:
            base = _asof_base(tp, exam_day, tp_model)
            if base is None:
                recalls.append(None)
                continue
            if base == (tp.S, tp.last_review):
                state_e = tp_model.from_stability(
                    tp.S, tp.last_review, difficulty)
                for d, snap in snapshots:
                    if d >= exam_day:
                        break
                    state_e = snap
            else:
                # The logged state already includes reviews after
                # this exam: replay the same resolved outcomes
                # from the as-of base, as simulate does.
                state_e = tp_model.from_stability(
                    base[0], base[1], difficulty)
                seen_e: dict[int, int] = {}
                for d in plan[tp.name]:
                    if d >= exam_day:
                        break
                    occurrence = seen_e.get(d, 0)
                    seen_e[d] = occurrence + 1
                    kind = resolved.get((tp.name, d, occurrence),
                                        "missed")
                    if kind != "effective":
                        continue
                    if (state_e.last_review is not None
                            and d <= state_e.last_review):
                        continue
                    state_e = tp_model.transition(
                        state_e, d, outcome=None)
            if state_e.last_review is None:
                recalls.append(0.0)
            else:
                recalls.append(tp_model.predict(
                    state_e, exam_day - state_e.last_review))
        recalls_by_topic[tp.name] = recalls
    return weight, recalls_by_topic


def _utility_and_readiness(topics, recalls_by_topic, as_of, policy):
    """Policy utility and per-exam readiness from scenario recalls.

    The same arithmetic as `objective` and `exam_readiness`, fed
    with one scenario's recalls instead of the deterministic
    simulation.
    """
    num: dict[str, float] = {}
    den: dict[str, float] = {}
    seen: set[str] = set()
    legacy = 0.0
    for tp in topics:
        for (exam, w, exam_day), R in zip(
                tp.bindings, recalls_by_topic[tp.name]):
            if as_of is not None and exam_day <= as_of:
                continue
            seen.add(exam)
            if R is None:
                continue
            legacy += w * R
            num[exam] = num.get(exam, 0.0) + w * R
            den[exam] = den.get(exam, 0.0) + w
    readiness = {exam: (num[exam] / den[exam] if den.get(exam)
                        else None)
                 for exam in sorted(seen)}
    if policy.mode == "legacy":
        utility = legacy
    elif policy.mode == "normalized":
        utility = sum(policy.priority(exam) * value
                      for exam, value in readiness.items()
                      if value is not None)
    else:
        utility = _policy_score_from_readiness(policy, readiness)
    return utility, readiness


def _weighted_tail(values, weights, alpha):
    """(mean, lower alpha quantile, expected shortfall, minimum).

    The quantile is the smallest value whose cumulative scenario
    mass reaches alpha. Expected shortfall is the mean of the
    worst alpha share of mass, splitting the atom at the boundary
    so the tail mass is exactly alpha.
    """
    total = sum(weights)
    pairs = sorted(zip(values, weights))
    mean = sum(v * w for v, w in pairs) / total
    cumulative = 0.0
    quantile = pairs[-1][0]
    for value, w in pairs:
        cumulative += w / total
        if cumulative >= alpha:
            quantile = value
            break
    tail_mass = alpha
    tail_sum = 0.0
    for value, w in pairs:
        share = min(w / total, tail_mass)
        tail_sum += share * value
        tail_mass -= share
        if tail_mass <= 0.0:
            break
    return mean, quantile, tail_sum / alpha, pairs[0][0]


def evaluate_plans_uncertainty(topics, plans, success_probability=1.0,
                               missed_probability=0.0,
                               quantile=0.1, as_of=None, model=None,
                               policy=None, method="auto", seed=None,
                               n_simulations=None,
                               max_scenarios=MAX_UNCERTAINTY_SCENARIOS
                               ) -> dict[str, UncertaintyResult]:
    """Score candidate plans under the same uncertain outcomes.

    `plans` maps a label to a topic-to-days plan. Every plan faces
    the same scenarios: fixed enumeration over outcome assignments
    for the union of session slots, or seeded simulation drawing
    one uniform per slot that each plan thresholds by its own
    success probabilities (common random numbers), so expected and
    lower-quantile readiness compare under the same simulated
    outcomes. Enumeration is refused past `max_scenarios`
    scenarios; simulation requires an explicit `seed`. With
    method "auto" enumeration runs when it fits the bound and
    seeded simulation otherwise. All results are offline model
    estimates; no real improvement is claimed.
    """
    if not isinstance(topics, (list, tuple)) or not topics:
        raise ValueError(
            "score uncertainty for at least one topic: the topic "
            "list is empty")
    if not isinstance(plans, dict) or not plans:
        raise ValueError(
            "give at least one candidate plan to score, as a dict "
            "of label to plan")
    if as_of is not None:
        as_of = _require_int(as_of, "as_of")
        if as_of < 0:
            raise ValueError(f"as_of must be 0 or later, got {as_of}")
    success, q, alpha, seed, n_simulations, max_scenarios = (
        _validate_uncertainty_args(success_probability,
                                   missed_probability, quantile,
                                   method, seed, n_simulations,
                                   max_scenarios))
    if isinstance(model, str):
        model = get_model(model)
    policy = _coerce_policy(policy)
    _validate_policy_for_topics(policy, topics)
    cleaned = {}
    for label, plan in plans.items():
        if not isinstance(label, str) or not label.strip():
            raise ValueError(
                f"a candidate plan label must be non-empty text, "
                f"got {label!r}")
        cleaned[label] = _clean_uncertainty_plan(topics, plan, label)
    slots = _uncertainty_slots(topics, cleaned, as_of)
    kinds = tuple(
        kind for kind, possible in (
            ("effective", q < 1.0 and success > 0.0),
            ("ineffective", q < 1.0 and success < 1.0),
            ("missed", q > 0.0),
        ) if possible)
    scenario_count = len(kinds) ** len(slots)
    if method == "enumeration" or (
            method == "auto" and scenario_count <= max_scenarios):
        if scenario_count > max_scenarios:
            raise ValueError(
                f"scenario enumeration needs {scenario_count} "
                f"scenarios for {len(slots)} session slots, past "
                f"the bound of {max_scenarios}; use method "
                "'simulation' with an explicit seed for this plan")
        scenarios = [
            (dict(zip(slots, assignment)), None)
            for assignment in itertools.product(kinds, repeat=len(slots))
        ]
        used_method = "enumeration"
        used_seed = None
    else:
        if seed is None:
            raise ValueError(
                f"scenario enumeration needs {scenario_count} "
                f"scenarios, past the bound of {max_scenarios}, so "
                "this plan needs simulation with an explicit seed; "
                "pass seed=... so the offline experiment is "
                "reproducible")
        count = n_simulations or DEFAULT_UNCERTAINTY_SIMULATIONS
        rng = random.Random(seed)
        scenarios = [
            (None, {slot: rng.random() for slot in slots})
            for _ in range(count)
        ]
        used_method = "simulation"
        used_seed = seed
    results: dict[str, UncertaintyResult] = {}
    for label, plan in cleaned.items():
        utilities: list[float] = []
        weights: list[float] = []
        readiness_values: dict[str, list] = {}
        readiness_weights: dict[str, list] = {}
        for assignment, uniforms in scenarios:
            weight, recalls = _scenario_recalls(
                topics, plan, assignment, uniforms, success, q,
                as_of, model)
            utility, readiness = _utility_and_readiness(
                topics, recalls, as_of, policy)
            utilities.append(utility)
            weights.append(weight)
            for exam, value in readiness.items():
                readiness_values.setdefault(exam, [])
                readiness_weights.setdefault(exam, [])
                if value is not None:
                    readiness_values[exam].append(value)
                    readiness_weights[exam].append(weight)
        mean, uq, shortfall, minimum = _weighted_tail(
            utilities, weights, alpha)
        expected_readiness: dict[str, float | None] = {}
        readiness_quantile: dict[str, float | None] = {}
        for exam in sorted(readiness_values):
            values = readiness_values[exam]
            if not values or sum(readiness_weights[exam]) <= 0.0:
                expected_readiness[exam] = None
                readiness_quantile[exam] = None
                continue
            r_mean, r_q, _, _ = _weighted_tail(
                values, readiness_weights[exam], alpha)
            expected_readiness[exam] = r_mean
            readiness_quantile[exam] = r_q
        results[label] = UncertaintyResult(
            method=used_method, scenarios=len(scenarios),
            seed=used_seed, success_probability=success,
            missed_probability=q, quantile=alpha,
            expected_utility=mean, utility_quantile=uq,
            utility_expected_shortfall=shortfall,
            min_utility=minimum,
            expected_readiness=expected_readiness,
            readiness_quantile=readiness_quantile)
    return results


def evaluate_plan_uncertainty(topics, plan, **kwargs
                              ) -> UncertaintyResult:
    """Score one plan under uncertain review success, offline.

    Keyword arguments match `evaluate_plans_uncertainty`.
    """
    return evaluate_plans_uncertainty(
        topics, {"plan": plan}, **kwargs)["plan"]


def plan_after_missed_days(plan, missed_days) -> dict[str, list[int]]:
    """The remaining plan after whole days are missed.

    Sessions on missed days drop out and every other session keeps
    its day. Removal only relaxes the daily cap, rest days, exam
    deadlines, and the per-topic-per-day cap, so a feasible plan
    stays feasible. The input plan is not modified.
    """
    missed = set()
    for d in missed_days:
        dv = _require_int(d, "missed day")
        if dv < 0:
            raise ValueError(f"missed day must be 0 or later, got {dv}")
        missed.add(dv)
    remaining: dict[str, list[int]] = {}
    for name, days in plan.items():
        kept = []
        for d in days:
            dv = _require_int(d, f"planned day for topic {name!r}")
            if dv < 0:
                raise ValueError(
                    f"planned day for topic {name!r} must be 0 or "
                    f"later, got {dv}")
            if dv not in missed:
                kept.append(dv)
        remaining[name] = sorted(kept)
    return remaining


def build_plan_uncertain(topics, horizon, daily_cap, session_min,
                         rest_days=None, start_day=0, as_of=None,
                         model=None, caps=None, policies=None,
                         success_probability=1.0,
                         missed_probability=0.0, quantile=0.1,
                         risk_weight=0.5, method="auto", seed=None,
                         n_simulations=None,
                         max_scenarios=MAX_UNCERTAINTY_SCENARIOS
                         ) -> UncertainPlanResult:
    """Build candidate plans and deploy one, chosen under uncertainty.

    One candidate is built per objective policy (all four modes by
    default) with the ordinary deterministic planner. Candidates
    are scored offline under the same outcome scenarios on the one
    common utility scale (the legacy weighted sum, with per-exam
    readiness reported alongside), and the
    deployed plan maximizes (1 - risk_weight) * expected utility
    plus risk_weight * expected shortfall, with deterministic
    tie-breaking toward the stronger tail, the higher expected
    utility, fewer sessions, then the lexicographically smallest
    plan. The returned plan itself carries no randomness. Nothing
    activates by default: `build_plan` is unchanged, and the
    scores are model estimates, not measured improvements.
    """
    risk = _require_finite(risk_weight, "risk_weight")
    if not 0.0 <= risk <= 1.0:
        raise ValueError(
            f"risk_weight must be between 0 and 1, got {risk}")
    if policies is None:
        policies = [ObjectivePolicy.legacy(),
                    ObjectivePolicy.normalized(),
                    ObjectivePolicy(mode="min_readiness"),
                    ObjectivePolicy(mode="lexicographic")]
    policies = [_coerce_policy(p) for p in policies]
    if not policies:
        raise ValueError("give at least one objective policy")
    rest = set(rest_days or ())
    candidate_plans: dict[str, dict] = {}
    for pol in policies:
        plan, _ = build_plan(
            topics, horizon, daily_cap, session_min, rest,
            start_day=start_day, as_of=as_of, model=model, caps=caps,
            policy=pol)
        candidate_plans[pol.mode] = {
            tp.name: sorted(plan.get(tp.name, [])) for tp in topics}
    candidates = evaluate_plans_uncertainty(
        topics, candidate_plans,
        success_probability=success_probability,
        missed_probability=missed_probability, quantile=quantile,
        as_of=start_day if as_of is None else as_of, model=model,
        method=method, seed=seed, n_simulations=n_simulations,
        max_scenarios=max_scenarios)
    def rank(label):
        result = candidates[label]
        plan = candidate_plans[label]
        score = ((1.0 - risk) * result.expected_utility
                 + risk * result.utility_expected_shortfall)
        plan_key = tuple((name, tuple(plan[name]))
                          for name in sorted(plan))
        return (-score, -result.utility_expected_shortfall,
                -result.expected_utility,
                sum(len(days) for days in plan.values()),
                plan_key, label)
    chosen = min(candidate_plans, key=rank)
    result = candidates[chosen]
    score = ((1.0 - risk) * result.expected_utility
             + risk * result.utility_expected_shortfall)
    return UncertainPlanResult(
        plan={k: list(v) for k, v in candidate_plans[chosen].items()},
        chosen_policy=chosen, criterion_score=score,
        risk_weight=risk, candidates=candidates,
        candidate_plans=candidate_plans)


# ------------------------------------------------------------------
# Heterogeneous task durations (A09).
#
# The legacy scheduler treats every study action as one fixed chunk
# of session_minutes, so every marginal score is evaluated at the
# same cost whatever the task. This section is the opt-in
# alternative: activity templates give each kind of task its own
# duration, setup minutes, minimum and maximum dose, and predicted
# effectiveness, and an availability calendar gives each day its own
# minute cap. A candidate task carries a predicted gain and an
# explicit cost (duration plus setup, plus a context-switch charge
# when a day gains another topic), so an inexpensive task and an
# expensive task have visibly distinct opportunity costs, in total
# minutes and in gain per minute.
#
# Selection runs three ways on the same candidates so the tradeoff
# is measured, not assumed: density greedy (marginal gain per
# minute), absolute greedy (direct marginal gain), and an exact
# oracle that enumerates simple knapsack instances within a stated
# bound. Density greedy is not always best with indivisible tasks:
# the densest task can block two slightly less dense tasks whose
# combined gain is far larger, and the exact oracle shows by how
# much. Predicted gains are model estimates (a standalone marginal
# objective gain scaled by template effectiveness); every result
# also reports the true objective of the selected plan, recomputed
# through `objective`, so the estimate never stands in for the
# score. Nothing here activates by default: with no templates,
# `build_plan_heterogeneous` is the legacy fixed-chunk planner and
# reproduces its plan and objective exactly.
# ------------------------------------------------------------------

HETEROGENEOUS_STRATEGIES = ("density", "absolute", "exact")
# The exact heterogeneous oracle enumerates task subsets, so it is
# bounded like the other exact searches: past this many candidate
# tasks it refuses by name instead of approximating.
MAX_EXACT_TASKS = 20


@dataclass(frozen=True)
class ActivityTemplate:
    """One kind of study task with its own duration and dose bounds.

    `minutes` is the task duration, `setup_minutes` the fixed cost
    of starting it (materials, context loading), charged against
    the day cap on top of the duration. `min_minutes` and
    `max_minutes` bound the defensible dose: a template whose
    duration falls outside them is refused. `effectiveness` scales
    the predicted gain of one session of this kind relative to a
    standard session (a quick drill predicts less than a deep
    problem set); it is a stated modeling assumption, not a
    measured effect.
    """

    name: str
    minutes: int
    setup_minutes: int = 0
    min_minutes: int | None = None
    max_minutes: int | None = None
    effectiveness: float = 1.0

    def __post_init__(self):
        if not isinstance(self.name, str) or not self.name.strip():
            raise ValueError(
                "each activity template needs a non-empty name")
        _require_positive_int(
            self.minutes, f"minutes for template {self.name!r}")
        setup = _require_int(
            self.setup_minutes,
            f"setup_minutes for template {self.name!r}")
        if setup < 0:
            raise ValueError(
                f"setup_minutes for template {self.name!r} must be "
                f"0 or later, got {setup}")
        lo = self.minutes if self.min_minutes is None else _require_int(
            self.min_minutes, f"min_minutes for template {self.name!r}")
        hi = self.minutes if self.max_minutes is None else _require_int(
            self.max_minutes, f"max_minutes for template {self.name!r}")
        if lo <= 0 or hi < lo:
            raise ValueError(
                f"template {self.name!r} needs 0 < min_minutes <= "
                f"max_minutes, got min {lo} and max {hi}")
        if not lo <= self.minutes <= hi:
            raise ValueError(
                f"template {self.name!r} runs {self.minutes} minutes, "
                f"outside its dose bounds [{lo}, {hi}]; set minutes "
                "inside the bounds or widen them")
        eff = _require_finite(
            self.effectiveness,
            f"effectiveness for template {self.name!r}")
        if eff <= 0:
            raise ValueError(
                f"effectiveness for template {self.name!r} must be "
                f"greater than 0, got {eff}")
        object.__setattr__(self, "min_minutes", lo)
        object.__setattr__(self, "max_minutes", hi)
        object.__setattr__(self, "effectiveness", eff)

    @property
    def base_cost(self) -> int:
        """Minutes charged against a day before any switch cost."""
        return self.minutes + self.setup_minutes

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "minutes": self.minutes,
            "setup_minutes": self.setup_minutes,
            "min_minutes": self.min_minutes,
            "max_minutes": self.max_minutes,
            "effectiveness": self.effectiveness,
        }

    @classmethod
    def from_dict(cls, data) -> "ActivityTemplate":
        if isinstance(data, cls):
            return data
        if not isinstance(data, dict):
            raise ValueError(
                f"each activity template must be a mapping, got "
                f"{data!r}")
        return cls(
            name=data.get("name"),
            minutes=data.get("minutes"),
            setup_minutes=data.get("setup_minutes", 0),
            min_minutes=data.get("min_minutes"),
            max_minutes=data.get("max_minutes"),
            effectiveness=data.get("effectiveness", 1.0),
        )


class AvailabilityCalendar:
    """Per-day study availability: a default cap, overrides, rest.

    `cap(day)` is 0 on a rest day however large its override, the
    per-day override when one is declared, and the default cap
    otherwise. Caps must be positive; a day with no time is a rest
    day, stated explicitly.
    """

    def __init__(self, default_cap, caps=None, rest_days=()):
        self.default_cap = _require_positive_int(
            default_cap, "availability default_cap")
        self.caps: dict[int, int] = {}
        for day, cap in (caps or {}).items():
            if isinstance(day, str) and day.lstrip("-").isdigit():
                day = int(day)
            dv = _require_int(day, "availability cap day")
            if dv < 0:
                raise ValueError(
                    f"availability cap day must be 0 or later, got {dv}")
            self.caps[dv] = _require_positive_int(
                cap, f"availability cap for day {dv}")
        self.rest_days: set[int] = set()
        for d in rest_days or ():
            dv = _require_int(d, "availability rest day")
            if dv < 0:
                raise ValueError(
                    f"availability rest day must be 0 or later, got {dv}")
            self.rest_days.add(dv)

    def cap(self, day: int) -> int:
        if day in self.rest_days:
            return 0
        return self.caps.get(day, self.default_cap)

    def to_dict(self) -> dict:
        return {
            "default_cap": self.default_cap,
            "caps": {d: self.caps[d] for d in sorted(self.caps)},
            "rest_days": sorted(self.rest_days),
        }

    @classmethod
    def from_dict(cls, data) -> "AvailabilityCalendar":
        if isinstance(data, cls):
            return data
        if not isinstance(data, dict):
            raise ValueError(
                f"availability must be a mapping, got {data!r}")
        return cls(
            default_cap=data.get("default_cap"),
            caps=data.get("caps") or {},
            rest_days=data.get("rest_days") or (),
        )

    def __eq__(self, other):
        return (
            isinstance(other, AvailabilityCalendar)
            and self.default_cap == other.default_cap
            and self.caps == other.caps
            and self.rest_days == other.rest_days
        )

    def __repr__(self):
        return (f"AvailabilityCalendar(default_cap={self.default_cap}, "
                f"caps={self.caps}, rest_days={sorted(self.rest_days)})")


@dataclass(frozen=True)
class HeterogeneousTask:
    """One candidate task: a topic, a day, a template, a prediction.

    `predicted_gain` is a model estimate in objective units. The
    cost charged against the day is `minutes + setup_minutes`, plus
    a context-switch charge when the day gains another topic (see
    `solve_heterogeneous_tasks`).
    """

    task_id: str
    topic: str
    day: int
    template: str
    minutes: int
    setup_minutes: int
    predicted_gain: float

    def __post_init__(self):
        if not isinstance(self.task_id, str) or not self.task_id:
            raise ValueError("each heterogeneous task needs a task_id")
        if not isinstance(self.topic, str) or not self.topic:
            raise ValueError(
                f"task {self.task_id!r} needs a non-empty topic")
        day = _require_int(self.day, f"day for task {self.task_id!r}")
        if day < 0:
            raise ValueError(
                f"day for task {self.task_id!r} must be 0 or later, "
                f"got {day}")
        _require_positive_int(
            self.minutes, f"minutes for task {self.task_id!r}")
        setup = _require_int(
            self.setup_minutes, f"setup for task {self.task_id!r}")
        if setup < 0:
            raise ValueError(
                f"setup for task {self.task_id!r} must be 0 or "
                f"later, got {setup}")
        gain = _require_finite(
            self.predicted_gain, f"gain for task {self.task_id!r}")
        object.__setattr__(self, "predicted_gain", gain)

    @property
    def base_cost(self) -> int:
        return self.minutes + self.setup_minutes

    @property
    def gain_per_minute(self) -> float:
        return self.predicted_gain / self.base_cost


@dataclass
class HeterogeneousResult:
    """A selected set of heterogeneous tasks and what it predicts.

    `predicted_gain` sums the tasks' model estimates;
    `objective_value` is the true objective of `plan`, recomputed
    through `objective` when the result came from topics (None for
    a bare task selection). `cost_by_day` is the minutes charged
    each day, setup and context switches included.
    """

    strategy: str
    mode: str
    tasks: tuple
    predicted_gain: float
    total_cost: int
    cost_by_day: dict
    plan: dict
    switch_minutes: int = 0
    objective_value: float | None = None

    def to_dict(self) -> dict:
        sessions = []
        seen_topics: dict[int, set] = {}
        for t in self.tasks:
            seen = seen_topics.setdefault(t.day, set())
            switch = (self.switch_minutes
                      if seen and t.topic not in seen else 0)
            seen.add(t.topic)
            cost = t.base_cost + switch
            sessions.append({
                "task_id": t.task_id,
                "topic": t.topic,
                "day": t.day,
                "template": t.template,
                "minutes": t.minutes,
                "setup_minutes": t.setup_minutes,
                "switch_minutes": switch,
                "cost_minutes": cost,
                "predicted_gain": t.predicted_gain,
                "gain_per_minute": t.predicted_gain / cost,
            })
        return {
            "strategy": self.strategy,
            "mode": self.mode,
            "predicted_gain": self.predicted_gain,
            "objective": self.objective_value,
            "total_cost_minutes": self.total_cost,
            "cost_by_day": {d: self.cost_by_day[d]
                            for d in sorted(self.cost_by_day)},
            "plan": {name: list(days)
                     for name, days in sorted(self.plan.items())},
            "sessions": sessions,
        }


def _coerce_templates(templates) -> list[ActivityTemplate]:
    coerced = [ActivityTemplate.from_dict(t) for t in templates or ()]
    if not coerced:
        raise ValueError(
            "declare at least one activity template, or leave "
            "templates unset for the legacy fixed-chunk planner")
    names = [t.name for t in coerced]
    if len(set(names)) != len(names):
        raise ValueError(
            f"activity template names must be unique, got {names}")
    return coerced


def _coerce_availability(availability, daily_cap, rest_days):
    if availability is None:
        return AvailabilityCalendar(
            default_cap=daily_cap, rest_days=set(rest_days or ()))
    return AvailabilityCalendar.from_dict(availability)


class _TaskSelection:
    """Incremental feasibility state for one task selection."""

    def __init__(self, availability, switch_minutes,
                 max_per_topic_day, max_minutes_per_topic_day):
        self.availability = availability
        self.switch_minutes = switch_minutes
        self.max_per_topic_day = max_per_topic_day
        self.max_minutes_per_topic_day = max_minutes_per_topic_day
        self.selected: list[HeterogeneousTask] = []
        self.cost_by_day: dict[int, int] = {}
        self.topics_by_day: dict[int, set] = {}
        self.count_by_topic_day: dict[tuple, int] = {}
        self.minutes_by_topic_day: dict[tuple, int] = {}

    def incremental_cost(self, task) -> int:
        seen = self.topics_by_day.get(task.day, set())
        switch = (self.switch_minutes
                  if seen and task.topic not in seen else 0)
        return task.base_cost + switch

    def can_add(self, task) -> bool:
        if (self.cost_by_day.get(task.day, 0)
                + self.incremental_cost(task)
                > self.availability.cap(task.day)):
            return False
        key = (task.topic, task.day)
        if (self.count_by_topic_day.get(key, 0)
                >= self.max_per_topic_day):
            return False
        if (self.max_minutes_per_topic_day is not None
                and self.minutes_by_topic_day.get(key, 0)
                + task.minutes > self.max_minutes_per_topic_day):
            return False
        return True

    def add(self, task) -> None:
        cost = self.incremental_cost(task)
        self.selected.append(task)
        self.cost_by_day[task.day] = (
            self.cost_by_day.get(task.day, 0) + cost)
        self.topics_by_day.setdefault(task.day, set()).add(task.topic)
        key = (task.topic, task.day)
        self.count_by_topic_day[key] = (
            self.count_by_topic_day.get(key, 0) + 1)
        self.minutes_by_topic_day[key] = (
            self.minutes_by_topic_day.get(key, 0) + task.minutes)

    def remove(self, task) -> None:
        # Only the exact search removes, always the last task added
        # for its day in depth-first order, so the topic set and
        # cost unwind exactly.
        self.selected.pop()
        key = (task.topic, task.day)
        self.count_by_topic_day[key] -= 1
        self.minutes_by_topic_day[key] -= task.minutes
        still = any(t.day == task.day and t.topic == task.topic
                    for t in self.selected)
        topics = self.topics_by_day[task.day]
        switch = (self.switch_minutes
                  if not still and len(topics) > 1 else 0)
        if not still:
            topics.discard(task.topic)
        self.cost_by_day[task.day] -= task.base_cost + switch


def _heterogeneous_result(strategy, mode, selected, switch_minutes):
    tasks = tuple(sorted(
        selected, key=lambda t: (t.day, t.topic, t.template, t.task_id)))
    cost_by_day: dict[int, int] = {}
    seen_topics: dict[int, set] = {}
    for t in tasks:
        seen = seen_topics.setdefault(t.day, set())
        switch = switch_minutes if seen and t.topic not in seen else 0
        seen.add(t.topic)
        cost_by_day[t.day] = cost_by_day.get(t.day, 0) + (
            t.base_cost + switch)
    plan: dict[str, list[int]] = {}
    for t in tasks:
        plan.setdefault(t.topic, []).append(t.day)
    for days in plan.values():
        days.sort()
    return HeterogeneousResult(
        strategy=strategy,
        mode=mode,
        tasks=tasks,
        predicted_gain=sum(t.predicted_gain for t in tasks),
        total_cost=sum(cost_by_day.values()),
        cost_by_day=cost_by_day,
        plan=plan,
        switch_minutes=switch_minutes,
    )


def solve_heterogeneous_tasks(tasks, availability, strategy="density",
                              switch_minutes=0,
                              max_per_topic_day=MAX_PER_TOPIC_PER_DAY,
                              max_minutes_per_topic_day=None):
    """Select tasks under per-day caps by one stated strategy.

    `density` repeatedly takes the feasible task with the largest
    predicted gain per incremental minute; `absolute` takes the
    largest predicted gain outright; `exact` enumerates every
    feasible subset and returns the best predicted gain, refusing
    more than MAX_EXACT_TASKS candidates by name. The incremental
    cost of a task is its duration plus setup, plus
    `switch_minutes` when its day already holds another topic.
    Ties break by larger gain, then smaller incremental cost, then
    task_id, so the selection is deterministic and independent of
    input order. At most `max_per_topic_day` tasks of one topic
    land on one day, and `max_minutes_per_topic_day`, when given,
    caps one topic's dose that day.
    """
    if strategy not in HETEROGENEOUS_STRATEGIES:
        raise ValueError(
            f"strategy must be one of {list(HETEROGENEOUS_STRATEGIES)}, "
            f"got {strategy!r}")
    switch = _require_int(switch_minutes, "switch_minutes")
    if switch < 0:
        raise ValueError(
            f"switch_minutes must be 0 or later, got {switch}")
    _require_positive_int(max_per_topic_day, "max_per_topic_day")
    if max_minutes_per_topic_day is not None:
        _require_positive_int(
            max_minutes_per_topic_day, "max_minutes_per_topic_day")
    cal = AvailabilityCalendar.from_dict(availability)
    ordered = sorted(tasks, key=lambda t: t.task_id)
    ids = [t.task_id for t in ordered]
    if len(set(ids)) != len(ids):
        raise ValueError(f"task_ids must be unique, got {ids}")
    ordered = [t for t in ordered if t.predicted_gain > MIN_GAIN]
    if strategy == "exact":
        return _solve_heterogeneous_exact(
            ordered, cal, switch, max_per_topic_day,
            max_minutes_per_topic_day)
    state = _TaskSelection(cal, switch, max_per_topic_day,
                           max_minutes_per_topic_day)
    remaining = list(ordered)
    while True:
        best = None
        best_key = None
        for t in remaining:
            if not state.can_add(t):
                continue
            cost = state.incremental_cost(t)
            score = (t.predicted_gain / cost if strategy == "density"
                     else t.predicted_gain)
            key = (score, t.predicted_gain, -cost)
            if (best is None or key > best_key
                    or (key == best_key and t.task_id < best.task_id)):
                best, best_key = t, key
        if best is None:
            break
        state.add(best)
        remaining.remove(best)
    return _heterogeneous_result(
        strategy, "heterogeneous", state.selected, switch)


def _solve_heterogeneous_exact(ordered, cal, switch, max_per_topic_day,
                               max_minutes_per_topic_day):
    if len(ordered) > MAX_EXACT_TASKS:
        raise ValueError(
            f"the exact heterogeneous oracle enumerates at most "
            f"{MAX_EXACT_TASKS} candidate tasks, got {len(ordered)}; "
            "use the density or absolute strategy, or narrow the "
            "candidate set")
    suffix_gain = [0.0] * (len(ordered) + 1)
    for i in range(len(ordered) - 1, -1, -1):
        suffix_gain[i] = suffix_gain[i + 1] + ordered[i].predicted_gain
    state = _TaskSelection(cal, switch, max_per_topic_day,
                           max_minutes_per_topic_day)
    best = {"gain": 0.0, "cost": 0, "ids": (), "tasks": []}

    def consider(gain):
        ids = tuple(sorted(t.task_id for t in state.selected))
        cost = sum(state.cost_by_day.values())
        if (gain > best["gain"] + 1e-12
                or (abs(gain - best["gain"]) <= 1e-12
                    and (cost < best["cost"]
                         or (cost == best["cost"]
                             and ids < best["ids"])))):
            best.update(gain=gain, cost=cost, ids=ids,
                        tasks=list(state.selected))

    def dfs(index, gain):
        consider(gain)
        if index == len(ordered):
            return
        if gain + suffix_gain[index] < best["gain"] - 1e-12:
            return
        task = ordered[index]
        if state.can_add(task):
            state.add(task)
            dfs(index + 1, gain + task.predicted_gain)
            state.remove(task)
        dfs(index + 1, gain)

    dfs(0, 0.0)
    return _heterogeneous_result(
        "exact", "heterogeneous", best["tasks"], switch)


def heterogeneous_candidates(topics, horizon, templates,
                             availability=None, daily_cap=120,
                             rest_days=(), start_day=0, as_of=None,
                             model=None, policy=None):
    """Candidate tasks for every topic, day, and template.

    A task's predicted gain is the standalone marginal objective
    gain of one session for that topic on that day, scaled by the
    template's effectiveness: a stated model estimate, recomputed
    against the true objective once a selection is made. Days on
    or after a topic's latest exam, rest days, and tasks that
    cannot fit a day on their own produce no candidate.
    """
    coerced = _coerce_templates(templates)
    cal = _coerce_availability(availability, daily_cap, rest_days)
    _validate_schedule_args(
        topics, horizon, cal.default_cap, 25, cal.rest_days, start_day,
        as_of=as_of)
    if as_of is None:
        as_of = start_day
    base = objective(topics, {}, as_of=as_of, model=model,
                     policy=policy)
    candidates = []
    for tp in sorted(topics, key=lambda t: t.name):
        last_day = min(horizon, tp.latest_exam_day)
        for day in range(start_day, last_day):
            cap = cal.cap(day)
            if cap <= 0:
                continue
            marginal = objective(
                topics, {tp.name: [day]}, as_of=as_of, model=model,
                policy=policy) - base
            if marginal <= MIN_GAIN:
                continue
            for template in coerced:
                if template.base_cost > cap:
                    continue
                gain = marginal * template.effectiveness
                if gain <= MIN_GAIN:
                    continue
                candidates.append(HeterogeneousTask(
                    task_id=f"{tp.name}|{day}|{template.name}",
                    topic=tp.name,
                    day=day,
                    template=template.name,
                    minutes=template.minutes,
                    setup_minutes=template.setup_minutes,
                    predicted_gain=gain,
                ))
    return candidates


def build_plan_heterogeneous(topics, horizon, templates=None,
                             daily_cap=120, session_min=25,
                             rest_days=None, start_day=0,
                             availability=None, strategy="density",
                             switch_minutes=0, as_of=None, model=None,
                             policy=None,
                             max_minutes_per_topic_day=None):
    """Plan with variable-length tasks, or legacy when unset.

    With `templates` unset this is the legacy fixed-chunk planner:
    it delegates to `build_plan` and reproduces its plan and
    objective exactly, with each session reported as a
    `session_min` task whose predicted gain is its leave-one-out
    marginal. With templates declared, candidates are selected by
    `strategy` under the availability calendar (or `daily_cap` and
    `rest_days`), and the result reports both the summed predicted
    gain and the true objective of the selected plan.
    """
    cal = _coerce_availability(availability, daily_cap, rest_days)
    if as_of is None:
        as_of = start_day
    if templates is None:
        caps = ({d: cal.cap(d) for d in range(start_day, horizon)
                 if d not in cal.rest_days} if cal.caps else None)
        plan, obj = build_plan(
            topics, horizon, cal.default_cap, session_min,
            set(cal.rest_days), start_day=start_day, as_of=as_of,
            model=model, caps=caps, policy=policy)
        tasks = []
        seen: dict[tuple, int] = {}
        for name in sorted(plan):
            for day in sorted(plan[name]):
                reduced = {n: list(days) for n, days in plan.items()}
                reduced[name].remove(day)
                gain = obj - objective(
                    topics, reduced, as_of=as_of, model=model,
                    policy=policy)
                index = seen.get((name, day), 0)
                seen[(name, day)] = index + 1
                tasks.append(HeterogeneousTask(
                    task_id=f"legacy|{name}|{day}|{index}",
                    topic=name, day=day, template="legacy",
                    minutes=session_min, setup_minutes=0,
                    predicted_gain=gain))
        result = _heterogeneous_result("legacy", "legacy", tasks, 0)
        # The headline predicted gain is the plan's total gain over
        # studying nothing, comparable with the heterogeneous
        # strategies; the per-task figures stay leave-one-out
        # marginals and need not sum to it.
        result.predicted_gain = obj - objective(
            topics, {}, as_of=as_of, model=model, policy=policy)
        result.plan = {name: list(days)
                       for name, days in sorted(plan.items())}
        result.objective_value = obj
        return result
    candidates = heterogeneous_candidates(
        topics, horizon, templates, availability=cal,
        start_day=start_day, as_of=as_of, model=model, policy=policy)
    result = solve_heterogeneous_tasks(
        candidates, cal, strategy=strategy,
        switch_minutes=switch_minutes,
        max_minutes_per_topic_day=max_minutes_per_topic_day)
    for tp in topics:
        result.plan.setdefault(tp.name, [])
    result.plan = {name: result.plan[name]
                   for name in sorted(result.plan)}
    result.objective_value = objective(
        topics, result.plan, as_of=as_of, model=model, policy=policy)
    return result


def compare_heterogeneous_strategies(topics, horizon, templates,
                                     daily_cap=120, session_min=25,
                                     rest_days=None, start_day=0,
                                     availability=None,
                                     switch_minutes=0, as_of=None,
                                     model=None, policy=None,
                                     max_minutes_per_topic_day=None):
    """Density, absolute, exact, and legacy on the same instance.

    The three heterogeneous strategies select from one candidate
    set under one availability calendar, so their predicted gains
    compare directly; `exact` is None when the candidate count
    passes the exact bound, stated rather than approximated. The
    legacy entry is the fixed-chunk baseline on the same caps.
    Every entry reports the true objective of its plan.
    """
    cal = _coerce_availability(availability, daily_cap, rest_days)
    if as_of is None:
        as_of = start_day
    candidates = heterogeneous_candidates(
        topics, horizon, templates, availability=cal,
        start_day=start_day, as_of=as_of, model=model, policy=policy)
    results = {}
    for strategy in ("density", "absolute", "exact"):
        if strategy == "exact" and len(candidates) > MAX_EXACT_TASKS:
            results[strategy] = None
            continue
        result = solve_heterogeneous_tasks(
            candidates, cal, strategy=strategy,
            switch_minutes=switch_minutes,
            max_minutes_per_topic_day=max_minutes_per_topic_day)
        for tp in topics:
            result.plan.setdefault(tp.name, [])
        result.plan = {name: result.plan[name]
                       for name in sorted(result.plan)}
        result.objective_value = objective(
            topics, result.plan, as_of=as_of, model=model,
            policy=policy)
        results[strategy] = result
    results["legacy"] = build_plan_heterogeneous(
        topics, horizon, templates=None, session_min=session_min,
        start_day=start_day, availability=cal, as_of=as_of,
        model=model, policy=policy)
    return results


def to_schedule(
    plan: dict[str, list[int]], session_min: int
) -> dict[int, list[tuple[str, int]]]:
    """Convert topic -> days into day -> [(topic, minutes)]."""
    sched: dict[int, list[tuple[str, int]]] = {}
    for name in sorted(plan):
        for d in sorted(plan[name]):
            sched.setdefault(d, []).append((name, session_min))
    for d in sched:
        sched[d].sort()
    return sched
