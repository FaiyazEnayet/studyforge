"""Personalization without small-sample overfit.

The legacy per-topic fit (``memory.fit_stability``) trusts three
usable pairs of self-reported recall. Three noisy fractions, with
floor and ceiling reports among them, can swing a topic's stability
from the floor clamp to the ceiling clamp. This module is the
conservative alternative, built to be judged on held-out data
before it is trusted with anything:

Hierarchy
---------
A topic rate is shrunk toward a pooled domain (exam) prior, the
domain rate toward a pooled user prior, and the user rate toward
the difficulty default. The target topic is excluded from its own
pools, so no observation is counted twice. Shrinkage is a Gaussian
prior on the log rate, so estimates move multiplicatively and can
never cross zero. Fitted complexity is one rate per topic; no
shape parameter is fitted, because sparse self-reports cannot
support one.

Observation models
------------------
Binary recall (a right-or-wrong retrieval, exactly 0 or 1) scores
by Bernoulli likelihood at ``p = exp(-t / S)``. Fractional recall
(a self-reported fraction remembered) is a different observation:
its endpoints are smoothed toward the middle, its weight is
discounted, and its per-report loss is capped, so a reported 0 or
1 fraction is strong evidence, never certainty, and one wild
report cannot dominate the fit.

Effective sample and fallback
-----------------------------
Each observation carries a weight (binary 1, fractional less) and
a recency discount with a stated half-life, because stability
itself changes and old reports describe an older memory. A level
whose effective sample is below ``MIN_EFFECTIVE_SAMPLES`` does
not fit at all: it reverts exactly to its documented prior. The
same rule at every level means sparse data produces the prior,
not a wild switch, and one more report moves the estimate by a
bounded amount.

Selection
---------
``select_personalization`` applies the predeclared criterion to a
chronological holdout report (see
``evaluations.personalization_walk_forward``): enough scored
held-out events, a stated Brier gain over the difficulty default,
no stated loss against the legacy three-pair fit, and empirical
predictive-interval coverage inside a stated band. Anything else
is a fallback verdict and defaults remain the deployed behavior.
Nothing in this module activates by itself: ``log`` and planning
keep their current behavior, and the CLI ``calibration`` command
only reports.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .memory import S_MAX, S_MIN, initial_stability

# A level fits only at or above this recency-weighted effective
# sample; below it the level reverts exactly to its prior. Twice
# the legacy three-pair threshold, in effective rather than raw
# counts, so discounted fractional reports need more company.
MIN_EFFECTIVE_SAMPLES = 6.0

# Observation weights: a binary retrieval is one exact trial; a
# self-reported fraction is discounted for reporting noise.
BINARY_WEIGHT = 1.0
FRACTIONAL_WEIGHT = 0.75

# Fractional endpoints are smoothed as (R * K + 0.5) / (K + 1):
# a reported 0 becomes 0.05 and a reported 1 becomes 0.95 at K = 9.
FRACTIONAL_SMOOTHING_K = 9.0

# Per-report loss caps (nats, before weighting): robustness to a
# single wild report, tighter for self-reported fractions.
BINARY_LOSS_CAP = 6.0
FRACTIONAL_LOSS_CAP = 3.0

# Recency discount half-life in days: a report this old counts
# half, because the stability it measured has itself moved.
RECENCY_HALF_LIFE_DAYS = 180.0

# Gaussian prior scale on the log rate at each hierarchy level.
PRIOR_LOG_SD = 0.7
USER_PRIOR_LOG_SD = 1.0

# Predeclared selection criterion for the chronological holdout.
SELECTION_CRITERION = {
    "min_scored": 30,
    "min_brier_gain_vs_default": 0.01,
    "max_brier_loss_vs_legacy": 0.005,
    "coverage_level": 0.8,
    "coverage_band": (0.60, 0.95),
}

_Z = {0.8: 1.2815515655446004, 0.9: 1.6448536269514722,
      0.95: 1.959963984540054}


@dataclass(frozen=True)
class RecallObservation:
    """One usable (interval, recall) observation.

    ``kind`` is ``"binary"`` for an exact right-or-wrong retrieval
    (recall exactly 0 or 1) or ``"fractional"`` for a self-reported
    fraction remembered. ``day`` is the day the review happened;
    fits at a cutoff use only observations strictly before it.
    """

    interval: float
    recall: float
    kind: str = "fractional"
    topic: str | None = None
    domain: str | None = None
    day: int | None = None

    def __post_init__(self) -> None:
        if isinstance(self.interval, bool) or not isinstance(
                self.interval, (int, float)) or not math.isfinite(
                float(self.interval)) or float(self.interval) <= 0:
            raise ValueError(
                f"interval must be a positive number of days, got "
                f"{self.interval!r}")
        if isinstance(self.recall, bool) or not isinstance(
                self.recall, (int, float)) or not math.isfinite(
                float(self.recall)) or not 0.0 <= float(self.recall) <= 1.0:
            raise ValueError(
                f"recall must be between 0 and 1, got {self.recall!r}")
        if self.kind not in ("binary", "fractional"):
            raise ValueError(
                f"kind must be 'binary' or 'fractional', got "
                f"{self.kind!r}")
        if self.kind == "binary" and float(self.recall) not in (0.0, 1.0):
            raise ValueError(
                f"binary recall must be exactly 0 or 1, got "
                f"{self.recall!r}; log a fraction as fractional")
        if self.day is not None and (
                isinstance(self.day, bool)
                or not isinstance(self.day, int) or self.day < 0):
            raise ValueError(
                f"day must be a whole day offset of 0 or later, got "
                f"{self.day!r}")
        object.__setattr__(self, "interval", float(self.interval))
        object.__setattr__(self, "recall", float(self.recall))


@dataclass(frozen=True)
class PersonalizedFit:
    """One fitted stability with its prior, evidence, and interval.

    ``source`` names where ``S`` came from: ``"topic"`` for a
    shrunk per-topic fit, or the prior level it reverted to
    (``"domain"``, ``"user"``, ``"default"``) when ``fallback`` is
    true. ``S_lo``/``S_hi`` are the Laplace interval on stability
    from the log-rate posterior scale ``log_rate_sd``. The fit is
    frozen: a fitted state at a cutoff never changes afterwards.
    """

    S: float
    source: str
    fallback: bool
    prior_S: float
    prior_source: str
    n: int
    n_binary: int
    n_fractional: int
    effective_n: float
    log_rate_sd: float
    S_lo: float
    S_hi: float
    cutoff_day: int | None

    def to_dict(self) -> dict:
        return {
            "S": self.S, "source": self.source,
            "fallback": self.fallback, "prior_S": self.prior_S,
            "prior_source": self.prior_source, "n": self.n,
            "n_binary": self.n_binary,
            "n_fractional": self.n_fractional,
            "effective_n": self.effective_n,
            "log_rate_sd": self.log_rate_sd,
            "S_lo": self.S_lo, "S_hi": self.S_hi,
            "cutoff_day": self.cutoff_day,
        }


def _weight(obs: RecallObservation, reference_day: int | None) -> float:
    w = BINARY_WEIGHT if obs.kind == "binary" else FRACTIONAL_WEIGHT
    if reference_day is not None and obs.day is not None:
        age = max(0, reference_day - obs.day)
        w *= 0.5 ** (age / RECENCY_HALF_LIFE_DAYS)
    return w


def _report_value(obs: RecallObservation) -> float:
    """The recall value the observation model scores.

    Binary reports score exactly. Fractional reports are smoothed
    so floor and ceiling reports stay finite evidence.
    """
    if obs.kind == "binary":
        return obs.recall
    k = FRACTIONAL_SMOOTHING_K
    return (obs.recall * k + 0.5) / (k + 1.0)


def _prepared(observations, reference_day):
    """(interval, scored value, weight, cap) per observation, once."""
    return [(o.interval, _report_value(o), _weight(o, reference_day),
             BINARY_LOSS_CAP if o.kind == "binary"
             else FRACTIONAL_LOSS_CAP) for o in observations]


def _loss(log_rate: float, prepared) -> float:
    """Weighted, capped negative log likelihood at a log rate."""
    rate = math.exp(log_rate)
    total = 0.0
    for interval, r, weight, cap in prepared:
        p = math.exp(-interval * rate)
        p = min(1.0 - 1e-12, max(1e-12, p))
        nll = -(r * math.log(p) + (1.0 - r) * math.log(1.0 - p))
        total += weight * (nll if nll < cap else cap)
    return total


def _fit_level(observations, prior_S: float, prior_log_sd: float,
               reference_day) -> tuple[float, float, float]:
    """Penalized fit of one level toward its prior.

    Returns (S, effective_n, log_rate_sd). Below the minimum
    effective sample the level reverts exactly to ``prior_S`` and
    the posterior scale is the prior scale. The optimizer is a
    deterministic grid plus golden-section refinement over the log
    rate, bounded by the same [S_MIN, S_MAX] clamps as the legacy
    fit, so repeated fits are identical.
    """
    prepared = _prepared(observations, reference_day)
    effective_n = sum(w for _, _, w, _ in prepared)
    if effective_n < MIN_EFFECTIVE_SAMPLES:
        return prior_S, effective_n, prior_log_sd
    prior_x = -math.log(prior_S)  # log rate of the prior stability
    precision = 1.0 / (prior_log_sd ** 2)

    def objective(x: float) -> float:
        return (_loss(x, prepared)
                + 0.5 * precision * (x - prior_x) ** 2)

    lo, hi = -math.log(S_MAX), -math.log(S_MIN)
    grid = 120
    best_x, best_v = lo, objective(lo)
    for i in range(1, grid + 1):
        x = lo + (hi - lo) * i / grid
        v = objective(x)
        if v < best_v:
            best_x, best_v = x, v
    step = (hi - lo) / grid
    a, b = max(lo, best_x - step), min(hi, best_x + step)
    inv_phi = (math.sqrt(5.0) - 1.0) / 2.0
    c = b - inv_phi * (b - a)
    d = a + inv_phi * (b - a)
    fc, fd = objective(c), objective(d)
    for _ in range(100):
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - inv_phi * (b - a)
            fc = objective(c)
        else:
            a, c, fc = c, d, fd
            d = a + inv_phi * (b - a)
            fd = objective(d)
    x = (a + b) / 2.0
    # Laplace scale from the numerical Hessian at the optimum.
    h = 1e-4
    hess = (objective(x + h) - 2.0 * objective(x)
            + objective(x - h)) / (h * h)
    sd = 1.0 / math.sqrt(hess) if hess > 0 else prior_log_sd
    sd = min(sd, prior_log_sd)
    S = min(S_MAX, max(S_MIN, math.exp(-x)))
    return S, effective_n, sd


def _before_cutoff(observations, cutoff_day):
    if cutoff_day is None:
        return list(observations)
    return [o for o in observations
            if o.day is None or o.day < cutoff_day]


def fit_personalized(
    observations,
    domain_observations=(),
    user_observations=(),
    difficulty: int = 3,
    cutoff_day: int | None = None,
) -> PersonalizedFit:
    """Hierarchically shrunk stability for one topic.

    ``observations`` are the topic's own usable pairs;
    ``domain_observations`` and ``user_observations`` are the
    pooled pairs from other topics in the same domain and from the
    whole user (the caller excludes the target topic). With
    ``cutoff_day`` given, only observations strictly before it are
    used at every level, so the fitted state is immutable by
    cutoff. Sparse levels revert exactly to their prior: user to
    the difficulty default, domain to user, topic to domain (or
    user, or default, whichever level the evidence reached).
    """
    if cutoff_day is not None and (
            isinstance(cutoff_day, bool)
            or not isinstance(cutoff_day, int) or cutoff_day < 0):
        raise ValueError(
            f"cutoff_day must be a whole day offset of 0 or later, "
            f"got {cutoff_day!r}")
    topic_obs = _before_cutoff(list(observations), cutoff_day)
    domain_obs = _before_cutoff(list(domain_observations), cutoff_day)
    user_obs = _before_cutoff(list(user_observations), cutoff_day)
    if cutoff_day is not None:
        reference_day = cutoff_day
    else:
        days = [o.day for o in topic_obs + domain_obs + user_obs
                if o.day is not None]
        reference_day = max(days) if days else None

    default_S = initial_stability(difficulty)
    user_S, user_eff, _ = _fit_level(
        user_obs, default_S, USER_PRIOR_LOG_SD, reference_day)
    prior_S, prior_source = default_S, "default"
    if user_eff >= MIN_EFFECTIVE_SAMPLES:
        prior_S, prior_source = user_S, "user"
    if domain_obs:
        domain_S, domain_eff, _ = _fit_level(
            domain_obs, prior_S, PRIOR_LOG_SD, reference_day)
        if domain_eff >= MIN_EFFECTIVE_SAMPLES:
            prior_S, prior_source = domain_S, "domain"

    S, effective_n, sd = _fit_level(
        topic_obs, prior_S, PRIOR_LOG_SD, reference_day)
    fallback = effective_n < MIN_EFFECTIVE_SAMPLES
    if fallback:
        S, sd = prior_S, PRIOR_LOG_SD
    z = _Z[0.95]
    return PersonalizedFit(
        S=S,
        source=prior_source if fallback else "topic",
        fallback=fallback,
        prior_S=prior_S,
        prior_source=prior_source,
        n=len(topic_obs),
        n_binary=sum(1 for o in topic_obs if o.kind == "binary"),
        n_fractional=sum(1 for o in topic_obs
                         if o.kind == "fractional"),
        effective_n=effective_n,
        log_rate_sd=sd,
        S_lo=min(S_MAX, max(S_MIN, S * math.exp(-z * sd))),
        S_hi=min(S_MAX, max(S_MIN, S * math.exp(z * sd))),
        cutoff_day=cutoff_day,
    )


def predictive_interval(fit: PersonalizedFit, interval: float,
                        kind: str = "fractional",
                        level: float = 0.8) -> tuple[float, float]:
    """Predictive interval for recall after ``interval`` days.

    Combines rate uncertainty (delta method through
    ``p = exp(-t / S)``) with observation noise: a binary outcome
    is one trial, a fractional report behaves like a handful of
    items, so the binary interval is wider at the same fit.
    """
    if kind not in ("binary", "fractional"):
        raise ValueError(
            f"kind must be 'binary' or 'fractional', got {kind!r}")
    if level not in _Z:
        raise ValueError(
            f"level must be one of {sorted(_Z)}, got {level!r}")
    if interval < 0 or not math.isfinite(float(interval)):
        raise ValueError(
            f"interval must be 0 or later, got {interval!r}")
    t = float(interval)
    p = math.exp(-t / fit.S)
    # dp/d(log rate) = -t * rate * p, and t * rate = -log p.
    var_rate = (p * (-math.log(p)) * fit.log_rate_sd) ** 2 if p > 0 else 0.0
    items = 1.0 if kind == "binary" else 6.0
    var_obs = p * (1.0 - p) / items
    half = _Z[level] * math.sqrt(var_rate + var_obs)
    return max(0.0, p - half), min(1.0, p + half)


def select_personalization(report: dict) -> dict:
    """Apply the predeclared criterion to a holdout report.

    Returns the verdict with every reason stated. A failing or
    thin holdout selects the default: personalization is never
    upgraded on evidence the criterion did not ask for.
    """
    crit = SELECTION_CRITERION
    reasons: list[str] = []
    n = report.get("n_scored", 0)
    if n < crit["min_scored"]:
        reasons.append(
            f"only {n} scored held-out events, fewer than the "
            f"predeclared {crit['min_scored']}")
    gain = None
    if report.get("default", {}).get("brier") is not None and \
            report.get("personalized", {}).get("brier") is not None:
        gain = report["default"]["brier"] - report["personalized"]["brier"]
        if gain < crit["min_brier_gain_vs_default"]:
            reasons.append(
                f"Brier gain over the default is {gain:.4f}, below "
                f"the predeclared {crit['min_brier_gain_vs_default']}")
    legacy_gap = None
    if report.get("legacy", {}).get("brier") is not None and \
            report.get("personalized", {}).get("brier") is not None:
        legacy_gap = (report["personalized"]["brier"]
                      - report["legacy"]["brier"])
        if legacy_gap > crit["max_brier_loss_vs_legacy"]:
            reasons.append(
                f"Brier loss against the legacy fit is "
                f"{legacy_gap:.4f}, above the predeclared "
                f"{crit['max_brier_loss_vs_legacy']}")
    coverage = report.get("coverage", {}).get("empirical")
    lo, hi = crit["coverage_band"]
    if coverage is None or not lo <= coverage <= hi:
        reasons.append(
            f"empirical {crit['coverage_level']:.0%} interval "
            f"coverage is {coverage}, outside the predeclared "
            f"[{lo}, {hi}] band")
    selected = not reasons
    if selected:
        reasons.append(
            f"holdout meets the predeclared criterion: n={n}, "
            f"Brier gain {gain:.4f} over the default, coverage "
            f"{coverage:.3f}")
    return {
        "selected": selected,
        "deployed": "personalized" if selected else "default",
        "criterion": dict(crit),
        "n_scored": n,
        "brier_gain_vs_default": gain,
        "brier_gap_vs_legacy": legacy_gap,
        "coverage": coverage,
        "reasons": reasons,
    }
