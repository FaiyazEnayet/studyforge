"""Stage 3 A08: optimize for exam utility, not weight-scale artifacts.

The planner objective used to sum raw weight times recall across
every exam binding, so an exam whose topic weights happened to sum
to five quietly dominated an exam whose weights summed to one. These
tests pin the fix: per-exam normalized topic weights plus an explicit
exam priority, with min-readiness and lexicographic fairness as
opt-in policies, a fairness floor, and an objective policy
comparison on one instance. The legacy weighted sum stays the
default, and older configs and states keep loading unchanged.
"""

import json
import os

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.dashboard import plan_data
from studyforge.planner import (
    ObjectivePolicy,
    PlanTopic,
    build_plan,
    compare_policies,
    exam_readiness,
    exact_oracle,
    objective,
    simulate,
)


# Two exams on the same day, competing for one 25-minute session a
# day over seven days. The Strong topics hold recall well (S=5) and
# the Weak topics forget fast (S=0.5), so the two exams fight over
# the same scarce minutes.
def two_exam_topics(strong_weight=0.5, weak_weight=0.5):
    return [
        PlanTopic("S1", [("Strong", strong_weight, 7)], S=5.0,
                  last_review=None),
        PlanTopic("S2", [("Strong", strong_weight, 7)], S=5.0,
                  last_review=None),
        PlanTopic("W1", [("Weak", weak_weight, 7)], S=0.5,
                  last_review=None),
        PlanTopic("W2", [("Weak", weak_weight, 7)], S=0.5,
                  last_review=None),
    ]


# The same shape, but the Weak topics forget so fast (S=0.3) that a
# plain weighted plan gives the Weak exam no session at all: the
# starvation case the fairness work has to fix.
def starving_topics():
    topics = [
        PlanTopic(f"S{i}", [("Strong", 0.25, 7)], S=5.0,
                  last_review=None)
        for i in (1, 2, 3, 4)
    ]
    topics += [
        PlanTopic(f"W{i}", [("Weak", 0.5, 7)], S=0.3,
                  last_review=None)
        for i in (1, 2)
    ]
    return topics


KW = dict(horizon=7, daily_cap=25, session_min=25, rest_days=set(),
          seed=0)


def sessions_for(plan, names):
    return sum(len(plan[n]) for n in names)


def test_legacy_objective_is_raw_weight_sum():
    topics = [
        PlanTopic("A1", [("A", 2.0, 7)], S=2.0, last_review=None),
        PlanTopic("A2", [("A", 3.0, 7)], S=2.0, last_review=None),
        PlanTopic("B1", [("B", 1.0, 7)], S=2.0, last_review=None),
    ]
    plan = {"A1": [6], "A2": [], "B1": [6]}
    recalls = {}
    for tp in topics:
        recalls[tp.name] = simulate(tp, plan[tp.name])[1][0]
    expected = (2.0 * recalls["A1"] + 3.0 * recalls["A2"]
                + 1.0 * recalls["B1"])
    assert objective(topics, plan) == pytest.approx(expected)
    assert objective(topics, plan,
                     policy=ObjectivePolicy.legacy()) == pytest.approx(
                         expected)


def test_normalized_objective_formula():
    topics = [
        PlanTopic("A1", [("A", 2.0, 7)], S=2.0, last_review=None),
        PlanTopic("A2", [("A", 3.0, 7)], S=2.0, last_review=None),
        PlanTopic("B1", [("B", 1.0, 7)], S=2.0, last_review=None),
    ]
    plan = {"A1": [6], "A2": [], "B1": [6]}
    recalls = {}
    for tp in topics:
        recalls[tp.name] = simulate(tp, plan[tp.name])[1][0]
    # Exam A normalizes 2 and 3 to 0.4 and 0.6; exam B has one
    # topic, so its normalized weight is 1. Priorities 2 and 1.
    expected = (2.0 * (0.4 * recalls["A1"] + 0.6 * recalls["A2"])
                + 1.0 * recalls["B1"])
    policy = ObjectivePolicy.normalized(
        priorities=(("A", 2.0), ("B", 1.0)))
    assert objective(topics, plan, policy=policy) == pytest.approx(
        expected)


def test_legacy_rescaling_changes_allocation():
    # The fixture discriminates: scaling one exam's weights fivefold
    # moves sessions under the legacy sum.
    plain, _ = build_plan(two_exam_topics(), **KW)
    scaled, _ = build_plan(two_exam_topics(strong_weight=2.5), **KW)
    assert plain != scaled


def test_within_exam_rescaling_keeps_normalized_allocation():
    policy = ObjectivePolicy.normalized()
    plain, _ = build_plan(two_exam_topics(), policy=policy, **KW)
    scaled, _ = build_plan(two_exam_topics(strong_weight=2.5),
                           policy=policy, **KW)
    assert plain == scaled
    # The normalized plan on the scaled weights is the same plan the
    # unscaled weights produce: only the within-exam shares matter.
    assert sessions_for(plain, ("S1", "S2")) == sessions_for(
        scaled, ("S1", "S2"))


def test_exam_priority_changes_allocation():
    base, _ = build_plan(two_exam_topics(),
                         policy=ObjectivePolicy.normalized(), **KW)
    boosted, _ = build_plan(
        two_exam_topics(),
        policy=ObjectivePolicy.normalized(
            priorities=(("Weak", 5.0),)), **KW)
    assert sessions_for(boosted, ("W1", "W2")) > sessions_for(
        base, ("W1", "W2"))
    assert sessions_for(boosted, ("S1", "S2")) < sessions_for(
        base, ("S1", "S2"))


def test_normalized_plan_matches_legacy_when_weights_sum_to_one():
    # With every exam's weights already summing to one and every
    # priority at one, normalized and legacy score every plan the
    # same, so they must build the same plan.
    legacy, _ = build_plan(two_exam_topics(), **KW)
    normalized, _ = build_plan(
        two_exam_topics(), policy=ObjectivePolicy.normalized(), **KW)
    assert legacy == normalized


def test_min_readiness_lifts_weakest_exam():
    topics = starving_topics()
    plain, _ = build_plan(topics,
                          policy=ObjectivePolicy.normalized(), **KW)
    assert sessions_for(plain, ("W1", "W2")) == 0
    assert exam_readiness(topics, plain)["Weak"] == pytest.approx(0.0)
    fair, _ = build_plan(
        topics, policy=ObjectivePolicy(mode="min_readiness"), **KW)
    assert sessions_for(fair, ("W1", "W2")) >= 2
    assert (exam_readiness(topics, fair)["Weak"]
            > exam_readiness(topics, plain)["Weak"])
    assert (min(exam_readiness(topics, fair).values())
            > min(exam_readiness(topics, plain).values()))


def test_lexicographic_lifts_weakest_exam():
    topics = starving_topics()
    plain, _ = build_plan(topics,
                          policy=ObjectivePolicy.normalized(), **KW)
    lex, _ = build_plan(
        topics, policy=ObjectivePolicy(mode="lexicographic"), **KW)
    assert sessions_for(lex, ("W1", "W2")) >= 1
    assert (min(exam_readiness(topics, lex).values())
            >= min(exam_readiness(topics, plain).values()))


def test_fairness_floor_keeps_weak_exam():
    topics = starving_topics()
    stats = {}
    plan, _ = build_plan(
        topics,
        policy=ObjectivePolicy.normalized(fairness_floor=0.2),
        stats=stats, **KW)
    assert stats["floor_met"] is True
    assert stats["min_readiness"] >= 0.2 - 1e-9
    assert sessions_for(plan, ("W1", "W2")) >= 1
    assert exam_readiness(topics, plan)["Weak"] >= 0.2 - 1e-9


def test_unreachable_fairness_floor_reports_honestly():
    topics = starving_topics()
    stats = {}
    plan, _ = build_plan(
        topics,
        policy=ObjectivePolicy.normalized(fairness_floor=0.95),
        stats=stats, **KW)
    assert stats["floor_met"] is False
    # The plan is still a usable plan: it respects the daily cap.
    assert sum(len(v) for v in plan.values()) <= 7
    assert stats["min_readiness"] < 0.95


def test_fairness_floor_zero_needs_no_boost():
    topics = starving_topics()
    stats = {}
    plan, _ = build_plan(
        topics,
        policy=ObjectivePolicy.normalized(fairness_floor=0.0),
        stats=stats, **KW)
    assert stats["floor_met"] is True
    assert stats["floor_rounds"] == 0
    plain, _ = build_plan(topics,
                          policy=ObjectivePolicy.normalized(), **KW)
    assert plan == plain


def test_policy_validation():
    with pytest.raises(ValueError, match="unknown objective mode"):
        ObjectivePolicy(mode="nope")
    with pytest.raises(ValueError, match="priority"):
        ObjectivePolicy.normalized(priorities=(("A", 0.0),))
    with pytest.raises(ValueError, match="priority"):
        ObjectivePolicy.normalized(priorities=(("A", -1.0),))
    with pytest.raises(ValueError, match="fairness floor"):
        ObjectivePolicy.normalized(fairness_floor=1.5)
    with pytest.raises(ValueError, match="fairness floor"):
        ObjectivePolicy.normalized(fairness_floor=-0.1)
    with pytest.raises(ValueError, match="version"):
        ObjectivePolicy.from_dict({"mode": "legacy", "version": 99})


def test_unknown_exam_priority_rejected():
    topics = two_exam_topics()
    policy = ObjectivePolicy.normalized(priorities=(("Nope", 2.0),))
    with pytest.raises(ValueError, match="unknown exam"):
        build_plan(topics, policy=policy, **KW)


def test_deterministic_under_policy():
    topics = two_exam_topics()
    kw = dict(KW, policy=ObjectivePolicy.normalized(
        priorities=(("Weak", 3.0),)))
    p1, o1 = build_plan(topics, **kw)
    p2, o2 = build_plan(topics, **kw)
    assert p1 == p2
    assert o1 == pytest.approx(o2)
    kw_min = dict(KW, policy=ObjectivePolicy(mode="min_readiness"))
    q1, r1 = build_plan(topics, **kw_min)
    q2, r2 = build_plan(topics, **kw_min)
    assert q1 == q2
    assert r1 == pytest.approx(r2)


def test_objective_as_of_with_policy():
    topics = [
        PlanTopic("A1", [("Early", 0.5, 3)], S=2.0, last_review=None),
        PlanTopic("B1", [("Late", 0.5, 7)], S=2.0, last_review=None),
    ]
    plan = {"A1": [2], "B1": [6]}
    policy = ObjectivePolicy.normalized()
    full = objective(topics, plan, policy=policy)
    after_early = objective(topics, plan, as_of=3, policy=policy)
    assert after_early < full
    assert after_early == pytest.approx(
        objective(topics, plan, as_of=3,
                  policy=ObjectivePolicy.legacy()) * 2.0)
    # Only the Late exam counts after day 3, and its normalized
    # weight is 1 while its legacy weight is 0.5.


def test_exam_readiness_is_normalized_and_policy_free():
    topics = two_exam_topics(strong_weight=2.5)
    plan, _ = build_plan(topics, **KW)
    ready = exam_readiness(topics, plan)
    assert set(ready) == {"Strong", "Weak"}
    assert all(0.0 <= v <= 1.0 for v in ready.values())
    # Readiness is the normalized weighted recall, so the same plan
    # scores the same when the within-exam weights are rescaled
    # (up to floating-point association order).
    plain_topics = two_exam_topics()
    assert exam_readiness(plain_topics, plan) == pytest.approx(ready)


def test_compare_policies_same_instance():
    topics = starving_topics()
    result = compare_policies(topics, **KW)
    assert set(result["policies"]) == {
        "legacy", "normalized", "min_readiness", "lexicographic"}
    total_sessions = sum(len(v) for v in
                         build_plan(topics, **KW)[0].values())
    for mode, entry in result["policies"].items():
        assert entry["plan"]
        assert set(entry["readiness"]) == {"Strong", "Weak"}
        assert all(0.0 <= v <= 1.0 for v in entry["readiness"].values())
        # Sessions per exam add up to the sessions in that plan.
        assert (sum(entry["sessions_per_exam"].values())
                == sum(len(v) for v in entry["plan"].values()))
        assert sum(entry["sessions_per_exam"].values()) <= total_sessions
        # Every entry reports its own objective and its score under
        # every other policy's objective, recomputed here for one.
        assert entry["objectives"]["legacy"] == pytest.approx(
            objective(topics, entry["plan"]))
    min_ready = {
        mode: min(entry["readiness"].values())
        for mode, entry in result["policies"].items()
    }
    assert min_ready["min_readiness"] >= min_ready["normalized"]
    assert min_ready["min_readiness"] >= min_ready["legacy"]
    assert result["exams"] == ["Strong", "Weak"]


def test_compare_policies_cross_scores_are_honest():
    topics = two_exam_topics()
    result = compare_policies(topics, **KW)
    entry = result["policies"]["normalized"]
    policy = ObjectivePolicy.normalized()
    assert entry["objectives"]["normalized"] == pytest.approx(
        objective(topics, entry["plan"], policy=policy))
    assert entry["objective"] == pytest.approx(
        entry["objectives"]["normalized"])


def test_exact_oracle_refuses_non_additive_policy():
    topics = two_exam_topics()
    with pytest.raises(ValueError, match="additive"):
        exact_oracle(topics, horizon=7, daily_cap=25, session_min=25,
                     rest_days=set(),
                     policy=ObjectivePolicy(mode="min_readiness"))


TWO_EXAM_YAML = """\
daily_budget_minutes: 25
session_minutes: 25
rest_days: []
objective_policy: normalized
fairness_floor: 0.2
exams:
  - name: "Strong"
    day: 7
    priority: 1.0
    topics:
      - { name: "S1", difficulty: 2, weight: 0.5 }
      - { name: "S2", difficulty: 2, weight: 0.5 }
  - name: "Weak"
    day: 7
    priority: 3.0
    topics:
      - { name: "W1", difficulty: 2, weight: 0.5 }
      - { name: "W2", difficulty: 2, weight: 0.5 }
"""


def test_config_accepts_priorities_and_policy(tmp_path):
    path = tmp_path / "exams.yaml"
    path.write_text(TWO_EXAM_YAML)
    cfg = st.load_config(str(path))
    assert cfg["objective_policy"] == "normalized"
    assert cfg["fairness_floor"] == pytest.approx(0.2)
    by_name = {ex["name"]: ex for ex in cfg["exams"]}
    assert by_name["Weak"]["priority"] == pytest.approx(3.0)
    assert by_name["Strong"]["priority"] == pytest.approx(1.0)
    policy = st.policy_from_config(cfg)
    assert policy.mode == "normalized"
    assert policy.priority("Weak") == pytest.approx(3.0)
    assert policy.fairness_floor == pytest.approx(0.2)


def test_config_defaults_are_legacy(tmp_path):
    path = tmp_path / "exams.yaml"
    path.write_text(
        "daily_budget_minutes: 25\nsession_minutes: 25\n"
        "exams:\n"
        "  - name: \"A\"\n    day: 7\n"
        "    topics:\n"
        "      - { name: \"T1\", difficulty: 2, weight: 0.5 }\n")
    cfg = st.load_config(str(path))
    policy = st.policy_from_config(cfg)
    assert policy.mode == "legacy"
    assert policy.priority("A") == pytest.approx(1.0)
    assert policy.fairness_floor is None


def test_config_rejects_bad_priority_and_policy(tmp_path):
    bad_priority = TWO_EXAM_YAML.replace("priority: 3.0",
                                         "priority: 0")
    path = tmp_path / "exams.yaml"
    path.write_text(bad_priority)
    with pytest.raises(ValueError, match="priority"):
        st.load_config(str(path))
    bad_policy = TWO_EXAM_YAML.replace("objective_policy: normalized",
                                       "objective_policy: bogus")
    path.write_text(bad_policy)
    with pytest.raises(ValueError, match="objective"):
        st.load_config(str(path))
    bad_floor = TWO_EXAM_YAML.replace("fairness_floor: 0.2",
                                      "fairness_floor: 2")
    path.write_text(bad_floor)
    with pytest.raises(ValueError, match="fairness floor"):
        st.load_config(str(path))


def test_new_state_stores_policy_and_old_state_migrates(tmp_path):
    path = tmp_path / "exams.yaml"
    path.write_text(TWO_EXAM_YAML)
    cfg = st.load_config(str(path))
    state = st.new_state(cfg)
    assert st.policy_from_state(state).mode == "normalized"
    assert st.policy_from_state(state).priority("Weak") == pytest.approx(
        3.0)
    assert state["objective_policy"]["version"] == 1
    by_name = {ex["name"]: ex for ex in state["config"]["exams"]}
    assert by_name["Weak"]["priority"] == pytest.approx(3.0)
    # A state written before policies existed has none of these
    # fields and still loads as the legacy default.
    legacy = dict(state)
    legacy.pop("objective_policy")
    legacy["config"] = dict(legacy["config"])
    legacy["config"].pop("objective_policy", None)
    legacy["config"].pop("fairness_floor", None)
    legacy["config"]["exams"] = [dict(ex) for ex in
                                 legacy["config"]["exams"]]
    for ex in legacy["config"]["exams"]:
        ex.pop("priority", None)
    assert st.policy_from_state(legacy).mode == "legacy"
    st.validate_state(st.migrate_state(legacy))


def test_validate_state_rejects_bad_stored_policy(tmp_path):
    path = tmp_path / "exams.yaml"
    path.write_text(TWO_EXAM_YAML)
    state = st.new_state(st.load_config(str(path)))
    bad = json.loads(json.dumps(state))
    bad["objective_policy"] = {"mode": "bogus", "version": 1,
                               "priorities": {}, "fairness_floor": None}
    with pytest.raises(ValueError, match="objective"):
        st.validate_state(bad)
    bad = json.loads(json.dumps(state))
    bad["objective_policy"]["fairness_floor"] = 1.2
    with pytest.raises(ValueError, match="fairness floor"):
        st.validate_state(bad)
    bad = json.loads(json.dumps(state))
    bad["config"]["exams"][0]["priority"] = 0
    with pytest.raises(ValueError, match="priority"):
        st.validate_state(bad)


def test_dashboard_exam_summary_carries_policy(tmp_path):
    config = {
        "daily_budget_minutes": 25,
        "session_minutes": 25,
        "rest_days": [],
        "exams": [
            {"name": "Strong", "day": 7, "priority": 1.0, "topics": [
                {"name": "S1", "difficulty": 2, "weight": 0.5},
                {"name": "S2", "difficulty": 2, "weight": 0.5}]},
            {"name": "Weak", "day": 7, "priority": 3.0, "topics": [
                {"name": "W1", "difficulty": 2, "weight": 0.5},
                {"name": "W2", "difficulty": 2, "weight": 0.5}]},
        ],
    }
    for policy in (ObjectivePolicy.legacy(),
                   ObjectivePolicy.normalized(
                       priorities=(("Weak", 3.0),))):
        data = plan_data(config, policy=policy)
        summary = data["exam_summary"]
        assert summary["Weak"]["priority"] == pytest.approx(3.0)
        assert summary["Strong"]["priority"] == pytest.approx(1.0)
        total = sum(e["objective_contribution"]
                    for e in summary.values())
        assert total == pytest.approx(data["objective"])
        assert data["policy"]["mode"] == policy.mode


def test_cli_plan_what_if_and_compare(tmp_path, capsys):
    exams = tmp_path / "exams.yaml"
    exams.write_text(TWO_EXAM_YAML)
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", str(exams),
              "--objective", "normalized",
              "--exam-priority", "Weak=5"])
    state = st.load_state(sp)
    assert state["objective_policy"]["mode"] == "normalized"
    assert st.policy_from_state(state).priority("Weak") == pytest.approx(
        5.0)
    out = capsys.readouterr().out
    assert "normalized" in out
    cli.main(["--state", sp, "what-if", "--day", "1",
              "--extra-minutes", "25", "--objective", "normalized"])
    out = capsys.readouterr().out
    assert "Baseline objective" in out
    cli.main(["--state", sp, "compare"])
    out = capsys.readouterr().out
    for mode in ("legacy", "normalized", "min-readiness",
                 "lexicographic"):
        assert mode in out
    assert "Strong" in out and "Weak" in out


def test_cli_bad_priority_flag(tmp_path):
    exams = tmp_path / "exams.yaml"
    exams.write_text(TWO_EXAM_YAML)
    sp = str(tmp_path / "state.json")
    with pytest.raises(SystemExit):
        cli.main(["--state", sp, "plan", "--exams", str(exams),
                  "--exam-priority", "Weak"])
