"""Sensitivity, explanation and value-of-information diagnostics.

`explain_plan` explains one study plan in the planner's own terms:
per-exam and per-topic contributions to the objective J, the
deadlines that bind, the marginal value of the last accepted and
first rejected sessions, the opportunity cost of displaced work, and
the response to plus/minus parameter perturbations, including how
much an uncertain parameter matters to the schedule.

Everything is computed from the planner itself. Contributions come
from `simulate`, so they reconcile exactly to `objective`. Every
perturbation reruns the actual objective on the perturbed parameters
and rebuilds the plan under them; nothing here is a linear
approximation. Ties follow the solver comparator: gains within
1e-12 count as tied, and the earliest candidate in topic name then
day order wins.

The explanation makes no causal claim. It reports the model
objective under the fitted or default stability values, and a
session with a high contribution is not proof on its own that the
session lifts the grade.

The output is plain data (and deterministic JSON): no dashboard
design lives here.
"""

from __future__ import annotations

import json

from .models import DEFAULT_MODEL, get_model
from .planner import (
    MAX_PER_TOPIC_PER_DAY,
    MIN_GAIN,
    PlanTopic,
    _validate_schedule_args,
    build_plan,
    objective,
    simulate,
)
from .utility import (
    POLICY_MIN_READINESS,
    POLICY_NORMALIZED,
    UtilityPolicy,
    effective_binding_weights,
)

EXPLAIN_VERSION = "studyforge-explain/1.0"

_TIE_RULE = (
    "gains within 1e-12 count as tied under the solver comparator, "
    "which keeps the earliest candidate in topic name then day order"
)


def _model_version(topics, model) -> str:
    """The version tag of the model behind an explanation."""
    if isinstance(model, str):
        return get_model(model).version
    if model is not None and getattr(model, "version", None) is not None:
        return model.version
    for tp in topics:
        own = getattr(tp, "model", None)
        if own is not None:
            if isinstance(own, str):
                return get_model(own).version
            if getattr(own, "version", None) is not None:
                return own.version
    return get_model(DEFAULT_MODEL).version


def _normalize_plan(topics, plan) -> dict[str, list[int]]:
    """Every topic present, session days ascending."""
    return {tp.name: sorted(plan.get(tp.name, [])) for tp in topics}


def _counts_toward(exam_day: int, as_of) -> bool:
    return as_of is None or exam_day > as_of


def _contributions(topics, plan, as_of, model, policy=None):
    """Per-topic and per-exam shares of the objective.

    Each binding contributes its effective weight times recall at
    its exam day: the raw weight under the legacy policy, the exam
    priority times the normalized topic weight under a normalized
    or min-readiness policy. The two groupings sum to the additive
    objective (the weighted sum), which is the objective itself
    except under min-readiness, where the headline objective is
    the weakest exam's readiness instead. A binding whose recall
    is unavailable contributes zero and is marked unavailable
    instead of getting an invented number; a binding at or before
    `as_of` is listed with zero and marked as not counting toward
    the objective.
    """
    if policy is None:
        policy = UtilityPolicy()
    eff = effective_binding_weights(topics, policy)
    by_topic = []
    by_exam_map: dict[str, dict] = {}
    for tp in sorted(topics, key=lambda t: t.name):
        _, recalls = simulate(tp, plan.get(tp.name, []), model=model)
        rows = []
        total = 0.0
        for (exam, weight, exam_day), recall in zip(tp.bindings, recalls):
            counts = _counts_toward(exam_day, as_of)
            if recall is None or not counts:
                contrib = 0.0
            else:
                contrib = eff[(tp.name, exam)] * recall
            total += contrib
            rows.append({
                "exam": exam,
                "weight": weight,
                "effective_weight": eff[(tp.name, exam)],
                "exam_day": exam_day,
                "recall": recall,
                "contribution": contrib,
                "unavailable": recall is None,
                "counts_toward_objective": counts,
            })
            entry = by_exam_map.setdefault(exam, {
                "exam": exam,
                "exam_day": exam_day,
                "total": 0.0,
                "counts_toward_objective": counts,
                "topics": [],
            })
            entry["total"] += contrib
            entry["topics"].append({
                "topic": tp.name,
                "weight": weight,
                "recall": recall,
                "contribution": contrib,
                "unavailable": recall is None,
            })
        by_topic.append({
            "topic": tp.name,
            "recall_by_exam": rows,
            "total": total,
        })
    by_exam = [by_exam_map[name]
               for name in sorted(by_exam_map,
                                  key=lambda n: (by_exam_map[n]["exam_day"],
                                                 n))]
    return by_topic, by_exam


def _binding(topics, plan, horizon, daily_cap, session_min, rest_days,
             start_day, caps):
    """Binding deadlines and full days.

    A deadline binds for a topic when its last session before the
    exam sits on the last possible day (slack zero): the session
    could not run any later. A day binds when the plan fills its
    daily cap exactly, so no further session fits there.
    """
    rest = set(rest_days or ())

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    deadlines = []
    for tp in sorted(topics, key=lambda t: t.name):
        days = plan.get(tp.name, [])
        for exam, _weight, exam_day in tp.bindings:
            before = [d for d in days if d < exam_day]
            last = max(before) if before else None
            slack = None if last is None else exam_day - 1 - last
            deadlines.append({
                "topic": tp.name,
                "exam": exam,
                "exam_day": exam_day,
                "sessions_before_deadline": len(before),
                "last_session_day": last,
                "slack_days": slack,
                "binding": slack == 0,
            })
    deadlines.sort(key=lambda d: (d["exam_day"], d["topic"], d["exam"]))
    used: dict[int, int] = {}
    for days in plan.values():
        for d in days:
            used[d] = used.get(d, 0) + session_min
    full_days = [{
        "day": d,
        "used_minutes": used[d],
        "cap_minutes": cap_of(d),
    } for d in sorted(used)
        if start_day <= d < horizon and used[d] >= cap_of(d)
        and d not in rest]
    return {"deadlines": deadlines, "full_days": full_days}


def _marginal(topics, plan, horizon, daily_cap, session_min, rest_days,
              start_day, as_of, model, caps, policy=None):
    """Marginal value of the last accepted and first rejected sessions.

    The last accepted session is the planned session whose removal
    costs the least objective: the cheapest session still in the
    plan. The first rejected session is the feasible add with the
    largest gain. The displaced alternative is the best swap that
    fits a session onto a full day by dropping one session there:
    its net value is the add gain minus the displaced session's
    drop loss. Every value is a full objective recompute.
    """
    rest = set(rest_days or ())
    J = objective(topics, plan, as_of=as_of, model=model, policy=policy)

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    used: dict[int, int] = {}
    for days in plan.values():
        for d in days:
            used[d] = used.get(d, 0) + session_min

    def drop_loss(name, day):
        trial = {k: list(v) for k, v in plan.items()}
        trial[name].remove(day)
        return J - objective(topics, trial, as_of=as_of, model=model,
                             policy=policy)

    def add_gain(name, day):
        trial = {k: list(v) for k, v in plan.items()}
        trial[name].append(day)
        return objective(topics, trial, as_of=as_of, model=model,
                         policy=policy) - J

    # Last accepted: cheapest single session to drop.
    losses = []
    for tp in sorted(topics, key=lambda t: t.name):
        for d in plan[tp.name]:
            losses.append((drop_loss(tp.name, d), tp.name, d))
    last_accepted = None
    if losses:
        cheapest = min(loss for loss, _, _ in losses)
        tied = [{"topic": n, "day": d, "drop_loss": loss}
                for loss, n, d in losses
                if abs(loss - cheapest) <= MIN_GAIN]
        best = tied[0]
        last_accepted = {
            "topic": best["topic"],
            "day": best["day"],
            "drop_loss": best["drop_loss"],
            "tie": len(tied) > 1,
            "tied_sessions": tied,
            "tie_reason": _TIE_RULE if len(tied) > 1 else (
                "no tie: this session is strictly the cheapest to drop"),
        }

    # First rejected: best feasible add, and the best add onto a
    # full day (which needs a displacement to fit).
    feasible = []
    full_day = []
    for tp in sorted(topics, key=lambda t: t.name):
        last_day = min(horizon, tp.latest_exam_day)
        for d in range(start_day, last_day):
            if d in rest:
                continue
            if plan[tp.name].count(d) >= MAX_PER_TOPIC_PER_DAY:
                continue
            if used.get(d, 0) + session_min <= cap_of(d):
                feasible.append((tp.name, d))
            else:
                full_day.append((tp.name, d))
    first_rejected = None
    if feasible:
        gains = [(add_gain(n, d), n, d) for n, d in feasible]
        best_gain = max(g for g, _, _ in gains)
        tied = [{"topic": n, "day": d, "gain": g}
                for g, n, d in gains
                if abs(g - best_gain) <= MIN_GAIN]
        best = tied[0]
        if best_gain <= MIN_GAIN:
            reason = (
                "no feasible add improves the objective beyond the "
                "1e-12 acceptance threshold, so the solver stops here")
        else:
            reason = (
                "this add would improve the objective, which the "
                "planner should have taken")
        first_rejected = {
            "topic": best["topic"],
            "day": best["day"],
            "gain": best["gain"],
            "tie": len(tied) > 1,
            "tied_candidates": tied,
            "tie_reason": _TIE_RULE if len(tied) > 1 else (
                "no tie: this candidate is strictly the best add"),
            "reason": reason,
        }

    # Displaced alternative: best (candidate, session dropped) pair.
    displaced = None
    if full_day:
        best_net = None
        best_pair = None
        for name, d in full_day:
            gain = add_gain(name, d)
            for other, days in plan.items():
                for od in sorted(set(days)):
                    if od != d:
                        continue
                    loss = drop_loss(other, od)
                    net = gain - loss
                    if best_net is None or net > best_net + MIN_GAIN:
                        best_net = net
                        best_pair = (name, d, gain, other, od, loss)
        if best_pair is not None:
            name, d, gain, other, od, loss = best_pair
            displaced = {
                "candidate": {"topic": name, "day": d},
                "displaced_session": {"topic": other, "day": od},
                "gain": gain,
                "displacement_loss": loss,
                "net_value": gain - loss,
                "improves": (gain - loss) > MIN_GAIN,
                "reason": (
                    "net value is the add gain minus the loss of the "
                    "session displaced to fit it; a positive net "
                    "value would improve the objective"),
            }
    return {
        "last_accepted_session": last_accepted,
        "first_rejected_session": first_rejected,
        "displaced_alternative": displaced,
    }


def _perturbed_topics(topics, spec):
    """A topic list with one parameter changed, as `spec` says."""
    kind, key, factor = spec[0], spec[1], spec[2]
    out = []
    for tp in topics:
        if kind == "S" and tp.name == key:
            out.append(PlanTopic(tp.name, tp.bindings, tp.S * factor,
                                 tp.last_review, difficulty=tp.difficulty,
                                 history=tp.history, model=tp.model))
        elif kind == "weight" and tp.name == key[0]:
            bindings = [(e, w * factor if e == key[1] else w, d)
                        for e, w, d in tp.bindings]
            out.append(PlanTopic(tp.name, bindings, tp.S, tp.last_review,
                                 difficulty=tp.difficulty,
                                 history=tp.history, model=tp.model))
        else:
            out.append(tp)
    return out


def _perturbation_specs(topics, daily_cap, session_min):
    """Plus/minus specs: stability, weights, then the daily cap."""
    specs = []
    for tp in sorted(topics, key=lambda t: t.name):
        specs.append((f"S:{tp.name}", "S", tp.name, 0.9, "-10%"))
        specs.append((f"S:{tp.name}", "S", tp.name, 1.1, "+10%"))
    for tp in sorted(topics, key=lambda t: t.name):
        for exam, _w, _d in tp.bindings:
            specs.append((f"weight:{tp.name}:{exam}", "weight",
                          (tp.name, exam), 0.9, "-10%"))
            specs.append((f"weight:{tp.name}:{exam}", "weight",
                          (tp.name, exam), 1.1, "+10%"))
    if daily_cap - session_min > 0:
        specs.append(("daily_cap", "daily_cap", None, -session_min,
                      f"-{session_min} min"))
    specs.append(("daily_cap", "daily_cap", None, session_min,
                  f"+{session_min} min"))
    return specs


def _perturbations(topics, plan, horizon, daily_cap, session_min,
                   rest_days, start_day, as_of, model, caps, policy=None):
    """Response to plus/minus parameter perturbations.

    For each parameter and direction, the fixed plan is rescored
    under the perturbed parameters with the actual objective, and
    the plan is rebuilt under them. The difference between the
    rebuilt objective and the fixed-plan objective is the value of
    adapting the schedule to the true parameter: how much the
    schedule itself matters once the parameter is known.
    """
    rest = set(rest_days or ())
    J = objective(topics, plan, as_of=as_of, model=model, policy=policy)

    def cap_of(day):
        return caps.get(day, daily_cap) if caps else daily_cap

    results = []
    for parameter, kind, key, factor, direction in _perturbation_specs(
            topics, daily_cap, session_min):
        if kind == "daily_cap":
            pert_topics = topics
            pert_cap = daily_cap + factor
            if caps is None:
                pert_caps = None
            else:
                pert_caps = {d: cap_of(d) + factor
                             for d in range(start_day, horizon)}
                if any(c <= 0 for c in pert_caps.values()):
                    continue
        else:
            pert_topics = _perturbed_topics(topics, (kind, key, factor))
            pert_cap = daily_cap
            pert_caps = caps
        fixed = objective(pert_topics, plan, as_of=as_of, model=model,
                          policy=policy)
        new_plan, replanned = build_plan(
            pert_topics, horizon, pert_cap, session_min, rest,
            start_day=start_day, as_of=as_of, model=model, caps=pert_caps,
            policy=policy)
        results.append({
            "parameter": parameter,
            "direction": direction,
            "fixed_plan_objective": fixed,
            "fixed_plan_objective_change": fixed - J,
            "replanned_objective": replanned,
            "replanned_objective_change": replanned - J,
            "adaptation_value": replanned - fixed,
            "plan_changed": _normalize_plan(pert_topics, new_plan)
                            != _normalize_plan(topics, plan),
        })
    return results


def _value_of_information(perturbations):
    """Per-parameter value of adapting the schedule.

    Each parameter's value is its largest adaptation value across
    the plus and minus directions: the most the schedule matters
    once that parameter is known.
    """
    by_param: dict[str, dict] = {}
    for p in perturbations:
        entry = by_param.setdefault(p["parameter"], {
            "parameter": p["parameter"],
            "max_adaptation_value": None,
            "best_direction": None,
        })
        if (entry["max_adaptation_value"] is None
                or p["adaptation_value"]
                > entry["max_adaptation_value"]):
            entry["max_adaptation_value"] = p["adaptation_value"]
            entry["best_direction"] = p["direction"]
    ordered = [by_param[name] for name in sorted(by_param)]
    largest = None
    for entry in ordered:
        if largest is None or (entry["max_adaptation_value"]
                               > largest["max_adaptation_value"]):
            largest = entry
    return {"by_parameter": ordered, "largest": largest}


def explain_plan(topics, plan, horizon, daily_cap, session_min,
                 rest_days, start_day=0, as_of=None, model=None,
                 caps=None, perturbations=True, policy=None) -> dict:
    """Explain one plan as plain data.

    `topics` is the plan's topic list, `plan` maps topic name to
    session days, and the scheduling parameters match the ones the
    plan was built with. With `perturbations` False the
    perturbation and value-of-information sections are empty and
    the rest of the explanation is unchanged. `policy` selects the
    exam utility the explanation scores with (legacy when none is
    given). Under the min-readiness policy the headline objective
    is the weakest exam's readiness, while the contributions still
    decompose the additive weighted sum, reported as
    `additive_objective`, so the reconciliation still holds.
    """
    if policy is None:
        policy = UtilityPolicy()
    _validate_schedule_args(topics, horizon, daily_cap, session_min,
                            rest_days, start_day, as_of=as_of, caps=caps)
    plan = _normalize_plan(topics, plan)
    J = objective(topics, plan, as_of=as_of, model=model, policy=policy)
    if policy.mode == POLICY_MIN_READINESS:
        additive_policy = UtilityPolicy(
            mode=POLICY_NORMALIZED, priorities=dict(policy.priorities))
        additive_J = objective(topics, plan, as_of=as_of, model=model,
                               policy=additive_policy)
    else:
        additive_J = J
    by_topic, by_exam = _contributions(topics, plan, as_of, model,
                                       policy)
    sum_topic = sum(t["total"] for t in by_topic)
    sum_exam = sum(e["total"] for e in by_exam)
    error = max(abs(sum_topic - additive_J), abs(sum_exam - additive_J))
    binding = _binding(topics, plan, horizon, daily_cap, session_min,
                       rest_days, start_day, caps)
    marginal = _marginal(topics, plan, horizon, daily_cap, session_min,
                         rest_days, start_day, as_of, model, caps,
                         policy)
    pert = []
    if perturbations:
        pert = _perturbations(topics, plan, horizon, daily_cap,
                              session_min, rest_days, start_day, as_of,
                              model, caps, policy)
    return {
        "version": EXPLAIN_VERSION,
        "model": _model_version(topics, model),
        "objective": J,
        "additive_objective": additive_J,
        "utility_policy": policy.to_dict(),
        "as_of": as_of,
        "start_day": start_day,
        "horizon": horizon,
        "daily_cap": daily_cap,
        "session_min": session_min,
        "plan": plan,
        "n_sessions": sum(len(v) for v in plan.values()),
        "contributions": {
            "by_topic": by_topic,
            "by_exam": by_exam,
            "reconciliation": {
                "sum_by_topic": sum_topic,
                "sum_by_exam": sum_exam,
                "objective": additive_J,
                "error": error,
                "reconciles": error <= 1e-9,
            },
        },
        "binding": binding,
        "marginal": marginal,
        "perturbations": pert,
        "value_of_information": _value_of_information(pert),
        "notes": [
            "Contributions add up to the objective J; the "
            "reconciliation error above shows the difference.",
            "Perturbation values come from rerunning the planner "
            "objective and rebuilding the plan under each changed "
            "parameter, not from a linear approximation.",
            "This explanation makes no causal claim: it reports "
            "the model objective under the fitted or default "
            "stability values, and a session with a high "
            "contribution is not proof on its own that the session "
            "lifts the grade.",
            "Ties follow the solver comparator: candidates whose "
            "gains differ by at most 1e-12 count as tied, and the "
            "earliest candidate in topic name then day order wins.",
        ],
    }


def explanation_to_json(explanation: dict) -> str:
    """Deterministic JSON for an explanation: sorted keys, fixed layout."""
    return json.dumps(explanation, sort_keys=True, indent=2) + "\n"


def explain_plan_json(topics, plan, horizon, daily_cap, session_min,
                      rest_days, start_day=0, as_of=None, model=None,
                      caps=None, perturbations=True, policy=None) -> str:
    """`explain_plan` rendered as deterministic JSON."""
    return explanation_to_json(explain_plan(
        topics, plan, horizon, daily_cap, session_min, rest_days,
        start_day=start_day, as_of=as_of, model=model, caps=caps,
        perturbations=perturbations, policy=policy))
