"""A12: personalization without small-sample overfit.

Fixture-first: these tests pin the documented prior, the two
observation models, cutoff immutability, and the predeclared
selection criterion before the estimator exists. Fixture data is
synthetic and labelled as such; nothing here is owner data.
"""

import math
import os
import random

import pytest

from studyforge import cli
from studyforge.calibration import (
    MIN_EFFECTIVE_SAMPLES,
    RecallObservation,
    fit_personalized,
    predictive_interval,
    select_personalization,
)
from studyforge.evaluations import personalization_walk_forward
from studyforge.memory import fit_stability, initial_stability
from studyforge.models.base import HistoryEvent

EXAMS = os.path.join(os.path.dirname(__file__), "..", "exams.yaml")


def obs(interval, recall, kind="fractional", topic="t", domain="d",
        day=None):
    return RecallObservation(interval=interval, recall=recall, kind=kind,
                             topic=topic, domain=domain, day=day)


def frac_pairs(S, intervals, topic="t", domain="d", start_day=0):
    out, day = [], start_day
    for t in intervals:
        day += t
        out.append(obs(t, math.exp(-t / S), topic=topic, domain=domain,
                       day=day))
    return out


# --- sparse data reverts to the documented prior ----------------------

def test_stage3_studyforge_12_sparse_topic_reverts_to_default_prior():
    # Three perfect reports: the legacy fit jumps to the ceiling.
    pairs = [(2.0, 1.0), (3.0, 1.0), (4.0, 1.0)]
    assert fit_stability(pairs) == pytest.approx(60.0)
    fit = fit_personalized([obs(t, r) for t, r in pairs], difficulty=3)
    assert fit.fallback is True
    assert fit.source == "default"
    assert fit.S == pytest.approx(initial_stability(3))
    assert fit.effective_n < MIN_EFFECTIVE_SAMPLES


def test_stage3_studyforge_12_sparse_topic_uses_pooled_prior():
    # A sparse topic inherits the pooled domain/user prior built from
    # other topics, not its own three reports and not the default.
    others = (frac_pairs(6.0, [2, 3, 4, 2, 3, 4, 2, 3], topic="a")
              + frac_pairs(6.0, [3, 2, 4, 3, 2, 4, 3, 2], topic="b"))
    fit = fit_personalized(
        [obs(2, 0.0), obs(3, 0.0), obs(4, 0.0)],
        domain_observations=others, user_observations=others,
        difficulty=3)
    assert fit.fallback is True
    assert fit.source in ("domain", "user")
    assert fit.S == pytest.approx(fit.prior_S)
    assert fit.S > initial_stability(3)  # pooled evidence moved it
    assert fit.S < 6.0  # and shrinkage kept it off the pooled truth


def test_stage3_studyforge_12_one_more_report_does_not_wildly_switch():
    base = frac_pairs(2.0, [2, 3, 4, 2, 3])
    before = fit_personalized(base, difficulty=3)
    after = fit_personalized(base + [obs(2, 1.0, day=99)], difficulty=3)
    assert abs(math.log(after.S / before.S)) < 0.5


# --- observation models ------------------------------------------------

def test_stage3_studyforge_12_binary_and_fractional_differ():
    intervals = [1, 2, 3, 4, 6, 8, 2, 3, 4, 6]
    binary = [obs(t, 1.0 if t <= 3 else 0.0, kind="binary", day=i)
              for i, t in enumerate(intervals)]
    fractional = [obs(t, 1.0 if t <= 3 else 0.0, kind="fractional",
                      day=i) for i, t in enumerate(intervals)]
    fit_b = fit_personalized(binary, difficulty=3)
    fit_f = fit_personalized(fractional, difficulty=3)
    assert fit_b.n_binary == len(intervals) and fit_b.n_fractional == 0
    assert fit_f.n_fractional == len(intervals) and fit_f.n_binary == 0
    # Same endpoints, different models: fractional endpoints are
    # smoothed and down-weighted, so the fits and effective samples
    # differ, and neither blows up to a clamp.
    assert fit_b.S != pytest.approx(fit_f.S)
    assert fit_f.effective_n < fit_b.effective_n
    for fit in (fit_b, fit_f):
        assert 0.1 < fit.S < 60.0


def test_stage3_studyforge_12_zero_and_one_reports_are_bounded():
    zeros = fit_personalized(
        [obs(2, 0.0, day=i) for i in range(12)], difficulty=3)
    ones = fit_personalized(
        [obs(2, 1.0, day=i) for i in range(12)], difficulty=3)
    assert 0.1 < zeros.S < initial_stability(3)
    assert initial_stability(3) < ones.S < 60.0


def test_stage3_studyforge_12_recovers_known_stability_with_shrinkage():
    fit = fit_personalized(frac_pairs(4.0, [1, 2, 3, 4, 6, 8] * 4),
                           difficulty=3)
    assert fit.fallback is False
    assert fit.source == "topic"
    # Shrunk toward the 1.0-day default, so below the truth, but close.
    assert 2.5 < fit.S < 4.0
    assert fit.S_lo < fit.S < fit.S_hi


def test_stage3_studyforge_12_old_reports_are_discounted():
    recent = frac_pairs(6.0, [3] * 10, start_day=1000)
    stale = frac_pairs(0.5, [3] * 10, start_day=0)
    fit = fit_personalized(stale + recent, difficulty=3, cutoff_day=1035)
    fresh_only = fit_personalized(recent, difficulty=3, cutoff_day=1035)
    assert fit.S > 2.0  # stale fast-forgetting does not dominate
    assert abs(math.log(fit.S / fresh_only.S)) < 0.6


def test_stage3_studyforge_12_validation_rejects_bad_observations():
    with pytest.raises(ValueError):
        obs(0, 0.5)
    with pytest.raises(ValueError):
        obs(2, 1.5)
    with pytest.raises(ValueError):
        obs(2, 0.5, kind="binary")
    with pytest.raises(ValueError):
        obs(2, 0.5, kind="guess")


# --- cutoff immutability ------------------------------------------------

def test_stage3_studyforge_12_fit_immutable_by_cutoff():
    early = frac_pairs(3.0, [2, 3, 4, 2, 3, 4, 2, 3])
    late = [obs(2, 0.0, day=500), obs(2, 0.0, day=502)]
    same_day = [obs(2, 0.0, day=100)]
    a = fit_personalized(early, difficulty=3, cutoff_day=100)
    b = fit_personalized(early + late + same_day, difficulty=3,
                         cutoff_day=100)
    assert a == b
    with pytest.raises(Exception):
        a.S = 9.0  # frozen fitted state


# --- predictive intervals ------------------------------------------------

def test_stage3_studyforge_12_predictive_interval_widens_when_sparse():
    sparse = fit_personalized([obs(2, 0.5)], difficulty=1)
    rich = fit_personalized(frac_pairs(3.0, [1, 2, 3, 4] * 6),
                            difficulty=3)
    lo_s, hi_s = predictive_interval(sparse, 3.0)
    lo_r, hi_r = predictive_interval(rich, 3.0)
    assert 0.0 <= lo_s < hi_s <= 1.0
    assert (hi_s - lo_s) > (hi_r - lo_r)
    lo_b, hi_b = predictive_interval(rich, 3.0, kind="binary")
    assert (hi_b - lo_b) > (hi_r - lo_r)


# --- chronological holdout and the predeclared criterion -----------------

def _fixture_topics(seed=7):
    """Synthetic fixture: four topics, two domains, known stabilities.

    Fractional reports are the true recall plus seeded noise, clipped
    to [0, 1] so floor and ceiling reports occur. Labelled fixture.
    """
    rng = random.Random(seed)
    specs = [("alpha", 3, 0.8, "domain-a"), ("beta", 3, 1.2, "domain-a"),
             ("gamma", 3, 5.0, "domain-b"), ("delta", 3, 7.0, "domain-b")]
    topics, domains = [], {}
    for tid, difficulty, S, domain in specs:
        domains[tid] = domain
        events, day = [HistoryEvent(day=0, outcome=None)], 0
        for i in range(40):
            interval = [1, 2, 3, 4, 6][i % 5]
            day += interval
            true_r = math.exp(-interval / S)
            reported = min(1.0, max(0.0, true_r + rng.gauss(0, 0.08)))
            events.append(HistoryEvent(day=day, outcome=reported))
        topics.append((tid, difficulty, events))
    return topics, domains


def test_stage3_studyforge_12_holdout_reports_coverage_and_strata():
    topics, domains = _fixture_topics()
    report = personalization_walk_forward(topics, domains=domains)
    assert report["label"] == "fixture_offline" or report["n_scored"] > 0
    assert report["n_scored"] == 160
    for name in ("personalized", "default", "legacy"):
        assert report[name]["n"] == 160
        assert report[name]["brier"] is not None
    cov = report["coverage"]
    assert cov["n"] == 160 and 0.0 <= cov["empirical"] <= 1.0
    assert cov["level"] == pytest.approx(0.8)
    # Stratified calibration, every stratum carrying its n, summing
    # back to the scored total.
    for key in ("by_kind", "by_interval", "by_domain"):
        strata = report["stratified"][key]
        assert strata
        assert sum(s["n"] for s in strata.values()) == 160
        for s in strata.values():
            if s["n"]:
                assert s["predicted"] is not None
                assert s["observed"] is not None
    assert report["calibration_bins"]
    assert sum(b["n"] for b in report["calibration_bins"]) == 160


def test_stage3_studyforge_12_holdout_is_chronological():
    topics, domains = _fixture_topics()
    report = personalization_walk_forward(topics, domains=domains)
    # Flipping every late outcome cannot change earlier predictions.
    flipped = []
    for tid, difficulty, events in topics:
        flipped.append((tid, difficulty, [
            HistoryEvent(day=e.day,
                         outcome=(None if e.outcome is None else
                                  1.0 - e.outcome if e.day > 60
                                  else e.outcome),
                         binary=e.binary)
            for e in events]))
    report2 = personalization_walk_forward(flipped, domains=domains)
    early1 = [r for r in report["records"] if r["day"] <= 60]
    early2 = [r for r in report2["records"] if r["day"] <= 60]
    assert early1 == early2
    assert report["records"] != report2["records"]


def test_stage3_studyforge_12_selection_criterion_is_predeclared():
    topics, domains = _fixture_topics()
    report = personalization_walk_forward(topics, domains=domains)
    verdict = select_personalization(report)
    assert verdict["criterion"]["min_scored"] == 30
    assert verdict["criterion"]["min_brier_gain_vs_default"] == \
        pytest.approx(0.01)
    # The verdict follows the criterion arithmetic exactly, whichever
    # way the fixture lands; it never upgrades a failing holdout.
    gain = report["default"]["brier"] - report["personalized"]["brier"]
    legacy_gap = (report["personalized"]["brier"]
                  - report["legacy"]["brier"])
    expected = (report["n_scored"] >= 30 and gain >= 0.01
                and legacy_gap <= 0.005
                and 0.60 <= report["coverage"]["empirical"] <= 0.95)
    assert verdict["selected"] is expected
    assert verdict["deployed"] == ("personalized" if expected
                                   else "default")
    assert verdict["reasons"]


def test_stage3_studyforge_12_sparse_holdout_falls_back():
    topics = [("only", 3, [HistoryEvent(day=0, outcome=None),
                           HistoryEvent(day=2, outcome=0.5),
                           HistoryEvent(day=5, outcome=0.4)])]
    report = personalization_walk_forward(topics)
    verdict = select_personalization(report)
    assert report["n_scored"] == 2
    assert verdict["selected"] is False
    assert verdict["deployed"] == "default"


# --- CLI: read-only report, nothing activates by default ------------------

def test_stage3_studyforge_12_cli_calibration_is_read_only(tmp_path,
                                                           capsys):
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", EXAMS])
    cli.main(["--state", sp, "log", "--topic", "Rotation",
              "--minutes", "25", "--day", "0", "--recall", "0.0"])
    cli.main(["--state", sp, "log", "--topic", "Rotation",
              "--minutes", "25", "--day", "2", "--recall", "0.37"])
    before = open(sp, "rb").read()
    capsys.readouterr()
    cli.main(["--state", sp, "calibration"])
    out = capsys.readouterr().out
    assert open(sp, "rb").read() == before
    assert "Rotation" in out
    assert "prior" in out.lower()
    assert "unchanged" in out.lower()
