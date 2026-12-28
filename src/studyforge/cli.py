"""studyforge command line interface."""

from __future__ import annotations

import argparse
import csv
import io
import os
import sys
import tempfile
import uuid
from datetime import datetime, timedelta, timezone

from . import state as st
from .activities import (
    ACTIVITY_KINDS,
    ITEM_NOVELTY,
    Activity,
    apply_activity,
)
from .explain import explain_plan, explanation_to_json
from .icalendar import CalendarSession, build_icalendar
from .knowledge import KnowledgeGraph
from .memory import TopicState, initial_stability
from .models import DEFAULT_MODEL, get_model, get_model_by_version, list_models
from .planner import (
    MAX_EXACT_TASKS,
    ActivityTemplate,
    AvailabilityCalendar,
    PlanTopic,
    build_plan,
    build_what_if_plan,
    compare_heterogeneous_strategies,
    compare_policies,
    to_schedule,
)
from .replan import (
    context_snapshot,
    plan_diff_to_json,
    receding_horizon_replan,
)


def _plan_topics(state: dict, model=None) -> list[PlanTopic]:
    """One PlanTopic per knowledge topic, with all its exam bindings.

    A topic shared by two exams keeps one memory state but contributes
    to the objective at each bound exam's deadline. Each PlanTopic
    also carries the topic's logged history with each event's
    effective activity kind (see state.plan_history) and difficulty,
    so the planner can rebuild the memory state as of an earlier exam
    day by replaying each event under the rules it was logged with.
    History entries that name a topic by display name (migrated
    legacy states) do not match any topic ID: those topics get an
    empty recorded history, and an as-of estimate that would need
    their events is marked unavailable instead of fabricated.
    `model` (a model instance or registry name) is attached to each
    PlanTopic, so the planner evaluates with it; with none given the
    topics carry no model and the default exponential model runs.
    """
    if isinstance(model, str):
        model = get_model(model)
    by_id = {ex["name"]: ex for ex in state["config"]["exams"]}
    pts = []
    for tid, t in state["topics"].items():
        bindings = []
        for ex in state["config"]["exams"]:
            for b in ex["topics"]:
                if b["id"] == tid:
                    bindings.append((ex["name"], b["weight"], ex["day"]))
        S = t["S"] if t["S"] is not None else initial_stability(t["difficulty"])
        pts.append(PlanTopic(tid, bindings, S, t["last_review"],
                             difficulty=t["difficulty"],
                             history=st.plan_history(state, tid),
                             model=model))
    return pts


def _objective_mode(value, default):
    """A CLI --objective choice mapped to a policy mode name."""
    if value is None:
        return default
    return {"min-readiness": "min_readiness"}.get(value, value)


def _parse_priority_flag(flag):
    """One --exam-priority EXAM=VALUE flag, or a clean refusal."""
    if "=" not in flag:
        raise SystemExit(
            f"--exam-priority needs EXAM=VALUE, got {flag!r}; "
            "for example --exam-priority \"Physics I Midterm=2\""
        )
    name, value = flag.split("=", 1)
    try:
        number = float(value)
    except ValueError:
        raise SystemExit(
            f"--exam-priority value for {name!r} must be a number, got "
            f"{value!r}"
        )
    return name, number


def _policy_from_args(args, state):
    """The objective policy: CLI flags win, then the stored state.

    The mode comes from --objective, priorities from repeated
    --exam-priority flags layered over the state's per-exam
    priorities, and the floor from --fairness-floor. An unknown
    exam in a flag is refused with the exam list.
    """
    from .planner import ObjectivePolicy

    base = st.policy_from_state(state)
    overrides = {}
    for flag in getattr(args, "exam_priority", None) or []:
        name, value = _parse_priority_flag(flag)
        overrides[name] = value
    known_exams = {ex["name"] for ex in state["config"]["exams"]}
    for name in overrides:
        if name not in known_exams:
            raise SystemExit(
                f"unknown exam {name!r} in --exam-priority; the exams "
                f"are: {sorted(known_exams)}"
            )
    priorities = dict(base.priorities)
    priorities.update(overrides)
    floor = getattr(args, "fairness_floor", None)
    return ObjectivePolicy(
        mode=_objective_mode(getattr(args, "objective", None),
                             base.mode),
        priorities=tuple(sorted(priorities.items())),
        fairness_floor=(base.fairness_floor if floor is None else floor))


def _store_policy(state, policy):
    """Record the effective objective policy on a state."""
    from .planner import OBJECTIVE_POLICY_VERSION

    state["objective_policy"] = {
        "mode": policy.mode,
        "version": OBJECTIVE_POLICY_VERSION,
        "fairness_floor": policy.fairness_floor,
    }
    for ex in state["config"]["exams"]:
        ex["priority"] = policy.priority(ex["name"])


def _model_version(state: dict) -> str:
    """The model version tag stored on a state, or the default."""
    return state.get("model_version", get_model(DEFAULT_MODEL).version)


def _resolve_topic(state: dict, ref: str) -> str:
    """Resolve a CLI topic reference (ID or display name) to a topic ID."""
    if ref in state["topics"]:
        return ref
    matches = [tid for tid, t in state["topics"].items()
               if t["name"].lower() == ref.lower()]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise SystemExit(f"unknown topic: {ref}")
    raise SystemExit(f"ambiguous topic {ref!r}: matches {matches}")


def _today_or_refuse(state: dict, value) -> int:
    """Resolve --today, refusing a negative day like log and replan do."""
    today = value if value is not None else st.day0_today(state)
    if today < 0:
        raise SystemExit(
            f"--today must be 0 or later, got {today}; days count "
            "forward from day 0"
        )
    return today


def _date_of(state: dict, day: int) -> str:
    d0 = datetime.strptime(state["day0"], "%Y-%m-%d").date()
    return (d0 + timedelta(days=day)).isoformat()


def _exams_of(state: dict, topic_id: str) -> list[str]:
    """Names of exams a topic is bound to (a shared topic lists several)."""
    return [ex["name"] for ex in state["config"]["exams"]
            if any(b["id"] == topic_id for b in ex["topics"])]


def _store_plan(state: dict, sched: dict[int, list[tuple[str, int]]],
                today: int = 0,
                previous: dict | None = None) -> None:
    """Store `sched` as the state's plan, keeping every past session.

    Every session carries a stable session ID and a status. Sessions
    in the new schedule keep the record they already had, so a
    completed session stays completed with its actual minutes.
    Sessions the new schedule drops are kept, not deleted: a past
    session nobody logged becomes skipped, a future session becomes
    superseded, each with a reason code. Without a previous plan
    every session starts pending.
    """
    old_by_id: dict[str, tuple[int, dict]] = {}
    if previous:
        for d, sessions in previous.items():
            for s in sessions:
                sid = s.get("session_id") or st.session_id(
                    int(d), s["topic"], s["minutes"])
                old_by_id[sid] = (int(d), s)
    plan: dict[str, list[dict]] = {}
    for d, sessions in sorted(sched.items()):
        entries = []
        for name, minutes in sessions:
            sid = st.session_id(d, name, minutes)
            if sid in old_by_id and old_by_id[sid][0] == d:
                entries.append(dict(old_by_id[sid][1]))
            else:
                entries.append({"topic": name, "minutes": minutes,
                                "session_id": sid, "status": "pending"})
        plan[str(d)] = entries
    kept = {s["session_id"] for entries in plan.values() for s in entries}
    for sid, (d, s) in old_by_id.items():
        if sid in kept:
            continue
        carried = dict(s)
        carried.setdefault("session_id", sid)
        if carried.get("status", "pending") == "pending":
            if d < today:
                carried["status"] = "skipped"
                carried["reason"] = st.SESSION_REASON_DAY_PASSED
            else:
                carried["status"] = "superseded"
                carried["reason"] = st.SESSION_REASON_REPLANNED
        plan.setdefault(str(d), []).append(carried)
    for entries in plan.values():
        entries.sort(key=lambda s: (s["topic"], s["minutes"]))
    state["plan"] = plan


def _reconcile_log(state: dict, day: int, tid: str,
                   minutes: int) -> tuple[str, int] | None:
    """Mark the planned session for (day, tid) completed.

    The log is the ground truth of what happened, so a session the
    plan still lists as pending (or one a replan already marked
    skipped) becomes completed with the logged minutes as the actual
    minutes. A superseded session is never revived: it was replaced
    by a replan. Returns (session_id, planned_minutes) for the
    session reconciled, or None when the day held no planned session
    for the topic (an ad-hoc session outside the plan).
    """
    sessions = state.get("plan", {}).get(str(day), [])
    candidates = [s for s in sessions
                  if s.get("topic") == tid
                  and s.get("status", "pending") in ("pending", "skipped")]
    if not candidates:
        return None
    exact = [s for s in candidates if s.get("minutes") == minutes]
    target = exact[0] if exact else candidates[0]
    target["status"] = "completed"
    target["actual_minutes"] = minutes
    target.pop("reason", None)
    sid = target.get("session_id") or st.session_id(
        day, tid, target["minutes"])
    target["session_id"] = sid
    return sid, target["minutes"]


def _print_schedule(state: dict, sched: dict[int, list[tuple[str, int]]],
                    horizon: int, rest_days: set[int]) -> None:
    for d in range(horizon):
        sessions = sched.get(d, [])
        if d in rest_days:
            print(f"Day {d} ({_date_of(state, d)}): rest")
        elif not sessions:
            print(f"Day {d} ({_date_of(state, d)}): no sessions")
        else:
            print(f"Day {d} ({_date_of(state, d)}):")
            for name, minutes in sessions:
                exams = ",".join(_exams_of(state, name))
                print(f"  {exams} / {name}: {minutes} min")


def _knowledge_graph(state: dict):
    """The declared prerequisite graph, or None when undeclared.

    Declaring a knowledge block is the opt-in to planner gating;
    without one every plan is built exactly as before.
    """
    raw = state["config"].get("knowledge")
    if not raw:
        return None
    return KnowledgeGraph.from_dict(
        raw, known_topic_ids=set(state["topics"]))


def _objective_of(state: dict, plan_days: dict[str, list[int]]) -> float:
    from .planner import objective

    return objective(_plan_topics(state), plan_days)


def cmd_plan(args: argparse.Namespace) -> None:
    cfg = st.load_config(args.exams)
    # Guarded initialization: rebuilding from scratch wipes the
    # history, so a state file that already holds logged observations
    # is refused unless the rebuild is explicit. A state with no
    # history rebuilds freely, which is how a model flag re-tags a
    # fresh plan.
    if os.path.exists(args.state) and not args.reset:
        existing = st.load_state(args.state)
        n = len(existing.get("history", []))
        if n:
            raise SystemExit(
                f"state file at {args.state} already holds {n} logged "
                f"observation{'s' if n != 1 else ''}; `plan` would wipe "
                "them. Pass --reset to rebuild from scratch, or use "
                "`replan` to rebuild the plan from today while keeping "
                "your history."
            )
    state = st.new_state(cfg)
    model = get_model(args.model)
    policy = _policy_from_args(args, state)
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    rest = set(cfg["rest_days"])
    stats: dict = {}
    plan, obj = build_plan(
        topics, horizon, cfg["daily_budget_minutes"],
        cfg["session_minutes"], rest, start_day=0, seed=args.seed,
        model=model, policy=policy, stats=stats,
        knowledge=_knowledge_graph(state),
        knowledge_history=state.get("history", []),
    )
    sched = to_schedule(plan, cfg["session_minutes"])
    _store_plan(state, sched)
    state["model_version"] = model.version
    _store_policy(state, policy)
    # Snapshot the context this plan was built under, so the first
    # replan can attribute its changes factor by factor.
    state["replan_context"] = context_snapshot(
        state, 0, policy=policy, model_version=model.version)
    st.save_state(state, args.state)
    n_sessions = sum(len(v) for v in plan.values())
    print(f"Study plan: {n_sessions} sessions, objective {obj:.3f}")
    print(f"Objective policy: {policy.mode}")
    print(f"Model: {model.version}")
    print(f"Budget: {cfg['daily_budget_minutes']} min/day, "
          f"sessions of {cfg['session_minutes']} min")
    gate = stats.get("knowledge_gate")
    if gate is not None:
        print(
            "Knowledge gate: prerequisite activity comes first; "
            f"{len(gate['deferred'])} sessions deferred, "
            f"{len(gate['pulled_forward'])} pulled forward, "
            f"{len(gate['dropped'])} dropped, and no cross-skill "
            "benefit is modeled.")
    _print_schedule(state, sched, horizon, rest)


def cmd_log(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    tid = _resolve_topic(state, args.topic)
    if args.knowledge_item is not None:
        # The session practiced a declared multi-skill item; that
        # record is the linked evidence the prerequisite gate
        # reports. It must name an item the knowledge block
        # declares, so evidence is never attached to a guess.
        raw = state["config"].get("knowledge")
        if not raw:
            raise SystemExit(
                "--knowledge-item needs a 'knowledge' block in the "
                "exams file declaring the item and its skills")
        graph = KnowledgeGraph.from_dict(
            raw, known_topic_ids=set(state["topics"]))
        if args.knowledge_item not in {i.id for i in graph.items}:
            raise SystemExit(
                f"unknown knowledge item {args.knowledge_item!r}; "
                "declared items: "
                + ", ".join(i.id for i in graph.items))
    if args.recall is not None and not 0.0 <= args.recall <= 1.0:
        raise SystemExit("--recall must be between 0 and 1")
    if args.minutes <= 0:
        raise SystemExit(
            f"--minutes must be greater than 0, got {args.minutes}")
    today = args.day if args.day is not None else st.day0_today(state)
    if today < 0:
        raise SystemExit(
            f"--day must be 0 or later, got {today}; days count "
            "forward from day 0"
        )
    t = state["topics"][tid]
    prev_last = t["last_review"]
    old_S = (t["S"] if t["S"] is not None
             else initial_stability(t["difficulty"]))
    prior_entries = [h for h in state["history"]
                     if h.get("topic") == tid]
    # A topic whose stored memory no ID-keyed event covers (a
    # migrated legacy state) keeps that stored base: the new event
    # applies on top of it. Backfilling before that base cannot be
    # reconstructed from the ledger, so it is refused plainly
    # instead of guessed.
    legacy_base = not prior_entries and (
        prev_last is not None or t["S"] is not None)
    if legacy_base and prev_last is not None and today < prev_last:
        raise SystemExit(
            f"cannot backfill {t['name']} on day {today}: the stored "
            f"memory already includes a review on day {prev_last} "
            "that no logged event covers, so the earlier state "
            "cannot be reconstructed. Log it on or after day "
            f"{prev_last}, or rebuild the state with `plan --reset`."
        )
    explicit = args.activity is not None
    # A log command that exactly repeats an observation already
    # recorded is refused instead of counting the minutes twice.
    # The check runs before anything is applied, so a refused log
    # leaves the state exactly as it was. The comparison uses the
    # command's own inputs, not the derived activity kind: the kind
    # depends on the event's position in the replay (a first log
    # derives "learn", the same command rerun derives
    # "retrieval"), so it cannot identify the command. An explicit
    # --activity flag is part of the command and is compared
    # against the recorded event's effective kind when one was
    # given. A genuinely repeated session on the same day is
    # indistinguishable from a double-invoked command, so log the
    # two as one session with the combined minutes.
    effective_kinds = {}
    if prior_entries:
        for record in st.replay_topic_events(state, tid)["trace"]:
            if record["event_id"] is not None:
                effective_kinds[record["event_id"]] = record["activity"]
    for h in state["history"]:
        recorded_kind = effective_kinds.get(h.get("event_id"),
                                            h.get("activity"))
        if (h.get("day") == today and h.get("topic") == tid
                and h.get("minutes") == args.minutes
                and h.get("recall") == args.recall
                and h.get("item") == args.item
                and h.get("knowledge_item") == args.knowledge_item
                and h.get("assistance") == args.assistance
                and h.get("feedback") == args.feedback
                and (not explicit or recorded_kind == args.activity)):
            raise SystemExit(
                f"an identical session for {t['name']} on day {today} "
                f"({args.minutes} min) is already logged; refusing to "
                "log it again so the minutes are not counted twice. "
                "If two sessions really happened, log them as one "
                "session with the combined minutes."
            )
    # The interval is a property of the event order, not of the
    # recording order: days since the topic's last effective
    # review in event order (an event that changed nothing, such
    # as feedback alone or a failed retrieval, never restarts the
    # clock). A backfilled event measures from its effective
    # predecessor, and replay recomputes every later interval, so
    # the stored value is a record, never the fit's input. With no
    # prior effective event, fall back to the stored last review
    # (a migrated legacy state, whose history names topics by
    # display name instead of ID).
    predecessor_days = [
        record["day"]
        for record in (st.replay_topic_events(state, tid)["trace"]
                       if prior_entries else [])
        if record["outcome"] in ("established", "success")
        and record["day"] <= today]
    if predecessor_days:
        interval = today - max(predecessor_days)
    elif prev_last is not None and prev_last <= today:
        interval = today - prev_last
    else:
        interval = None
    # Every observation carries a stable identity: an immutable
    # event ID, the date the session happened, and the time it was
    # recorded. The ledger appends in recording order and is never
    # rewritten; a backfilled event simply lands at the end and
    # replay sorts it into event order. Whether the activity kind
    # was chosen or derived is recorded, because a derived kind
    # must be re-derived at the event's replay position when an
    # earlier event is backfilled later. Logging also reconciles
    # the plan: the planned session for this day and topic is
    # marked completed with the planned minutes against the logged
    # minutes.
    entry = {
        "event_id": uuid.uuid4().hex,
        "event_at": _date_of(state, today),
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        "day": today, "topic": tid, "minutes": args.minutes,
        "interval": interval, "recall": args.recall,
        "activity": args.activity, "activity_explicit": explicit,
        "item": args.item,
        "assistance": args.assistance, "feedback": args.feedback,
    }
    if args.knowledge_item is not None:
        entry["knowledge_item"] = args.knowledge_item
    reconciled = _reconcile_log(state, today, tid, args.minutes)
    if reconciled is not None:
        entry["session_id"], entry["planned_minutes"] = reconciled
    state["history"].append(entry)
    if legacy_base:
        # Apply on top of the stored base the ledger cannot cover.
        if explicit:
            kind = args.activity
        elif args.recall is not None or prev_last is not None:
            kind = "retrieval"
        else:
            kind = "learn"
        ts = TopicState(name=tid, difficulty=t["difficulty"],
                        S=t["S"], last_review=prev_last)
        result = apply_activity(ts, Activity(
            kind=kind, day=today, minutes=args.minutes,
            correctness=args.recall, item=args.item,
            assistance=args.assistance, feedback=args.feedback))
        entry["activity"] = kind
        t["S"] = ts.S
        t["last_review"] = ts.last_review
        outcome, label = result.outcome, result.label
        S_fit, n_pairs = None, 0
    else:
        # Event-sourced update: the stored memory is whatever the
        # full ledger replays to, so logging a backfilled event
        # corrects the state exactly as logging on time would have,
        # including the stability refit over recomputed intervals.
        replayed = st.replay_topic_events(state, tid)
        record = next(r for r in replayed["trace"]
                      if r["event_id"] == entry["event_id"])
        kind = record["activity"]
        entry["activity"] = kind
        t["S"] = replayed["S"]
        t["last_review"] = replayed["last_review"]
        t["S_source"] = replayed["S_source"]
        outcome, label = record["outcome"], record["label"]
        S_fit, n_pairs = replayed["S_fit"], replayed["n_fit_pairs"]
    st.save_state(state, args.state)
    print(f"Logged {args.minutes} min on {t['name']} (day {today}).")
    if args.recall is not None:
        print(f"Retrievability at review: {args.recall:.0%}. "
              f"Stability: {old_S:.2f} -> {t['S']:.2f} days.")
        if outcome == "failure":
            print("Failed retrieval: no stability gain; the attempt is "
                  "logged for fitting.")
    else:
        print(f"Activity {kind} ({label}): {outcome}. "
              f"Stability: {old_S:.2f} -> {t['S']:.2f} days.")
    if S_fit is not None:
        print(f"Fitted your personal stability from {n_pairs} recall "
              f"data points: {S_fit:.2f} days.")


def _rebuild(state: dict, today: int, seed: int,
             extra: dict[int, int] | None = None,
             model=None, policy=None, incumbent=None):
    """Rebuild the plan from today. extra maps day -> added minutes of cap.

    With extra minutes, the baseline plan is retained as the
    incumbent under the expanded per-day caps: the rebuilt candidate
    is reported only when the shared evaluator scores it strictly
    higher, so extra time never reports a modeled score below the
    feasible baseline and ties keep the baseline exactly. Callers
    that already report a baseline pass it as `incumbent`, so the
    retained plan is the very plan they compare against.
    """
    cfg = state["config"]
    if model is None:
        model = get_model_by_version(_model_version(state))
    if policy is None:
        policy = st.policy_from_state(state)
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    rest = set(cfg["rest_days"])
    graph = _knowledge_graph(state)
    history = state.get("history", [])
    if not extra:
        plan, obj = build_plan(
            topics, horizon, cfg["daily_budget_minutes"],
            cfg["session_minutes"], rest, start_day=today, seed=seed,
            model=model, policy=policy, knowledge=graph,
            knowledge_history=history,
        )
        return plan, obj, horizon
    caps = {d: cfg["daily_budget_minutes"] + extra.get(d, 0)
            for d in range(today, horizon)}
    plan, obj = build_what_if_plan(
        topics, horizon, cfg["daily_budget_minutes"],
        cfg["session_minutes"], rest, start_day=today, seed=seed,
        model=model, caps=caps, policy=policy, incumbent=incumbent,
        knowledge=graph, knowledge_history=history)
    return plan, obj, horizon


def _diff_plans(old_sched: dict[int, list[tuple[str, int]]],
                new_sched: dict[int, list[tuple[str, int]]],
                today: int) -> tuple[list, list]:
    def multiset(sched):
        items = []
        for d, sessions in sched.items():
            if d < today:
                continue
            for name, minutes in sessions:
                items.append((d, name, minutes))
        return sorted(items)

    old, new = multiset(old_sched), multiset(new_sched)
    old_c, new_c = old[:], new[:]
    for item in old:
        if item in new_c:
            new_c.remove(item)
    for item in new:
        if item in old_c:
            old_c.remove(item)
    return new_c, old_c  # added, removed


def _parse_exam_weight_flag(flag):
    """One --exam-weight EXAM:TOPIC=VALUE flag, or a clean refusal."""
    if "=" not in flag or ":" not in flag.split("=", 1)[0]:
        raise SystemExit(
            f"--exam-weight needs EXAM:TOPIC=VALUE, got {flag!r}; "
            "for example --exam-weight \"Midterm:Algebra=2\""
        )
    left, value = flag.rsplit("=", 1)
    exam, topic = left.rsplit(":", 1)
    try:
        number = float(value)
    except ValueError:
        raise SystemExit(
            f"--exam-weight value for {exam!r}/{topic!r} must be a "
            f"number, got {value!r}"
        )
    if not number > 0 or number != number or number == float("inf"):
        raise SystemExit(
            f"--exam-weight value for {exam!r}/{topic!r} must be "
            f"finite and greater than 0, got {value!r}"
        )
    return exam.strip(), topic.strip(), number


def cmd_replan(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    today = args.today if args.today is not None else st.day0_today(state)
    if today < 0:
        raise SystemExit(
            f"--today must be 0 or later, got {today}; days count "
            "forward from day 0"
        )
    cfg = state["config"]
    # Validate every override before changing anything, so a refused
    # replan leaves the state file exactly as it was. Accepted
    # overrides persist in the stored config, and the diff
    # attributes their effect to the weight or availability stage.
    weight_updates = []
    for flag in getattr(args, "exam_weight", None) or []:
        exam_name, topic_ref, value = _parse_exam_weight_flag(flag)
        exam = next((ex for ex in cfg["exams"]
                     if ex["name"] == exam_name), None)
        if exam is None:
            raise SystemExit(
                f"unknown exam {exam_name!r} in --exam-weight; the "
                f"exams are: {sorted(ex['name'] for ex in cfg['exams'])}"
            )
        tid = _resolve_topic(state, topic_ref)
        binding = next((b for b in exam["topics"] if b["id"] == tid),
                       None)
        if binding is None:
            raise SystemExit(
                f"topic {topic_ref!r} is not bound to exam "
                f"{exam_name!r} in --exam-weight"
            )
        weight_updates.append((binding, value))
    daily_cap = getattr(args, "daily_cap", None)
    if daily_cap is not None and daily_cap <= 0:
        raise SystemExit(
            f"--daily-cap must be greater than 0, got {daily_cap}")
    for binding, value in weight_updates:
        binding["weight"] = value
    if daily_cap is not None:
        cfg["daily_budget_minutes"] = daily_cap

    old_plan = state.get("plan", {})
    model = get_model(args.model) if args.model else None
    policy = _policy_from_args(args, state)
    # Receding horizon: replay the executed events up to today,
    # lock the completed past, optimize only the remaining days.
    # Skipped sessions are not events and never move memory;
    # backfilled and unplanned study counts because it is.
    result = receding_horizon_replan(state, today, policy=policy,
                                     model=model)
    plan, obj = result["plan"], result["objective"]
    sched = to_schedule(plan, cfg["session_minutes"])
    _store_plan(state, sched, today=today, previous=old_plan)
    # Materialize the replayed memory, except where a future-dated
    # event already covers the topic: the stored state then holds
    # that later event too, and the ledger keeps it either way.
    for tid, derived in result["memory"].items():
        if any(h.get("topic") == tid and int(h.get("day", 0)) > today
               for h in state.get("history", [])):
            continue
        topic = state["topics"][tid]
        if topic["S"] is None and derived["last_review"] is None \
                and derived["S_source"] == "default":
            continue
        topic["S"] = derived["S"]
        topic["last_review"] = derived["last_review"]
        topic["S_source"] = derived["S_source"]
    if model is not None:
        state["model_version"] = model.version
    _store_policy(state, policy)
    state["replan_context"] = result["context"]
    st.save_state(state, args.state)
    diff = result["diff"]
    if getattr(args, "diff_out", None):
        with open(args.diff_out, "w") as f:
            f.write(plan_diff_to_json(diff))
    n_sessions = sum(len(v) for v in plan.values())
    print(f"Replanned from day {today}: {n_sessions} sessions, "
          f"objective {obj:.3f}")
    print(f"Objective policy: {policy.mode}")
    print(f"Model: {_model_version(state)}")
    if diff["added"]:
        print("Added sessions:")
        for item in diff["added"]:
            print(f"  Day {item['day']}: "
                  f"{','.join(_exams_of(state, item['topic']))} / "
                  f"{item['topic']}: {item['minutes']} min")
    if diff["removed"]:
        print("Removed sessions:")
        for item in diff["removed"]:
            print(f"  Day {item['day']}: "
                  f"{','.join(_exams_of(state, item['topic']))} / "
                  f"{item['topic']}: {item['minutes']} min")
    if not diff["added"] and not diff["removed"]:
        print("No changes to the remaining plan.")
    if diff["attribution"] == "unattributed":
        print("Change attribution: unavailable for this state (no "
              "previous replan context); the next replan attributes "
              "its changes.")
    else:
        labels = {
            "time-passing": "time passing",
            "new-observation": "new observations",
            "exam-weight-change": "exam weight changes",
            "availability-change": "availability changes",
        }
        for stage in diff["stages"]:
            if stage["added"] or stage["removed"]:
                print(f"Due to {labels[stage['reason']]}: "
                      f"+{len(stage['added'])} "
                      f"-{len(stage['removed'])} sessions")


def cmd_status(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    today = _today_or_refuse(state, args.today)
    print(f"Status on day {today} ({_date_of(state, today)}):")
    print(f"Model: {_model_version(state)}")
    print(f"{'Topic':32s} {'Exams':22s} {'S(days)':>7s} "
          f"{'Recall':>7s} {'Exam in':>7s} {'R@exam':>7s} {'S from':>8s}")
    # earliest bound deadline per topic for the at-a-glance columns
    deadline = {}
    for ex in state["config"]["exams"]:
        for b in ex["topics"]:
            if b["id"] not in deadline or ex["day"] < deadline[b["id"]]:
                deadline[b["id"]] = ex["day"]
    for tid in sorted(state["topics"], key=lambda i: state["topics"][i]["name"]):
        t = state["topics"][tid]
        ts = TopicState(name=tid, difficulty=t["difficulty"], S=t["S"],
                        last_review=t["last_review"])
        r_now = ts.recall_on(today)
        d_day = deadline.get(tid, today)
        r_exam = ts.recall_on(d_day)
        S = t["S"] if t["S"] is not None else initial_stability(t["difficulty"])
        src = t.get("S_source", "default")
        exams = ",".join(_exams_of(state, tid))[:22]
        print(f"{t['name']:32s} {exams:22s} {S:7.2f} "
              f"{r_now:7.0%} {d_day - today:7d} {r_exam:7.0%} "
              f"{src:>8s}")
    print()
    n_fit = sum(1 for t in state["topics"].values()
                if t.get("S_source") == "fitted")
    n_tot = len(state["topics"])
    print(f"Stability: {n_fit}/{n_tot} topics fitted from your logs. "
          f"The rest use defaults. Log sessions with --recall to "
          f"personalize more topics.")
    print()
    print("Per-exam readiness (weighted recall at exam time, no more study):")
    for exam, info in st.readiness(state, today).items():
        r = info["readiness"]
        r_txt = "n/a (as-of history unavailable)" if r is None else f"{r:.0%}"
        print(f"  {exam}: {r_txt} "
              f"({info['topics']} topics, {info['days_left']} days left)")


def cmd_what_if(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    today = _today_or_refuse(state, args.today)
    cfg = state["config"]
    model = get_model(args.model) if args.model else None
    if model is None:
        model = get_model_by_version(_model_version(state))
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    if args.day < 0:
        raise SystemExit(
            f"--day must be 0 or later, got {args.day}; days count "
            "forward from day 0"
        )
    if args.day < today:
        raise SystemExit(
            f"--day {args.day} is before today (day {today}); extra "
            "time can only be added to a day that can still hold a "
            "session"
        )
    if args.day > horizon:
        raise SystemExit(
            f"--day {args.day} is past the last exam day "
            f"(day {horizon}); extra time there cannot change any "
            "exam readiness"
        )
    rest = set(cfg["rest_days"])
    policy = _policy_from_args(args, state)
    base_plan, base_obj = build_plan(
        topics, horizon, cfg["daily_budget_minutes"],
        cfg["session_minutes"], rest, start_day=today, seed=args.seed,
        model=model, policy=policy,
    )
    if args.extra_minutes < 0:
        raise SystemExit(
            f"--extra-minutes must be 0 or later, got "
            f"{args.extra_minutes}; extra time adds capacity, it "
            f"never removes it"
        )
    extra = {args.day: args.extra_minutes}
    new_plan, new_obj, _ = _rebuild(state, today, args.seed, extra=extra,
                                    model=model, policy=policy,
                                    incumbent=base_plan)
    base_sched = to_schedule(base_plan, cfg["session_minutes"])
    new_sched = to_schedule(new_plan, cfg["session_minutes"])
    added, removed = _diff_plans(base_sched, new_sched, today)
    print(f"Objective policy: {policy.mode}")
    print(f"Baseline objective: {base_obj:.3f}")
    print(f"With +{args.extra_minutes} min on day {args.day}: {new_obj:.3f} "
          f"({new_obj - base_obj:+.3f})")
    if added:
        print("Sessions added by the extra time:")
        for d, name, minutes in added:
            exams = ",".join(_exams_of(state, name))
            print(f"  Day {d}: {exams} / {name}: {minutes} min")
    if removed:
        print("Sessions displaced:")
        for d, name, minutes in removed:
            exams = ",".join(_exams_of(state, name))
            print(f"  Day {d}: {exams} / {name}: {minutes} min")
    if not added and not removed:
        print("No change: the extra time buys nothing at the margin.")


def cmd_explain(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    today = _today_or_refuse(state, args.today)
    cfg = state["config"]
    model = get_model_by_version(_model_version(state))
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    rest = set(cfg["rest_days"])
    # The live plan: sessions still pending or completed. Dropped
    # sessions the replan already marked skipped or superseded are
    # history, not the plan being explained.
    plan_days: dict[str, list[int]] = {}
    for d, sessions in state.get("plan", {}).items():
        for s in sessions:
            if s.get("status", "pending") in ("pending", "completed"):
                plan_days.setdefault(s["topic"], []).append(int(d))
    if not plan_days:
        print("No stored plan to explain yet; run `plan` first.")
        raise SystemExit(1)
    policy = _policy_from_args(args, state)
    try:
        ex = explain_plan(
            topics, plan_days, horizon, cfg["daily_budget_minutes"],
            cfg["session_minutes"], rest, start_day=today, as_of=today,
            model=model, perturbations=not args.no_perturb,
            policy=policy)
    except ValueError as e:
        raise SystemExit(str(e)) from e
    print(f"Objective policy: {policy.mode}")
    print(f"Explanation for the stored plan "
          f"({ex['n_sessions']} sessions, "
          f"objective {ex['objective']:.3f}):")
    print(f"Model: {ex['model']}")
    print("Per-topic contributions to the objective:")
    for t in ex["contributions"]["by_topic"]:
        print(f"  {t['topic']}: {t['total']:.3f}")
    print("Per-exam contributions to the objective:")
    for e in ex["contributions"]["by_exam"]:
        print(f"  {e['exam']}: {e['total']:.3f}")
    rec = ex["contributions"]["reconciliation"]
    print(f"Reconciliation error: {rec['error']:.2e} "
          f"({'reconciles' if rec['reconciles'] else 'DOES NOT reconcile'})")
    binding = [d for d in ex["binding"]["deadlines"] if d["binding"]]
    if binding:
        print("Binding deadlines (a session sits on the last day "
              "before the exam):")
        for d in binding:
            print(f"  {d['topic']} / {d['exam']} (day {d['exam_day']})")
    if ex["binding"]["full_days"]:
        days = ", ".join(str(d["day"])
                         for d in ex["binding"]["full_days"])
        print(f"Full days (daily cap reached): {days}")
    last = ex["marginal"]["last_accepted_session"]
    if last is not None:
        print(f"Last accepted session: {last['topic']} day {last['day']}, "
              f"dropping it costs {last['drop_loss']:.3f}")
    first = ex["marginal"]["first_rejected_session"]
    if first is not None:
        print(f"First rejected session: {first['topic']} day {first['day']}, "
              f"adding it gains {first['gain']:.3f}. {first['reason']}")
    alt = ex["marginal"]["displaced_alternative"]
    if alt is not None:
        print(f"Displaced alternative: {alt['candidate']['topic']} day "
              f"{alt['candidate']['day']} by displacing "
              f"{alt['displaced_session']['topic']} day "
              f"{alt['displaced_session']['day']}, net value "
              f"{alt['net_value']:+.3f}")
    largest = ex["value_of_information"]["largest"]
    if largest is not None:
        print(f"Value of information: the schedule matters most for "
              f"{largest['parameter']} "
              f"({largest['max_adaptation_value']:+.3f} at "
              f"{largest['best_direction']})")
    for note in ex["notes"]:
        print(f"Note: {note}")
    if args.out:
        with open(args.out, "w") as f:
            f.write(explanation_to_json(ex))
        print(f"Wrote explanation JSON to {args.out}")


def cmd_compare(args: argparse.Namespace) -> None:
    state = st.load_state(args.state)
    today = _today_or_refuse(state, args.today)
    cfg = state["config"]
    model = get_model(args.model) if args.model else None
    if model is None:
        model = get_model_by_version(_model_version(state))
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    rest = set(cfg["rest_days"])
    result = compare_policies(
        topics, horizon, cfg["daily_budget_minutes"],
        cfg["session_minutes"], rest, start_day=today, seed=args.seed,
        model=model)
    print("Objective policy comparison (same instance, same caps):")
    display = {"legacy": "legacy", "normalized": "normalized",
               "min_readiness": "min-readiness",
               "lexicographic": "lexicographic"}
    for mode in ("legacy", "normalized", "min_readiness",
                 "lexicographic"):
        entry = result["policies"][mode]
        print(f"{display[mode]}: objective {entry['objective']:.3f}")
        for exam in result["exams"]:
            readiness = entry["readiness"][exam]
            ready_txt = ("n/a" if readiness is None
                         else f"{readiness:.0%}")
            print(f"  {exam}: readiness {ready_txt}, "
                  f"{entry['sessions_per_exam'][exam]} sessions")


# Templates used by compare-durations when the config declares
# none: a quick drill, the standard session, and a deep block, each
# with its setup cost and predicted effectiveness stated.
_DEFAULT_TEMPLATES = (
    ActivityTemplate("drill", minutes=10, setup_minutes=2,
                     min_minutes=5, max_minutes=15,
                     effectiveness=0.6),
    ActivityTemplate("standard", minutes=25, setup_minutes=0,
                     effectiveness=1.0),
    ActivityTemplate("deep", minutes=50, setup_minutes=5,
                     min_minutes=30, max_minutes=60,
                     effectiveness=1.5),
)


def cmd_compare_durations(args: argparse.Namespace) -> None:
    """Compare variable-length task selection with the legacy plan.

    A read-only comparison on the stored topics: density greedy
    (gain per minute), absolute greedy (direct gain), the exact
    small-instance oracle when the candidate set is inside its
    bound, and the legacy fixed-chunk baseline, all under the same
    availability. The stored plan is never changed.
    """
    state = st.load_state(args.state)
    today = args.today if args.today is not None else st.day0_today(state)
    if today < 0:
        raise SystemExit(
            f"--today must be 0 or later, got {today}; days count "
            "forward from day 0"
        )
    if args.switch_minutes < 0:
        raise SystemExit(
            "--switch-minutes must be 0 or later, got "
            f"{args.switch_minutes}")
    cfg = state["config"]
    model = get_model(args.model) if args.model else None
    if model is None:
        model = get_model_by_version(_model_version(state))
    policy = st.policy_from_state(state)
    topics = _plan_topics(state, model=model)
    horizon = max(t.latest_exam_day for t in topics)
    declared = cfg.get("activity_templates") or []
    templates = ([ActivityTemplate.from_dict(t) for t in declared]
                 if declared else list(_DEFAULT_TEMPLATES))
    if cfg.get("availability"):
        availability = AvailabilityCalendar.from_dict(
            cfg["availability"])
    else:
        availability = AvailabilityCalendar(
            default_cap=cfg["daily_budget_minutes"],
            rest_days=set(cfg["rest_days"]))
    result = compare_heterogeneous_strategies(
        topics, horizon, templates,
        session_min=cfg["session_minutes"], start_day=today,
        availability=availability,
        switch_minutes=args.switch_minutes,
        model=model, policy=policy)
    names = ", ".join(
        f"{t.name} {t.minutes} min (+{t.setup_minutes} setup)"
        for t in templates)
    print(f"Task duration comparison (templates: {names}; "
          f"switch cost {args.switch_minutes} min):")
    for strategy in ("density", "absolute", "exact", "legacy"):
        entry = result[strategy]
        if entry is None:
            print(f"{strategy}: not available (candidate set past "
                  f"the exact bound of {MAX_EXACT_TASKS} tasks)")
            continue
        print(f"{strategy}: predicted gain "
              f"{entry.predicted_gain:.4f}, cost "
              f"{entry.total_cost} min, objective "
              f"{entry.objective_value:.4f}, "
              f"{len(entry.tasks)} sessions")
    print("Predicted gains are model estimates; the objective is "
          "the selected plan scored by the planner itself. The "
          "stored plan is unchanged.")


def cmd_knowledge(args: argparse.Namespace) -> None:
    """Report the declared prerequisite structure and gate status.

    Read-only: the skill DAG in topological order, each item with
    the skills it requires, and whether the conservative
    prerequisite gate is satisfied by the logged history, direct
    activity and linked evidence reported separately. The same
    gate times planned sessions when a knowledge block is
    declared. No cross-skill benefit is modeled, and this command
    never changes the stored plan or state.
    """
    state = st.load_state(args.state)
    raw = state["config"].get("knowledge")
    if not raw:
        print("No knowledge block declared in this state; add a "
              "'knowledge' block with skills, prerequisites and "
              "items to the exams file to gate planned sessions "
              "on prerequisite activity. Planning is unchanged "
              "without one.")
        return
    graph = KnowledgeGraph.from_dict(
        raw, known_topic_ids=set(state["topics"]))
    report = graph.observability_report(state.get("history", []))
    print(f"Knowledge structure: {report['skills']} skills, "
          f"{report['prerequisite_edges']} prerequisite edges, "
          f"{report['items']} items.")
    print("Skill order (prerequisites first): "
          + ", ".join(report["topological_order"]))
    for gate in report["gates"]:
        skills = ", ".join(graph.skills_for_item(gate["item"]))
        if gate["allowed"]:
            status = "gate satisfied"
        else:
            status = ("gate not satisfied, missing prerequisite "
                      "activity for: " + ", ".join(gate["missing"]))
        print(f"- {gate['item']} (requires {skills}): {status}")
        for pre in gate["prerequisites"]:
            print(f"    {pre['skill']}: {pre['direct_activity']} "
                  f"direct, {pre['linked_evidence']} linked "
                  f"evidence, {pre['total_activity']} total "
                  f"(needs {gate['min_prerequisite_activity']})")
    print("Gate evidence is reported as counts and sources only; "
          "no cross-skill benefit is modeled. The stored plan is "
          "unchanged.")


def cmd_calibration(args: argparse.Namespace) -> None:
    """Report shrunk personalization estimates and the holdout verdict.

    Read-only: per topic, the hierarchically shrunk stability (or
    the documented prior it reverts to when the effective sample
    is too small), its prior, and its evidence counts, then the
    chronological holdout over the logged history judged by the
    predeclared selection criterion. Nothing activates by
    default: logging and planning keep their current behavior
    whatever the verdict, and the stored state is unchanged.
    """
    from .calibration import (
        RecallObservation,
        fit_personalized,
        select_personalization,
    )
    from .evaluations import personalization_walk_forward
    from .models.base import HistoryEvent

    state = st.load_state(args.state)
    domains = {}
    for tid in state["topics"]:
        exams = _exams_of(state, tid)
        domains[tid] = exams[0] if exams else None
    obs_by_topic: dict[str, list] = {tid: [] for tid in state["topics"]}
    events_by_topic: dict[str, list] = {tid: [] for tid in state["topics"]}
    # Observations and holdout events come from the replay trace,
    # so intervals measure days since the last effective review
    # and events that changed nothing (feedback alone, an unknown
    # outcome, a reread) neither become observations nor restart
    # the clock. A failed retrieval stays an observation and a
    # scored holdout event, measured from the last effective day.
    for tid in state["topics"]:
        for record in st.replay_topic_events(state, tid)["trace"]:
            day = record["day"]
            recall = record["recall"]
            if recall is not None and record["interval"] \
                    and record["outcome"] in ("success", "failure"):
                obs_by_topic[tid].append(RecallObservation(
                    interval=float(record["interval"]),
                    recall=float(recall), kind="fractional",
                    topic=tid, domain=domains[tid], day=day))
            if record["outcome"] in ("established", "success",
                                     "failure"):
                events_by_topic[tid].append(
                    HistoryEvent(day=day, outcome=recall))
    print("Personalization calibration (shrunk estimates, "
          "reported only):")
    reported = 0
    for tid in sorted(state["topics"],
                      key=lambda i: state["topics"][i]["name"]):
        own = obs_by_topic[tid]
        if not own:
            continue
        reported += 1
        domain_obs = [o for t, obs in obs_by_topic.items()
                      if t != tid and domains[t] == domains[tid]
                      and domains[tid] is not None for o in obs]
        user_obs = [o for t, obs in obs_by_topic.items()
                    if t != tid for o in obs]
        fit = fit_personalized(
            own, domain_observations=domain_obs,
            user_observations=user_obs,
            difficulty=state["topics"][tid]["difficulty"])
        status = (f"reverts to the {fit.prior_source} prior"
                  if fit.fallback else "shrunk topic fit")
        print(f"- {state['topics'][tid]['name']}: S {fit.S:.2f} days "
              f"({status}; prior {fit.prior_S:.2f} days from "
              f"{fit.prior_source}; {fit.n} reports, effective "
              f"sample {fit.effective_n:.1f}; 95% interval "
              f"{fit.S_lo:.2f} to {fit.S_hi:.2f} days)")
    if not reported:
        print("- No recall observations logged yet; every topic "
              "uses its difficulty default prior.")
    topics = [(tid, state["topics"][tid]["difficulty"],
               events_by_topic[tid]) for tid in state["topics"]]
    report = personalization_walk_forward(
        topics, domains={t: d for t, d in domains.items() if d},
        label="logged_history")
    verdict = select_personalization(report)
    if report["n_scored"]:
        print(f"Chronological holdout on logged history: "
              f"n={report['n_scored']} scored events, Brier "
              f"personalized {report['personalized']['brier']:.4f}, "
              f"default {report['default']['brier']:.4f}, legacy "
              f"{report['legacy']['brier']:.4f}; 80% interval "
              f"coverage {report['coverage']['empirical']:.3f} "
              f"(n={report['coverage']['n']}).")
    else:
        print("Chronological holdout on logged history: no scored "
              "events yet.")
    print(f"Selection verdict: {verdict['deployed']} "
          f"({'personalization selected' if verdict['selected'] else 'personalization not selected'}; "
          f"{'; '.join(verdict['reasons'])}).")
    print("Reported only: logging and planning are unchanged, and "
          "the stored state is unchanged.")


def _csv_cell(value):
    """A CSV cell a spreadsheet cannot read as a formula.

    Topic and exam names are user text. A cell starting with =, +,
    -, @, a tab, or a carriage return is evaluated as a formula by
    common spreadsheet programs, so such a cell is prefixed with an
    apostrophe, which spreadsheets display as plain text.
    """
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@",
                                                 "\t", "\r"):
        return "'" + value
    return value


def _write_export(path: str, text: str) -> None:
    """Write an export atomically, preserving any previous file."""
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".export-")
    try:
        try:
            mode = os.stat(path).st_mode & 0o777
        except OSError:
            mode = 0o644
        os.chmod(tmp, mode)
        with os.fdopen(fd, "w", newline="", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def cmd_export(args: argparse.Namespace) -> None:
    if os.path.abspath(args.out) == os.path.abspath(args.state):
        raise SystemExit(
            "export --out must not be the state file; choose a "
            "different output path so the plan state is preserved")
    if args.format != "ics" and (args.start_time is not None
                                  or args.break_minutes is not None):
        raise SystemExit(
            "--start-time and --break-minutes apply to --format ics "
            "only")
    state = st.load_state(args.state)
    # The live plan only: sessions still pending or completed, plus
    # legacy sessions with no status. Dropped sessions a replan kept
    # as skipped or superseded are history, not the plan being
    # exported, so they stay out of every format and the count.
    sched: dict[int, list[tuple[str, int]]] = {}
    for d, sessions in state.get("plan", {}).items():
        live = [(s["topic"], s["minutes"]) for s in sessions
                if s.get("status", "pending") in ("pending", "completed")]
        if live:
            sched.setdefault(int(d), []).extend(live)
    rows = []
    for d in sorted(sched):
        for name, minutes in sched[d]:
            rows.append({
                "day": d,
                "date": _date_of(state, d),
                "exam": ",".join(_exams_of(state, name)),
                "topic": name,
                "minutes": minutes,
            })
    if args.format == "csv":
        buffer = io.StringIO(newline="")
        w = csv.DictWriter(
            buffer, fieldnames=["day", "date", "exam", "topic",
                                "minutes"])
        w.writeheader()
        w.writerows({k: _csv_cell(v) for k, v in row.items()}
                    for row in rows)
        text = buffer.getvalue()
    elif args.format == "ics":
        day0 = datetime.strptime(state["day0"], "%Y-%m-%d").date()
        sessions = []
        for d in sorted(sched):
            for name, minutes in sched[d]:
                topic = state.get("topics", {}).get(name, {})
                sessions.append(CalendarSession(
                    day=d,
                    topic=topic.get("name") or name,
                    minutes=minutes,
                    exams=tuple(_exams_of(state, name))))
        try:
            text = build_icalendar(
                sessions, day0,
                start_time=args.start_time or "09:00",
                break_minutes=(5 if args.break_minutes is None
                               else args.break_minutes))
        except ValueError as exc:
            raise SystemExit(str(exc)) from None
    else:
        parts = ["# Study plan\n\n"]
        for d in sorted(sched):
            parts.append(f"## Day {d} ({_date_of(state, d)})\n\n")
            for name, minutes in sched[d]:
                exams = ",".join(_exams_of(state, name))
                parts.append(f"- {exams} / {name}: {minutes} min\n")
            parts.append("\n")
        text = "".join(parts)
    _write_export(args.out, text)
    print(f"Exported {len(rows)} sessions to {args.out}")


def _add_objective_flags(parser) -> None:
    """Objective policy flags shared by plan, replan, what-if, explain."""
    parser.add_argument(
        "--objective",
        choices=["legacy", "normalized", "min-readiness",
                 "lexicographic"],
        default=None,
        help="how the plan is scored (default: the policy stored on "
             "the state, or legacy for a fresh plan)")
    parser.add_argument(
        "--exam-priority", action="append", default=None,
        metavar="EXAM=VALUE",
        help="priority for one exam, e.g. --exam-priority "
             "\"Physics I Midterm=2\" (repeatable)")
    parser.add_argument(
        "--fairness-floor", type=float, default=None,
        help="readiness floor in [0, 1]: keep every exam at or above "
             "this readiness")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="studyforge",
                                description="Exam study scheduling under a "
                                            "forgetting curve.")
    p.add_argument("--state", default=st.DEFAULT_STATE,
                   help="path to the JSON state file")
    sub = p.add_subparsers(dest="command", required=True)

    pp = sub.add_parser("plan", help="build a study plan from an exams file")
    pp.add_argument("--exams", required=True, help="path to exams YAML")
    pp.add_argument("--seed", type=int, default=0)
    pp.add_argument("--reset", action="store_true",
                    help="rebuild from scratch even if the state file "
                         "already holds logged observations")
    pp.add_argument("--model", choices=list_models(), default=DEFAULT_MODEL,
                    help="memory model for planning (default: exponential)")
    _add_objective_flags(pp)
    pp.set_defaults(func=cmd_plan)

    pl = sub.add_parser("log", help="log a completed study session")
    pl.add_argument("--topic", required=True)
    pl.add_argument("--minutes", type=int, required=True)
    pl.add_argument("--day", type=int, default=None,
                    help="day offset (default: today)")
    pl.add_argument("--recall", type=float, default=None,
                    help="fraction remembered at review, 0 to 1 "
                         "(personalizes this topic's stability)")
    pl.add_argument("--activity", choices=list(ACTIVITY_KINDS),
                    default=None,
                    help="what the session was: learn, retrieval, "
                         "worked-example, practice-problem, explain, "
                         "feedback (default: learn on a fresh topic, "
                         "retrieval otherwise)")
    pl.add_argument("--item", choices=list(ITEM_NOVELTY), default=None,
                    help="whether the practiced item was new ('novel', "
                         "a transfer test) or a repeat ('repeated')")
    pl.add_argument("--knowledge-item", default=None,
                    help="ID of the declared multi-skill item this "
                         "session practiced (from the exams file "
                         "'knowledge' block); recorded as linked "
                         "evidence for the prerequisite gate")
    pl.add_argument("--feedback", action="store_true",
                    help="corrective feedback followed this session")
    pl.add_argument("--assistance", action="store_true",
                    help="help was given during this session (a hint, "
                         "notes, a peek at the solution)")
    pl.set_defaults(func=cmd_log)

    pr = sub.add_parser("replan", help="rebuild the remaining plan "
                                       "from what actually happened")
    pr.add_argument("--today", type=int, default=None)
    pr.add_argument("--seed", type=int, default=0)
    pr.add_argument("--model", choices=list_models(), default=None,
                    help="memory model for planning (default: the "
                         "model stored on the state)")
    pr.add_argument("--exam-weight", action="append", default=None,
                    metavar="EXAM:TOPIC=VALUE",
                    help="new weight for one exam topic, e.g. "
                         "--exam-weight \"Midterm:Algebra=2\" "
                         "(repeatable, persists in the state)")
    pr.add_argument("--daily-cap", type=int, default=None,
                    help="new daily study budget in minutes "
                         "(persists in the state)")
    pr.add_argument("--diff-out", default=None,
                    help="write the deterministic plan diff JSON, "
                         "with each change attributed to time "
                         "passing, a new observation, an exam "
                         "weight change, or an availability change")
    _add_objective_flags(pr)
    pr.set_defaults(func=cmd_replan)

    ps = sub.add_parser("status", help="per-topic recall and exam readiness")
    ps.add_argument("--today", type=int, default=None)
    ps.set_defaults(func=cmd_status)

    pw = sub.add_parser("what-if", help="value of extra study time on one day")
    pw.add_argument("--day", type=int, required=True)
    pw.add_argument("--extra-minutes", type=int, required=True)
    pw.add_argument("--today", type=int, default=None)
    pw.add_argument("--seed", type=int, default=0)
    pw.add_argument("--model", choices=list_models(), default=None,
                    help="memory model for planning (default: the "
                         "model stored on the state)")
    _add_objective_flags(pw)
    pw.set_defaults(func=cmd_what_if)

    pe = sub.add_parser("explain", help="explain the stored plan: "
                                          "contributions, binding "
                                          "deadlines, marginal value, "
                                          "sensitivity and value of "
                                          "information")
    pe.add_argument("--today", type=int, default=None)
    pe.add_argument("--out", default=None,
                    help="write the deterministic explanation JSON here")
    pe.add_argument("--no-perturb", action="store_true",
                    help="skip the perturbation and value-of-information "
                         "sections")
    _add_objective_flags(pe)
    pe.set_defaults(func=cmd_explain)

    pc = sub.add_parser("compare", help="build the plan under each "
                                         "objective policy on the same "
                                         "instance and compare them")
    pc.add_argument("--today", type=int, default=None)
    pc.add_argument("--seed", type=int, default=0)
    pc.add_argument("--model", choices=list_models(), default=None,
                    help="memory model for planning (default: the "
                         "model stored on the state)")
    pc.set_defaults(func=cmd_compare)

    pd = sub.add_parser(
        "compare-durations",
        help="compare variable-length task selection (gain per "
             "minute, absolute gain, exact oracle) with the legacy "
             "fixed-chunk plan, without changing the stored plan")
    pd.add_argument("--today", type=int, default=None)
    pd.add_argument("--switch-minutes", type=int, default=0,
                    help="context-switch cost in minutes when a day "
                         "gains another topic (default: 0)")
    pd.add_argument("--model", choices=list_models(), default=None,
                    help="memory model for planning (default: the "
                         "model stored on the state)")
    pd.set_defaults(func=cmd_compare_durations)

    pk = sub.add_parser(
        "knowledge",
        help="report the declared prerequisite DAG, multi-skill "
             "items and gate status from logged history, without "
             "changing the stored plan")
    pk.set_defaults(func=cmd_knowledge)

    pcal = sub.add_parser(
        "calibration",
        help="report shrunk personalization estimates, priors, "
             "effective sample sizes, and the chronological "
             "holdout verdict, without changing stored state")
    pcal.set_defaults(func=cmd_calibration)

    pe = sub.add_parser(
        "export",
        help="export the plan to CSV, Markdown, or an iCalendar "
             "(.ics) file for a calendar app")
    pe.add_argument("--format", choices=["csv", "md", "ics"],
                    required=True)
    pe.add_argument("--out", required=True)
    pe.add_argument("--start-time", default=None, metavar="HH:MM",
                    help="ics only: time of day each day's session "
                         "block starts, 24-hour (default: 09:00)")
    pe.add_argument("--break-minutes", type=int, default=None,
                    help="ics only: break between sessions on one "
                         "day (default: 5)")
    pe.set_defaults(func=cmd_export)

    return p


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
