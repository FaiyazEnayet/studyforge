"""A10 part 2: competing search strategies under the part 1 contract.

Bounded beam search, lookahead-aware construction, deterministic
pair swaps, and mixed-neighborhood local search compete against the
captured baseline on the fixed oracle-solvable fixtures and on
larger fixed instances at a matched expansion budget. An exact
adapter solves small discretized instances and states the domain
its optimum applies to. Nothing here changes the default planner.
"""
import subprocess
import sys
from pathlib import Path

import pytest

from studyforge.planner import objective
from studyforge.solvers import (
    BASELINE_SOLVERS,
    COMPETING_SOLVERS,
    ExpansionBudget,
    beam_search,
    brute_force_oracle,
    capture_baseline,
    check_feasible,
    competition_fixtures,
    evaluate,
    exact_adapter,
    gap_rows,
    larger_instances,
    lookahead_construction,
    mixed_neighborhood_search,
    pair_swap_search,
    run_solver,
)

ROOT = Path(__file__).resolve().parent.parent


def _fixture(name):
    for inst in competition_fixtures():
        if inst.name == name:
            return inst
    raise AssertionError(f"no fixture named {name!r}")


def _baseline(inst):
    return {r.solver: r for r in capture_baseline(inst)}


def test_stage3_studyforge_10_part_2_competing_solvers_meet_the_contract():
    assert set(COMPETING_SOLVERS) == {
        "beam", "lookahead", "pair_swap", "mixed", "exact"}
    # Competing solvers are opt-in; the baseline capture is unchanged.
    assert set(BASELINE_SOLVERS) == {"greedy", "planner"}
    for inst in competition_fixtures():
        oracle = brute_force_oracle(inst)
        for name, solver in sorted(COMPETING_SOLVERS.items()):
            result = run_solver(name, solver, inst)
            assert result.feasible, (inst.name, name)
            assert check_feasible(inst, result.plan) == ()
            assert result.objective == pytest.approx(
                evaluate(inst, result.plan), abs=1e-12)
            assert result.objective == pytest.approx(
                objective(list(inst.topics), result.plan,
                          as_of=inst.start_day), abs=1e-12)
            assert result.objective <= oracle.objective + 1e-9
            assert result.expansions_used is not None
            assert result.expansions_used >= 0
            trace = result.incumbent_trace
            assert trace, (inst.name, name)
            assert all(b[0] >= a[0] and b[1] >= a[1] - 1e-12
                       for a, b in zip(trace, trace[1:]))
            assert trace[-1][1] == pytest.approx(
                result.objective, abs=1e-9)


def test_stage3_studyforge_10_part_2_gap_matrix_on_solvable_fixtures():
    rows = []
    for inst in competition_fixtures():
        oracle = brute_force_oracle(inst)
        results = [run_solver(name, COMPETING_SOLVERS[name], inst)
                   for name in sorted(COMPETING_SOLVERS)]
        rows.extend(gap_rows(inst, results, oracle))
    for row in rows:
        assert row["feasible"]
        assert row["absolute_gap"] >= -1e-9
    # Exact solving and mixed-neighborhood search close the gap on
    # every solvable fixture.
    for name in ("exact", "mixed"):
        gaps = [r["absolute_gap"] for r in rows if r["solver"] == name]
        assert len(gaps) == len(competition_fixtures())
        assert max(gaps) <= 1e-9, name
    # Improvement over the pure greedy baseline where the gap is
    # real: beam search, mixed neighborhoods, and exact solving
    # close most of greedy's 0.290217 gap on the adversarial
    # shared-deadline fixture, and lookahead construction and pair
    # swaps improve on greedy there as well. Pair swaps alone do
    # not close that gap; the mixed neighborhoods are what fix it.
    adv = _fixture("adversarial_shared_deadlines")
    greedy_objective = _baseline(adv)["greedy"].objective
    for name, solver in sorted(COMPETING_SOLVERS.items()):
        result = run_solver(name, solver, adv)
        assert result.objective > greedy_objective, name
    for name in ("beam", "exact", "mixed"):
        result = run_solver(name, COMPETING_SOLVERS[name], adv)
        assert result.objective > greedy_objective + 0.05, name


def test_stage3_studyforge_10_part_2_anytime_incumbent_under_budget():
    inst = larger_instances()[0]
    for budget_size in (1, 10, 50, 500):
        budget = ExpansionBudget(max_expansions=budget_size)
        for name in ("beam", "lookahead", "pair_swap", "mixed"):
            result = run_solver(name, COMPETING_SOLVERS[name], inst,
                                budget=budget)
            assert result.feasible, (name, budget_size)
            assert check_feasible(inst, result.plan) == ()
            assert result.expansions_used <= budget_size
            trace = result.incumbent_trace
            assert all(b[1] >= a[1] - 1e-12
                       for a, b in zip(trace, trace[1:]))
            assert trace[-1][1] == pytest.approx(
                result.objective, abs=1e-9)
    # A larger budget never returns a worse incumbent for the
    # deterministic mixed-neighborhood search.
    small = run_solver(
        "mixed", mixed_neighborhood_search, inst,
        budget=ExpansionBudget(max_expansions=200))
    large = run_solver(
        "mixed", mixed_neighborhood_search, inst,
        budget=ExpansionBudget(max_expansions=20000))
    assert large.objective >= small.objective - 1e-12


def test_stage3_studyforge_10_part_2_deterministic_at_fixed_budget():
    inst = larger_instances()[0]
    budget = ExpansionBudget(max_expansions=3000)
    for name in ("beam", "lookahead", "pair_swap", "mixed"):
        first = run_solver(name, COMPETING_SOLVERS[name], inst,
                           budget=budget)
        second = run_solver(name, COMPETING_SOLVERS[name], inst,
                            budget=budget)
        assert (first.plan, first.objective, first.expansions_used) == \
            (second.plan, second.objective, second.expansions_used), name


def test_stage3_studyforge_10_part_2_larger_instances_are_fixed():
    first = larger_instances()
    second = larger_instances()
    assert [i.name for i in first] == [i.name for i in second]
    assert len(first) >= 3
    for a, b in zip(first, second):
        assert a.fingerprint() == b.fingerprint()
        # Larger instances sit past the oracle bound: no optimum is
        # claimed for them, solvers compete at a matched budget.
        with pytest.raises(ValueError, match="bound"):
            brute_force_oracle(a)


def test_stage3_studyforge_10_part_2_matched_budget_on_larger_instances():
    for inst in larger_instances():
        baseline = _baseline(inst)
        planner = baseline["planner"]
        greedy = baseline["greedy"]
        budget = ExpansionBudget(
            max_expansions=planner.expansions_used)
        mixed = run_solver("mixed", mixed_neighborhood_search, inst,
                           budget=budget)
        assert mixed.expansions_used <= planner.expansions_used
        # Mixed-neighborhood search improves on pure greedy on every
        # larger instance at the planner's own expansion budget.
        assert mixed.objective > greedy.objective + 0.01, inst.name
    # On the deliberately adversarial larger instance, the mixed
    # neighborhood also beats the full planner at that matched
    # budget: the planner stalls in a local optimum there.
    adv = next(i for i in larger_instances()
               if i.name == "larger_adversarial_shared_deadlines")
    baseline = _baseline(adv)
    budget = ExpansionBudget(
        max_expansions=baseline["planner"].expansions_used)
    mixed = run_solver("mixed", mixed_neighborhood_search, adv,
                       budget=budget)
    assert mixed.objective > baseline["planner"].objective + 0.05


def test_stage3_studyforge_10_part_2_exact_adapter_domain_and_bound():
    for inst in competition_fixtures():
        adapted = exact_adapter(inst)
        oracle = brute_force_oracle(inst)
        assert adapted.objective == pytest.approx(
            oracle.objective, abs=1e-9), inst.name
        assert adapted.objective == pytest.approx(
            evaluate(inst, adapted.plan), abs=1e-12)
        assert check_feasible(inst, adapted.plan) == ()
        assert adapted.fingerprint == inst.fingerprint()
        # The bound names the enumerated domain and nothing larger.
        assert "enumerated" in adapted.bound_scope
        assert adapted.search_space >= adapted.combinations_evaluated
        assert adapted.expansions_used > 0
    # Past the small-domain bound the adapter refuses by name
    # instead of approximating.
    with pytest.raises(ValueError, match="bound"):
        exact_adapter(larger_instances()[0])
    # A budget too small for the enumerated domain is refused
    # before solving, naming the budget.
    inst = _fixture("adversarial_shared_deadlines")
    with pytest.raises(ValueError, match="budget"):
        exact_adapter(inst, budget=ExpansionBudget(max_expansions=10))


def test_stage3_studyforge_10_part_2_solver_parameter_validation():
    inst = _fixture("tight_shared_deadline")
    with pytest.raises(ValueError, match="beam_width"):
        beam_search(inst, beam_width=0)
    with pytest.raises(ValueError, match="lookahead_width"):
        lookahead_construction(inst, lookahead_width=0)
    with pytest.raises(ValueError, match="beam_width"):
        beam_search(inst, beam_width=2.5)
    # Pair swaps and mixed neighborhoods accept the contract
    # signature (instance, budget) and stay feasible.
    for solver in (pair_swap_search, mixed_neighborhood_search):
        result = run_solver("s", solver, inst,
                            budget=ExpansionBudget(max_expansions=5000))
        assert result.feasible


def test_stage3_studyforge_10_part_2_benchmark_smoke():
    proc = subprocess.run(
        [sys.executable, "benchmarks/optimizer_quality.py", "--quick"],
        cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert proc.returncode == 0, proc.stderr
    assert "gap" in proc.stdout
    assert "mixed" in proc.stdout
    assert "exact" in proc.stdout
