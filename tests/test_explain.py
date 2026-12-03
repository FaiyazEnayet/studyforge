"""Stage 3 A14: sensitivity, explanation and value-of-information
diagnostics.

The explanation of a plan must reconcile exactly to the objective J,
be deterministic as JSON, rerun the actual objective for every
perturbation, name its ties the way the solver comparator does, and
make no causal claims. The tests below check each of those against
independent recomputation through planner.objective, never against
the explanation module's own arithmetic.
"""
import json

import pytest

from studyforge.explain import explain_plan, explain_plan_json
from studyforge.planner import (
    MIN_GAIN,
    PlanTopic,
    build_plan,
    objective,
)


def _topics():
    return [
        PlanTopic("alpha", [("Midterm", 1.0, 5)], S=2.0, last_review=0,
                  difficulty=3),
        PlanTopic("beta", [("Midterm", 1.0, 5), ("Final", 0.5, 10)],
                  S=3.0, last_review=0, difficulty=3),
    ]


def _explain(topics=None, plan=None, **kwargs):
    topics = _topics() if topics is None else topics
    if plan is None:
        plan, _ = build_plan(topics, 10, 25, 25, set())
    kwargs.setdefault("horizon", 10)
    kwargs.setdefault("daily_cap", 25)
    kwargs.setdefault("session_min", 25)
    kwargs.setdefault("rest_days", set())
    return explain_plan(topics, plan, **kwargs)


def test_contributions_reconcile_to_objective():
    topics = _topics()
    plan, J = build_plan(topics, 10, 25, 25, set())
    ex = _explain(topics, plan)
    assert ex["objective"] == pytest.approx(J, abs=1e-12)
    by_topic = sum(t["total"] for t in ex["contributions"]["by_topic"])
    by_exam = sum(e["total"] for e in ex["contributions"]["by_exam"])
    assert by_topic == pytest.approx(J, abs=1e-9)
    assert by_exam == pytest.approx(J, abs=1e-9)
    assert ex["contributions"]["reconciliation"]["reconciles"] is True
    assert ex["contributions"]["reconciliation"]["error"] <= 1e-9
    # Hand check: the Final exam total is beta's Final binding alone.
    final = [e for e in ex["contributions"]["by_exam"]
             if e["exam"] == "Final"][0]
    beta_final = [b for b in ex["contributions"]["by_topic"][1]
                  ["recall_by_exam"] if b["exam"] == "Final"][0]
    assert final["total"] == pytest.approx(beta_final["contribution"],
                                           abs=1e-12)


def test_explanation_json_is_deterministic():
    topics = _topics()
    plan, _ = build_plan(topics, 10, 25, 25, set())
    first = explain_plan_json(topics, plan, 10, 25, 25, set())
    second = explain_plan_json(topics, plan, 10, 25, 25, set())
    assert first == second
    assert json.loads(first) == json.loads(second)
    # Rebuilt from a fresh explain call, the dict matches too.
    assert json.loads(first) == _explain(topics, plan)


def test_perturbations_rerun_the_actual_objective():
    topics = _topics()
    plan, J = build_plan(topics, 10, 25, 25, set())
    ex = _explain(topics, plan)
    assert ex["perturbations"], "a plan needs at least one perturbation"
    for p in ex["perturbations"]:
        assert p["fixed_plan_objective_change"] == pytest.approx(
            p["fixed_plan_objective"] - J, abs=1e-12)
        assert p["adaptation_value"] == pytest.approx(
            p["replanned_objective"] - p["fixed_plan_objective"],
            abs=1e-12)
    # One entry checked end to end against a direct recompute: raise
    # alpha's stability 10 percent and score the same plan.
    entry = [p for p in ex["perturbations"]
             if p["parameter"] == "S:alpha"
             and p["direction"] == "+10%"][0]
    perturbed = [
        PlanTopic("alpha", [("Midterm", 1.0, 5)], S=2.0 * 1.1,
                  last_review=0, difficulty=3),
        PlanTopic("beta", [("Midterm", 1.0, 5), ("Final", 0.5, 10)],
                  S=3.0, last_review=0, difficulty=3),
    ]
    assert entry["fixed_plan_objective"] == pytest.approx(
        objective(perturbed, plan), abs=1e-12)
    replanned, replanned_J = build_plan(perturbed, 10, 25, 25, set())
    assert entry["replanned_objective"] == pytest.approx(
        replanned_J, abs=1e-12)
    assert entry["plan_changed"] == (replanned != plan)


def test_no_causal_claims():
    topics = _topics()
    plan, _ = build_plan(topics, 10, 25, 25, set())
    text = explain_plan_json(topics, plan, 10, 25, 25, set())
    notes = json.loads(text)["notes"]
    assert any("no causal claim" in n for n in notes)
    for forbidden in ("causes the grade", "will improve your grade",
                      "guarantees", "proves that"):
        assert forbidden not in text


def test_marginal_values_match_direct_recompute():
    topics = _topics()
    plan, J = build_plan(topics, 10, 25, 25, set())
    ex = _explain(topics, plan)
    last = ex["marginal"]["last_accepted_session"]
    assert last is not None
    dropped = {k: list(v) for k, v in plan.items()}
    dropped[last["topic"]].remove(last["day"])
    assert last["drop_loss"] == pytest.approx(
        J - objective(topics, dropped), abs=1e-12)
    first = ex["marginal"]["first_rejected_session"]
    assert first is not None
    added = {k: list(v) for k, v in plan.items()}
    added[first["topic"]].append(first["day"])
    assert first["gain"] == pytest.approx(
        objective(topics, added) - J, abs=1e-12)
    # The planner leaves no positive-gain add on the table.
    assert first["gain"] <= MIN_GAIN
    # The last accepted session is the cheapest one to drop: no other
    # single session costs less to lose.
    losses = []
    for name, days in plan.items():
        for d in days:
            trial = {k: list(v) for k, v in plan.items()}
            trial[name].remove(d)
            losses.append(J - objective(topics, trial))
    assert last["drop_loss"] == pytest.approx(min(losses), abs=1e-12)


def test_tie_reason_visible_and_consistent_with_solver():
    # Two identical topics: the best rejected adds tie exactly, and
    # the solver comparator (topic name, then day, 1e-12 threshold)
    # is the rule the explanation must name.
    topics = [
        PlanTopic("alpha", [("Midterm", 1.0, 5)], S=2.0, last_review=0,
                  difficulty=3),
        PlanTopic("beta", [("Midterm", 1.0, 5)], S=2.0, last_review=0,
                  difficulty=3),
    ]
    plan = {"alpha": [0], "beta": [0]}
    J = objective(topics, plan)
    ex = explain_plan(topics, plan, 5, 50, 25, set())
    first = ex["marginal"]["first_rejected_session"]
    assert first["tie"] is True
    assert len(first["tied_candidates"]) >= 2
    assert "1e-12" in first["tie_reason"]
    assert "topic name" in first["tie_reason"]
    # Independent check of the tie: recompute every feasible add gain
    # and confirm the tied set is exactly the max-gain set.
    used = {}
    for days in plan.values():
        for d in days:
            used[d] = used.get(d, 0) + 25
    gains = {}
    for tp in topics:
        for d in range(0, 5):
            if used.get(d, 0) + 25 > 50:
                continue
            if plan[tp.name].count(d) >= 2:
                continue
            trial = {k: list(v) for k, v in plan.items()}
            trial[tp.name].append(d)
            gains[(tp.name, d)] = objective(topics, trial) - J
    best = max(gains.values())
    expected = sorted(k for k, g in gains.items()
                      if abs(g - best) <= MIN_GAIN)
    got = sorted((c["topic"], c["day"])
                 for c in first["tied_candidates"])
    assert got == expected


def test_binding_deadlines():
    topics = _topics()
    plan = {"alpha": [4], "beta": [2]}
    ex = _explain(topics, plan)
    deadlines = {(d["topic"], d["exam"]): d
                 for d in ex["binding"]["deadlines"]}
    alpha_mid = deadlines[("alpha", "Midterm")]
    assert alpha_mid["last_session_day"] == 4
    assert alpha_mid["slack_days"] == 0
    assert alpha_mid["binding"] is True
    beta_mid = deadlines[("beta", "Midterm")]
    assert beta_mid["last_session_day"] == 2
    assert beta_mid["slack_days"] == 2
    assert beta_mid["binding"] is False
    beta_final = deadlines[("beta", "Final")]
    assert beta_final["sessions_before_deadline"] == 1
    assert beta_final["binding"] is False


def test_full_days_listed():
    topics = _topics()
    plan = {"alpha": [0], "beta": [1]}
    ex = _explain(topics, plan)
    full = {(d["day"], d["used_minutes"], d["cap_minutes"])
            for d in ex["binding"]["full_days"]}
    assert (0, 25, 25) in full
    assert (1, 25, 25) in full


def test_displaced_alternative_arithmetic():
    topics = [
        PlanTopic("alpha", [("Midterm", 1.0, 5)], S=2.0, last_review=0,
                  difficulty=3),
        PlanTopic("beta", [("Midterm", 1.0, 5)], S=2.0, last_review=0,
                  difficulty=3),
    ]
    plan, J = build_plan(topics, 5, 25, 25, set())
    ex = explain_plan(topics, plan, 5, 25, 25, set())
    alt = ex["marginal"]["displaced_alternative"]
    assert alt is not None
    # Net value must equal the objective of the swapped plan minus J,
    # recomputed directly.
    swapped = {k: list(v) for k, v in plan.items()}
    swapped[alt["displaced_session"]["topic"]].remove(
        alt["displaced_session"]["day"])
    swapped[alt["candidate"]["topic"]].append(alt["candidate"]["day"])
    assert alt["net_value"] == pytest.approx(
        objective(topics, swapped) - J, abs=1e-12)
    assert alt["net_value"] == pytest.approx(
        alt["gain"] - alt["displacement_loss"], abs=1e-12)


def test_value_of_information_matches_replanned_minus_fixed():
    topics = _topics()
    plan, _ = build_plan(topics, 10, 25, 25, set())
    ex = _explain(topics, plan)
    voi = ex["value_of_information"]
    for entry in voi["by_parameter"]:
        members = [p for p in ex["perturbations"]
                   if p["parameter"] == entry["parameter"]]
        assert entry["max_adaptation_value"] == pytest.approx(
            max(p["adaptation_value"] for p in members), abs=1e-12)
    assert voi["largest"]["max_adaptation_value"] == pytest.approx(
        max(e["max_adaptation_value"] for e in voi["by_parameter"]),
        abs=1e-12)
    # More stability helps the same plan under this model: the +10%
    # fixed-plan objective sits above the -10% one.
    fixed = {p["direction"]: p["fixed_plan_objective"]
             for p in ex["perturbations"] if p["parameter"] == "S:alpha"}
    assert fixed["+10%"] >= fixed["-10%"]


def test_as_of_excludes_past_exam_but_reconciliation_holds():
    topics = _topics()
    plan, J = build_plan(topics, 10, 25, 25, set())
    ex = explain_plan(topics, plan, 10, 25, 25, set(), as_of=6)
    assert ex["objective"] == pytest.approx(
        objective(topics, plan, as_of=6), abs=1e-12)
    assert ex["contributions"]["reconciliation"]["reconciles"] is True
    midterm = [e for e in ex["contributions"]["by_exam"]
               if e["exam"] == "Midterm"][0]
    assert midterm["counts_toward_objective"] is False
    assert midterm["total"] == 0.0
    final = [e for e in ex["contributions"]["by_exam"]
             if e["exam"] == "Final"][0]
    assert final["counts_toward_objective"] is True


def test_empty_plan_explains():
    topics = _topics()
    ex = _explain(topics, {})
    assert ex["marginal"]["last_accepted_session"] is None
    first = ex["marginal"]["first_rejected_session"]
    assert first is not None
    assert first["gain"] > 0
    assert ex["contributions"]["reconciliation"]["reconciles"] is True


def test_unavailable_recall_marked_not_fabricated():
    # A topic whose logged history cannot rebuild the as-of state
    # (latest recorded event predates last_review) has no recall
    # estimate at its exam: the explanation marks it unavailable
    # and contributes zero instead of inventing a number.
    topics = [
        PlanTopic("alpha", [("Midterm", 1.0, 5)], S=2.0, last_review=6,
                  difficulty=3, history=[(1, 0.5)]),
        PlanTopic("beta", [("Midterm", 1.0, 5)], S=3.0, last_review=0,
                  difficulty=3),
    ]
    ex = _explain(topics, {"alpha": [], "beta": []})
    alpha = [t for t in ex["contributions"]["by_topic"]
             if t["topic"] == "alpha"][0]
    binding = alpha["recall_by_exam"][0]
    assert binding["recall"] is None
    assert binding["unavailable"] is True
    assert binding["contribution"] == 0.0
    assert ex["contributions"]["reconciliation"]["reconciles"] is True


def test_daily_cap_perturbations():
    topics = _topics()
    plan, _ = build_plan(topics, 10, 25, 25, set())
    ex = _explain(topics, plan)
    caps = [p for p in ex["perturbations"]
            if p["parameter"] == "daily_cap"]
    # A 25-minute cap minus one 25-minute session would be zero, so
    # the minus direction is skipped there; only the plus remains.
    assert {p["direction"] for p in caps} == {"+25 min"}
    assert all(p["replanned_objective"] is not None for p in caps)
    # With a 50-minute cap both directions are valid.
    plan50, _ = build_plan(topics, 10, 50, 25, set())
    ex50 = explain_plan(topics, plan50, 10, 50, 25, set())
    caps50 = [p for p in ex50["perturbations"]
              if p["parameter"] == "daily_cap"]
    assert {p["direction"] for p in caps50} == {"+25 min", "-25 min"}


def test_perturbations_can_be_skipped():
    topics = _topics()
    plan, _ = build_plan(topics, 10, 25, 25, set())
    ex = explain_plan(topics, plan, 10, 25, 25, set(),
                      perturbations=False)
    assert ex["perturbations"] == []
    assert ex["value_of_information"]["by_parameter"] == []
    assert ex["value_of_information"]["largest"] is None
    assert ex["contributions"]["reconciliation"]["reconciles"] is True


def test_cli_explain_writes_deterministic_json(tmp_path):
    from studyforge import cli as cli_mod

    exams = tmp_path / "exams.yaml"
    exams.write_text(
        "daily_budget_minutes: 25\nsession_minutes: 25\nrest_days: []\n"
        "exams:\n"
        "  - name: Midterm\n    day: 5\n    topics:\n"
        "      - { name: Alpha, difficulty: 3, weight: 1.0 }\n"
        "      - { name: Beta, difficulty: 3, weight: 1.0 }\n"
        "  - name: Final\n    day: 10\n    topics:\n"
        "      - { name: Beta, difficulty: 3, weight: 0.5 }\n")
    state = tmp_path / "state.json"
    out = tmp_path / "explain.json"
    out2 = tmp_path / "explain2.json"
    cli_mod.main(["--state", str(state), "plan", "--exams",
                  str(exams)])
    cli_mod.main(["--state", str(state), "explain", "--out", str(out)])
    cli_mod.main(["--state", str(state), "explain", "--out", str(out2)])
    assert out.read_text() == out2.read_text()
    data = json.loads(out.read_text())
    assert data["contributions"]["reconciliation"]["reconciles"] is True
    assert data["objective"] > 0


def test_cli_explain_without_plan_refuses(capsys, tmp_path):
    from studyforge import cli as cli_mod
    from studyforge import state as st

    exams = tmp_path / "exams.yaml"
    exams.write_text(
        "daily_budget_minutes: 25\nsession_minutes: 25\nrest_days: []\n"
        "exams:\n"
        "  - name: Midterm\n    day: 5\n    topics:\n"
        "      - { name: Alpha, difficulty: 3, weight: 1.0 }\n")
    cfg = st.load_config(str(exams))
    state = st.new_state(cfg)
    path = tmp_path / "state.json"
    st.save_state(state, str(path))
    with pytest.raises(SystemExit):
        cli_mod.main(["--state", str(path), "explain"])
    assert "no stored plan" in capsys.readouterr().out.lower()
