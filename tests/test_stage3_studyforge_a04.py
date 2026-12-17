"""A04: conservative what-if incumbent guarantee.

Extra capacity expands the feasible set, so the baseline plan stays
feasible in the what-if scenario. An independently rebuilt heuristic
candidate can still score below that baseline, so the what-if path
retains the baseline as incumbent and accepts the candidate only when
the shared per-day-cap evaluator scores it strictly higher. Ties keep
the incumbent, deterministically.
"""

from collections import Counter

import pytest

from studyforge import cli, dashboard, state as st
from studyforge.planner import (
    PlanTopic,
    build_plan,
    build_what_if_plan,
    evaluate_plan_under_caps,
    objective,
    select_what_if_plan,
    to_schedule,
)


def _topics_shared_deadlines():
    # Two exams share day 10; one topic is bound to both, another
    # serves an earlier deadline as well as the shared one.
    return [
        PlanTopic("algebra", [("Midterm", 0.6, 10), ("Final", 0.4, 18)],
                  2.0, None, difficulty=3),
        PlanTopic("geometry", [("Midterm", 0.4, 10)], 1.2, 0,
                  difficulty=4),
        PlanTopic("calculus", [("Final", 0.6, 18)], 3.5, None,
                  difficulty=2),
        PlanTopic("statistics", [("Quiz", 1.0, 6), ("Final", 0.3, 18)],
                  0.8, 0, difficulty=5),
    ]


def _topics_tight():
    return [
        PlanTopic(f"t{i}", [("Exam", 1.0 / 6, 9)], 0.7 + 0.4 * i,
                  None, difficulty=1 + i % 5)
        for i in range(6)
    ]


def _topics_prior_reviews():
    return [
        PlanTopic("a", [("E1", 0.5, 8), ("E2", 0.5, 15)], 4.0, 1,
                  difficulty=2),
        PlanTopic("b", [("E1", 0.5, 8)], 1.0, 2, difficulty=4),
        PlanTopic("c", [("E2", 0.5, 15)], 2.5, None, difficulty=3),
    ]


FIXTURES = [
    # topics, horizon, daily_cap, session_min, rest_days, start_day
    (_topics_shared_deadlines(), 18, 50, 25, {6, 13}, 0),
    (_topics_tight(), 9, 25, 25, {4}, 0),
    (_topics_prior_reviews(), 15, 75, 25, {7}, 2),
    (_topics_shared_deadlines(), 18, 25, 25, set(), 3),
]


def _expanded_caps(horizon, daily_cap, start_day, extra):
    return {d: daily_cap + extra.get(d, 0)
            for d in range(start_day, horizon)}


def _multiset(plan, session_min):
    return Counter(
        (day, name, session_min)
        for name, days in plan.items() for day in days)


def test_stage3_studyforge_04_worse_candidate_never_replaces_incumbent():
    topics = _topics_shared_deadlines()
    kw = dict(horizon=18, daily_cap=50, session_min=25,
              rest_days={6, 13}, start_day=0)
    incumbent, incumbent_obj = build_plan(topics, **kw)
    # A feasible but deliberately thin candidate, as an independently
    # converged heuristic could in principle return.
    candidate = {tp.name: [] for tp in topics}
    candidate[topics[0].name] = [1]
    caps = _expanded_caps(18, 50, 0, {3: 100})
    assert evaluate_plan_under_caps(topics, candidate, caps=caps,
                                    **kw) is not None
    assert objective(topics, candidate, as_of=0) < incumbent_obj
    plan, obj = select_what_if_plan(topics, incumbent, candidate,
                                    caps=caps, **kw)
    assert plan == {tp.name: sorted(incumbent.get(tp.name, []))
                    for tp in topics}
    assert obj == pytest.approx(incumbent_obj)
    # The returned plan is a copy, not an alias of the incumbent.
    plan[topics[0].name].append(2)
    assert 2 not in incumbent[topics[0].name] or \
        incumbent[topics[0].name].count(2) == \
        plan[topics[0].name].count(2) - 1


def test_stage3_studyforge_04_tie_keeps_incumbent_deterministically():
    # Two identical topics: swapping their sessions ties exactly.
    topics = [
        PlanTopic("x", [("Exam", 0.5, 10)], 2.0, None, difficulty=3),
        PlanTopic("y", [("Exam", 0.5, 10)], 2.0, None, difficulty=3),
    ]
    kw = dict(horizon=10, daily_cap=25, session_min=25,
              rest_days=set(), start_day=0)
    incumbent = {"x": [8], "y": [5]}
    candidate = {"x": [5], "y": [8]}
    assert objective(topics, incumbent, as_of=0) == pytest.approx(
        objective(topics, candidate, as_of=0))
    for _ in range(3):
        plan, obj = select_what_if_plan(
            topics, incumbent, candidate, caps={3: 100}, **kw)
        assert plan == incumbent
        assert obj == pytest.approx(objective(topics, incumbent,
                                              as_of=0))


def test_stage3_studyforge_04_improving_candidate_is_accepted():
    topics = _topics_tight()
    kw = dict(horizon=9, daily_cap=25, session_min=25,
              rest_days={4}, start_day=0)
    incumbent = {tp.name: [] for tp in topics}
    candidate, candidate_obj = build_plan(
        topics, caps=_expanded_caps(9, 25, 0, {2: 50}), **kw)
    plan, obj = select_what_if_plan(
        topics, incumbent, candidate,
        caps=_expanded_caps(9, 25, 0, {2: 50}), **kw)
    assert plan == {tp.name: sorted(candidate.get(tp.name, []))
                    for tp in topics}
    assert obj == pytest.approx(candidate_obj)
    assert obj > objective(topics, incumbent, as_of=0)


def test_stage3_studyforge_04_evaluator_enforces_per_day_caps():
    topics = _topics_shared_deadlines()
    kw = dict(horizon=18, daily_cap=50, session_min=25,
              rest_days={6, 13}, start_day=0)
    base = {tp.name: [] for tp in topics}
    # Three sessions on one day exceed the 50 minute cap; the same
    # plan is feasible once that day gains 25 minutes.
    crowded = dict(base, algebra=[3], geometry=[3], calculus=[3])
    assert evaluate_plan_under_caps(topics, crowded, **kw) is None
    score = evaluate_plan_under_caps(topics, crowded, caps={3: 75},
                                     **kw)
    assert score == pytest.approx(objective(topics, crowded, as_of=0))
    # Rest days stay closed however large the cap.
    assert evaluate_plan_under_caps(
        topics, dict(base, algebra=[6]), caps={6: 500}, **kw) is None
    # At most two sessions of one topic per day.
    assert evaluate_plan_under_caps(
        topics, dict(base, algebra=[3, 3, 3]), caps={3: 500},
        **kw) is None
    # No session on or after the topic latest exam day, none before
    # the start day, and no unknown topics.
    assert evaluate_plan_under_caps(
        topics, dict(base, geometry=[10]), **kw) is None
    assert evaluate_plan_under_caps(
        topics, dict(base, algebra=[0]), start_day=1,
        horizon=18, daily_cap=50, session_min=25,
        rest_days={6, 13}) is None
    assert evaluate_plan_under_caps(
        topics, dict(base, mystery=[3]), **kw) is None


def test_stage3_studyforge_04_infeasible_incumbent_is_not_retained():
    topics = _topics_tight()
    kw = dict(horizon=9, daily_cap=25, session_min=25,
              rest_days={4}, start_day=0)
    # Feasible at 50 minutes on day 2, infeasible when the cap there
    # shrinks back to 25: a retained plan must be feasible under the
    # scenario caps, not merely high scoring.
    incumbent = {tp.name: [] for tp in topics}
    incumbent["t0"] = [2]
    incumbent["t1"] = [2]
    candidate = {tp.name: [] for tp in topics}
    candidate["t0"] = [2]
    plan, obj = select_what_if_plan(topics, incumbent, candidate,
                                    caps={2: 25}, **kw)
    assert plan == candidate
    assert obj == pytest.approx(objective(topics, candidate, as_of=0))
    with pytest.raises(ValueError):
        select_what_if_plan(topics, incumbent, incumbent,
                            caps={2: 25}, **kw)


@pytest.mark.parametrize("fixture", range(len(FIXTURES)))
def test_stage3_studyforge_04_nonnegative_capacity_never_scores_below_baseline(fixture):
    topics, horizon, daily_cap, session_min, rest, start = \
        FIXTURES[fixture]
    kw = dict(horizon=horizon, daily_cap=daily_cap,
              session_min=session_min, rest_days=rest,
              start_day=start)
    base_plan, base_obj = build_plan(topics, **kw)
    for day in range(start, horizon):
        for extra_minutes in (0, 25, 60, 150):
            caps = _expanded_caps(horizon, daily_cap, start,
                                  {day: extra_minutes})
            plan, obj = build_what_if_plan(
                topics, caps=caps, incumbent=base_plan, **kw)
            assert obj >= base_obj - 1e-12
            # The reported score is the shared evaluator score of
            # the selected plan under the expanded caps.
            assert evaluate_plan_under_caps(
                topics, plan, caps=caps, **kw) == pytest.approx(obj)
            # No illicit sessions: rest days stay empty and every
            # day respects its expanded cap.
            for name, days in plan.items():
                assert not (set(days) & rest), name
            per_day = Counter(d for days in plan.values() for d in days)
            for d, count in per_day.items():
                assert count * session_min <= caps[d]
            # Added and displaced sessions match the selected plan
            # exactly, as multisets.
            added, removed = cli._diff_plans(
                to_schedule(base_plan, session_min),
                to_schedule(plan, session_min), start)
            assert Counter(added) == (
                _multiset(plan, session_min)
                - _multiset(base_plan, session_min))
            assert Counter(removed) == (
                _multiset(base_plan, session_min)
                - _multiset(plan, session_min))


def test_stage3_studyforge_04_identical_base_settings_identical_outputs():
    cfg = st.load_config("exams.yaml")
    state = st.new_state(cfg)
    plain = cli._rebuild(state, 0, 0)
    zero_extra = cli._rebuild(state, 0, 0, extra={3: 0})
    again = cli._rebuild(state, 0, 0, extra={3: 0})
    assert plain == zero_extra == again
    # The dashboard reports the same identity: no gain, no sessions
    # added or displaced.
    data = dashboard.what_if_data(cfg, today=0, day=3, extra_minutes=0)
    assert data["delta"] == 0.0
    assert data["added"] == []
    assert data["removed"] == []


def test_stage3_studyforge_04_rest_day_extra_time_yields_no_sessions():
    cfg = st.load_config("exams.yaml")
    state = st.new_state(cfg)
    rest_day = sorted(cfg["rest_days"])[0]
    base_plan, base_obj, _ = cli._rebuild(state, 0, 0)
    plan, obj, _ = cli._rebuild(state, 0, 0, extra={rest_day: 240})
    assert all(rest_day not in days for days in plan.values())
    # Extra time on a rest day changes no feasible plan, so the
    # incumbent is retained exactly.
    assert plan == base_plan
    assert obj == base_obj
    data = dashboard.what_if_data(cfg, today=0, day=rest_day,
                                  extra_minutes=240)
    assert data["delta"] == 0.0
    assert data["added"] == []
    assert data["removed"] == []


def test_stage3_studyforge_04_dashboard_matches_selected_plan():
    cfg = st.load_config("exams.yaml")
    state = st.new_state(cfg)
    base_plan, base_obj, _ = cli._rebuild(state, 0, 0)
    plan, obj, _ = cli._rebuild(state, 0, 0, extra={3: 60})
    assert obj >= base_obj
    data = dashboard.what_if_data(cfg, today=0, day=3,
                                  extra_minutes=60)
    assert data["baseline_obj"] == pytest.approx(base_obj)
    assert data["new_obj"] == pytest.approx(obj)
    assert data["delta"] >= 0.0
    added, removed = cli._diff_plans(
        to_schedule(base_plan, cfg["session_minutes"]),
        to_schedule(plan, cfg["session_minutes"]), 0)
    assert [(d, n, m) for d, _exams, n, m in data["added"]] == added
    assert [(d, n, m) for d, _exams, n, m in data["removed"]] == removed


def test_stage3_studyforge_04_cli_what_if_never_reports_a_loss(tmp_path,
                                                                capsys):
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", "exams.yaml"])
    capsys.readouterr()
    for day, extra in ((1, 60), (3, 25), (6, 240)):
        cli.main(["--state", sp, "what-if", "--day", str(day),
                  "--extra-minutes", str(extra), "--today", "0"])
        out = capsys.readouterr().out
        baseline = float(out.split("Baseline objective:")[1]
                         .splitlines()[0])
        line = [ln for ln in out.splitlines()
                if ln.startswith(f"With +{extra} min")][0]
        reported = float(line.split(":")[1].split("(")[0])
        delta = float(line.split("(")[1].rstrip(")"))
        assert reported >= baseline - 1e-9
        assert delta >= -1e-9
    with pytest.raises(SystemExit):
        cli.main(["--state", sp, "what-if", "--day", "1",
                  "--extra-minutes", "-25", "--today", "0"])
