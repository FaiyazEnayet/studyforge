"""Stage 3 studyforge A08: optimize for exam utility, not weight-scale
artifacts.

The planner objective used to sum raw weight times recall per binding,
so an exam whose topic weights happened to sum to 5 implicitly
dominated one whose weights summed to 1, independent of any stated
exam importance. This file pins the fix: per-exam normalized topic
weights q (each exam's weights divided by their sum) kept separate
from exam priority p, with J = sum_e p_e sum_t q_{e,t} R_{e,t};
opt-in min-readiness fairness with a floor; and a policy comparison
that reports the tradeoffs on the same instance.

Written before the implementation: the tests fail at collection on
the missing studyforge.utility module.
"""

import math
import os

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.dashboard import plan_data
from studyforge.explain import explain_plan
from studyforge.planner import (
    PlanTopic,
    build_plan,
    compare_policies,
    compare_to_exact,
    exam_readiness,
    objective,
    policy_measure,
)
from studyforge.utility import (
    POLICY_LEGACY,
    POLICY_MIN_READINESS,
    POLICY_NORMALIZED,
    UtilityPolicy,
    policy_from_config,
)

EXAMS = os.path.join(os.path.dirname(__file__), "..", "exams.yaml")

# One session on day 0 for a fresh difficulty-2 topic (S0 = 3/2):
# the first review is full learning, so S doubles to 3 and recall at
# exam day 7 is exactly exp(-7/3).
R_ONE_SESSION = math.exp(-7 / 3.0)


def _two_exam_topics(a_weights, b_weights, a_diff=2, b_diff=2):
    """Two exams on day 7, two topics each, one session a day max."""
    return [
        PlanTopic("A1", [("A", a_weights[0], 7)],
                  S=3.0 / a_diff, last_review=None),
        PlanTopic("A2", [("A", a_weights[1], 7)],
                  S=3.0 / a_diff, last_review=None),
        PlanTopic("B1", [("B", b_weights[0], 7)],
                  S=3.0 / b_diff, last_review=None),
        PlanTopic("B2", [("B", b_weights[1], 7)],
                  S=3.0 / b_diff, last_review=None),
    ]


def _weak_b_topics():
    """Exam B is weak: hard topics (difficulty 5) and low priority."""
    return _two_exam_topics((1.0, 1.0), (1.0, 1.0), a_diff=2, b_diff=5)


def _build(topics, policy=None, **kw):
    kw.setdefault("horizon", 7)
    kw.setdefault("daily_cap", 25)
    kw.setdefault("session_min", 25)
    kw.setdefault("rest_days", set())
    kw.setdefault("seed", 0)
    return build_plan(topics, policy=policy, **kw)


def test_stage3_studyforge_08_legacy_default_matches_hand_computed():
    tp = PlanTopic("T", [("E", 2.0, 7)], S=1.5, last_review=None)
    plan = {"T": [0]}
    assert objective([tp], plan) == pytest.approx(
        2.0 * R_ONE_SESSION, abs=1e-12)
    assert objective([tp], plan, policy=UtilityPolicy()) == pytest.approx(
        objective([tp], plan), abs=1e-12)


def test_stage3_studyforge_08_normalized_formula_known_answer():
    # One topic, one exam: q is 1 whatever the raw weight, so J is
    # exactly the declared priority times recall at the exam.
    for weight in (1.0, 4.0):
        tp = PlanTopic("T", [("E", weight, 7)], S=1.5, last_review=None)
        policy = UtilityPolicy(mode=POLICY_NORMALIZED,
                               priorities={"E": 2.0})
        assert objective([tp], {"T": [0]}, policy=policy) == pytest.approx(
            2.0 * R_ONE_SESSION, abs=1e-12)
    # Legacy still scores the raw weight.
    tp = PlanTopic("T", [("E", 4.0, 7)], S=1.5, last_review=None)
    assert objective([tp], {"T": [0]}) == pytest.approx(
        4.0 * R_ONE_SESSION, abs=1e-12)


def test_stage3_studyforge_08_within_exam_rescaling_keeps_allocation():
    base = _two_exam_topics((1.0, 1.0), (1.0, 1.0))
    scaled = _two_exam_topics((5.0, 5.0), (1.0, 1.0))
    policy = UtilityPolicy(mode=POLICY_NORMALIZED)
    plan_base, _ = _build(base, policy=policy)
    plan_scaled, _ = _build(scaled, policy=policy)
    assert plan_base == plan_scaled
    # The normalized objective of a fixed plan is scale invariant too.
    assert objective(scaled, plan_base, policy=policy) == pytest.approx(
        objective(base, plan_base, policy=policy), abs=1e-12)
    # The same rescaling DOES move the legacy allocation: that is the
    # artifact this unit removes.
    legacy_base, _ = _build(base)
    legacy_scaled, _ = _build(scaled)
    assert legacy_base != legacy_scaled


def test_stage3_studyforge_08_declared_priority_changes_allocation():
    topics = _two_exam_topics((1.0, 1.0), (1.0, 1.0))
    low, _ = _build(topics, policy=UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 1.0, "B": 1.0}))
    high, _ = _build(topics, policy=UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 5.0, "B": 1.0}))
    assert low != high
    read_low = exam_readiness(topics, low)
    read_high = exam_readiness(topics, high)
    assert read_high["A"] > read_low["A"]
    assert read_high["B"] < read_low["B"]


def test_stage3_studyforge_08_fairness_floor_lifts_weak_exam():
    topics = _weak_b_topics()
    plain_policy = UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 1.0, "B": 0.1})
    plan, _ = _build(topics, policy=plain_policy)
    # Without a floor the weak exam silently gets nothing.
    assert plan["B1"] == [] and plan["B2"] == []
    assert exam_readiness(topics, plan)["B"] == pytest.approx(0.0)
    floored = UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 1.0, "B": 0.1},
        fairness_floor=0.3)
    stats = {}
    plan2, _ = _build(topics, policy=floored, stats=stats)
    assert stats["floor_met"] is True
    readiness = exam_readiness(topics, plan2)
    assert readiness["B"] >= 0.3
    assert len(plan2["B1"]) + len(plan2["B2"]) >= 2
    # The floor is a real constraint, not a relabel: the weak exam
    # still counts when its readiness was already above the floor.
    easy = UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 1.0, "B": 1.0},
        fairness_floor=0.1)
    stats2 = {}
    plan3, _ = _build(_two_exam_topics((1.0, 1.0), (1.0, 1.0)),
                      policy=easy, stats=stats2)
    assert stats2["floor_met"] is True


def test_stage3_studyforge_08_min_readiness_policy_reports_min():
    topics = _weak_b_topics()
    policy = UtilityPolicy(
        mode=POLICY_MIN_READINESS, priorities={"A": 1.0, "B": 0.1})
    plan, obj = _build(topics, policy=policy)
    readiness = exam_readiness(topics, plan)
    assert obj == pytest.approx(min(readiness.values()), abs=1e-12)
    assert policy_measure(topics, plan, policy) == pytest.approx(
        min(readiness.values()), abs=1e-12)
    # Maximizing the minimum lifts the weak exam above what the plain
    # normalized plan gives it.
    plain, _ = _build(topics, policy=UtilityPolicy(
        mode=POLICY_NORMALIZED, priorities={"A": 1.0, "B": 0.1}))
    assert min(readiness.values()) > min(
        exam_readiness(topics, plain).values())


def test_stage3_studyforge_08_compare_policies_reports_pareto():
    topics = _two_exam_topics((5.0, 5.0), (1.0, 1.0))
    comp = compare_policies(topics, horizon=7, daily_cap=25,
                            session_min=25, rest_days=set())
    assert set(comp["policies"]) == {
        POLICY_LEGACY, POLICY_NORMALIZED, POLICY_MIN_READINESS}
    for name, entry in comp["policies"].items():
        assert set(entry["readiness"]) == {"A", "B"}
        assert 0.0 <= entry["readiness"]["A"] <= 1.0
        assert 0.0 <= entry["readiness"]["B"] <= 1.0
    # Dominance recomputed independently from the reported vectors.
    names = list(comp["policies"])
    for a in names:
        for b in names:
            if a == b:
                continue
            ra = comp["policies"][a]["readiness"]
            rb = comp["policies"][b]["readiness"]
            dominates = (all(ra[e] >= rb[e] for e in ("A", "B"))
                         and any(ra[e] > rb[e] for e in ("A", "B")))
            assert comp["policies"][a]["dominates"][b] == dominates
    # The legacy plan on this scale artifact is not the normalized
    # plan: the comparison shows a real tradeoff, not three copies.
    assert comp["policies"][POLICY_LEGACY]["plan"] != comp["policies"][
        POLICY_NORMALIZED]["plan"]


def test_stage3_studyforge_08_validation_rejects_bad_policy():
    with pytest.raises(ValueError):
        UtilityPolicy(mode="not-a-policy")
    with pytest.raises(ValueError):
        UtilityPolicy(mode=POLICY_NORMALIZED, priorities={"A": 0.0})
    with pytest.raises(ValueError):
        UtilityPolicy(mode=POLICY_NORMALIZED, priorities={"A": -2.0})
    with pytest.raises(ValueError):
        UtilityPolicy(mode=POLICY_NORMALIZED, fairness_floor=-0.1)
    with pytest.raises(ValueError):
        UtilityPolicy(mode=POLICY_NORMALIZED, fairness_floor=1.5)
    with pytest.raises(ValueError):
        UtilityPolicy(mode=POLICY_LEGACY, fairness_floor=0.3)
    cfg = {
        "daily_budget_minutes": 120,
        "session_minutes": 25,
        "rest_days": [],
        "exams": [{
            "name": "A", "day": 7, "priority": -1.0,
            "topics": [{"name": "T", "difficulty": 2, "weight": 1.0}],
        }],
    }
    with pytest.raises(ValueError):
        st.validate_config(cfg)
    cfg["exams"][0]["priority"] = 1.0
    cfg["utility"] = {"policy": "not-a-policy"}
    with pytest.raises(ValueError):
        st.validate_config(cfg)
    cfg["utility"] = {"policy": POLICY_LEGACY, "fairness_floor": 0.2}
    with pytest.raises(ValueError):
        st.validate_config(cfg)


def test_stage3_studyforge_08_deterministic_ties():
    topics = _two_exam_topics((1.0, 1.0), (1.0, 1.0))
    policy = UtilityPolicy(mode=POLICY_NORMALIZED)
    plan1, obj1 = _build(topics, policy=policy)
    plan2, obj2 = _build(topics, policy=policy)
    assert plan1 == plan2
    assert obj1 == obj2
    # Identical topics tie-break deterministically by name then day.
    twins = [
        PlanTopic("TwinA", [("E", 1.0, 7)], S=1.5, last_review=None),
        PlanTopic("TwinB", [("E", 1.0, 7)], S=1.5, last_review=None),
    ]
    p1, _ = _build(twins, policy=policy)
    p2, _ = _build(twins, policy=policy)
    assert p1 == p2


def test_stage3_studyforge_08_config_round_trip(tmp_path):
    yaml_text = (
        "daily_budget_minutes: 25\n"
        "session_minutes: 25\n"
        "rest_days: []\n"
        "utility:\n"
        "  policy: normalized\n"
        "  fairness_floor: 0.3\n"
        "exams:\n"
        "  - name: A\n"
        "    day: 7\n"
        "    priority: 2.0\n"
        "    topics:\n"
        "      - { name: Alpha, difficulty: 2, weight: 1.0 }\n"
        "  - name: B\n"
        "    day: 7\n"
        "    topics:\n"
        "      - { name: Beta, difficulty: 2, weight: 1.0 }\n"
    )
    path = tmp_path / "exams.yaml"
    path.write_text(yaml_text)
    cfg = st.load_config(str(path))
    assert cfg["exams"][0]["priority"] == 2.0
    assert cfg["exams"][1]["priority"] == 1.0
    policy = policy_from_config(cfg)
    assert policy.mode == POLICY_NORMALIZED
    assert policy.priorities == {"A": 2.0, "B": 1.0}
    assert policy.fairness_floor == 0.3
    state = st.new_state(cfg)
    assert state["config"]["exams"][0]["priority"] == 2.0
    assert state["config"]["utility"]["policy"] == POLICY_NORMALIZED
    data = plan_data(cfg, today=0, seed=0)
    assert data["utility_policy"]["policy"] == POLICY_NORMALIZED
    assert data["exam_summary"]["A"]["priority"] == 2.0
    assert data["exam_summary"]["A"]["weight_total"] == pytest.approx(1.0)
    assert data["exam_summary"]["B"]["priority"] == 1.0


def test_stage3_studyforge_08_old_config_still_loads_legacy(tmp_path):
    cfg = st.load_config(EXAMS)
    policy = policy_from_config(cfg)
    assert policy.mode == POLICY_LEGACY
    assert policy.fairness_floor is None
    # Normalized configs carry every exam's priority explicitly
    # (default 1.0), so the legacy policy still reads 1 everywhere.
    assert policy.priorities == {
        "Psychology Midterm": 1.0,
        "Physics I Midterm": 1.0,
        "Calculus III Final": 1.0,
    }


def test_stage3_studyforge_08_cli_plan_compare_and_what_if(tmp_path, capsys):
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", EXAMS, "--seed", "0",
              "--policy", "normalized"])
    out = capsys.readouterr().out
    assert "normalized" in out
    state = st.load_state(sp)
    assert state["config"]["utility"]["policy"] == "normalized"
    cli.main(["--state", sp, "compare-policies"])
    out = capsys.readouterr().out
    assert "legacy" in out and "normalized" in out
    assert "min_readiness" in out
    assert "Psychology Midterm" in out
    cli.main(["--state", sp, "what-if", "--day", "0",
              "--extra-minutes", "25", "--policy", "normalized"])
    out = capsys.readouterr().out
    assert "Baseline objective" in out


def test_stage3_studyforge_08_explain_uses_policy():
    topics = _two_exam_topics((1.0, 1.0), (1.0, 1.0))
    policy = UtilityPolicy(mode=POLICY_NORMALIZED,
                           priorities={"A": 2.0, "B": 1.0})
    plan, obj = _build(topics, policy=policy)
    expl = explain_plan(topics, plan, horizon=7, daily_cap=25,
                        session_min=25, rest_days=set(), policy=policy,
                        perturbations=False)
    assert expl["objective"] == pytest.approx(obj, abs=1e-12)
    assert expl["contributions"]["reconciliation"]["error"] == pytest.approx(
        0.0, abs=1e-9)
    assert expl["utility_policy"]["policy"] == POLICY_NORMALIZED


def test_stage3_studyforge_08_exact_oracle_accepts_policy():
    # A small domain (2 topics, 5 days, 10 slots) inside the oracle
    # bound, planned under the normalized policy.
    topics = [
        PlanTopic("A1", [("A", 1.0, 5)], S=1.5, last_review=None),
        PlanTopic("B1", [("B", 1.0, 5)], S=1.5, last_review=None),
    ]
    policy = UtilityPolicy(mode=POLICY_NORMALIZED)
    comp = compare_to_exact(topics, horizon=5, daily_cap=25,
                            session_min=25, rest_days=set(), policy=policy)
    assert comp.feasible is True
    assert comp.absolute_gap >= -1e-9
    assert comp.plan_objective <= comp.optimal_objective + 1e-9


def test_stage3_studyforge_08_legacy_example_plan_unchanged():
    cfg = st.load_config(EXAMS)
    data = plan_data(cfg, today=0, seed=0)
    assert data["n_sessions"] == 72
    assert data["objective"] == pytest.approx(2.312646, abs=1e-6)
    assert data["utility_policy"]["policy"] == POLICY_LEGACY
