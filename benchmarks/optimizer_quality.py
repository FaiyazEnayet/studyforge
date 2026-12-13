"""Optimizer quality benchmark (A10, part 1).

The gap-to-oracle matrix for the captured baseline on the fixed
competition fixtures: every fixture is small enough for the
independent brute-force oracle to enumerate exactly, so each gap
is measured against the true optimum of that domain, scored
through the one shared evaluator. Runtime and peak memory are
reported per solver run on this machine; the plans themselves are
deterministic and do not depend on wall-clock time.

Columns
-------
instance    fixed fixture name (see studyforge.solvers.fixtures).
solver      greedy, or planner (greedy plus local search and
            exchange, exactly as build_plan ships).
objective   the plan objective, recomputed through the shared
            evaluator.
optimum     the independent oracle optimum for the domain.
gap         optimum minus objective, and as a share of the optimum.
sessions    sessions in the plan.
expansions  candidate evaluations the solver counted, where it
            counts them (the planner does; pure greedy does not).
time        wall seconds for the solver run.
peak RSS    process high-water RSS after the run, in MB.

The optimum applies only to the small domain enumerated. A zero
gap here shows the baseline is optimal on that fixture; it says
nothing about larger schedules, where stronger solvers will
compete on objective at a matched expansion budget.

Run: python benchmarks/optimizer_quality.py [--quick]
``--quick`` runs only the first fixture, for smoke tests.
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
    brute_force_oracle,
    competition_fixtures,
    gap_rows,
    run_solver,
)


def _peak_rss_mb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0


def run_fixture(instance):
    oracle = brute_force_oracle(instance)
    rows = []
    for name in sorted(BASELINE_SOLVERS):
        start = time.perf_counter()
        result = run_solver(name, BASELINE_SOLVERS[name], instance)
        elapsed = time.perf_counter() - start
        row = gap_rows(instance, [result], oracle)[0]
        row["time_s"] = elapsed
        row["peak_rss_mb"] = _peak_rss_mb()
        row["oracle_assignments"] = oracle.assignments_considered
        row["oracle_feasible"] = oracle.feasible_assignments
        rows.append(row)
    return rows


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
    print("optimizer quality benchmark (A10 part 1): baseline against "
          "the independent oracle, fixed fixtures")
    print(f"{'instance':<32} {'solver':<8} {'objective':>10} "
          f"{'optimum':>10} {'gap':>18} {'sessions':>8} "
          f"{'expansions':>10} {'time':>9} {'peak RSS':>9}")
    for r in rows:
        rel = ("n/a" if r["relative_gap"] is None
               else f"{r['relative_gap']:>5.1%}")
        expansions = ("-" if r["expansions_used"] is None
                      else str(r["expansions_used"]))
        print(f"{r['instance']:<32} {r['solver']:<8} "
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
              f"gap {pair['planner']['absolute_gap']:.6f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
