"""Optimizer quality benchmark (A10, parts 1 and 2).

Two competitions under one contract, scored through the one
shared evaluator, with runtime and peak memory reported per run
on this machine. Plans are deterministic and do not depend on
wall-clock time; budgets are fixed expansion counts.

Solvable fixtures: the gap-to-oracle matrix. Every fixture is
small enough for the independent brute-force oracle to enumerate
exactly, so each gap is measured against the true optimum of
that domain. Baseline solvers (greedy, planner) and competing
solvers (beam, lookahead, pair_swap, mixed, exact) run to their
natural stopping point, with expansions used reported.

Larger instances: no oracle exists past the enumeration bound,
so no gap is claimed. Competing solvers run at a matched
expansion budget, the full planner's own candidate evaluation
count on that instance, and are reported against greedy and the
planner on objective, expansions, runtime, and peak memory. The
exact adapter refuses these domains by name; that refusal is
reported rather than approximated around.

Columns
-------
instance    fixed fixture or larger instance name.
solver      greedy, planner, beam, lookahead, pair_swap, mixed,
            or exact.
objective   the plan objective, recomputed through the shared
            evaluator.
optimum     the independent oracle optimum (solvable section).
gap         optimum minus objective, and as a share of the optimum.
delta       objective minus the planner objective (larger section).
sessions    sessions in the plan.
expansions  candidate plans scored, where the solver counts them
            (pure greedy does not).
time        wall seconds for the solver run.
peak RSS    process high-water RSS after the run, in MB.

Run: python benchmarks/optimizer_quality.py [--quick]
``--quick`` runs only the first solvable fixture, for smoke tests.
"""
from __future__ import annotations

import argparse
import os
import resource
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src"))

from studyforge.solvers import (  # noqa: E402
    BASELINE_SOLVERS,
    COMPETING_SOLVERS,
    ExpansionBudget,
    brute_force_oracle,
    competition_fixtures,
    exact_adapter,
    gap_rows,
    larger_instances,
    run_solver,
)


def _peak_rss_mb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0


def _timed(name, solver, instance, budget=None):
    start = time.perf_counter()
    result = run_solver(name, solver, instance, budget=budget)
    elapsed = time.perf_counter() - start
    return result, elapsed, _peak_rss_mb()


def run_fixture(instance):
    oracle = brute_force_oracle(instance)
    solvers = dict(BASELINE_SOLVERS)
    solvers.update(COMPETING_SOLVERS)
    rows = []
    for name in sorted(solvers):
        result, elapsed, peak = _timed(name, solvers[name], instance)
        row = gap_rows(instance, [result], oracle)[0]
        row["time_s"] = elapsed
        row["peak_rss_mb"] = peak
        row["oracle_assignments"] = oracle.assignments_considered
        row["oracle_feasible"] = oracle.feasible_assignments
        rows.append(row)
    return rows


def run_larger(instance):
    """Matched-budget rows: budget is the planner's expansion count."""
    baseline = {}
    rows = []
    for name in sorted(BASELINE_SOLVERS):
        result, elapsed, peak = _timed(
            name, BASELINE_SOLVERS[name], instance)
        baseline[name] = result
        rows.append({
            "instance": instance.name, "solver": name,
            "objective": result.objective,
            "sessions": sum(len(v) for v in result.plan.values()),
            "expansions_used": result.expansions_used,
            "time_s": elapsed, "peak_rss_mb": peak,
        })
    budget = ExpansionBudget(
        max_expansions=baseline["planner"].expansions_used)
    for name in sorted(COMPETING_SOLVERS):
        if name == "exact":
            continue
        result, elapsed, peak = _timed(
            name, COMPETING_SOLVERS[name], instance, budget=budget)
        rows.append({
            "instance": instance.name, "solver": name,
            "objective": result.objective,
            "sessions": sum(len(v) for v in result.plan.values()),
            "expansions_used": result.expansions_used,
            "time_s": elapsed, "peak_rss_mb": peak,
        })
    planner_objective = baseline["planner"].objective
    greedy_objective = baseline["greedy"].objective
    for row in rows:
        row["delta_planner"] = row["objective"] - planner_objective
        row["delta_greedy"] = row["objective"] - greedy_objective
        row["budget"] = budget.max_expansions
    try:
        exact_adapter(instance)
        refusal = "exact adapter unexpectedly solved this domain"
    except ValueError as exc:
        refusal = f"exact adapter refuses this domain: {exc}"
    return rows, refusal


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quick", action="store_true",
                        help="run only the first fixture")
    args = parser.parse_args(argv)
    fixtures = competition_fixtures()
    if args.quick:
        fixtures = fixtures[:1]
    rows = []
    for instance in fixtures:
        rows.extend(run_fixture(instance))
    print("optimizer quality benchmark: baseline and competing "
          "solvers against the independent oracle, fixed fixtures")
    print(f"{'instance':<32} {'solver':<10} {'objective':>10} "
          f"{'optimum':>10} {'gap':>18} {'sessions':>8} "
          f"{'expansions':>10} {'time':>9} {'peak RSS':>9}")
    for r in rows:
        rel = ("n/a" if r["relative_gap"] is None
               else f"{r['relative_gap']:>5.1%}")
        expansions = ("-" if r["expansions_used"] is None
                      else str(r["expansions_used"]))
        print(f"{r['instance']:<32} {r['solver']:<10} "
              f"{r['objective']:>10.6f} {r['optimal_objective']:>10.6f} "
              f"{r['absolute_gap']:>10.6f} ({rel}) "
              f"{r['sessions']:>8} {expansions:>10} "
              f"{r['time_s']:>8.3f}s {r['peak_rss_mb']:>7.1f} MB")
    print()
    for instance in fixtures:
        pair = {r["solver"]: r for r in rows
                if r["instance"] == instance.name}
        oracle_row = pair["planner"]
        print(f"{instance.name}: optimum "
              f"{oracle_row['optimal_objective']:.6f} over "
              f"{oracle_row['oracle_assignments']} assignments "
              f"({oracle_row['oracle_feasible']} feasible); greedy "
              f"gap {pair['greedy']['absolute_gap']:.6f}, planner "
              f"gap {pair['planner']['absolute_gap']:.6f}, mixed "
              f"gap {pair['mixed']['absolute_gap']:.6f}, exact "
              f"gap {pair['exact']['absolute_gap']:.6f}")
    if args.quick:
        return 0
    print()
    print("larger instances at a matched expansion budget (the "
          "planner's own expansion count); no oracle optimum "
          "exists at this size, so no gap is claimed")
    print(f"{'instance':<38} {'solver':<10} {'objective':>10} "
          f"{'vs planner':>11} {'vs greedy':>10} {'sessions':>8} "
          f"{'expansions':>10} {'budget':>8} {'time':>9} "
          f"{'peak RSS':>9}")
    for instance in larger_instances():
        larger_rows, refusal = run_larger(instance)
        for r in larger_rows:
            expansions = ("-" if r["expansions_used"] is None
                          else str(r["expansions_used"]))
            print(f"{r['instance']:<38} {r['solver']:<10} "
                  f"{r['objective']:>10.6f} "
                  f"{r['delta_planner']:>+11.6f} "
                  f"{r['delta_greedy']:>+10.6f} "
                  f"{r['sessions']:>8} {expansions:>10} "
                  f"{r['budget']:>8} {r['time_s']:>8.3f}s "
                  f"{r['peak_rss_mb']:>7.1f} MB")
        print(f"{instance.name}: {refusal}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
