"""Benchmark, artifact and release evidence pack (A15).

Reproduces the fixed published evaluation table under
``docs/evaluations/reports`` and verifies the artifact manifest
under ``docs/evaluations``, so changed data is detected by path
and a clean checkout can check every published number within
its stated tolerance.

Modes
-----
--quick   Correctness plus a small smoke reproduction: one
          exact-oracle fixture, one adversarial refusal, one
          scalability profile, the chronological fixture, and
          the empty real category. This is what automated CI
          runs through the pytest suite.
--check   The full evaluation, reproduced manually: all five
          oracle fixtures, all adversarial inputs, all three
          scalability profiles, chronological predictive
          scoring, manifest verification, and a full comparison
          against the published table. Exits nonzero and names
          every mismatch or failure to reproduce.
--write   Regenerate the published artifacts (dataset registry,
          published table, published report, manifest) from a
          full run. Use after an intentional change, and review
          the diff: the manifest pins every artifact, so a
          regeneration is always visible.
--json    Print the pack as JSON instead of the report.

Fixture and offline simulation numbers measure the machinery
on fixed inputs. They are never observed behavior. The
consent-cleared real category is empty and not_measured until
a real set is contributed with its consent and provenance
recorded. Failures stay in the report in every mode.

Run: python benchmarks/evidence_pack.py --check
"""
from __future__ import annotations

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src"))

from studyforge.evidence import (  # noqa: E402
    build_evidence_pack,
    build_manifest,
    compare_table,
    dataset_registry,
    render_report,
    verify_manifest,
)

EVAL_DIR = os.path.join(ROOT, "docs", "evaluations")
TABLE_PATH = os.path.join(EVAL_DIR, "reports",
                          "published-table.json")


def _published_table():
    with open(TABLE_PATH) as fh:
        return json.load(fh)["table"]


def _write_artifacts(pack):
    os.makedirs(os.path.join(EVAL_DIR, "reports"), exist_ok=True)
    with open(os.path.join(EVAL_DIR, "datasets.json"), "w") as fh:
        json.dump(dataset_registry(), fh, indent=2,
                  sort_keys=True)
        fh.write("\n")
    published = {
        "schema": pack["schema"],
        "metadata": pack["metadata"],
        "categories": pack["categories"],
        "table": pack["table"],
        "failures": pack["failures"],
    }
    with open(TABLE_PATH, "w") as fh:
        json.dump(published, fh, indent=2, sort_keys=True)
        fh.write("\n")
    with open(os.path.join(EVAL_DIR, "reports",
                           "published-report.md"), "w") as fh:
        fh.write(render_report(pack))
    manifest = build_manifest(ROOT, pack)
    with open(os.path.join(EVAL_DIR, "manifest.json"), "w") as fh:
        json.dump(manifest, fh, indent=2, sort_keys=True)
        fh.write("\n")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--quick", action="store_true",
                       help="correctness plus smoke reproduction")
    group.add_argument("--check", action="store_true",
                       help="full reproduction and manifest check")
    group.add_argument("--write", action="store_true",
                       help="regenerate the published artifacts")
    parser.add_argument("--json", action="store_true",
                        help="print the pack as JSON")
    args = parser.parse_args(argv)

    pack = build_evidence_pack(quick=args.quick, root=ROOT)
    if args.write:
        _write_artifacts(pack)
        print("evidence artifacts written under docs/evaluations")
        print(f"table rows: {len(pack['table'])}; "
              f"failures shown: {len(pack['failures'])}")
        return 0
    if args.json:
        print(json.dumps(pack, indent=2, sort_keys=True))
    else:
        print(render_report(pack))
    result = compare_table(_published_table(), pack["table"],
                           allow_subset=args.quick)
    manifest = verify_manifest(ROOT)
    print(f"published table reproduction: "
          f"{'passed' if result['passed'] else 'FAILED'} "
          f"({result['checked']} rows checked)")
    for failure in result["failures"]:
        print(f"  {failure}")
    print(f"artifact manifest: "
          f"{'passed' if manifest['passed'] else 'FAILED'} "
          f"({manifest['checked']} artifacts checked)")
    for failure in manifest["failures"]:
        print(f"  {failure}")
    return 0 if result["passed"] and manifest["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
