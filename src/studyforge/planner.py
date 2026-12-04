"""Study planner: greedy allocation plus local search.

Problem
-------
Choose study sessions (topic, day) to maximize::

    sum over topics of weight * R(exam_day)

where R(exam_day) is predicted recall at exam time after simulating all
planned reviews through the memory model. Constraints: a daily minutes
cap, no sessions on rest days or on/after a topic's exam day, and at most
two sessions of one topic per day (a spacing guardrail against cramming).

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
splits a chunk.
"""

from __future__ import annotations

import itertools
import math
import time
from dataclasses import dataclass

from .models import ExponentialModel, get_model
from .utility import (
    POLICY_LEGACY,
    POLICY_MIN_READINESS,
    POLICY_NORMALIZED,
    UtilityPolicy,
    effective_binding_weights,
    exam_weight_totals,
    per_exam_readiness,
)

# The model used whenever none is chosen: the unchanged baseline.
_DEFAULT_MODEL = ExponentialModel()
# The policy used whenever none is chosen: legacy scoring, exactly
# the old sum of raw weight times recall, so existing callers change
# nothing by leaving it out.
_DEFAULT_POLICY = UtilityPolicy()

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

    `history` optionally carries the topic's logged review events as
    (day, observed_recall_or_None) pairs, and `difficulty` its 1-5
    rating. Together they let simulate rebuild the memory state as of
    an earlier exam day by event replay when the current state already
    includes reviews logged after that exam (see _asof_base). Topics
    built without them simply mark such an estimate unavailable.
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
        if history is not None:
            for d, r in history:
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
        self.name = name
        self.bindings = [(str(e), float(w), int(d)) for e, w, d in bindings]
        self.S = float(S)
        self.last_review = last_review
        self.difficulty = difficulty
        self.history = (
            None if history is None
            else sorted((int(d), r) for d, r in history)
        )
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

    Only logged reviews strictly before the exam day may inform an
    estimate for that day. If every logged review precedes the exam,
    the topic's current state already is the as-of state. Otherwise
    the state is rebuilt by replaying the topic's recorded review
    history from its initial stability through the model, applying
    the observed recall where one was logged. The returned stability
    is in StudyForge units whatever model ran the replay.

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
    if not topic.history or max(d for d, _ in topic.history) < lr:
        return None
    from .memory import initial_stability

    state = model.from_stability(
        initial_stability(topic.difficulty), None, topic.difficulty)
    for d, r in topic.history:
        if d >= exam_day:
            break
        state = model.transition(state, d, outcome=r)
    return model.to_stability(state), state.last_review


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
    """Sum over topics and their exam bindings of weight * recall.

    With `as_of` given, only bindings whose exam day is after the
    as-of day contribute: a past exam's outcome can no longer be
    changed by planning, so forward replanning must not count (or
    chase) it. Bindings whose as-of recall is unavailable (None)
    never contribute. `model` selects the memory model; with none
    given each topic's own model applies, else the default.

    `policy` selects the exam utility (see `utility`): with none
    given, or with the legacy policy, the score is the old raw sum
    of weight times recall. Under the normalized policy each
    binding carries its exam priority times its normalized topic
    weight, ``p_e * q_{e,t}``, so rescaling the weights inside one
    exam changes nothing. Under the min-readiness policy the
    returned value is not a sum at all: it is the weakest exam's
    normalized readiness, the minimum over exams of
    ``sum_t q_{e,t} R_{e,t}`` (an exam with no available binding
    counts as zero there, following the same convention as the
    per-binding contribution, and is listed as unavailable by
    `policy_report`).
    """
    if as_of is not None:
        as_of = _require_int(as_of, "as_of")
        if as_of < 0:
            raise ValueError(f"as_of must be 0 or later, got {as_of}")
    if policy is None:
        policy = _DEFAULT_POLICY
    if policy.mode == POLICY_MIN_READINESS:
        readiness = exam_readiness(topics, plan, as_of=as_of, model=model)
        return min(0.0 if v is None else v for v in readiness.values())
    eff = effective_binding_weights(topics, policy)
    total = 0.0
    for tp in topics:
        _, Rs = simulate(tp, plan.get(tp.name, []), model=model)
        for (exam, _, exam_day), R in zip(tp.bindings, Rs):
            if R is None:
                continue
            if as_of is not None and exam_day <= as_of:
                continue
            total += eff[(tp.name, exam)] * R
    return total


def exam_readiness(
    topics: list[PlanTopic],
    plan: dict[str, list[int]],
    as_of: int | None = None,
    model=None,
) -> dict[str, float | None]:
    """Per-exam weight-normalized recall at exam time, under a plan.

    Each exam's readiness is ``sum_t q_{e,t} R_{e,t}``: the topic
    weights inside the exam normalized to sum to 1, times predicted
    recall at that exam's day. Bindings at or before `as_of` do not
    count, and an exam with no available binding reports None
    instead of an invented number. This is the quantity the
    fairness floor and the min-readiness policy are stated in, and
    it is scale invariant: rescaling the weights inside one exam
    changes nothing here.
    """
    totals = exam_weight_totals(topics)
    records = []
    for tp in topics:
        _, Rs = simulate(tp, plan.get(tp.name, []), model=model)
        for (exam, w, exam_day), R in zip(tp.bindings, Rs):
            if as_of is not None and exam_day <= as_of:
                continue
            records.append((exam, w, R))
    return per_exam_readiness(records, totals)


def policy_measure(
    topics: list[PlanTopic],
    plan: dict[str, list[int]],
    policy=None,
    as_of: int | None = None,
    model=None,
) -> float:
    """The plan's score under `policy`: the policy's own measure.

    This is `objective` with the policy applied, stated plainly:
    legacy and normalized policies are scored by their weighted
    sum, the min-readiness policy by its weakest exam's readiness.
    """
    return objective(topics, plan, as_of=as_of, model=model,
                     policy=policy)


def policy_report(
    topics: list[PlanTopic],
    plan: dict[str, list[int]],
    policy=None,
    as_of: int | None = None,
    model=None,
) -> dict:
    """One plan judged under one policy, with the fairness facts.

    Reports the policy's measure, the per-exam normalized
    readiness, the sorted readiness vector (weakest first, the
    lexicographic order a fairness comparison reads in), the
    sessions each exam actually gets, whether the fairness floor
    is met, and which exams have no available readiness estimate.
    Unavailable exams count as zero in the minimum, never as an
    invented readiness.
    """
    if policy is None:
        policy = _DEFAULT_POLICY
    readiness = exam_readiness(topics, plan, as_of=as_of, model=model)
    totals = exam_weight_totals(topics)
    sorted_readiness = sorted(
        (0.0 if v is None else v, exam)
        for exam, v in readiness.items())
    sessions_per_exam: dict[str, int] = {}
    for tp in topics:
        for exam, _, exam_day in tp.bindings:
            sessions_per_exam[exam] = sessions_per_exam.get(exam, 0) + sum(
                1 for d in plan.get(tp.name, []) if d < exam_day)
    floor = policy.fairness_floor
    floor_met = True if floor is None else all(
        (0.0 if v is None else v) >= floor - 1e-12
        for v in readiness.values())
    return {
        "policy": policy.mode,
        "priorities": {exam: policy.priority_of(exam)
                       for exam in sorted(totals)},
        "fairness_floor": floor,
        "measure": policy_measure(topics, plan, policy, as_of=as_of,
                                  model=model),
        "readiness": dict(readiness),
        "min_readiness": sorted_readiness[0][0] if sorted_readiness else 0.0,
        "sorted_readiness": [
            {"exam": exam, "readiness": value}
            for value, exam in sorted_readiness],
        "sessions_per_exam": sessions_per_exam,
        "weight_totals": totals,
        "floor_met": floor_met,
        "unavailable_exams": sorted(
            exam for exam, v in readiness.items() if v is None),
    }


def _exam_readiness_cached(cache, topics, plan, exams_wanted,
                           as_of=None, model=None):
    """Per-exam readiness for selected exams, via the search cache.

    Only topics bound to a wanted exam are simulated, and the cache
    memoizes each topic's simulate result, so evaluating many trial
    moves stays cheap. Unavailable bindings report None, as in
    `exam_readiness`.
    """
    totals = exam_weight_totals(topics)
    records = []
    for tp in topics:
        if not any(e in exams_wanted for e, _, _ in tp.bindings):
            continue
        _, Rs = cache.simulate(tp, plan.get(tp.name, []), model)
        for (exam, w, exam_day), R in zip(tp.bindings, Rs):
            if exam not in exams_wanted:
                continue
            if as_of is not None and exam_day <= as_of:
                continue
            records.append((exam, w, R))
    return per_exam_readiness(
        records, {e: totals[e] for e in exams_wanted})


# The lift pass runs at most this many accepted moves. Each move
# strictly raises the minimum readiness, so the loop always ends;
# the bound only guards pathological inputs.
MAX_LIFT_MOVES = 200


def _lift_weakest_exam(run, horizon, daily_cap, session_min, rest_days,
                       start_day=0, caps=None):
    """Lift the weakest exam until the floor is met (or no move helps).

    Runs on a `_SearchRun` after the normal greedy, local search,
    and exchange phases. Each round finds the exam with the lowest
    normalized readiness (ties by exam name, so the choice is
    deterministic) and takes the single best move that raises the
    minimum readiness across all exams: first an added session on
    a weak exam's topic, then, when no day has room, relocating a
    session from another exam's topic onto a weak exam's topic.
    A move is accepted only when the minimum readiness rises by
    more than MIN_GAIN, so the pass can never make the weakest exam
    worse to help another. It stops when every exam is at or above
    the fairness floor (or, with no floor set under the
    min-readiness policy, when no single move improves the minimum
    any further).

    Returns (moves, floor_met, min_readiness): the number of moves
    applied, whether the floor holds at the end (True when no floor
    is set), and the final minimum readiness.
    """
    policy = run.policy
    floor = policy.fairness_floor
    topics = run.topics
    rest = set(rest_days)

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    def readiness(plan):
        return _exam_readiness_cached(
            run.cache, topics, plan,
            {e for tp in topics for e, _, _ in tp.bindings},
            as_of=run.as_of, model=run.model)

    def min_of(read):
        return min(0.0 if v is None else v for v in read.values())

    def weakest(read):
        ranked = sorted((0.0 if v is None else v, e)
                        for e, v in read.items())
        return ranked[0][1], ranked[0][0]

    moves = 0
    for _ in range(MAX_LIFT_MOVES):
        read = readiness(run.plan)
        weak, weak_val = weakest(read)
        if floor is not None and weak_val >= floor - 1e-12:
            break
        current_min = min_of(read)
        weak_topics = sorted(
            (tp for tp in topics
             if any(e == weak for e, _, _ in tp.bindings)),
            key=lambda t: t.name)
        # Candidate 1: add a session to a weak exam's topic.
        best_add = None
        for tp in weak_topics:
            last_day = min(horizon, tp.latest_exam_day)
            for d in range(start_day, last_day):
                if d in rest:
                    continue
                if run.used.get(d, 0) + session_min > cap_of(d):
                    continue
                if run.plan[tp.name].count(d) >= MAX_PER_TOPIC_PER_DAY:
                    continue
                trial = {k: list(v) for k, v in run.plan.items()}
                trial[tp.name] = sorted(trial[tp.name] + [d])
                new_read = _exam_readiness_cached(
                    run.cache, topics, trial, {weak},
                    as_of=run.as_of, model=run.model)
                gain = (0.0 if new_read[weak] is None
                        else new_read[weak]) - weak_val
                if gain > MIN_GAIN and (best_add is None
                                        or gain > best_add[0] + MIN_GAIN):
                    best_add = (gain, tp.name, d)
        if best_add is not None:
            _, name, d = best_add
            run.apply_add(name, d)
            moves += 1
            continue
        # Candidate 2: relocate a session onto a weak exam's topic.
        # The move must raise the minimum readiness over ALL exams,
        # so a session is never stolen from an exam that would
        # become weaker than the one it helps.
        best_move = None
        sessions = sorted((n, d) for n, ds in run.plan.items()
                          for d in ds if n in run.by_name)
        for name, d in sessions:
            donor = run.by_name[name]
            if any(e == weak for e, _, _ in donor.bindings):
                continue
            donor_exams = {e for e, _, _ in donor.bindings}
            for tp in weak_topics:
                last_day = min(horizon, tp.latest_exam_day)
                for d2 in range(start_day, last_day):
                    if d2 in rest:
                        continue
                    room = run.used.get(d2, 0) - (
                        session_min if d2 == d else 0)
                    if room + session_min > cap_of(d2):
                        continue
                    trial = {k: list(v) for k, v in run.plan.items()}
                    trial[name].remove(d)
                    trial[tp.name] = sorted(trial[tp.name] + [d2])
                    if trial[tp.name].count(d2) > MAX_PER_TOPIC_PER_DAY:
                        continue
                    affected = donor_exams | {weak}
                    new_read = _exam_readiness_cached(
                        run.cache, topics, trial, affected,
                        as_of=run.as_of, model=run.model)
                    others = [v for e, v in read.items()
                              if e not in affected]
                    new_min = min(
                        [0.0 if v is None else v
                         for v in new_read.values()] +
                        [0.0 if v is None else v for v in others])
                    gain = new_min - current_min
                    if gain > MIN_GAIN and (best_move is None
                                            or gain > best_move[0]
                                            + MIN_GAIN):
                        best_move = (gain, name, d, tp.name, d2)
        if best_move is None:
            break
        _, name, d, name2, d2 = best_move
        run.apply_move(name, d, name2, d2)
        moves += 1
    final_read = readiness(run.plan)
    final_min = min_of(final_read)
    floor_met = True if floor is None else final_min >= floor - 1e-12
    return moves, floor_met, final_min


def compare_policies(topics, horizon, daily_cap, session_min, rest_days,
                     start_day=0, as_of=None, model=None, caps=None,
                     priorities=None, fairness_floor=None):
    """Build one plan per utility policy on the same instance.

    Every policy plans the same topics under the same constraints,
    so the comparison is apples to apples: legacy (raw weights),
    normalized (priority times normalized weights), and
    min_readiness (weakest exam first). With `fairness_floor`
    given, a fourth plan adds the floor to the normalized policy.
    Each entry reports its plan, its own measure, its per-exam
    normalized readiness, the sessions each exam gets, and which
    other plans it dominates: a plan dominates another when its
    readiness is at least as high on every exam and strictly
    higher on at least one. Dominance is read off the reported
    readiness vectors, so a caller can recompute it directly.
    """
    if priorities is None:
        priorities = {}
    specs = [
        (POLICY_LEGACY,
         UtilityPolicy(mode=POLICY_LEGACY)),
        (POLICY_NORMALIZED,
         UtilityPolicy(mode=POLICY_NORMALIZED, priorities=priorities)),
        (POLICY_MIN_READINESS,
         UtilityPolicy(mode=POLICY_MIN_READINESS,
                       priorities=priorities)),
    ]
    if fairness_floor is not None:
        specs.append(
            ("normalized_floor",
             UtilityPolicy(mode=POLICY_NORMALIZED, priorities=priorities,
                           fairness_floor=fairness_floor)))
    entries = {}
    for name, policy in specs:
        plan, _ = build_plan(topics, horizon, daily_cap, session_min,
                             rest_days, start_day=start_day, as_of=as_of,
                             model=model, caps=caps, policy=policy)
        report = policy_report(topics, plan, policy, as_of=as_of,
                               model=model)
        entries[name] = {
            "policy": policy.mode,
            "fairness_floor": policy.fairness_floor,
            "plan": {k: list(v) for k, v in plan.items()},
            "measure": report["measure"],
            "readiness": report["readiness"],
            "min_readiness": report["min_readiness"],
            "sessions_per_exam": report["sessions_per_exam"],
            "floor_met": report["floor_met"],
            "dominates": {},
        }
    names = list(entries)
    for a in names:
        for b in names:
            if a == b:
                continue
            ra = entries[a]["readiness"]
            rb = entries[b]["readiness"]
            exams = set(ra) | set(rb)
            va = {e: 0.0 if ra.get(e) is None else ra[e] for e in exams}
            vb = {e: 0.0 if rb.get(e) is None else rb[e] for e in exams}
            entries[a]["dominates"][b] = (
                all(va[e] >= vb[e] for e in exams)
                and any(va[e] > vb[e] for e in exams))
    return {
        "policies": entries,
        "exams": sorted({e for tp in topics for e, _, _ in tp.bindings}),
        "note": (
            "Each policy planned the same topics under the same "
            "constraints; readiness is the per-exam normalized "
            "recall, so the numbers compare directly across "
            "policies. A plan dominates another when its readiness "
            "is at least as high on every exam and strictly higher "
            "on at least one."
        ),
    }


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
                     eff_weights=None):
        """The topic's share of the objective for ``days``.

        ``eff_weights`` maps (topic name, exam) to the weight that
        binding carries; with none given the raw binding weights
        apply, which is the legacy score. Normalized and
        min-readiness searches pass the exam-priority times
        normalized-weight map, so the delta-evaluated search
        maximizes exactly the objective the policy states.
        """
        _, recalls = self.simulate(topic, days, model)
        total = 0.0
        for (exam, w, exam_day), R in zip(topic.bindings, recalls):
            if R is None:
                continue
            if as_of is not None and exam_day <= as_of:
                continue
            if eff_weights is None:
                total += w * R
            else:
                total += eff_weights[(topic.name, exam)] * R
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
        self.session_min = session_min
        # The policy this search maximizes, and the per-binding
        # weights it implies. Legacy keeps the raw weights (the
        # map is None, so contribution falls back to them);
        # normalized and min-readiness searches use priority times
        # normalized weight, computed once here from the full topic
        # list, since one exam's weight total spans its topics.
        self.policy = policy if policy is not None else _DEFAULT_POLICY
        self.eff_weights = (
            None if self.policy.mode == POLICY_LEGACY
            else effective_binding_weights(topics, self.policy))
        self.cache = _ObjectiveCache()
        self.plan: dict[str, list[int]] = {
            k: sorted(v) for k, v in (plan or {}).items()
        }
        for tp in self.topics:
            self.plan.setdefault(tp.name, [])
        self.contrib = {
            tp.name: self.cache.contribution(
                tp, self.plan[tp.name], as_of, model, self.eff_weights)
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
            self.eff_weights)

    def add_gain(self, name: str, day: int) -> float:
        self.evaluations += 1
        tp = self.by_name[name]
        days = sorted(self.plan[name] + [day])
        return (self.cache.contribution(tp, days, self.as_of, self.model,
                                       self.eff_weights)
                - self.contrib[name])

    def drop_gain(self, name: str, day: int) -> float:
        self.evaluations += 1
        tp = self.by_name[name]
        days = list(self.plan[name])
        days.remove(day)
        return (self.cache.contribution(tp, days, self.as_of, self.model,
                                       self.eff_weights)
                - self.contrib[name])

    def move_gain(self, name: str, day: int, name2: str, day2: int) -> float:
        self.evaluations += 1
        if name2 == name:
            tp = self.by_name[name]
            days = list(self.plan[name])
            days.remove(day)
            days.append(day2)
            return (self.cache.contribution(tp, days, self.as_of,
                                           self.model, self.eff_weights)
                    - self.contrib[name])
        tp = self.by_name[name]
        tp2 = self.by_name[name2]
        days = list(self.plan[name])
        days.remove(day)
        days2 = sorted(self.plan[name2] + [day2])
        return ((self.cache.contribution(tp, days, self.as_of, self.model,
                                        self.eff_weights)
                 - self.contrib[name])
                + (self.cache.contribution(tp2, days2, self.as_of,
                                          self.model, self.eff_weights)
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
                                        self.model, self.eff_weights)
                 - self.contrib[n1])
                + (self.cache.contribution(tp2, days2, self.as_of,
                                          self.model, self.eff_weights)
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
    achieved = objective(topics, plan, as_of=as_of, model=model,
                         policy=policy)
    oracle = 0.0
    for tp in topics:
        solo = greedy([tp], horizon, daily_cap=10 ** 9,
                      session_min=session_min, rest_days=set(rest_days),
                      start_day=start_day, as_of=as_of, model=model,
                      policy=policy)
        oracle += objective([tp], solo, as_of=as_of, model=model,
                            policy=policy)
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
    if isinstance(max_slots, bool) or not isinstance(max_slots, int) \
            or max_slots <= 0:
        raise ValueError(
            f"max_slots must be a positive whole number, got "
            f"{max_slots!r}"
        )
    started = time.monotonic()
    rest = set(rest_days or ())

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

    if policy is None:
        policy = _DEFAULT_POLICY
    eff_weights = (
        None if policy.mode == POLICY_LEGACY
        else effective_binding_weights(topics, policy))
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
                                               model, eff_weights),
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
    cap per day (used by what-if replanning).
    """
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps)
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
    never leaves usable minutes empty.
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
    run = _SearchRun(topics, plan=plan, as_of=as_of, model=model,
                     session_min=session_min, policy=policy)
    _local_search_loop(run, horizon, daily_cap, session_min,
                       set(rest_days), start_day, max_passes, caps)
    return run.plan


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
) -> tuple[dict[str, list[int]], float]:
    """Greedy allocation followed by local search.

    Returns (plan, objective value). Deterministic for a given seed;
    the seed is accepted for interface stability and the algorithm uses
    no randomness. After local search, a bounded two-session exchange
    phase runs when the oracle gap justifies it, followed by a settle
    pass of local search plus re-augmentation. `stats`, when given,
    is filled with the run's cache counters, evaluation counts, the
    oracle gap, and the exchange rounds applied.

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

    `policy` selects the exam utility (see `utility`): with none
    given, or with the legacy policy, the search maximizes the old
    raw sum of weight times recall. Under a normalized policy the
    search maximizes priority times normalized weight instead, and
    under the min-readiness policy, or whenever a fairness floor is
    set, a final lift pass raises the weakest exam first until the
    floor is met or no single move improves the minimum readiness
    any further. The returned value is the plan's score under the
    policy's own measure (for min-readiness, the weakest exam's
    readiness). `stats` gains the lift counts and whether the floor
    holds when a lift pass runs.
    """
    _ = seed
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of)
    rest = set(rest_days or ())
    if as_of is None:
        as_of = start_day
    if policy is None:
        policy = _DEFAULT_POLICY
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
    lift_moves = 0
    floor_met: bool | None = None
    min_readiness: float | None = None
    if policy.needs_lift():
        lift_moves, floor_met, min_readiness = _lift_weakest_exam(
            run, horizon, daily_cap, session_min, rest, start_day,
            caps=caps)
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
            "utility_policy": policy.mode,
            "lift_moves": lift_moves,
            "floor_met": floor_met,
            "min_readiness": min_readiness,
        })
    return run.plan, objective(topics, run.plan, as_of=as_of, model=model,
                               policy=policy)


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
