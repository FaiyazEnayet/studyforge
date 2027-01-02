"""Property and invariant tests for spaced-repetition memory and planning."""

from __future__ import annotations

import math
from collections import Counter

import pytest

from studyforge.memory import (
    GROWTH,
    S_MAX,
    S_MIN,
    TopicState,
    initial_stability,
    recall,
)
from studyforge.planner import (
    MAX_PER_TOPIC_PER_DAY,
    PlanTopic,
    build_plan,
    greedy,
    local_search,
    objective,
    simulate,
    to_schedule,
)


def _sample_topics(horizon: int) -> list[PlanTopic]:
    return [
        PlanTopic("Alpha", [("E1", 0.5, max(3, horizon // 2))], S=1.5, last_review=None),
        PlanTopic("Beta", [("E1", 0.3, max(4, (2 * horizon) // 3))], S=1.0, last_review=None),
        PlanTopic("Gamma", [("E1", 0.2, horizon)], S=0.75, last_review=None),
    ]


@pytest.mark.parametrize("S", [S_MIN, 0.5, 1.0, 3.0, 10.0, S_MAX])
def test_forgetting_curve_bounds_and_time_monotonicity(S: float) -> None:
    times = [0.0, 0.1, 0.5, 1.0, 2.0, 5.0, 10.0, 30.0, 100.0]
    values = [recall(t, S) for t in times]

    assert values[0] == pytest.approx(1.0)
    assert all(0.0 <= v <= 1.0 for v in values)
    for earlier, later in zip(values, values[1:]):
        if earlier > 1e-15:
            assert earlier > later
        else:
            assert earlier >= later


@pytest.mark.parametrize("t", [0.25, 1.0, 3.0, 7.0, 21.0])
def test_forgetting_curve_stability_monotonicity(t: float) -> None:
    stabilities = [S_MIN, 0.5, 1.0, 2.0, 5.0, 15.0, S_MAX]
    values = [recall(t, S) for S in stabilities]
    assert all(0.0 <= v <= 1.0 for v in values)
    assert all(a < b for a, b in zip(values, values[1:]))


@pytest.mark.parametrize("scale", [0.5, 2.0, 4.0, 10.0])
@pytest.mark.parametrize("t,S", [(1.0, 2.0), (3.5, 1.5), (7.0, 5.0)])
def test_forgetting_curve_time_stability_scale_invariance(
    scale: float, t: float, S: float
) -> None:
    assert recall(t * scale, S * scale) == pytest.approx(recall(t, S), rel=1e-12, abs=1e-12)


def test_forgetting_curve_edge_boundaries() -> None:
    assert recall(0.0, 2.0) == pytest.approx(1.0)
    assert recall(-5.0, 2.0) == pytest.approx(1.0)
    assert recall(5.0, 0.0) == 0.0
    assert math.isfinite(recall(1e6, S_MIN))


def test_initial_stability_bounds_and_ordering() -> None:
    stabilities = [initial_stability(d) for d in range(1, 6)]
    assert all(S_MIN <= s <= S_MAX for s in stabilities)
    assert all(a > b for a, b in zip(stabilities, stabilities[1:]))


def test_topic_state_stability_bounds_and_roundtrip() -> None:
    ts = TopicState("LinearAlgebra", difficulty=3)
    s0 = ts.S
    first_r = ts.review(0)
    assert first_r == 0.0
    assert ts.S == pytest.approx(s0 * (1.0 + GROWTH))

    # Same-day repeat yields zero additional gain.
    after_first = ts.S
    ts.review(0)
    assert ts.S == pytest.approx(after_first)

    # Repeated spaced reviews keep stability strictly within [S_MIN, S_MAX].
    day = 0
    for step in range(1, 51):
        day += 3
        r = ts.review(day)
        assert 0.0 <= r <= 1.0
        assert S_MIN <= ts.S <= S_MAX

    # Serialization round-trip preserves state and future predictions.
    restored = TopicState.from_dict(ts.to_dict())
    assert restored.name == ts.name
    assert restored.S == pytest.approx(ts.S)
    assert restored.last_review == ts.last_review
    for offset in [0, 1, 5, 14, 30]:
        assert restored.recall_on(day + offset) == pytest.approx(ts.recall_on(day + offset))


def test_later_review_yields_strictly_larger_stability_gain() -> None:
    early = TopicState("Calculus", difficulty=3)
    late = TopicState("Calculus", difficulty=3)
    early.review(0)
    late.review(0)
    early.review(1)
    late.review(10)
    assert late.S > early.S


@pytest.mark.parametrize("seed", [0, 7, 42, 123])
@pytest.mark.parametrize(
    "horizon,daily_cap,session_min,rest_days",
    [
        (10, 40, 20, set()),
        (14, 60, 30, {6}),
        (21, 120, 25, {6, 13}),
    ],
)
def test_schedule_feasibility_conservation_and_determinism(
    seed: int,
    horizon: int,
    daily_cap: int,
    session_min: int,
    rest_days: set[int],
) -> None:
    topics = _sample_topics(horizon)
    topic_deadline = {t.name: max(day for _, _, day in t.exams) for t in topics}

    plan_a, score_a = build_plan(
        topics,
        horizon=horizon,
        daily_cap=daily_cap,
        session_min=session_min,
        rest_days=rest_days,
        start_day=0,
        seed=seed,
    )
    plan_b, score_b = build_plan(
        topics,
        horizon=horizon,
        daily_cap=daily_cap,
        session_min=session_min,
        rest_days=rest_days,
        start_day=0,
        seed=seed,
    )

    # Determinism under identical seed and inputs.
    assert plan_a == plan_b
    assert score_a == pytest.approx(score_b, rel=0.0, abs=1e-12)
    assert math.isfinite(score_a)

    # Deadline, rest-day, and per-topic daily cap invariants.
    total_sessions = 0
    for name, days in plan_a.items():
        deadline = topic_deadline[name]
        counts = Counter(days)
        for day, count in counts.items():
            assert 0 <= day < deadline
            assert day not in rest_days
            assert count <= MAX_PER_TOPIC_PER_DAY
        total_sessions += len(days)

    # Schedule daily cap and total-minute conservation invariants.
    schedule = to_schedule(plan_a, session_min)
    total_minutes = 0
    for day, entries in schedule.items():
        assert day not in rest_days
        day_minutes = sum(minutes for _, minutes in entries)
        assert day_minutes <= daily_cap
        total_minutes += day_minutes

    assert total_minutes == total_sessions * session_min


def test_local_search_and_simulation_monotonicity() -> None:
    topics = _sample_topics(14)
    kwargs = dict(
        horizon=14,
        daily_cap=90,
        session_min=30,
        rest_days={6},
        start_day=0,
    )
    base_plan = greedy(topics, **kwargs)
    improved_plan = local_search(topics, base_plan, **kwargs)
    assert objective(topics, improved_plan) >= objective(topics, base_plan) - 1e-12

    # Adding a review session before the exam never reduces terminal stability.
    tp = PlanTopic("Stats", [("Exam", 1.0, 10)], S=1.2, last_review=None)
    s_base, r_base = simulate(tp, [])
    s_with_one, r_with_one = simulate(tp, [2])
    s_with_two, r_with_two = simulate(tp, [2, 6])
    assert s_with_one >= s_base
    assert s_with_two >= s_with_one
    assert r_with_one[0] >= r_base[0]
    assert r_with_two[0] >= r_with_one[0]
