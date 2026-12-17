"""Execution-aware receding-horizon replanning.

A proposed calendar is not what happened. This module replans from
what actually happened: the append-only event ledger (logged
learning and feedback events) replays in canonical event order up
to a chosen as-of day, the completed past is locked, and only the
remaining feasible days are optimized. A planned session nobody
logged is skipped, and a skipped review is not an event, so it
never updates memory as if it had been completed. Unplanned study
counts, because it is an event. A backfilled event (recorded
late, dated earlier) replays exactly as if logged on time. The
same event history always yields a byte-identical remaining plan,
and replanning never erases history: the ledger and every past
session record survive untouched.

Plan diff and attribution
-------------------------
Every replan compares the stored remaining plan with the new one
and attributes each change to one of four causes, in a fixed
order, by rebuilding counterfactual plans that change one factor
at a time from the previous replan context to the current one:

1. ``time-passing``: the as-of day advanced (sessions fell into
   the locked past, and the horizon shrank), with the previous
   events, weights, and availability held fixed.
2. ``new-observation``: events logged since the previous context
   (including backfills and unplanned study) enter the replay.
3. ``exam-weight-change``: exam topic weights, exam priorities,
   the objective policy, or the memory model changed.
4. ``availability-change``: the daily cap, session length, or
   rest days changed.

The previous context is the snapshot stored on the state by
``plan`` or the last ``replan`` (as-of day, event IDs, weights,
availability, policy, model). A state without a snapshot (written
before this module existed) reports its net diff honestly as
unattributed rather than inventing a cause, and stores a snapshot
for the next replan. The diff serializes deterministically:
``plan_diff_to_json`` output is byte-identical for the same event
history and context.
"""

from __future__ import annotations

import copy
import json

from . import state as st
from .knowledge import KnowledgeGraph
from .memory import initial_stability
from .models import get_model, get_model_by_version
from .planner import ObjectivePolicy, PlanTopic, build_plan

DIFF_REASONS = (
    "time-passing",
    "new-observation",
    "exam-weight-change",
    "availability-change",
)

CONTEXT_VERSION = 1


def _weights_of(state: dict) -> dict[str, dict[str, float]]:
    """Exam topic weights from the stored config, keyed exam/topic."""
    return {
        ex["name"]: {b["id"]: float(b["weight"]) for b in ex["topics"]}
        for ex in state["config"]["exams"]
    }


def _availability_of(state: dict) -> dict:
    cfg = state["config"]
    return {
        "daily_cap": int(cfg["daily_budget_minutes"]),
        "session_minutes": int(cfg["session_minutes"]),
        "rest_days": sorted(int(d) for d in cfg.get("rest_days", [])),
    }


def _policy_record(policy) -> dict:
    return {
        "mode": policy.mode,
        "priorities": [[name, float(value)]
                       for name, value in policy.priorities],
        "fairness_floor": policy.fairness_floor,
    }


def _policy_from_record(record: dict, known_exams: set[str]):
    return ObjectivePolicy(
        mode=record["mode"],
        priorities=tuple((name, float(value))
                         for name, value in record.get("priorities", [])
                         if name in known_exams),
        fairness_floor=record.get("fairness_floor"),
    )


def _usable_context(previous) -> bool:
    """A stored snapshot complete enough to diff against."""
    if not isinstance(previous, dict) \
            or previous.get("version") != CONTEXT_VERSION:
        return False
    availability = previous.get("availability")
    if not isinstance(availability, dict) or not all(
            isinstance(availability.get(k), int)
            and availability[k] > 0
            for k in ("daily_cap", "session_minutes")):
        return False
    if not isinstance(availability.get("rest_days"), list):
        return False
    if not isinstance(previous.get("weights"), dict):
        return False
    if not isinstance(previous.get("event_ids"), list):
        return False
    return True


def context_snapshot(state: dict, as_of: int, policy=None,
                     model_version: str | None = None) -> dict:
    """The replan context a plan was built under, for attribution.

    Records the as-of day, the IDs of the events the replay could
    see, the exam weights, the availability, and the objective
    policy and memory model. The next replan diffs against this
    snapshot factor by factor. Events without an ID (older states)
    are identified by their content so a new observation is still
    distinguishable from the ones already counted.
    """
    if policy is None:
        policy = st.policy_from_state(state)
    if model_version is None:
        model_version = state.get(
            "model_version", get_model("exponential").version)
    return {
        "version": CONTEXT_VERSION,
        "as_of": int(as_of),
        "event_ids": sorted(_event_identity(h)
                            for h in state.get("history", [])
                            if isinstance(h, dict)),
        "weights": _weights_of(state),
        "availability": _availability_of(state),
        "policy": _policy_record(policy),
        "model_version": model_version,
    }


def _event_identity(entry: dict) -> str:
    event_id = entry.get("event_id")
    if isinstance(event_id, str) and event_id:
        return event_id
    return "content:" + json.dumps(
        {k: entry.get(k) for k in
         ("day", "topic", "minutes", "recall", "activity", "item",
          "assistance", "feedback")},
        sort_keys=True, separators=(",", ":"))


def _memory_for(state: dict, as_of: int,
                event_ids: set[str] | None) -> dict[str, dict]:
    """Derived memory from events up to `as_of`.

    With `event_ids` given, only those events replay: that is the
    counterfactual world where nothing new was observed since the
    previous context. A topic with no replayable events but a
    stored memory state no event covers (a migrated legacy state)
    keeps its stored state, matching how `log` treats it, instead
    of being reset to fresh.
    """
    if event_ids is None:
        scoped = state
    else:
        scoped = dict(state)
        scoped["history"] = [
            h for h in state.get("history", [])
            if isinstance(h, dict) and _event_identity(h) in event_ids
        ]
    memory = st.replay_history(scoped, as_of=as_of)
    for tid, topic in state["topics"].items():
        # Legacy means the full ledger has no event for the topic.
        # A counterfactual that excludes the topic's events on
        # purpose replays to fresh memory, not to the stored state
        # those very events produced.
        has_events = any(
            isinstance(h, dict) and h.get("topic") == tid
            for h in state.get("history", []))
        if not has_events and topic.get("last_review") is not None:
            memory[tid] = {
                "S": (topic["S"] if topic["S"] is not None
                      else initial_stability(topic["difficulty"])),
                "last_review": topic["last_review"],
                "S_source": topic.get("S_source", "default"),
            }
    return memory


def _topics_for(state: dict, memory: dict[str, dict],
                weights: dict[str, dict[str, float]], model,
                as_of: int, event_ids=None) -> list[PlanTopic]:
    """PlanTopics carrying replayed memory and the given weights."""
    history: dict[str, list[tuple[int, float | None]]] = {}
    for h in state.get("history", []):
        day = h.get("day") if isinstance(h, dict) else None
        if isinstance(day, int) and not isinstance(day, bool) \
                and 0 <= day <= as_of \
                and (event_ids is None
                     or _event_identity(h) in event_ids):
            history.setdefault(h.get("topic"), []).append(
                (day, h.get("recall")))
    topics = []
    for tid in sorted(state["topics"]):
        topic = state["topics"][tid]
        bindings = []
        for ex in state["config"]["exams"]:
            for b in ex["topics"]:
                if b["id"] == tid:
                    weight = weights.get(ex["name"], {}).get(
                        tid, float(b["weight"]))
                    bindings.append((ex["name"], float(weight),
                                     int(ex["day"])))
        derived = memory[tid]
        topics.append(PlanTopic(
            tid, bindings, derived["S"], derived["last_review"],
            difficulty=topic["difficulty"],
            history=history.get(tid, []), model=model))
    return topics


def _build(state: dict, as_of: int, event_ids, weights,
           availability, policy, model) -> tuple[dict, float]:
    """One counterfactual remaining plan under the given factors."""
    memory = _memory_for(state, as_of, event_ids)
    topics = _topics_for(state, memory, weights, model, as_of,
                         event_ids=event_ids)
    horizon = max(t.latest_exam_day for t in topics)
    raw_knowledge = state["config"].get("knowledge")
    graph = (KnowledgeGraph.from_dict(
        raw_knowledge, known_topic_ids=set(state["topics"]))
        if raw_knowledge else None)
    # Gate evidence follows the same event scope as the replay:
    # a counterfactual without the new observations does not get
    # to count them as prerequisite activity either.
    gate_history = [
        h for h in state.get("history", [])
        if isinstance(h, dict)
        and isinstance(h.get("day"), int)
        and not isinstance(h.get("day"), bool)
        and h["day"] <= as_of
        and (event_ids is None
             or _event_identity(h) in event_ids)]
    plan, objective = build_plan(
        topics, horizon, availability["daily_cap"],
        availability["session_minutes"],
        set(availability["rest_days"]), start_day=as_of, seed=0,
        as_of=as_of, model=model, policy=policy, knowledge=graph,
        knowledge_history=gate_history)
    remaining = {name: sorted(days) for name, days in plan.items()}
    for topic in topics:
        remaining.setdefault(topic.name, [])
    return dict(sorted(remaining.items())), objective


def _session_items(plan: dict[str, list[int]],
                   session_minutes: int) -> list[dict]:
    return [
        {"day": int(day), "topic": name, "minutes": int(session_minutes)}
        for name in sorted(plan) for day in sorted(plan[name])
    ]


def _stored_remaining(state: dict) -> list[dict]:
    """The stored plan's still-pending sessions, as diff items."""
    items = []
    for day, sessions in state.get("plan", {}).items():
        for s in sessions:
            if s.get("status", "pending") == "pending":
                items.append({"day": int(day), "topic": s["topic"],
                              "minutes": int(s["minutes"])})
    return sorted(items, key=lambda i: (i["day"], i["topic"],
                                        i["minutes"]))


def _diff_items(old: list[dict], new: list[dict]):
    """(added, removed) session items between two remaining plans."""
    def key(item):
        return (item["day"], item["topic"], item["minutes"])

    old_keys = [key(i) for i in old]
    new_keys = [key(i) for i in new]
    added = [i for i in new if key(i) not in old_keys]
    removed = [i for i in old if key(i) not in new_keys]
    sort = lambda items: sorted(
        items, key=lambda i: (i["day"], i["topic"], i["minutes"]))
    return sort(added), sort(removed)


def receding_horizon_replan(state: dict, as_of: int, policy=None,
                            model=None) -> dict:
    """Replan the remaining days from the executed event history.

    Pure: the input state is never mutated, and nothing is stored;
    the caller persists the plan and the returned context snapshot.
    `policy` and `model` default to the ones stored on the state.
    Returns the remaining plan (topic to sorted days, every day at
    or after `as_of`), its objective, the replayed memory per
    topic, the attributed plan diff, and the new context snapshot.
    """
    if isinstance(as_of, bool) or not isinstance(as_of, int) or as_of < 0:
        raise ValueError(
            f"as_of must be a whole day offset of 0 or later, got "
            f"{as_of!r}; days count forward from day 0"
        )
    state = copy.deepcopy(state)
    if policy is None:
        policy = st.policy_from_state(state)
    if model is None:
        model = get_model_by_version(
            state.get("model_version",
                      get_model("exponential").version))
    elif isinstance(model, str):
        model = get_model(model)

    weights = _weights_of(state)
    availability = _availability_of(state)
    memory = _memory_for(state, as_of, None)
    plan, objective = _build(state, as_of, None, weights,
                             availability, policy, model)
    # Sessions already executed are locked past, not remaining
    # plan: they leave the pending list because they happened, and
    # a counterfactual that reschedules the same day and topic is
    # not proposing new work. Excluding them from every side of
    # the diff keeps their execution out of the time-passing stage
    # and in the observation stage, where it belongs.
    completed_keys = {
        (int(day), s["topic"])
        for day, sessions in state.get("plan", {}).items()
        for s in sessions if s.get("status") == "completed"
    }

    def remaining_items(counterfactual, session_minutes):
        return [item for item in _session_items(counterfactual,
                                                session_minutes)
                if (item["day"], item["topic"]) not in completed_keys]

    new_items = remaining_items(plan, availability["session_minutes"])
    old_items = _stored_remaining(state)
    added, removed = _diff_items(old_items, new_items)

    previous = state.get("replan_context")
    if not _usable_context(previous):
        diff = {
            "as_of": as_of,
            "attribution": "unattributed",
            "added": added,
            "removed": removed,
            "stages": [],
        }
    else:
        prev_event_ids = set(previous.get("event_ids", []))
        prev_weights = previous.get("weights", weights)
        prev_availability = previous.get("availability", availability)
        known_exams = {ex["name"] for ex in state["config"]["exams"]}
        prev_policy = _policy_from_record(previous["policy"],
                                          known_exams) \
            if isinstance(previous.get("policy"), dict) else policy
        try:
            prev_model = get_model_by_version(
                previous.get("model_version", model.version))
        except ValueError:
            prev_model = model
        # One factor at a time, in DIFF_REASONS order. The final
        # stage lands exactly on the new remaining plan.
        counterfactuals = [
            _build(state, as_of, prev_event_ids, prev_weights,
                   prev_availability, prev_policy, prev_model)[0],
            _build(state, as_of, None, prev_weights,
                   prev_availability, prev_policy, prev_model)[0],
            _build(state, as_of, None, weights, prev_availability,
                   policy, model)[0],
            plan,
        ]
        stages = []
        stage_old = old_items
        for reason, counterfactual in zip(DIFF_REASONS,
                                          counterfactuals):
            stage_new = remaining_items(
                counterfactual,
                prev_availability["session_minutes"]
                if reason != "availability-change"
                else availability["session_minutes"])
            stage_added, stage_removed = _diff_items(stage_old,
                                                     stage_new)
            stages.append({"reason": reason, "added": stage_added,
                           "removed": stage_removed})
            stage_old = stage_new
        diff = {
            "as_of": as_of,
            "attribution": "counterfactual",
            "added": added,
            "removed": removed,
            "stages": stages,
        }

    return {
        "as_of": as_of,
        "plan": plan,
        "objective": objective,
        "memory": memory,
        "diff": diff,
        "context": context_snapshot(state, as_of, policy=policy,
                                    model_version=model.version),
    }


def plan_diff_to_json(diff: dict) -> str:
    """Deterministic JSON for a plan diff, byte-identical per diff."""
    return json.dumps(diff, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True) + "\n"
