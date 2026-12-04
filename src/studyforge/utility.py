"""Exam utility: normalized topic weights, exam priorities, fairness.

The planner used to score a plan as the raw sum over bindings of
weight times recall. That sum mixes two different things: how much
one topic matters *within* its exam, and how much the exam itself
matters. When one exam's topic weights happened to sum to 5 and
another's to 1, the first exam implicitly dominated the plan,
independent of any stated exam importance. The sample weights happen
to sum to 1 within each exam, so the artifact was invisible there,
but nothing in the parse path guaranteed it.

This module separates the two:

* per-exam normalized topic weights ``q_{e,t} = w_{e,t} / sum_t w_{e,t}``
  (each exam's topic weights rescaled to sum to 1), and
* exam priority ``p_e`` (how much the exam itself matters, default 1),

with the normalized objective ``J = sum_e p_e sum_t q_{e,t} R_{e,t}``.

Policies (``UtilityPolicy``):

* ``legacy`` (the default): ``J = sum_e sum_t w_{e,t} R_{e,t}``,
  exactly the old scoring. A config with no ``utility`` block runs
  this way, so every existing config, state, and pinned figure is
  unchanged. This is the versioned compatibility migration: old
  inputs migrate to the canonical form at load time with legacy
  semantics, and nothing is reinterpreted until the user opts in.
* ``normalized``: the formula above, with per-exam ``priority``
  values from the config and an optional ``fairness_floor``.
* ``min_readiness``: the plan is judged by its weakest exam, the
  minimum over exams of the normalized readiness
  ``sum_t q_{e,t} R_{e,t}``. The search maximizes the normalized
  objective and then lifts the weakest exam first (a lexicographic
  order: weakest, then next weakest), so the reported measure is the
  minimum readiness, not a sum.

A fairness floor is a readiness level every exam must reach (0 to 1).
With a floor set, the planner lifts the weakest exam until every exam
is at or above the floor, or until no single session move improves
the minimum readiness any further; the shortfall is then reported
rather than silently leaving the weak exam at zero. A floor needs a
non-legacy policy: under legacy scoring the floor has no meaning,
because legacy weights do not separate exam importance from topic
weights.

This module holds only the policy itself and the weight math. The
planner owns everything that needs simulation (readiness, the
objective, the lift pass, policy comparison); see ``planner``.
"""

from __future__ import annotations

from dataclasses import dataclass, field

POLICY_LEGACY = "legacy"
POLICY_NORMALIZED = "normalized"
POLICY_MIN_READINESS = "min_readiness"
UTILITY_POLICIES = (POLICY_LEGACY, POLICY_NORMALIZED, POLICY_MIN_READINESS)


def _check_priority(value, label: str) -> float:
    """A finite positive exam priority, or a ValueError naming the fix."""
    import math

    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(
            f"{label} must be a number, got {value!r}; "
            "use a plain number without quotes"
        )
    f = float(value)
    if not math.isfinite(f) or f <= 0:
        raise ValueError(
            f"{label} must be greater than 0, got {value!r}; "
            "give the exam a positive priority"
        )
    return f


def _check_floor(value, label: str) -> float:
    """A fairness floor between 0 and 1, or a ValueError naming the fix."""
    import math

    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(
            f"{label} must be a number, got {value!r}; "
            "use a plain number without quotes"
        )
    f = float(value)
    if not math.isfinite(f) or not 0.0 <= f <= 1.0:
        raise ValueError(
            f"{label} must be between 0 and 1, got {value!r}; "
            "a fairness floor is a readiness level, so 0 means no "
            "floor and 1 means full recall"
        )
    return f


@dataclass(frozen=True)
class UtilityPolicy:
    """Which objective the planner optimizes, and how exams compare.

    ``mode`` is one of ``legacy``, ``normalized``, ``min_readiness``.
    ``priorities`` maps exam name to its priority ``p_e`` (default 1
    for an exam not listed). ``fairness_floor`` is a readiness level
    in [0, 1] every exam must reach, or None for no floor.
    """

    mode: str = POLICY_LEGACY
    priorities: dict[str, float] = field(default_factory=dict)
    fairness_floor: float | None = None

    def __post_init__(self) -> None:
        if self.mode not in UTILITY_POLICIES:
            raise ValueError(
                f"unknown utility policy {self.mode!r}; use one of "
                f"{', '.join(UTILITY_POLICIES)}"
            )
        if not isinstance(self.priorities, dict):
            raise ValueError(
                f"exam priorities must be a mapping of exam name to "
                f"priority, got {self.priorities!r}"
            )
        checked = {}
        for exam, p in self.priorities.items():
            if not isinstance(exam, str) or not exam.strip():
                raise ValueError(
                    f"exam priorities need a non-empty exam name, got "
                    f"{exam!r}"
                )
            checked[exam] = _check_priority(
                p, f"priority for exam {exam!r}")
        object.__setattr__(self, "priorities", checked)
        if self.fairness_floor is not None:
            floor = _check_floor(
                self.fairness_floor, "fairness_floor")
            object.__setattr__(self, "fairness_floor", floor)
            if self.mode == POLICY_LEGACY:
                raise ValueError(
                    "a fairness floor needs a normalized or "
                    "min_readiness policy: under the legacy objective "
                    "exam importance is not separated from topic "
                    "weights, so a floor has no meaning there"
                )

    def priority_of(self, exam: str) -> float:
        """The priority of one exam (1 when not declared)."""
        return self.priorities.get(exam, 1.0)

    def needs_lift(self) -> bool:
        """Whether the plan needs the weakest-exam lift pass."""
        return (self.mode == POLICY_MIN_READINESS
                or self.fairness_floor is not None)

    def to_dict(self) -> dict:
        """A plain dict copy, for configs, states, and JSON output."""
        return {
            "policy": self.mode,
            "priorities": dict(self.priorities),
            "fairness_floor": self.fairness_floor,
        }


def validate_utility_block(raw, label: str = "utility") -> dict:
    """Check a raw ``utility`` mapping and return it normalized.

    Unknown keys, unknown policy names, and a fairness floor under
    the legacy policy are rejected with an explicit error naming the
    bad value. Missing keys default to the legacy policy with no
    floor, so a config without a ``utility`` block migrates
    unchanged.
    """
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValueError(
            f"{label} must be a mapping with 'policy' and optionally "
            f"'fairness_floor', got {raw!r}"
        )
    unknown = sorted(set(raw) - {"policy", "fairness_floor"})
    if unknown:
        raise ValueError(
            f"unknown {label} key(s) {', '.join(unknown)}; use only "
            "'policy' and 'fairness_floor'"
        )
    mode = raw.get("policy", POLICY_LEGACY)
    if mode not in UTILITY_POLICIES:
        raise ValueError(
            f"unknown utility policy {mode!r} in {label}; use one of "
            f"{', '.join(UTILITY_POLICIES)}"
        )
    floor = raw.get("fairness_floor")
    if floor is not None:
        floor = _check_floor(floor, f"fairness_floor in {label}")
    if mode == POLICY_LEGACY and floor is not None:
        raise ValueError(
            f"a fairness floor in {label} needs a normalized or "
            "min_readiness policy: under the legacy objective exam "
            "importance is not separated from topic weights, so a "
            "floor has no meaning there"
        )
    return {"policy": mode, "fairness_floor": floor}


def policy_from_config(config: dict) -> UtilityPolicy:
    """The utility policy a config declares, legacy when it says none.

    Per-exam priorities come from each exam entry's ``priority``
    key (default 1); the policy mode and fairness floor come from
    the top-level ``utility`` block.
    """
    if not isinstance(config, dict):
        raise ValueError(
            f"config must be a mapping of settings, got "
            f"{type(config).__name__}"
        )
    block = validate_utility_block(config.get("utility"))
    priorities = {}
    for ex in config.get("exams", []) or []:
        if not isinstance(ex, dict):
            continue
        if "priority" in ex and ex["priority"] is not None:
            priorities[ex["name"]] = _check_priority(
                ex["priority"], f"priority for exam {ex['name']!r}")
    return UtilityPolicy(mode=block["policy"], priorities=priorities,
                         fairness_floor=block["fairness_floor"])


def policy_from_overrides(base: UtilityPolicy, policy: str | None = None,
                          fairness_floor: float | None = None
                          ) -> UtilityPolicy:
    """A policy with CLI overrides applied (None keeps the base value)."""
    mode = base.mode if policy is None else policy
    floor = base.fairness_floor if fairness_floor is None \
        else fairness_floor
    return UtilityPolicy(mode=mode, priorities=dict(base.priorities),
                         fairness_floor=floor)


def exam_weight_totals(topics) -> dict[str, float]:
    """Each exam's raw topic-weight sum, over every topic's bindings."""
    totals: dict[str, float] = {}
    for tp in topics:
        for exam, w, _ in tp.bindings:
            totals[exam] = totals.get(exam, 0.0) + w
    return totals


def effective_binding_weights(topics, policy: UtilityPolicy
                              ) -> dict[tuple[str, str], float]:
    """The weight each (topic, exam) binding carries in the objective.

    Legacy: the raw weight. Normalized and min_readiness: the exam
    priority times the normalized topic weight, ``p_e * w / W_e``,
    where ``W_e`` is the exam's raw weight total. Rescaling every
    weight inside one exam leaves the normalized weights unchanged,
    which is exactly the artifact this removes.
    """
    totals = exam_weight_totals(topics)
    eff: dict[tuple[str, str], float] = {}
    for tp in topics:
        for exam, w, _ in tp.bindings:
            if policy.mode == POLICY_LEGACY:
                eff[(tp.name, exam)] = w
            else:
                eff[(tp.name, exam)] = (
                    policy.priority_of(exam) * w / totals[exam])
    return eff


def per_exam_readiness(records, weight_totals: dict[str, float]
                       ) -> dict[str, float | None]:
    """Weight-normalized recall per exam, from (exam, weight, recall).

    ``records`` is an iterable of (exam, weight, recall-or-None)
    triples. Readiness is the weight-normalized recall over the
    bindings whose recall is available: ``sum w*R / sum w`` over
    those bindings. An exam with no available binding reports None
    instead of an invented number.
    """
    num: dict[str, float] = {}
    den: dict[str, float] = {}
    for exam, w, recall in records:
        if recall is None:
            continue
        num[exam] = num.get(exam, 0.0) + w * recall
        den[exam] = den.get(exam, 0.0) + w
    out: dict[str, float | None] = {}
    for exam in weight_totals:
        if den.get(exam):
            out[exam] = num[exam] / den[exam]
        else:
            out[exam] = None
    return out
