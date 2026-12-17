"""Stage 3 ST5: plan against uncertain review success.

Written before the implementation: the suite fails at collection on
the missing uncertainty helpers. The hand oracle below enumerates a
one-session plan from the model definitions directly (an effective
session updates memory exactly as the deterministic simulation
plans, an ineffective session updates nothing, a missed session
does not happen), sharing no code with the implementation.
"""
import math

import pytest

from studyforge.planner import (
    MAX_UNCERTAINTY_SCENARIOS,
    SESSION_OUTCOMES,
    PlanTopic,
    build_plan,
    build_plan_uncertain,
    evaluate_plan_uncertainty,
    evaluate_plans_uncertainty,
    objective,
    plan_after_missed_days,
)


def make_topics():
    return [
        PlanTopic("Alpha", [("E", 0.6, 14)], S=2.0, last_review=0),
        PlanTopic("Beta", [("E", 0.4, 14)], S=1.0, last_review=0),
    ]


def test_stage3_studyforge_5_outcomes_are_defined():
    assert SESSION_OUTCOMES == ("effective", "ineffective", "missed")


def test_stage3_studyforge_5_enumeration_matches_hand_oracle():
    # One topic, S=2, last review day 0, one session day 4, exam
    # day 10, weight 1. An effective session updates stability to
    # S * (1 + (1 - R)) with R = exp(-4/2) the predicted recall at
    # the session, and moves the last review to day 4. An
    # ineffective or missed session changes nothing, so exam
    # recall stays exp(-10/2).
    topics = [PlanTopic("Solo", [("E", 1.0, 10)], S=2.0, last_review=0)]
    plan = {"Solo": [4]}
    r_session = math.exp(-2.0)
    s_after = 2.0 * (1.0 + (1.0 - r_session))
    hit = math.exp(-6.0 / s_after)
    miss = math.exp(-5.0)
    success = 0.8
    q = 0.25
    result = evaluate_plan_uncertainty(
        topics, plan, success_probability=success,
        missed_probability=q, quantile=0.1)
    expected = (1 - q) * (success * hit + (1 - success) * miss) + q * miss
    assert result.method == "enumeration"
    assert result.scenarios == 3
    assert result.expected_utility == pytest.approx(expected, abs=1e-12)
    # The worst tenth of the mass sits entirely in the miss branch.
    assert result.utility_quantile == pytest.approx(miss, abs=1e-12)
    assert result.utility_expected_shortfall == pytest.approx(
        miss, abs=1e-12)
    assert result.min_utility == pytest.approx(miss, abs=1e-12)
    assert result.expected_readiness["E"] == pytest.approx(
        expected, abs=1e-12)
    assert result.readiness_quantile["E"] == pytest.approx(
        miss, abs=1e-12)
    assert result.success_probability == success
    assert result.estimate_kind == "model_estimate"
    assert result.offline is True
    assert result.seed is None


def test_stage3_studyforge_5_acquisition_is_deterministic():
    # With certain success and no missed days the uncertain score
    # equals the ordinary deterministic objective exactly, and an
    # effective first session on a never-reviewed topic is the
    # planned acquisition.
    topics = [PlanTopic("New", [("E", 1.0, 10)], S=1.0,
                        last_review=None)]
    plan = {"New": [3]}
    result = evaluate_plan_uncertainty(topics, plan)
    assert result.expected_utility == pytest.approx(
        objective(topics, plan), abs=1e-12)
    assert result.utility_quantile == pytest.approx(
        result.expected_utility, abs=1e-12)
    assert result.utility_expected_shortfall == pytest.approx(
        result.expected_utility, abs=1e-12)


def test_stage3_studyforge_5_all_missed_scores_like_empty_plan():
    topics = make_topics()
    plan = {"Alpha": [2, 6], "Beta": [4]}
    result = evaluate_plan_uncertainty(
        topics, plan, missed_probability=1.0)
    empty = objective(topics, {"Alpha": [], "Beta": []})
    assert result.expected_utility == pytest.approx(empty, abs=1e-12)
    assert result.min_utility == pytest.approx(empty, abs=1e-12)


def test_stage3_studyforge_5_tail_risk_orders_below_expected():
    topics = make_topics()
    plan = {"Alpha": [3, 7, 11], "Beta": [5, 9]}
    result = evaluate_plan_uncertainty(
        topics, plan, success_probability=0.85,
        missed_probability=0.2, quantile=0.1)
    assert result.scenarios == 3 ** 5
    assert result.min_utility <= result.utility_expected_shortfall
    assert result.utility_expected_shortfall <= (
        result.utility_quantile + 1e-12)
    assert result.utility_quantile < result.expected_utility
    assert result.readiness_quantile["E"] < result.expected_readiness["E"]


def test_stage3_studyforge_5_same_outcomes_for_every_policy():
    topics = make_topics()
    plans = {
        "spread": {"Alpha": [2, 6, 10], "Beta": [4, 8]},
        "late": {"Alpha": [11, 12], "Beta": [12, 13]},
        "spread_copy": {"Alpha": [2, 6, 10], "Beta": [4, 8]},
    }
    results = evaluate_plans_uncertainty(
        topics, plans, success_probability=0.85,
        missed_probability=0.15, method="simulation",
        seed=20261217, n_simulations=400)
    # Identical plans under common random numbers score identically:
    # the same simulated outcomes really are shared.
    assert results["spread"].expected_utility == (
        results["spread_copy"].expected_utility)
    assert results["spread"].utility_expected_shortfall == (
        results["spread_copy"].utility_expected_shortfall)
    for result in results.values():
        assert result.method == "simulation"
        assert result.seed == 20261217
        assert result.scenarios == 400
    again = evaluate_plans_uncertainty(
        topics, plans, success_probability=0.85,
        missed_probability=0.15, method="simulation",
        seed=20261217, n_simulations=400)
    assert again["late"].expected_utility == (
        results["late"].expected_utility)


def test_stage3_studyforge_5_simulation_tracks_enumeration():
    topics = make_topics()
    plan = {"Alpha": [3, 7], "Beta": [5]}
    exact = evaluate_plan_uncertainty(
        topics, plan, success_probability=0.85, missed_probability=0.1)
    sim = evaluate_plan_uncertainty(
        topics, plan, success_probability=0.85,
        missed_probability=0.1, method="simulation",
        seed=7, n_simulations=20000)
    assert sim.expected_utility == pytest.approx(
        exact.expected_utility, abs=0.01)


def test_stage3_studyforge_5_enumeration_bound_is_refused():
    topics = make_topics()
    plan = {"Alpha": list(range(1, 13)), "Beta": list(range(1, 13))}
    with pytest.raises(ValueError, match="scenario"):
        evaluate_plan_uncertainty(
            topics, plan, success_probability=0.9,
            method="enumeration")
    with pytest.raises(ValueError, match="seed"):
        evaluate_plan_uncertainty(
            topics, plan, success_probability=0.9)
    seeded = evaluate_plan_uncertainty(
        topics, plan, success_probability=0.9, seed=3,
        n_simulations=50)
    assert seeded.method == "simulation"
    assert MAX_UNCERTAINTY_SCENARIOS >= 2 ** 12


def test_stage3_studyforge_5_missed_days_keep_plan_feasible():
    plan = {"Alpha": [1, 3, 5], "Beta": [3, 4]}
    remaining = plan_after_missed_days(plan, [3])
    assert remaining == {"Alpha": [1, 5], "Beta": [4]}
    assert plan == {"Alpha": [1, 3, 5], "Beta": [3, 4]}
    # Removal only relaxes caps, rest days, and exam deadlines, so a
    # feasible plan stays feasible: no day gains sessions.
    for name, days in remaining.items():
        assert set(days) <= set(plan[name])
    with pytest.raises(ValueError):
        plan_after_missed_days(plan, [-1])


def test_stage3_studyforge_5_deployed_plan_is_deterministic():
    topics = make_topics()
    kwargs = dict(horizon=14, daily_cap=50, session_min=25,
                  rest_days={0}, success_probability=0.85,
                  missed_probability=0.1,
                  seed=20261217, n_simulations=300)
    first = build_plan_uncertain(topics, **kwargs)
    second = build_plan_uncertain(topics, **kwargs)
    assert first.plan == second.plan
    assert first.chosen_policy == second.chosen_policy
    assert first.criterion_score == second.criterion_score
    assert set(first.candidates) >= {"legacy", "normalized",
                                     "min_readiness", "lexicographic"}
    # The chosen plan is the best candidate under the stated
    # criterion, recomputed from the reported candidate scores.
    risk = first.risk_weight
    scores = {
        label: (1 - risk) * r.expected_utility
        + risk * r.utility_expected_shortfall
        for label, r in first.candidates.items()
    }
    assert first.criterion_score == pytest.approx(
        max(scores.values()), abs=1e-12)
    assert first.plan == first.candidate_plans[first.chosen_policy]
    # Feasible: daily cap, rest day, exam day, per-topic-per-day cap.
    used = {}
    for name, days in first.plan.items():
        assert len(days) == len(set(days)) or max(
            days.count(d) for d in set(days)) <= 2
        for d in days:
            assert d != 0 and d < 14
            used[d] = used.get(d, 0) + 25
    assert all(v <= 50 for v in used.values())
    # Nothing activates by default: the plain planner still returns
    # its own deterministic plan.
    plain, _ = build_plan(topics, 14, 50, 25, {0})
    plain_again, _ = build_plan(topics, 14, 50, 25, {0})
    assert plain == plain_again


def test_stage3_studyforge_5_validation():
    topics = make_topics()
    plan = {"Alpha": [2]}
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(
            topics, plan, success_probability=1.5)
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(topics, plan, missed_probability=1.5)
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(topics, plan, quantile=0.0)
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(topics, {"Nope": [2]})
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(topics, {"Alpha": [-2]})
    with pytest.raises(ValueError):
        evaluate_plan_uncertainty(topics, plan, method="simulation")
    with pytest.raises(ValueError):
        evaluate_plans_uncertainty(topics, {})
    with pytest.raises(ValueError):
        build_plan_uncertain(topics, 14, 50, 25, set(), risk_weight=2.0)


def test_stage3_studyforge_5_result_serializes_with_labels():
    topics = make_topics()
    result = evaluate_plan_uncertainty(
        topics, {"Alpha": [3], "Beta": [5]},
        success_probability=0.85, missed_probability=0.1)
    data = result.to_dict()
    assert data["estimate_kind"] == "model_estimate"
    assert data["offline"] is True
    assert data["method"] == "enumeration"
    assert data["success_probability"] == 0.85
    assert data["missed_probability"] == 0.1
    assert data["expected_readiness"]["E"] == pytest.approx(
        result.expected_readiness["E"])
