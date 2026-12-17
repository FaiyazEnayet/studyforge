"""A09: heterogeneous task durations and daily resource allocation."""

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.planner import (
    MAX_EXACT_TASKS,
    ActivityTemplate,
    AvailabilityCalendar,
    HeterogeneousTask,
    PlanTopic,
    build_plan,
    build_plan_heterogeneous,
    compare_heterogeneous_strategies,
    heterogeneous_candidates,
    objective,
    solve_heterogeneous_tasks,
)


def task(task_id, topic, day, minutes, gain, setup=0, template="t"):
    return HeterogeneousTask(
        task_id=task_id, topic=topic, day=day, template=template,
        minutes=minutes, setup_minutes=setup, predicted_gain=gain)


def topics():
    return [
        PlanTopic("Alpha", [("E", 0.5, 7)], S=1.5, last_review=None),
        PlanTopic("Beta", [("E", 0.3, 7)], S=1.0, last_review=None),
        PlanTopic("Gamma", [("E", 0.2, 14)], S=0.75, last_review=None),
    ]


def test_stage3_studyforge_09_density_greedy_can_lose_to_exact():
    # Indivisible knapsack: the densest task (27 gain / 26 min) blocks
    # both 25-minute tasks, so density and absolute greedy both stop
    # at 27 while the exact oracle packs 25 + 25 for a gain of 50.
    tasks = [
        task("a", "A", 0, 26, 27.0),
        task("b", "B", 0, 25, 25.0),
        task("c", "C", 0, 25, 25.0),
    ]
    cal = AvailabilityCalendar(default_cap=50)
    density = solve_heterogeneous_tasks(tasks, cal, strategy="density")
    absolute = solve_heterogeneous_tasks(tasks, cal, strategy="absolute")
    exact = solve_heterogeneous_tasks(tasks, cal, strategy="exact")
    assert density.predicted_gain == pytest.approx(27.0)
    assert absolute.predicted_gain == pytest.approx(27.0)
    assert exact.predicted_gain == pytest.approx(50.0)
    assert [t.task_id for t in exact.tasks] == ["b", "c"]
    assert exact.total_cost == 50


def test_stage3_studyforge_09_absolute_greedy_can_lose_to_density():
    tasks = [
        task("big", "A", 0, 50, 49.0),
        task("s1", "B", 0, 25, 26.0),
        task("s2", "C", 0, 25, 26.0),
    ]
    cal = AvailabilityCalendar(default_cap=50)
    absolute = solve_heterogeneous_tasks(tasks, cal, strategy="absolute")
    density = solve_heterogeneous_tasks(tasks, cal, strategy="density")
    exact = solve_heterogeneous_tasks(tasks, cal, strategy="exact")
    assert absolute.predicted_gain == pytest.approx(49.0)
    assert density.predicted_gain == pytest.approx(52.0)
    assert exact.predicted_gain == pytest.approx(52.0)


def test_stage3_studyforge_09_cheap_and_expensive_opportunity_costs():
    cheap = task("cheap", "A", 0, 10, 0.2, setup=0, template="drill")
    pricey = task("pricey", "B", 0, 50, 0.9, setup=10, template="deep")
    assert cheap.base_cost == 10
    assert pricey.base_cost == 60
    assert cheap.gain_per_minute == pytest.approx(0.02)
    assert pricey.gain_per_minute == pytest.approx(0.015)
    result = solve_heterogeneous_tasks(
        [cheap, pricey], AvailabilityCalendar(default_cap=70),
        strategy="exact")
    sessions = {s["task_id"]: s for s in result.to_dict()["sessions"]}
    assert sessions["cheap"]["cost_minutes"] == 10
    assert sessions["pricey"]["cost_minutes"] == 60
    assert sessions["cheap"]["gain_per_minute"] != pytest.approx(
        sessions["pricey"]["gain_per_minute"])


def test_stage3_studyforge_09_setup_and_switch_costs_respect_caps():
    # Two topics on one day pay one context switch; the same topic
    # twice pays none. Setup minutes always count against the cap.
    two_topics = [task("a", "A", 0, 25, 1.0), task("b", "B", 0, 25, 1.0)]
    fits = solve_heterogeneous_tasks(
        two_topics, AvailabilityCalendar(default_cap=60),
        strategy="exact", switch_minutes=10)
    assert len(fits.tasks) == 2
    assert fits.total_cost == 60
    tight = solve_heterogeneous_tasks(
        two_topics, AvailabilityCalendar(default_cap=59),
        strategy="exact", switch_minutes=10)
    assert len(tight.tasks) == 1
    same_topic = [task("a1", "A", 0, 25, 1.0), task("a2", "A", 0, 25, 1.0)]
    batched = solve_heterogeneous_tasks(
        same_topic, AvailabilityCalendar(default_cap=50),
        strategy="exact", switch_minutes=10)
    assert len(batched.tasks) == 2
    assert batched.total_cost == 50
    with_setup = [task("a", "A", 0, 25, 1.0, setup=5)]
    assert solve_heterogeneous_tasks(
        with_setup, AvailabilityCalendar(default_cap=29),
        strategy="exact").tasks == ()
    assert len(solve_heterogeneous_tasks(
        with_setup, AvailabilityCalendar(default_cap=30),
        strategy="exact").tasks) == 1


def test_stage3_studyforge_09_availability_calendar_per_day():
    cal = AvailabilityCalendar(default_cap=50, caps={0: 20, 1: 100},
                               rest_days={2})
    assert cal.cap(0) == 20
    assert cal.cap(1) == 100
    assert cal.cap(2) == 0
    assert cal.cap(3) == 50
    tasks = [task(f"d{d}", "A", d, 30, 1.0) for d in range(4)]
    result = solve_heterogeneous_tasks(tasks, cal, strategy="exact")
    assert sorted(t.day for t in result.tasks) == [1, 3]
    for day, cost in result.cost_by_day.items():
        assert cost <= cal.cap(day)


def test_stage3_studyforge_09_ties_are_deterministic():
    tasks = [task("b", "B", 0, 25, 1.0), task("a", "A", 0, 25, 1.0),
             task("c", "C", 0, 25, 1.0)]
    cal = AvailabilityCalendar(default_cap=25)
    for strategy in ("density", "absolute", "exact"):
        first = solve_heterogeneous_tasks(tasks, cal, strategy=strategy)
        shuffled = solve_heterogeneous_tasks(
            list(reversed(tasks)), cal, strategy=strategy)
        assert [t.task_id for t in first.tasks] == ["a"]
        assert [t.task_id for t in shuffled.tasks] == ["a"]


def test_stage3_studyforge_09_exact_oracle_bound_refused():
    tasks = [task(f"t{i}", "A", i, 10, 1.0)
             for i in range(MAX_EXACT_TASKS + 1)]
    with pytest.raises(ValueError, match="exact"):
        solve_heterogeneous_tasks(
            tasks, AvailabilityCalendar(default_cap=100),
            strategy="exact")


def test_stage3_studyforge_09_template_and_calendar_validation():
    with pytest.raises(ValueError):
        ActivityTemplate("bad", minutes=10, min_minutes=15)
    with pytest.raises(ValueError):
        ActivityTemplate("bad", minutes=60, max_minutes=45)
    with pytest.raises(ValueError):
        ActivityTemplate("bad", minutes=0)
    with pytest.raises(ValueError):
        ActivityTemplate("bad", minutes=25, setup_minutes=-1)
    with pytest.raises(ValueError):
        ActivityTemplate("bad", minutes=25, effectiveness=0)
    with pytest.raises(ValueError):
        AvailabilityCalendar(default_cap=0)
    with pytest.raises(ValueError):
        AvailabilityCalendar(default_cap=50, caps={1: -5})
    ok = ActivityTemplate("drill", minutes=10, setup_minutes=2,
                          min_minutes=5, max_minutes=15,
                          effectiveness=0.6)
    assert ActivityTemplate.from_dict(ok.to_dict()) == ok
    cal = AvailabilityCalendar(default_cap=50, caps={1: 80},
                               rest_days={3})
    assert AvailabilityCalendar.from_dict(cal.to_dict()) == cal
    # JSON round trips stringify cap day keys; those still load.
    assert AvailabilityCalendar.from_dict(
        {"default_cap": 50, "caps": {"1": 80},
         "rest_days": [3]}) == cal


def test_stage3_studyforge_09_legacy_mode_reproduces_baseline():
    kw = dict(horizon=14, daily_cap=75, session_min=25,
              rest_days={6}, start_day=0)
    plan, obj = build_plan(topics(), **kw)
    legacy = build_plan_heterogeneous(topics(), templates=None, **kw)
    assert legacy.mode == "legacy"
    assert legacy.plan == plan
    assert legacy.objective_value == pytest.approx(obj)
    assert legacy.tasks
    assert all(t.minutes == 25 for t in legacy.tasks)
    assert all(t.setup_minutes == 0 for t in legacy.tasks)
    for day, cost in legacy.cost_by_day.items():
        assert cost <= 75
        assert day != 6


def test_stage3_studyforge_09_variable_lengths_respect_caps():
    templates = [
        ActivityTemplate("drill", minutes=10, setup_minutes=2,
                         min_minutes=5, max_minutes=15,
                         effectiveness=0.6),
        ActivityTemplate("deep", minutes=50, setup_minutes=5,
                         min_minutes=30, max_minutes=60,
                         effectiveness=1.5),
    ]
    cal = AvailabilityCalendar(default_cap=60, caps={0: 35, 1: 90},
                               rest_days={3})
    result = build_plan_heterogeneous(
        topics(), horizon=14, templates=templates, availability=cal,
        strategy="density", switch_minutes=5)
    assert result.mode == "heterogeneous"
    assert result.tasks
    assert {t.minutes for t in result.tasks} <= {10, 50}
    for day, cost in result.cost_by_day.items():
        assert cost <= cal.cap(day)
    assert 3 not in result.cost_by_day
    by_name = {t.name: t for t in topics()}
    for t in result.tasks:
        assert t.day < by_name[t.topic].latest_exam_day
    assert result.objective_value == pytest.approx(
        objective(topics(), result.plan, as_of=0))
    again = build_plan_heterogeneous(
        topics(), horizon=14, templates=templates, availability=cal,
        strategy="density", switch_minutes=5)
    assert again.to_dict() == result.to_dict()


def test_stage3_studyforge_09_candidates_carry_predicted_effect():
    templates = [ActivityTemplate("drill", minutes=10, setup_minutes=2,
                                  effectiveness=0.5),
                 ActivityTemplate("deep", minutes=50, setup_minutes=5,
                                  effectiveness=1.5)]
    cands = heterogeneous_candidates(
        topics(), horizon=14, templates=templates,
        availability=AvailabilityCalendar(default_cap=60,
                                          rest_days={3}))
    assert cands
    assert all(t.day != 3 for t in cands)
    same_slot = {(t.topic, t.day): {} for t in cands}
    for t in cands:
        same_slot[(t.topic, t.day)][t.template] = t
    pair = next(v for v in same_slot.values() if len(v) == 2)
    # Same topic and day: predicted gain scales with effectiveness,
    # so the deep task predicts three times the drill gain at a
    # visibly higher cost.
    assert pair["deep"].predicted_gain == pytest.approx(
        3.0 * pair["drill"].predicted_gain)
    assert pair["deep"].base_cost > pair["drill"].base_cost


def test_stage3_studyforge_09_strategy_comparison_with_exact():
    templates = [ActivityTemplate("drill", minutes=10, setup_minutes=2,
                                  effectiveness=0.6),
                 ActivityTemplate("deep", minutes=40, setup_minutes=5,
                                  effectiveness=1.4)]
    one = [PlanTopic("Alpha", [("E", 1.0, 3)], S=1.5,
                     last_review=None)]
    result = compare_heterogeneous_strategies(
        one, horizon=3, templates=templates,
        availability=AvailabilityCalendar(default_cap=45))
    assert set(result) == {"density", "absolute", "exact", "legacy"}
    assert result["exact"] is not None
    assert result["exact"].predicted_gain >= (
        result["density"].predicted_gain - 1e-12)
    assert result["exact"].predicted_gain >= (
        result["absolute"].predicted_gain - 1e-12)
    assert result["legacy"].mode == "legacy"
    for entry in result.values():
        assert entry.objective_value == pytest.approx(
            objective(one, entry.plan, as_of=0))


def test_stage3_studyforge_09_config_templates_and_availability(tmp_path):
    path = tmp_path / "exams.yaml"
    path.write_text(
        "daily_budget_minutes: 90\n"
        "session_minutes: 25\n"
        "activity_templates:\n"
        "  - name: drill\n"
        "    minutes: 10\n"
        "    setup_minutes: 2\n"
        "    min_minutes: 5\n"
        "    max_minutes: 15\n"
        "    effectiveness: 0.6\n"
        "  - name: deep\n"
        "    minutes: 50\n"
        "    setup_minutes: 5\n"
        "    effectiveness: 1.5\n"
        "availability:\n"
        "  default_cap: 90\n"
        "  caps:\n"
        "    0: 40\n"
        "    1: 120\n"
        "  rest_days: [6]\n"
        "exams:\n"
        "  - name: E\n"
        "    day: 14\n"
        "    topics:\n"
        "      - name: Alpha\n"
        "        difficulty: 3\n"
        "        weight: 1.0\n")
    cfg = st.load_config(str(path))
    assert [t["name"] for t in cfg["activity_templates"]] == [
        "drill", "deep"]
    assert cfg["availability"]["caps"] == {0: 40, 1: 120}
    assert cfg["availability"]["rest_days"] == [6]
    # A config without the new blocks loads exactly as before.
    plain = tmp_path / "plain.yaml"
    plain.write_text(
        "exams:\n"
        "  - name: E\n"
        "    day: 14\n"
        "    topics:\n"
        "      - name: Alpha\n"
        "        difficulty: 3\n"
        "        weight: 1.0\n")
    cfg2 = st.load_config(str(plain))
    assert cfg2["session_minutes"] == 25
    assert not cfg2.get("activity_templates")
    assert cfg2.get("availability") is None
    bad = tmp_path / "bad.yaml"
    bad.write_text(path.read_text().replace("minutes: 10", "minutes: 3"))
    with pytest.raises(ValueError):
        st.load_config(str(bad))


def test_stage3_studyforge_09_cli_compare_durations(tmp_path, capsys):
    exams = tmp_path / "exams.yaml"
    exams.write_text(
        "daily_budget_minutes: 60\n"
        "session_minutes: 25\n"
        "activity_templates:\n"
        "  - name: drill\n"
        "    minutes: 10\n"
        "    setup_minutes: 2\n"
        "    effectiveness: 0.6\n"
        "  - name: deep\n"
        "    minutes: 50\n"
        "    setup_minutes: 5\n"
        "    effectiveness: 1.5\n"
        "exams:\n"
        "  - name: E\n"
        "    day: 7\n"
        "    topics:\n"
        "      - name: Alpha\n"
        "        difficulty: 3\n"
        "        weight: 0.6\n"
        "      - name: Beta\n"
        "        difficulty: 2\n"
        "        weight: 0.4\n")
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", str(exams)])
    before = open(sp, "rb").read()
    capsys.readouterr()
    cli.main(["--state", sp, "compare-durations", "--today", "0",
              "--switch-minutes", "5"])
    out = capsys.readouterr().out
    assert "density" in out
    assert "absolute" in out
    assert "legacy" in out
    # The comparison is a read: the stored plan does not change.
    assert open(sp, "rb").read() == before
