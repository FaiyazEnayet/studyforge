"""A10 part 1: search competition contract, baseline, independent oracle.

Written before the implementation: the suite fails at collection on
the missing studyforge.solvers package. Part 1 promotes no new
search strategy; it pins the contract every competing solver must
meet, captures the current planner as the baseline on fixed
fixtures, and cross-checks an independent brute-force oracle
against the planner exact oracle.
"""
import pytest

from studyforge.planner import PlanTopic, exact_oracle, objective
from studyforge.solvers import (
    BASELINE_SOLVERS,
    ExpansionBudget,
    SolverInstance,
    SolverOutcome,
    brute_force_oracle,
    candidate_slots,
    capture_baseline,
    check_feasible,
    competition_fixtures,
    evaluate,
    gap_rows,
    run_solver,
)


def _fixture(name):
    for inst in competition_fixtures():
        if inst.name == name:
            return inst
    raise AssertionError(f"no fixture named {name!r}")


def test_stage3_studyforge_10_part_1_fixtures_are_fixed_and_fingerprinted():
    first = competition_fixtures()
    second = competition_fixtures()
    assert [i.name for i in first] == [i.name for i in second]
    assert len({i.name for i in first}) == len(first)
    for a, b in zip(first, second):
        assert a.fingerprint() == b.fingerprint()
        assert len(a.fingerprint()) == 64
    # A changed weight is a different instance, never the same fixture.
    inst = _fixture("tight_shared_deadline")
    changed = SolverInstance(
        name=inst.name,
        topics=tuple(
            PlanTopic(t.name, [(e, w + 0.1, d) for e, w, d in t.bindings],
                      S=t.S, last_review=t.last_review)
            for t in inst.topics),
        horizon=inst.horizon, daily_cap=inst.daily_cap,
        session_min=inst.session_min, rest_days=inst.rest_days)
    assert changed.fingerprint() != inst.fingerprint()


def test_stage3_studyforge_10_part_1_slots_are_deterministically_ordered():
    for inst in competition_fixtures():
        slots = candidate_slots(inst)
        assert slots == candidate_slots(inst)
        assert slots == sorted(slots)
        by_name = {t.name: t for t in inst.topics}
        for name, day in slots:
            assert inst.start_day <= day < min(
                inst.horizon, by_name[name].latest_exam_day)
            assert day not in inst.rest_days
            assert inst.cap_of(day) >= inst.session_min


def test_stage3_studyforge_10_part_1_feasibility_names_every_violation():
    inst = _fixture("tight_shared_deadline")
    assert check_feasible(inst, {"Alpha": [0, 2], "Beta": [1]}) == ()
    assert check_feasible(inst, {}) == ()
    violations = check_feasible(inst, {
        "Alpha": [0, 0, 0],      # three sessions one topic one day
        "Beta": [0, 5],          # day 0 over cap, day 5 on the exam
        "Ghost": [1],            # unknown topic
    })
    text = " ".join(violations)
    assert "at most 2" in text
    assert "daily cap" in text
    assert "exam" in text
    assert "unknown topic" in text

    rest = _fixture("rest_day_and_caps")
    rest_day = sorted(rest.rest_days)[0]
    name = rest.topics[0].name
    assert any("rest day" in v for v in
               check_feasible(rest, {name: [rest_day]}))


def test_stage3_studyforge_10_part_1_one_evaluator_for_every_solver():
    for inst in competition_fixtures():
        for result in capture_baseline(inst):
            direct = objective(list(inst.topics), result.plan,
                               as_of=inst.start_day)
            assert result.objective == pytest.approx(direct, abs=1e-12)
            assert evaluate(inst, result.plan) == pytest.approx(
                direct, abs=1e-12)
            assert result.feasible
            assert check_feasible(inst, result.plan) == ()


def test_stage3_studyforge_10_part_1_oracle_matches_planner_exact_oracle():
    for inst in competition_fixtures():
        oracle = brute_force_oracle(inst)
        exact = exact_oracle(
            list(inst.topics), inst.horizon, inst.daily_cap,
            inst.session_min, set(inst.rest_days),
            start_day=inst.start_day, caps=inst.caps_dict() or None,
            max_slots=40)
        assert oracle.objective == pytest.approx(
            exact.optimal_objective, abs=1e-9), inst.name
        assert check_feasible(inst, oracle.plan) == ()
        assert evaluate(inst, oracle.plan) == pytest.approx(
            oracle.objective, abs=1e-12)
        assert oracle.feasible_assignments <= oracle.assignments_considered
        assert oracle.assignments_considered == oracle.search_space


def test_stage3_studyforge_10_part_1_oracle_refuses_oversized_domains():
    inst = _fixture("tight_shared_deadline")
    with pytest.raises(ValueError, match="bound"):
        brute_force_oracle(inst, max_assignments=10)
    with pytest.raises(ValueError, match="positive"):
        brute_force_oracle(inst, max_assignments=0)


def test_stage3_studyforge_10_part_1_baseline_gap_matrix_is_honest():
    rows = []
    for inst in competition_fixtures():
        oracle = brute_force_oracle(inst)
        rows.extend(gap_rows(inst, capture_baseline(inst), oracle))
    assert {r["solver"] for r in rows} == set(BASELINE_SOLVERS)
    for row in rows:
        assert row["feasible"]
        assert row["absolute_gap"] >= -1e-9
        assert row["absolute_gap"] == pytest.approx(
            row["optimal_objective"] - row["objective"], abs=1e-12)
        if row["optimal_objective"] > 1e-12:
            assert row["relative_gap"] == pytest.approx(
                row["absolute_gap"] / row["optimal_objective"], abs=1e-12)
    # The adversarial fixture leaves real headroom over pure greedy:
    # that gap is the prize stronger search competes for.
    adv = [r for r in rows
           if r["instance"] == "adversarial_shared_deadlines"]
    greedy_row = next(r for r in adv if r["solver"] == "greedy")
    assert greedy_row["absolute_gap"] > 0.2
    # The full baseline is never worse than greedy on the same instance.
    for inst in competition_fixtures():
        pair = {r["solver"]: r for r in rows if r["instance"] == inst.name}
        assert pair["planner"]["objective"] >= \
            pair["greedy"]["objective"] - 1e-12


def test_stage3_studyforge_10_part_1_tight_fixture_pinned_numbers():
    inst = _fixture("tight_shared_deadline")
    oracle = brute_force_oracle(inst)
    assert oracle.objective == pytest.approx(1.581776, abs=1e-6)
    baseline = {r.solver: r for r in capture_baseline(inst)}
    assert baseline["greedy"].objective == pytest.approx(1.500358, abs=1e-6)
    assert baseline["planner"].objective == pytest.approx(
        oracle.objective, abs=1e-9)


def test_stage3_studyforge_10_part_1_budget_contract_is_enforced():
    inst = _fixture("tight_shared_deadline")
    budget = ExpansionBudget(max_expansions=10)

    def honest(instance, given_budget):
        assert given_budget is budget
        return SolverOutcome(
            plan={"Alpha": [0], "Beta": [1]}, expansions_used=10,
            incumbent_trace=((0, 0.0), (5, 0.5), (10, 0.5)))

    result = run_solver("honest", honest, inst, budget=budget)
    assert result.feasible
    assert result.expansions_used == 10
    assert not result.budget_exhausted or result.expansions_used == 10
    # The reported objective is recomputed, never taken on trust.
    assert result.objective == pytest.approx(
        evaluate(inst, result.plan), abs=1e-12)

    def over_budget(instance, given_budget):
        return SolverOutcome(plan={}, expansions_used=11)

    with pytest.raises(ValueError, match="budget"):
        run_solver("over", over_budget, inst, budget=budget)

    def infeasible(instance, given_budget):
        return SolverOutcome(plan={"Alpha": [5]}, expansions_used=1)

    with pytest.raises(ValueError, match="infeasible"):
        run_solver("bad", infeasible, inst, budget=budget)

    def shrinking_incumbent(instance, given_budget):
        return SolverOutcome(
            plan={}, expansions_used=2,
            incumbent_trace=((0, 1.0), (2, 0.5)))

    with pytest.raises(ValueError, match="incumbent"):
        run_solver("shrinking", shrinking_incumbent, inst, budget=budget)

    with pytest.raises(ValueError, match="positive"):
        ExpansionBudget(max_expansions=0)


def test_stage3_studyforge_10_part_1_baseline_is_deterministic():
    for inst in competition_fixtures():
        first = capture_baseline(inst)
        second = capture_baseline(inst)
        assert [(r.solver, r.plan, r.objective) for r in first] == \
            [(r.solver, r.plan, r.objective) for r in second]


def test_stage3_studyforge_10_part_1_instance_validation():
    topic = PlanTopic("Alpha", [("E", 1.0, 5)], S=1.0, last_review=None)
    with pytest.raises(ValueError, match="duplicate"):
        SolverInstance(name="dup", topics=(topic, topic), horizon=5,
                       daily_cap=25, session_min=25)
    with pytest.raises(ValueError, match="at least one topic"):
        SolverInstance(name="empty", topics=(), horizon=5,
                       daily_cap=25, session_min=25)
    with pytest.raises(ValueError):
        SolverInstance(name="badcap", topics=(topic,), horizon=5,
                       daily_cap=0, session_min=25)
