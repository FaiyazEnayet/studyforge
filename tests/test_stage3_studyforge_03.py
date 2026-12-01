"""Stage 3 ST3: compare greedy scheduling with an exact small oracle.

The exact oracle enumerates every feasible schedule on a precisely
bounded small domain and reports the true optimum, so the greedy
plan (and the full greedy plus local search plan) can be measured
against it with the same simulate and objective semantics. The
tests below check the oracle against an independent brute-force
enumeration written here from the contract alone, not against the
oracle's own search.
"""
import itertools

import pytest

from studyforge.planner import (
    MAX_EXACT_SEARCH_SPACE,
    MAX_EXACT_SLOTS,
    MAX_PER_TOPIC_PER_DAY,
    PlanTopic,
    build_plan,
    compare_to_exact,
    exact_oracle,
    greedy,
    objective,
    to_schedule,
)


def _brute_optimum(topics, horizon, daily_cap, session_min, rest_days,
                   start_day=0, as_of=None, caps=None):
    """Independent brute force: every count per (topic, day) slot.

    Evaluates each feasible assignment through objective() itself,
    so it shares no search code with the oracle. Returns
    (best objective, a best plan).
    """
    ordered = sorted(topics, key=lambda t: t.name)
    rest = set(rest_days or ())

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    slots = []
    for tp in ordered:
        for d in range(start_day, min(horizon, tp.latest_exam_day)):
            if d not in rest and cap_of(d) >= session_min:
                slots.append((tp.name, d))
    best, best_plan = -1.0, None
    for counts in itertools.product(range(MAX_PER_TOPIC_PER_DAY + 1),
                                    repeat=len(slots)):
        plan = {tp.name: [] for tp in ordered}
        used = {}
        ok = True
        for (name, d), c in zip(slots, counts):
            if c:
                used[d] = used.get(d, 0) + c * session_min
                if used[d] > cap_of(d):
                    ok = False
                    break
                plan[name].extend([d] * c)
        if not ok:
            continue
        value = objective(topics, plan, as_of=as_of)
        if value > best + 1e-12:
            best = value
            best_plan = {k: sorted(v) for k, v in plan.items()}
    return best, best_plan


def _assert_feasible(plan, topics, horizon, daily_cap, session_min,
                     rest_days, start_day=0, caps=None):
    """A plan obeys every constraint the planner obeys."""
    rest = set(rest_days or ())
    by_name = {tp.name: tp for tp in topics}

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    sched = to_schedule(plan, session_min)
    for day, sessions in sched.items():
        assert day not in rest
        assert sum(m for _, m in sessions) <= cap_of(day)
    for name, days in plan.items():
        tp = by_name[name]
        assert all(d < min(horizon, tp.latest_exam_day) for d in days)
        assert all(d >= start_day for d in days)
        for d in set(days):
            assert days.count(d) <= MAX_PER_TOPIC_PER_DAY


def make_tight():
    """Two topics, one shared exam, one session a day: greedy misses."""
    return [
        PlanTopic("Alpha", [("E", 1.0, 5)], S=1.0, last_review=None),
        PlanTopic("Beta", [("E", 1.0, 5)], S=3.0, last_review=None),
    ]


def make_three():
    return [
        PlanTopic("Alpha", [("E", 0.5, 4)], S=1.5, last_review=None),
        PlanTopic("Beta", [("E", 0.3, 4)], S=1.0, last_review=None),
        PlanTopic("Gamma", [("F", 0.2, 6)], S=0.75, last_review=None),
    ]


def make_shared():
    """One topic bound to two exams, sharing its memory state."""
    return [
        PlanTopic("Shared", [("E", 1.0, 4), ("F", 0.5, 6)], S=1.0,
                  last_review=None),
        PlanTopic("Solo", [("E", 0.5, 4)], S=2.0, last_review=None),
    ]


def make_prior():
    return [
        PlanTopic("Alpha", [("E", 1.0, 5)], S=1.5, last_review=0),
        PlanTopic("Beta", [("E", 1.0, 5)], S=1.0, last_review=0),
    ]


KW_TIGHT = dict(horizon=5, daily_cap=25, session_min=25, rest_days=set())
KW_THREE = dict(horizon=6, daily_cap=50, session_min=25, rest_days={2})
KW_SHARED = dict(horizon=6, daily_cap=25, session_min=25, rest_days=set())
KW_PRIOR = dict(horizon=5, daily_cap=50, session_min=25, rest_days={1})


@pytest.mark.parametrize("topics,kw", [
    (make_tight(), KW_TIGHT),
    (make_three(), KW_THREE),
    (make_shared(), KW_SHARED),
    (make_prior(), KW_PRIOR),
])
def test_exact_oracle_matches_independent_brute_force(topics, kw):
    result = exact_oracle(topics, **kw)
    best, _ = _brute_optimum(topics, **kw)
    assert result.optimal_objective == pytest.approx(best, abs=1e-9)
    # the reported optimum is the objective of the reported plan
    assert objective(topics, result.optimal_plan) == pytest.approx(
        result.optimal_objective, abs=1e-9)
    _assert_feasible(result.optimal_plan, topics, **kw)
    assert result.feasible
    assert result.combinations_evaluated > 0
    assert result.combinations_evaluated <= result.search_space
    assert result.options_evaluated > 0
    assert 0.0 <= result.elapsed_seconds < 30.0
    assert result.n_topics == len(topics)
    assert result.n_slots <= MAX_EXACT_SLOTS
    assert result.search_space <= MAX_EXACT_SEARCH_SPACE


def test_exact_oracle_tight_domain_values():
    # the tight domain is the one case in the probe set where pure
    # greedy misses the optimum, so the numbers are pinned here
    result = exact_oracle(make_tight(), **KW_TIGHT)
    assert result.optimal_objective == pytest.approx(1.581776, abs=1e-6)
    assert result.optimal_plan == {
        "Alpha": [0, 2, 4], "Beta": [1, 3]}
    assert result.n_slots == 10
    # a 25-minute cap fits at most one 25-minute session a day, so
    # each day offers 2 options (0 or 1 session), not 3
    assert result.search_space == 2 ** 5 * 2 ** 5


def test_compare_to_exact_greedy_gap_on_tight_domain():
    report = compare_to_exact(make_tight(), **KW_TIGHT)
    assert report.optimal_objective == pytest.approx(1.581776, abs=1e-6)
    assert report.greedy_objective == pytest.approx(1.500358, abs=1e-6)
    assert report.greedy_absolute_gap == pytest.approx(0.081418, abs=1e-6)
    assert report.greedy_relative_gap == pytest.approx(
        0.081418 / 1.581776, abs=1e-6)
    # the full plan (greedy plus local search) closes the gap here
    assert report.plan_objective == pytest.approx(
        report.optimal_objective, abs=1e-9)
    assert report.absolute_gap == pytest.approx(0.0, abs=1e-9)
    assert report.relative_gap == pytest.approx(0.0, abs=1e-9)
    assert report.is_optimal
    assert report.feasible
    assert "only on the small domain" in report.domain_note
    assert report.exact_runtime_seconds >= 0.0
    assert report.combinations_evaluated > 0


@pytest.mark.parametrize("topics,kw", [
    (make_three(), KW_THREE),
    (make_shared(), KW_SHARED),
    (make_prior(), KW_PRIOR),
])
def test_compare_to_exact_full_plan_is_optimal_on_small_domains(
        topics, kw):
    report = compare_to_exact(topics, **kw)
    assert report.absolute_gap == pytest.approx(0.0, abs=1e-9)
    assert report.is_optimal
    assert report.plan_objective == pytest.approx(
        report.optimal_objective, abs=1e-9)


def test_compare_to_exact_supplied_suboptimal_plan_reports_gap():
    topics = make_tight()
    empty = {tp.name: [] for tp in topics}
    report = compare_to_exact(topics, plan=empty, **KW_TIGHT)
    assert report.plan_objective == pytest.approx(0.0, abs=1e-9)
    assert report.absolute_gap == pytest.approx(
        report.optimal_objective, abs=1e-9)
    assert report.relative_gap == pytest.approx(1.0, abs=1e-9)
    assert not report.is_optimal
    # the optimal plan itself reports no gap
    report2 = compare_to_exact(
        topics, plan=report.optimal_plan, **KW_TIGHT)
    assert report2.absolute_gap == pytest.approx(0.0, abs=1e-9)
    assert report2.is_optimal


def test_compare_to_exact_shared_topic_and_date_constraints():
    topics = make_shared()
    report = compare_to_exact(topics, **KW_SHARED)
    _assert_feasible(report.optimal_plan, topics, **KW_SHARED)
    _assert_feasible(report.plan, topics, **KW_SHARED)
    # the shared topic earns recall at both of its exam days
    assert report.optimal_objective > report.plan_objective - 1e-9
    # with a rest day added the optimum can only fall, never rise
    rest_kw = dict(KW_SHARED, rest_days={1})
    rest_report = compare_to_exact(topics, **rest_kw)
    assert rest_report.optimal_objective <= report.optimal_objective
    assert 1 not in to_schedule(rest_report.optimal_plan, 25)
    # per-day caps: a tighter cap on day 0 moves sessions off it
    caps_kw = dict(KW_SHARED, caps={0: 25, 1: 25})
    caps_report = compare_to_exact(topics, **caps_kw)
    _assert_feasible(caps_report.optimal_plan, topics, **caps_kw)
    assert caps_report.optimal_objective == pytest.approx(
        _brute_optimum(topics, **caps_kw)[0], abs=1e-9)


def test_exact_oracle_infeasible_when_no_session_fits():
    topics = make_tight()
    result = exact_oracle(topics, horizon=5, daily_cap=10,
                          session_min=25, rest_days=set())
    assert not result.feasible
    assert result.optimal_plan == {"Alpha": [], "Beta": []}
    assert result.optimal_objective == pytest.approx(0.0, abs=1e-9)
    assert result.combinations_evaluated == 1
    # a prior review still leaves a nonzero baseline, so the
    # relative gap stays defined there
    prior = exact_oracle(make_prior(), horizon=5, daily_cap=10,
                         session_min=25, rest_days=set())
    assert not prior.feasible
    assert prior.optimal_objective > 0.0


def test_compare_to_exact_relative_gap_undefined_at_zero_optimum():
    topics = make_tight()
    report = compare_to_exact(topics, horizon=5, daily_cap=10,
                              session_min=25, rest_days=set())
    assert report.optimal_objective == pytest.approx(0.0, abs=1e-9)
    assert report.relative_gap is None
    assert report.greedy_relative_gap is None
    assert "undefined" in report.relative_gap_note
    assert "absolute gap" in report.relative_gap_note
    assert report.absolute_gap == pytest.approx(0.0, abs=1e-9)
    assert report.is_optimal


def test_exact_oracle_refuses_domains_past_the_bound():
    topics = make_three()
    with pytest.raises(ValueError, match="bound"):
        exact_oracle(topics, horizon=10, daily_cap=50, session_min=25,
                     rest_days=set())
    # 2 topics over 6 days: 12 slots, but 729 options each, so the
    # search space of 531441 is past the bound even though the
    # slot count is inside it
    wide = [
        PlanTopic("Alpha", [("E", 1.0, 6)], S=1.0, last_review=None),
        PlanTopic("Beta", [("E", 1.0, 6)], S=3.0, last_review=None),
    ]
    with pytest.raises(ValueError, match="search space"):
        exact_oracle(wide, horizon=6, daily_cap=50,
                     session_min=25, rest_days=set())
    with pytest.raises(ValueError, match="bound"):
        exact_oracle(make_tight(), max_slots=4, **KW_TIGHT)


def test_exact_oracle_is_deterministic_and_tie_broken():
    topics = [
        PlanTopic("A", [("E", 1.0, 4)], S=1.0, last_review=None),
        PlanTopic("B", [("E", 1.0, 4)], S=1.0, last_review=None),
    ]
    kw = dict(horizon=4, daily_cap=25, session_min=25, rest_days=set())
    first = exact_oracle(topics, **kw)
    second = exact_oracle(topics, **kw)
    assert first.optimal_plan == second.optimal_plan
    assert first.optimal_objective == second.optimal_objective
    assert first.optimal_objective == pytest.approx(
        _brute_optimum(topics, **kw)[0], abs=1e-9)
    # identical topics: the lexicographically smallest optimum
    # puts the earlier sessions on the earlier-named topic
    assert first.optimal_plan["A"] <= first.optimal_plan["B"]


def test_exact_oracle_respects_as_of_like_objective():
    topics = make_shared()
    result = exact_oracle(topics, as_of=4, **KW_SHARED)
    assert result.optimal_objective == pytest.approx(
        objective(topics, result.optimal_plan, as_of=4), abs=1e-9)
    # as of day 4 only the later exam still counts, so the optimum
    # is lower than the full-horizon optimum
    full = exact_oracle(topics, **KW_SHARED)
    assert result.optimal_objective < full.optimal_objective


def test_exact_oracle_rejects_bad_inputs_like_greedy():
    topics = make_tight()
    with pytest.raises(ValueError):
        exact_oracle(topics, horizon=5, daily_cap=0, session_min=25,
                     rest_days=set())
    with pytest.raises(ValueError):
        exact_oracle([], horizon=5, daily_cap=25, session_min=25,
                     rest_days=set())


def test_exact_results_serialize_to_plain_dicts():
    report = compare_to_exact(make_tight(), **KW_TIGHT)
    data = report.to_dict()
    assert data["absolute_gap"] == pytest.approx(0.0, abs=1e-9)
    assert data["optimal_plan"] == {"Alpha": [0, 2, 4], "Beta": [1, 3]}
    assert data["domain_note"].startswith("This gap was measured only")
    oracle_data = exact_oracle(make_tight(), **KW_TIGHT).to_dict()
    assert oracle_data["optimal_objective"] == pytest.approx(
        1.581776, abs=1e-6)
