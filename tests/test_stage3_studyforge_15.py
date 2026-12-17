"""A15: dedicated benchmark, artifact and release evidence pack.

Fixture-first: these tests pin the six separated evidence
categories, the published-table reproduction, manifest tamper
detection, visible failures, and the empty real-observation
category before the evidence module exists. Every number here is
a fixture or offline simulation number. None of it is observed
behavior, and the tests say so in the data itself.
"""

import json
import math
import os
import shutil

import pytest

from studyforge.evidence import (
    CATEGORIES,
    build_evidence_pack,
    compare_table,
    dataset_registry,
    render_report,
    validate_dataset_registry,
    verify_manifest,
)

ROOT = os.path.join(os.path.dirname(__file__), "..")
EVAL_DIR = os.path.join(ROOT, "docs", "evaluations")


def _published():
    with open(os.path.join(
            EVAL_DIR, "reports", "published-table.json")) as fh:
        return json.load(fh)


def _row(pack, category, case, metric):
    rows = [r for r in pack["table"]
            if r["category"] == category and r["case"] == case
            and r["metric"] == metric]
    assert len(rows) == 1, (category, case, metric, rows)
    return rows[0]


# --- categories stay separate, real data stays empty -------------------

def test_stage3_studyforge_15_six_categories_separate_and_labelled():
    pack = build_evidence_pack(quick=True)
    assert tuple(pack["categories"]) == CATEGORIES
    assert CATEGORIES == (
        "correctness",
        "exact_oracle",
        "adversarial",
        "scalability",
        "chronological_predictive",
        "consent_cleared_real",
    )
    for name, category in pack["categories"].items():
        assert category["provenance"] in (
            "fixture", "offline_simulation", "not_measured"), name
        assert category["observed_behavior"] is False, name


def test_stage3_studyforge_15_real_observations_empty_not_measured():
    pack = build_evidence_pack(quick=True)
    real = pack["categories"]["consent_cleared_real"]
    assert real["status"] == "not_measured"
    assert real["datasets"] == []
    assert real["n"] == 0
    assert real["metrics"] is None
    row = _row(pack, "consent_cleared_real",
               "consent_cleared_real_observations", "brier")
    assert row["value"] is None
    assert row["provenance"] == "not_measured"


def test_stage3_studyforge_15_no_fixture_labelled_observed():
    registry = dataset_registry()
    assert validate_dataset_registry(registry) == []
    for dataset in registry["datasets"]:
        assert dataset["observed_behavior"] is False
        assert "observed" not in dataset["label"]
    tampered = json.loads(json.dumps(registry))
    tampered["datasets"][0]["label"] = "observed behavior"
    tampered["datasets"][0]["observed_behavior"] = True
    failures = validate_dataset_registry(tampered)
    assert failures
    assert any("observed" in f for f in failures)


# --- correctness and oracle rows are known answers ----------------------

def test_stage3_studyforge_15_correctness_known_answers():
    pack = build_evidence_pack(quick=True)
    assert _row(pack, "correctness", "metric_known_answers",
                "brier")["value"] == pytest.approx(0.25)
    assert _row(pack, "correctness", "metric_known_answers",
                "log_loss")["value"] == pytest.approx(math.log(2))
    assert _row(pack, "correctness", "metric_known_answers",
                "mae")["value"] == pytest.approx(0.5)
    assert _row(pack, "correctness", "recall_known_answer",
                "recall")["value"] == pytest.approx(math.exp(-1.0))


def test_stage3_studyforge_15_exact_oracle_gap_rows():
    pack = build_evidence_pack(quick=True)
    greedy = _row(pack, "exact_oracle", "tight_shared_deadline",
                  "greedy_gap")
    planner = _row(pack, "exact_oracle", "tight_shared_deadline",
                   "planner_gap")
    exact = _row(pack, "exact_oracle", "tight_shared_deadline",
                 "exact_gap")
    assert greedy["value"] > 0.08
    assert planner["value"] == pytest.approx(0.0, abs=1e-9)
    assert exact["value"] == pytest.approx(0.0, abs=1e-9)
    assert greedy["baseline"] == "brute_force_oracle_optimum"
    assert greedy["provenance"] == "fixture"


def test_stage3_studyforge_15_adversarial_refusals_recorded():
    pack = build_evidence_pack(quick=True)
    assert _row(pack, "adversarial", "invalid_prediction",
                "rejected")["value"] == 1
    assert _row(pack, "adversarial",
                "larger_adversarial_shared_deadlines",
                "exact_refused")["value"] == 1
    details = " ".join(f["detail"] for f in pack["failures"])
    assert "exact adapter" in details


def test_stage3_studyforge_15_chronological_baselines_and_exclusion():
    pack = build_evidence_pack(quick=True)
    for model in ("constant/1.0", "exponential-default/1.0",
                  "exponential/1.0"):
        row = _row(pack, "chronological_predictive", model, "brier")
        assert row["provenance"] == "offline_simulation"
        assert row["baseline"] == "constant/1.0"
    n = _row(pack, "chronological_predictive", "constant/1.0",
             "n_scored")
    assert n["value"] == 72
    # The FSRS adapter cannot run on topic-level fixture events.
    # That exclusion is a shown failure, not a silent omission.
    assert any("fsrs-adapter/1.0" in f["case"]
               for f in pack["failures"])


def test_stage3_studyforge_15_scalability_profile_rows():
    pack = build_evidence_pack(quick=True)
    row = _row(pack, "scalability",
               "larger_adversarial_shared_deadlines",
               "planner_objective")
    greedy = _row(pack, "scalability",
                  "larger_adversarial_shared_deadlines",
                  "greedy_objective")
    assert row["value"] > greedy["value"]
    assert row["baseline"] == "greedy"
    profile = pack["categories"]["scalability"]["profiles"][0]
    assert profile["topics"] == 10
    assert profile["horizon"] == 14
    # Runtime is environment dependent: recorded, never compared.
    assert profile["runtime_s"] >= 0
    assert "runtime_s" not in {
        r["metric"] for r in pack["table"]
        if r["category"] == "scalability"}


# --- metadata records how every number was produced ---------------------

def test_stage3_studyforge_15_metadata_complete():
    pack = build_evidence_pack(quick=True, commit_hash="abc123")
    meta = pack["metadata"]
    assert meta["commit_hash"] == "abc123"
    assert meta["python_version"]
    assert meta["command"] == (
        "python benchmarks/evidence_pack.py --check")
    assert len(meta["dataset_checksum"]) == 64
    assert "exponential/1.0" in meta["model_versions"]
    assert meta["evaluation_period"][
        "chronological_fixture_days"] == [0, 82]
    assert meta["evaluation_period"]["real_observations"] == (
        "not_measured")
    assert "offline" in meta["random_seed_policy"].lower()
    assert "15" in meta["random_seed_policy"]
    assert meta["runtime_environment"]["platform"]
    assert "greedy" in meta["comparison_baselines"]
    assert "constant/1.0" in meta["comparison_baselines"]
    # This repository has no dependency lock file. The pack
    # records that plainly instead of inventing one.
    assert meta["dependency_lock"] == "absent"
    assert meta["dependency_versions"]["numpy"]
    assert meta["release_action"] == "none"


# --- published table reproduction and manifest --------------------------

def test_stage3_studyforge_15_quick_reproduces_published_subset():
    published = _published()
    pack = build_evidence_pack(quick=True)
    result = compare_table(published["table"], pack["table"],
                           allow_subset=True)
    assert result["failures"] == []
    assert result["passed"] is True
    assert result["checked"] == len(pack["table"])
    # A changed value is caught, with the case named.
    changed = json.loads(json.dumps(pack["table"]))
    changed[0]["value"] = (changed[0]["value"] or 0) + 1.0
    result = compare_table(published["table"], changed,
                           allow_subset=True)
    assert result["passed"] is False
    assert result["failures"]


def test_stage3_studyforge_15_published_table_covers_all_categories():
    published = _published()
    categories = {r["category"] for r in published["table"]}
    assert categories == set(CATEGORIES)
    oracle_cases = {r["case"] for r in published["table"]
                    if r["category"] == "exact_oracle"}
    assert len(oracle_cases) == 5
    scaling_cases = {r["case"] for r in published["table"]
                     if r["category"] == "scalability"}
    assert len(scaling_cases) == 3
    for row in published["table"]:
        assert row["provenance"] in (
            "fixture", "offline_simulation", "not_measured")
        if row["value"] is not None:
            assert row["tolerance"] >= 0  # 0 means exact


def test_stage3_studyforge_15_manifest_verifies_and_detects_change(
        tmp_path):
    result = verify_manifest(ROOT)
    assert result["passed"] is True, result["failures"]
    assert result["checked"] >= 5
    # Copy the artifact tree, change one dataset byte, and the
    # manifest must name the changed file.
    work = tmp_path / "repo"
    shutil.copytree(os.path.join(ROOT, "docs", "evaluations"),
                    work / "docs" / "evaluations")
    for rel in ("src/studyforge/evidence.py",
                "benchmarks/evidence_pack.py", "pyproject.toml"):
        target = work / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(os.path.join(ROOT, rel), target)
    datasets = work / "docs" / "evaluations" / "datasets.json"
    datasets.write_text(datasets.read_text() + "\n")
    result = verify_manifest(str(work))
    assert result["passed"] is False
    assert any("datasets.json" in f for f in result["failures"])


def test_stage3_studyforge_15_failures_remain_in_report():
    published = _published()
    assert published["failures"], "published failures must be shown"
    with open(os.path.join(
            EVAL_DIR, "reports", "published-report.md")) as fh:
        report = fh.read()
    assert "## Failures and exclusions" in report
    for failure in published["failures"]:
        assert failure["case"] in report
    assert "not_measured" in report
    assert "observed behavior" not in report.lower().replace(
        "never observed behavior", "")
    # Rendering a fresh pack keeps its failures too.
    rendered = render_report(build_evidence_pack(quick=True))
    assert "## Failures and exclusions" in rendered
    assert "fsrs-adapter/1.0" in rendered


def test_stage3_studyforge_15_no_version_bump():
    with open(os.path.join(EVAL_DIR, "manifest.json")) as fh:
        manifest = json.load(fh)
    assert manifest["release_action"] == "none"
    with open(os.path.join(ROOT, "pyproject.toml")) as fh:
        pyproject = fh.read()
    assert f'version = "{manifest["package_version"]}"' in pyproject
    assert manifest["package_version"] == "1.2.0"
