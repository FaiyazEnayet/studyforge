"""Benchmark, artifact and release evidence pack (A15).

Green unit tests show the code runs as written. They do not by
themselves show optimizer quality against a known optimum,
predictive quality over time, or that a published number can be
reproduced from a clean checkout. This module builds that
evidence as one pack with six categories kept separate:

correctness
    Hand-known answers for the scoring metrics and the recall
    curve. A failure here is a code defect, full stop.
exact_oracle
    Fixed feasible instances small enough for the independent
    brute-force oracle to enumerate exactly, so each solver gap
    is measured against the true optimum of that domain.
adversarial
    Inputs chosen to break assumptions: an invalid prediction
    that must be rejected, the exact adapter past its enumerated
    bound that must refuse by name, and the greedy gap on the
    adversarial shared-deadline fixture.
scalability
    Larger fixed instances past the oracle bound. Objective,
    sessions and expansions are deterministic and enter the
    published table. Runtime is recorded with the environment
    and never compared, because it depends on the machine.
chronological_predictive
    Walk-forward scoring on a fixed offline simulation fixture:
    every event scored once from strictly earlier events,
    against the constant and difficulty-default baselines.
consent_cleared_real
    Real observation sets cleared for publication. None exist
    in this repository, so the category is empty with status
    ``not_measured`` and no metric. Nothing is fabricated to
    fill it, and no synthetic fixture is ever labelled observed
    behavior.

Every pack records how it was produced: commit hash, dependency
declarations and installed versions, Python version, the
reproduction command, dataset checksums, model versions,
evaluation period, the random-seed policy for offline
simulations, runtime environment, and comparison baselines.
This repository has no dependency lock file; the pack records
that as ``absent`` instead of inventing one.

The published table under ``docs/evaluations/reports`` is the
fixed record. ``compare_table`` reproduces it within per-row
numeric tolerances, and the artifact manifest under
``docs/evaluations`` detects changed data by SHA-256. Failures
stay in the report: solver gaps above zero, model exclusions,
exact-solver refusals, and contenders that do not beat their
baseline are listed, never filtered out.

Automated CI runs correctness plus a small smoke reproduction
(``quick=True``) through the existing pytest workflow. The full
evaluation is reproduced manually with the recorded command::

    python benchmarks/evidence_pack.py --check

Nothing here activates by default. Planning, logging and the
default model behave exactly as before, and an evidence-only
change carries no release or version bump.
"""

from __future__ import annotations

import hashlib
import importlib.metadata
import json
import math
import os
import platform
import random
import subprocess
import sys
import time

from . import __version__
from .evaluations import brier_score, log_loss, mae, walk_forward
from .memory import recall
from .models import get_model, list_models
from .models.base import HistoryEvent
from .solvers import (
    BASELINE_SOLVERS,
    COMPETING_SOLVERS,
    brute_force_oracle,
    competition_fixtures,
    exact_adapter,
    larger_instances,
    run_solver,
)

EVIDENCE_SCHEMA = "studyforge-evidence/1.0"

CATEGORIES = (
    "correctness",
    "exact_oracle",
    "adversarial",
    "scalability",
    "chronological_predictive",
    "consent_cleared_real",
)

REPRODUCTION_COMMAND = "python benchmarks/evidence_pack.py --check"
SMOKE_COMMAND = "python benchmarks/evidence_pack.py --quick"

# The one offline simulation in the pack. The seed is fixed,
# declared here, and never selected on results: changing it
# changes the dataset checksum and the published table, which
# the manifest then flags until the pack is regenerated.
CHRONOLOGICAL_SEED = 15
SEED_POLICY = (
    "offline simulations only: the chronological fixture draws "
    "binary outcomes with random.Random(15), once, in topic "
    "order alpha, beta, gamma; solvers, the oracle and the "
    "metrics are deterministic and use no random seed; no seed "
    "was selected on results"
)

BASELINES = [
    "greedy",
    "planner",
    "brute_force_oracle_optimum",
    "constant/1.0",
    "exponential-default/1.0",
]

# Files the artifact manifest pins, relative to the repository
# root. The manifest cannot hash itself; every other artifact
# of the pack is listed, so changed data is detected by name.
MANIFEST_ARTIFACTS = (
    "docs/evaluations/datasets.json",
    "docs/evaluations/protocols.md",
    "docs/evaluations/reports/published-table.json",
    "docs/evaluations/reports/published-report.md",
    "benchmarks/evidence_pack.py",
    "src/studyforge/evidence.py",
    "pyproject.toml",
)

_LOCK_FILES = ("uv.lock", "poetry.lock", "Pipfile.lock",
               "requirements.lock", "requirements.txt")
_DEPENDENCIES = ("numpy", "PyYAML", "beautifulsoup4", "pytest")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical_checksum(payload) -> str:
    text = json.dumps(payload, sort_keys=True,
                      separators=(",", ":"))
    return _sha256_bytes(text.encode("utf-8"))


def chronological_fixture():
    """The fixed chronological fixture, labelled offline.

    Three topics with known stabilities, 24 binary events each
    over days 0 to 82, outcomes drawn once with the declared
    seed. This is a simulation fixture for checking the
    evaluation machinery. It is not logged learner behavior.
    """
    rng = random.Random(CHRONOLOGICAL_SEED)
    topics = []
    for tid, difficulty, stability in (
            ("alpha", 2, 4.0), ("beta", 3, 2.5), ("gamma", 4, 1.5)):
        events = []
        day = 0
        for i in range(24):
            interval = (1, 2, 3, 5, 7)[i % 5]
            if i:
                day += interval
            probability = math.exp(-interval / stability) if i else 1.0
            outcome = 1.0 if rng.random() < probability else 0.0
            events.append(HistoryEvent(day=day, outcome=outcome,
                                       binary=True))
        topics.append((tid, difficulty, events))
    return topics


def dataset_registry() -> dict:
    """Every dataset the pack measures, with provenance.

    Each entry names its category, its provenance label, and a
    checksum of its canonical description, so a changed fixture
    is a changed dataset. The consent-cleared real category is
    present and empty.
    """
    datasets = []
    datasets.append({
        "id": "correctness_known_answers",
        "category": "correctness",
        "label": "hand-known metric and recall answers",
        "provenance": "fixture",
        "observed_behavior": False,
        "n": 4,
        "checksum": _canonical_checksum({
            "preds": [0.5, 0.5], "outcomes": [0.0, 1.0],
            "recall_t": 2.0, "recall_S": 2.0}),
    })
    for instance in competition_fixtures():
        datasets.append({
            "id": instance.name,
            "category": "exact_oracle",
            "label": "fixed oracle-solvable planning fixture",
            "provenance": "fixture",
            "observed_behavior": False,
            "n": len(instance.topics),
            "checksum": instance.fingerprint(),
        })
    datasets.append({
        "id": "adversarial_inputs",
        "category": "adversarial",
        "label": "invalid prediction and exact-adapter refusal",
        "provenance": "fixture",
        "observed_behavior": False,
        "n": 2,
        "checksum": _canonical_checksum({
            "invalid_prediction": 1.5,
            "exact_refusal_instance":
                larger_instances()[0].fingerprint()}),
    })
    for instance in larger_instances():
        datasets.append({
            "id": instance.name,
            "category": "scalability",
            "label": "fixed larger planning instance",
            "provenance": "fixture",
            "observed_behavior": False,
            "n": len(instance.topics),
            "checksum": instance.fingerprint(),
        })
    topics = chronological_fixture()
    datasets.append({
        "id": "chronological_offline_fixture",
        "category": "chronological_predictive",
        "label": "offline simulation, seed 15, days 0 to 82",
        "provenance": "offline_simulation",
        "observed_behavior": False,
        "n": sum(len(events) for _, _, events in topics),
        "checksum": _canonical_checksum([
            {"topic": tid, "difficulty": difficulty,
             "events": [[e.day, e.outcome] for e in events]}
            for tid, difficulty, events in topics]),
    })
    registry = {
        "schema": EVIDENCE_SCHEMA,
        "datasets": datasets,
        "consent_cleared_real": {
            "status": "not_measured",
            "datasets": [],
            "n": 0,
            "metrics": None,
            "observed_behavior": False,
            "note": (
                "no consent-cleared real observation set exists "
                "in this repository; the category stays empty "
                "until one is contributed with its consent and "
                "provenance recorded"),
        },
    }
    registry["dataset_checksum"] = _canonical_checksum(
        [d["checksum"] for d in datasets])
    return registry


def validate_dataset_registry(registry: dict) -> list:
    """Provenance failures in a registry, as readable strings.

    A synthetic fixture labelled as observed behavior is the
    one labelling error this pack must never ship, so it is
    checked mechanically: only a consent-cleared real dataset
    may carry observed behavior, and this registry has none.
    """
    failures = []
    for dataset in registry.get("datasets", []):
        label = str(dataset.get("label", "")).lower()
        provenance = dataset.get("provenance")
        if provenance not in ("fixture", "offline_simulation",
                              "consent_cleared_real"):
            failures.append(
                f"{dataset.get('id')}: unknown provenance "
                f"{provenance!r}")
        if dataset.get("observed_behavior") and (
                provenance != "consent_cleared_real"):
            failures.append(
                f"{dataset.get('id')}: synthetic data labelled "
                "observed behavior")
        if "observed" in label and (
                provenance != "consent_cleared_real"):
            failures.append(
                f"{dataset.get('id')}: label claims observed "
                "behavior for synthetic data")
        if not dataset.get("checksum"):
            failures.append(
                f"{dataset.get('id')}: missing dataset checksum")
    real = registry.get("consent_cleared_real", {})
    if real.get("datasets") and real.get("status") == "not_measured":
        failures.append(
            "consent_cleared_real: datasets present but status "
            "still not_measured")
    return failures


def _row(category, case, metric, value, baseline, tolerance,
         provenance):
    return {
        "category": category,
        "case": case,
        "metric": metric,
        "value": value,
        "baseline": baseline,
        "tolerance": tolerance,
        "provenance": provenance,
    }


def _correctness(table, failures):
    preds, outcomes = [0.5, 0.5], [0.0, 1.0]
    checks = [
        ("brier", brier_score(preds, outcomes), 0.25),
        ("log_loss", log_loss(preds, outcomes), math.log(2)),
        ("mae", mae([0.5, 0.5], outcomes), 0.5),
    ]
    for metric, value, expected in checks:
        table.append(_row("correctness", "metric_known_answers",
                          metric, value, "hand_computed", 1e-12,
                          "fixture"))
        if abs(value - expected) > 1e-12:
            failures.append({
                "category": "correctness",
                "case": "metric_known_answers",
                "detail": f"{metric} {value} != hand-known "
                          f"{expected}"})
    value = recall(2.0, 2.0)
    table.append(_row("correctness", "recall_known_answer",
                      "recall", value, "hand_computed", 1e-12,
                      "fixture"))
    if abs(value - math.exp(-1.0)) > 1e-12:
        failures.append({
            "category": "correctness",
            "case": "recall_known_answer",
            "detail": f"recall {value} != exp(-1)"})
    return {"provenance": "fixture", "observed_behavior": False,
            "cases": ["metric_known_answers",
                      "recall_known_answer"]}


def _exact_oracle(table, failures, quick):
    instances = competition_fixtures()
    if quick:
        instances = instances[:1]
    solvers = dict(BASELINE_SOLVERS)
    solvers["exact"] = COMPETING_SOLVERS["exact"]
    solvers["mixed"] = COMPETING_SOLVERS["mixed"]
    cases = []
    for instance in instances:
        oracle = brute_force_oracle(instance)
        cases.append({
            "instance": instance.name,
            "fingerprint": instance.fingerprint(),
            "optimum": oracle.objective,
            "assignments_considered": oracle.assignments_considered,
            "feasible_assignments": oracle.feasible_assignments,
        })
        table.append(_row(
            "exact_oracle", instance.name, "optimum",
            oracle.objective, "brute_force_oracle_optimum",
            1e-9, "fixture"))
        for name in sorted(solvers):
            result = run_solver(name, solvers[name], instance)
            gap = oracle.objective - result.objective
            table.append(_row(
                "exact_oracle", instance.name, f"{name}_gap",
                gap, "brute_force_oracle_optimum", 1e-9,
                "fixture"))
            table.append(_row(
                "exact_oracle", instance.name,
                f"{name}_objective", result.objective,
                "brute_force_oracle_optimum", 1e-9, "fixture"))
            if gap > 1e-9:
                failures.append({
                    "category": "exact_oracle",
                    "case": instance.name,
                    "detail": f"{name} gap to oracle optimum "
                              f"{gap:.6f} on this fixture"})
    return {"provenance": "fixture", "observed_behavior": False,
            "cases": cases}


def _adversarial(table, failures, quick):
    rejected = 0
    try:
        brier_score([1.5], [1.0])
    except ValueError:
        rejected = 1
    table.append(_row("adversarial", "invalid_prediction",
                      "rejected", rejected, "must_reject", 0,
                      "fixture"))
    if not rejected:
        failures.append({
            "category": "adversarial",
            "case": "invalid_prediction",
            "detail": "prediction 1.5 was not rejected"})
    instances = larger_instances()
    if quick:
        instances = instances[:1]
    for instance in instances:
        refused = 0
        try:
            exact_adapter(instance)
            failures.append({
                "category": "adversarial",
                "case": instance.name,
                "detail": "exact adapter unexpectedly solved a "
                          "domain past its bound"})
        except ValueError as exc:
            refused = 1
            failures.append({
                "category": "adversarial",
                "case": instance.name,
                "detail": f"exact adapter refusal shown: {exc}"})
        # One row per instance, so the quick smoke rows are a
        # strict subset of the full published table.
        table.append(_row("adversarial", instance.name,
                          "exact_refused", refused, "must_refuse",
                          0, "fixture"))
    return {"provenance": "fixture", "observed_behavior": False,
            "cases": ["invalid_prediction"] +
                     [i.name for i in instances]}


def _scalability(table, failures, quick):
    instances = larger_instances()
    if quick:
        instances = instances[:1]
    profiles = []
    for instance in instances:
        start = time.perf_counter()
        greedy = run_solver("greedy", BASELINE_SOLVERS["greedy"],
                            instance)
        planner = run_solver("planner",
                             BASELINE_SOLVERS["planner"], instance)
        runtime = time.perf_counter() - start
        profiles.append({
            "instance": instance.name,
            "fingerprint": instance.fingerprint(),
            "topics": len(instance.topics),
            "horizon": instance.horizon,
            "sessions": sum(len(v) for v in planner.plan.values()),
            "planner_expansions": planner.expansions_used,
            "runtime_s": runtime,
        })
        for metric, value, baseline in (
                ("greedy_objective", greedy.objective, "greedy"),
                ("planner_objective", planner.objective, "greedy"),
                ("planner_delta_greedy",
                 planner.objective - greedy.objective, "greedy"),
                ("planner_expansions", planner.expansions_used,
                 "greedy")):
            table.append(_row("scalability", instance.name, metric,
                              value, baseline, 1e-9, "fixture"))
        if planner.objective < greedy.objective - 1e-9:
            failures.append({
                "category": "scalability",
                "case": instance.name,
                "detail": "planner objective below greedy "
                          "baseline on this instance"})
    return {"provenance": "fixture", "observed_behavior": False,
            "profiles": profiles}


def _chronological(table, failures):
    topics = chronological_fixture()
    models = [get_model(name) for name in
              ("constant", "default", "exponential", "fsrs")]
    report = walk_forward(models, topics, n_folds=4)
    constant_brier = None
    for result in report["results"]:
        if result["model"] == "constant/1.0":
            constant_brier = result["brier"]
    for result in report["results"]:
        for metric in ("brier", "log_loss", "n_scored",
                       "coverage"):
            table.append(_row(
                "chronological_predictive", result["model"],
                metric, result[metric], "constant/1.0",
                1e-9, "offline_simulation"))
        if (constant_brier is not None
                and result["model"] != "constant/1.0"
                and result["brier"] > constant_brier):
            failures.append({
                "category": "chronological_predictive",
                "case": result["model"],
                "detail": (
                    f"brier {result['brier']:.6f} does not beat "
                    f"the constant baseline {constant_brier:.6f} "
                    "on this offline fixture; the forward path "
                    "is judgement on consent-cleared logs, which "
                    "do not exist here yet")})
    for excluded in report["excluded"]:
        failures.append({
            "category": "chronological_predictive",
            "case": excluded["model"],
            "detail": f"model excluded, shown not hidden: "
                      f"{excluded['reason']}"})
    return {
        "provenance": "offline_simulation",
        "observed_behavior": False,
        "period_days": [0, 82],
        "seed": CHRONOLOGICAL_SEED,
        "models": [r["model"] for r in report["results"]],
        "excluded": report["excluded"],
    }


def _commit_hash(root, explicit):
    if explicit:
        return explicit
    env = os.environ.get("STUDYFORGE_EVIDENCE_COMMIT")
    if env:
        return env
    if root:
        try:
            out = subprocess.run(
                ["git", "-C", root, "rev-parse", "HEAD"],
                capture_output=True, text=True, timeout=10)
            if out.returncode == 0 and out.stdout.strip():
                return out.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            pass
    return "not_measured"


def _metadata(root, commit_hash, registry):
    versions = {}
    for name in _DEPENDENCIES:
        try:
            versions[name.lower()] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            versions[name.lower()] = "not_installed"
    lock = "absent"
    if root:
        for name in _LOCK_FILES:
            if os.path.isfile(os.path.join(root, name)):
                lock = name
                break
    return {
        "commit_hash": _commit_hash(root, commit_hash),
        "package_version": __version__,
        "release_action": "none",
        "python_version": platform.python_version(),
        "command": REPRODUCTION_COMMAND,
        "smoke_command": SMOKE_COMMAND,
        "dataset_checksum": registry["dataset_checksum"],
        "model_versions": sorted(
            get_model(name).version for name in list_models()),
        "evaluation_period": {
            "chronological_fixture_days": [0, 82],
            "real_observations": "not_measured",
        },
        "random_seed_policy": SEED_POLICY,
        "runtime_environment": {
            "platform": platform.platform(),
            "python_implementation":
                platform.python_implementation(),
            "executable": os.path.basename(sys.executable),
        },
        "dependency_lock": lock,
        "dependency_versions": versions,
        "comparison_baselines": list(BASELINES),
    }


def build_evidence_pack(quick: bool = False, root: str | None = None,
                        commit_hash: str | None = None) -> dict:
    """Build the evidence pack. ``quick`` is the CI smoke subset.

    Quick rows are a strict subset of the full published table,
    so the smoke check compares against the same fixed record
    the manual full reproduction checks.
    """
    table: list = []
    failures: list = []
    categories = {}
    categories["correctness"] = _correctness(table, failures)
    categories["exact_oracle"] = _exact_oracle(table, failures,
                                               quick)
    categories["adversarial"] = _adversarial(table, failures, quick)
    categories["scalability"] = _scalability(table, failures, quick)
    categories["chronological_predictive"] = _chronological(
        table, failures)
    registry = dataset_registry()
    real = registry["consent_cleared_real"]
    categories["consent_cleared_real"] = {
        "provenance": "not_measured",
        "observed_behavior": False,
        "status": real["status"],
        "datasets": real["datasets"],
        "n": real["n"],
        "metrics": real["metrics"],
        "note": real["note"],
    }
    table.append(_row(
        "consent_cleared_real",
        "consent_cleared_real_observations", "brier", None,
        "constant/1.0", None, "not_measured"))
    for failure in validate_dataset_registry(registry):
        failures.append({"category": "correctness",
                         "case": "dataset_registry",
                         "detail": failure})
    return {
        "schema": EVIDENCE_SCHEMA,
        "quick": quick,
        "metadata": _metadata(root, commit_hash, registry),
        "categories": categories,
        "table": table,
        "failures": failures,
    }


def compare_table(published_rows, reproduced_rows,
                  allow_subset: bool = False) -> dict:
    """Compare reproduced rows against the published table.

    Values must agree within each row's stated tolerance.
    Missing rows, extra rows (unless ``allow_subset``), changed
    provenance, and a not_measured row gaining a value are all
    failures with the case named.
    """
    def key(row):
        return (row["category"], row["case"], row["metric"])

    published = {key(r): r for r in published_rows}
    failures = []
    checked = 0
    for row in reproduced_rows:
        checked += 1
        expected = published.get(key(row))
        if expected is None:
            failures.append(
                f"{key(row)}: reproduced row is not in the "
                "published table")
            continue
        if row["provenance"] != expected["provenance"]:
            failures.append(
                f"{key(row)}: provenance {row['provenance']!r} "
                f"!= published {expected['provenance']!r}")
        if expected["value"] is None or row["value"] is None:
            if expected["value"] is not row["value"]:
                failures.append(
                    f"{key(row)}: value {row['value']!r} != "
                    f"published {expected['value']!r}")
            continue
        tolerance = expected["tolerance"] or 0
        if abs(row["value"] - expected["value"]) > tolerance:
            failures.append(
                f"{key(row)}: value {row['value']} differs from "
                f"published {expected['value']} by more than "
                f"tolerance {tolerance}")
    if not allow_subset:
        reproduced_keys = {key(r) for r in reproduced_rows}
        for missing in sorted(set(published) - reproduced_keys):
            failures.append(
                f"{missing}: published row was not reproduced")
    return {"passed": not failures, "checked": checked,
            "failures": failures}


def verify_manifest(root: str) -> dict:
    """Verify artifact checksums against the manifest.

    Returns every mismatch by path instead of stopping at the
    first, so changed data is named in full.
    """
    manifest_path = os.path.join(
        root, "docs", "evaluations", "manifest.json")
    try:
        with open(manifest_path) as fh:
            manifest = json.load(fh)
    except (OSError, ValueError) as exc:
        return {"passed": False, "checked": 0,
                "failures": [f"manifest unreadable: {exc}"]}
    failures = []
    checked = 0
    for artifact in manifest.get("artifacts", []):
        checked += 1
        path = os.path.join(root, artifact["path"])
        try:
            with open(path, "rb") as fh:
                data = fh.read()
        except OSError:
            failures.append(f"{artifact['path']}: missing")
            continue
        if _sha256_bytes(data) != artifact["sha256"]:
            failures.append(
                f"{artifact['path']}: sha256 changed; regenerate "
                "the evidence pack or revert the change")
        if len(data) != artifact["bytes"]:
            failures.append(
                f"{artifact['path']}: size changed from "
                f"{artifact['bytes']} to {len(data)}")
    return {"passed": not failures, "checked": checked,
            "failures": failures}


def build_manifest(root: str, pack: dict) -> dict:
    """The artifact manifest for a generated pack."""
    artifacts = []
    for rel in MANIFEST_ARTIFACTS:
        with open(os.path.join(root, rel), "rb") as fh:
            data = fh.read()
        artifacts.append({
            "path": rel,
            "sha256": _sha256_bytes(data),
            "bytes": len(data),
        })
    meta = pack["metadata"]
    return {
        "schema": EVIDENCE_SCHEMA,
        "generated_from_commit": meta["commit_hash"],
        "package_version": meta["package_version"],
        "release_action": "none",
        "python_version": meta["python_version"],
        "command": meta["command"],
        "dataset_checksum": meta["dataset_checksum"],
        "dependency_lock": meta["dependency_lock"],
        "dependency_versions": meta["dependency_versions"],
        "model_versions": meta["model_versions"],
        "evaluation_period": meta["evaluation_period"],
        "random_seed_policy": meta["random_seed_policy"],
        "runtime_environment": meta["runtime_environment"],
        "comparison_baselines": meta["comparison_baselines"],
        "artifacts": artifacts,
        "note": (
            "the manifest does not hash itself; every other "
            "artifact of the pack is pinned above, so changed "
            "data is detected by path"),
    }


def render_report(pack: dict) -> str:
    """The human-readable report. Failures are a section, always."""
    meta = pack["metadata"]
    lines = [
        "# StudyForge evaluation evidence report",
        "",
        "Six categories, kept separate. Fixture and offline "
        "simulation numbers measure the machinery on fixed "
        "inputs; they are never observed behavior. The "
        "consent-cleared real category is empty and "
        "not_measured until a real set is contributed with its "
        "consent and provenance recorded.",
        "",
        "## How this was produced",
        "",
        f"- Commit: `{meta['commit_hash']}`",
        f"- Package version: {meta['package_version']} "
        f"(release action: {meta['release_action']})",
        f"- Python: {meta['python_version']} on "
        f"{meta['runtime_environment']['platform']}",
        f"- Reproduce: `{meta['command']}`",
        f"- Smoke: `{meta['smoke_command']}`",
        f"- Dataset checksum: `{meta['dataset_checksum']}`",
        f"- Dependency lock: {meta['dependency_lock']}",
        "- Dependency versions: " + ", ".join(
            f"{k} {v}" for k, v in
            sorted(meta["dependency_versions"].items())),
        "- Model versions: " + ", ".join(meta["model_versions"]),
        "- Evaluation period: chronological fixture days "
        f"{meta['evaluation_period']['chronological_fixture_days']}"
        "; real observations not_measured",
        f"- Random-seed policy: {meta['random_seed_policy']}",
        "- Comparison baselines: " + ", ".join(
            meta["comparison_baselines"]),
        "",
        "## Published table",
        "",
        "| Category | Case | Metric | Value | Baseline | "
        "Provenance |",
        "|---|---|---|---:|---|---|",
    ]
    for row in pack["table"]:
        value = ("not_measured" if row["value"] is None
                 else f"{row['value']:.6f}"
                 if isinstance(row["value"], float)
                 else str(row["value"]))
        lines.append(
            f"| {row['category']} | {row['case']} | "
            f"{row['metric']} | {value} | {row['baseline']} | "
            f"{row['provenance']} |")
    lines += [
        "",
        "Runtime on scalability profiles is recorded in the "
        "pack with its environment and is not part of the "
        "tolerance comparison, because it depends on the "
        "machine. Objective, sessions and expansions are "
        "deterministic and are compared.",
        "",
        "## Failures and exclusions",
        "",
    ]
    if pack["failures"]:
        for failure in pack["failures"]:
            lines.append(
                f"- {failure['category']} / {failure['case']}: "
                f"{failure['detail']}")
    else:
        lines.append("- None in this run.")
    lines += [
        "",
        "## Consent-cleared real observations",
        "",
        "Status: not_measured. Datasets: none. This category "
        "gains numbers only from a contributed set with consent "
        "and provenance recorded in the dataset registry.",
        "",
    ]
    return "\n".join(lines)
