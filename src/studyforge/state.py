"""Exam config loading and JSON state handling."""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import tempfile
import uuid
from datetime import date, datetime, timezone

import yaml

DEFAULT_STATE = "studyforge_state.json"

# Persisted-state schema versions. Version 1 is the current format:
# stable topic IDs with separate exam bindings, stamped on every save.
# A state with no "schema_version" key is legacy version 0 (pre-ST1):
# topics keyed by display name with the exam, deadline and weight
# stored on the topic itself. load_state migrates version 0 in memory.
SCHEMA_VERSION = 1

# Planned-session statuses (A03). A session starts pending; logging
# the session marks it completed; a replan marks a past session
# nobody logged skipped and a future session the new plan drops
# superseded. A completed session is never rewritten by a replan:
# the observation happened.
PLAN_SESSION_STATUSES = ("pending", "completed", "skipped", "superseded")

# Reason codes recorded when a session leaves pending without being
# completed: its day passed with no log, or a replan dropped it.
SESSION_REASON_DAY_PASSED = "day-passed"
SESSION_REASON_REPLANNED = "replanned"


def session_id(day: int, topic: str, minutes: int) -> str:
    """Stable ID for one planned session.

    Derived from the session's own content, so the same session keeps
    the same ID across replans and rebuilds, and a stored session
    from before IDs existed gets the ID its content implies. A
    schedule holds at most one session per topic per day, so the ID
    is unique within a plan.
    """
    return f"session-{day}-{topic}-{minutes}"


def _as_int(value, label: str) -> int:
    """A whole-number input, or a ValueError naming the fix."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(
            f"{label} must be a whole number, got {value!r}; "
            "use a plain number without quotes or a decimal point"
        )
    return value


def _as_positive_int(value, label: str) -> int:
    """A whole number greater than zero, or a ValueError naming the fix."""
    v = _as_int(value, label)
    if v <= 0:
        raise ValueError(
            f"{label} must be greater than 0, got {v}; "
            "use a positive number of minutes"
        )
    return v


def _as_finite_number(value, label: str) -> float:
    """A finite number, or a ValueError naming the fix."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(
            f"{label} must be a number, got {value!r}; "
            "use a plain number without quotes"
        )
    f = float(value)
    if not math.isfinite(f):
        raise ValueError(
            f"{label} must be finite, got {value!r}; "
            "replace it with an ordinary number"
        )
    return f


def _validate_activity_templates(raw) -> list:
    """Normalized activity templates from a config, [] when unset.

    Each entry is checked by the planner's ActivityTemplate, so a
    duration outside its dose bounds, a negative setup, or a
    non-positive effectiveness is refused by name at load time.
    """
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError(
            f"activity_templates must be a list of templates, got "
            f"{raw!r}")
    from .planner import ActivityTemplate

    templates = [ActivityTemplate.from_dict(t) for t in raw]
    names = [t.name for t in templates]
    if len(set(names)) != len(names):
        raise ValueError(
            f"activity template names must be unique, got {names}")
    return [t.to_dict() for t in templates]


def _validate_availability(raw):
    """Normalized availability calendar from a config, None unset."""
    if raw is None:
        return None
    from .planner import AvailabilityCalendar

    return AvailabilityCalendar.from_dict(raw).to_dict()


def _validate_knowledge(raw, known_topic_ids=None):
    """Normalized knowledge block from a config, None unset.

    The optional prerequisite DAG and item-to-skill incidence map
    (A11 part 1) are checked by the knowledge module: cyclic
    graphs, colliding stable IDs, and bindings to undeclared
    topics are refused at load time. A config without the block
    keeps exactly its previous shape and planning behavior.
    """
    if raw is None:
        return None
    from .knowledge import validate_knowledge

    return validate_knowledge(raw, known_topic_ids=known_topic_ids)


def validate_config(config: dict) -> dict:
    """Check a config dict (exams file shape) and return it normalized.

    Rejects an empty exam set, duplicate exam names, missing or
    negative exam days, exams with no topics, duplicate or colliding
    topic names, difficulty outside 1 to 5, a topic shared by two
    exams with conflicting difficulties (one topic holds one memory
    state, so it holds one difficulty; keeping whichever exam came
    first would silently drop the other declaration), nonfinite or
    non-positive weights, and zero or negative session lengths or
    daily caps. Every rejection names the bad value and what to fix.

    Each exam may carry a `priority` (default 1.0, finite and greater
    than zero): how much that exam matters once topic weights are
    normalized inside each exam. The top level may carry
    `objective_policy` (one of the planner's objective modes,
    default "legacy") and `fairness_floor` (a readiness floor in
    [0, 1], default none). All three are optional: a config without
    them plans exactly as before, with the legacy weighted sum.
    The top level may also carry `activity_templates` (variable
    task durations with setup costs and dose bounds) and an
    `availability` calendar (per-day caps and rest days) for the
    opt-in heterogeneous planner; both are optional and a config
    without them keeps the legacy fixed-chunk planning. The top
    level may also carry a `knowledge` block: an optional
    prerequisite DAG over skills and an item-to-skill incidence
    map, validated for acyclicity and stable IDs, with skill and
    item topic bindings checked against the declared topics. It
    is observability structure only and changes no plan.
    """
    from .planner import OBJECTIVE_MODES

    if not isinstance(config, dict):
        raise ValueError(
            f"config must be a mapping of settings, got "
            f"{type(config).__name__}; check the exams file structure"
        )
    session_minutes = _as_positive_int(
        config.get("session_minutes", 25), "session_minutes")
    daily_cap = _as_positive_int(
        config.get("daily_budget_minutes", 120), "daily_budget_minutes")
    rest_days = config.get("rest_days", [])
    if not isinstance(rest_days, (list, tuple, set)):
        raise ValueError(
            f"rest_days must be a list of day offsets, got {rest_days!r}; "
            "write it as e.g. rest_days: [6, 13]"
        )
    rest = []
    for d in rest_days:
        dv = _as_int(d, "rest day")
        if dv < 0:
            raise ValueError(
                f"rest day must be 0 or later, got {dv}; "
                "rest days count forward from today (day 0)"
            )
        rest.append(dv)
    objective_policy = config.get("objective_policy", "legacy")
    if (not isinstance(objective_policy, str)
            or objective_policy not in OBJECTIVE_MODES):
        raise ValueError(
            f"objective_policy must be one of {list(OBJECTIVE_MODES)}, "
            f"got {objective_policy!r}"
        )
    fairness_floor = config.get("fairness_floor")
    if fairness_floor is not None:
        floor = _as_finite_number(fairness_floor, "fairness_floor")
        if not 0.0 <= floor <= 1.0:
            raise ValueError(
                f"fairness floor must be between 0 and 1, got {floor}"
            )
        fairness_floor = floor
    activity_templates = _validate_activity_templates(
        config.get("activity_templates"))
    availability = _validate_availability(config.get("availability"))
    exams = config.get("exams")
    if not isinstance(exams, list) or not exams:
        raise ValueError(
            "config needs at least one exam: add an entry to the "
            "'exams' list with a name, a day and at least one topic"
        )
    seen_exams: set[str] = set()
    seen_ids: dict[str, str] = {}
    # First declared difficulty per topic ID, with its exam, so a
    # later exam declaring a different difficulty for the same
    # shared topic is refused instead of silently dropped.
    seen_difficulties: dict[str, tuple[int, str]] = {}
    norm_exams = []
    for ex in exams:
        if not isinstance(ex, dict):
            raise ValueError(
                f"each exam must be a mapping with a name, a day and a "
                f"topics list, got {ex!r}"
            )
        name = ex.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(
                "every exam needs a non-empty 'name'; add one to the "
                "exam entry"
            )
        if name in seen_exams:
            raise ValueError(
                f"duplicate exam {name!r}: exam names must be unique; "
                "rename one of the exams"
            )
        seen_exams.add(name)
        day = _as_int(ex.get("day"), f"day for exam {name!r}")
        if day < 0:
            raise ValueError(
                f"day for exam {name!r} must be 0 or later, got {day}; "
                "exam days count forward from today (day 0)"
            )
        priority = _as_finite_number(
            ex.get("priority", 1.0), f"priority for exam {name!r}")
        if priority <= 0:
            raise ValueError(
                f"priority for exam {name!r} must be greater than 0, "
                f"got {priority}; give the exam a positive priority"
            )
        topics = ex.get("topics")
        if not isinstance(topics, list) or not topics:
            raise ValueError(
                f"exam {name!r} needs at least one topic: add a topic "
                "with a name, a difficulty and a weight"
            )
        seen_in_exam: set[str] = set()
        for t in topics:
            if not isinstance(t, dict):
                raise ValueError(
                    f"each topic in exam {name!r} must be a mapping with "
                    f"a name, got {t!r}"
                )
            tname = t.get("name")
            if not isinstance(tname, str) or not tname.strip():
                raise ValueError(
                    f"every topic in exam {name!r} needs a non-empty "
                    "'name'; add one to the topic entry"
                )
            tid = topic_id(tname)
            if tid in seen_in_exam:
                raise ValueError(
                    f"duplicate topic {tname!r} in exam {name!r}: "
                    "list it once or rename one entry"
                )
            seen_in_exam.add(tid)
            if tid in seen_ids and seen_ids[tid] != tname:
                raise ValueError(
                    f"topic names {seen_ids[tid]!r} and {tname!r} both "
                    f"map to the same ID {tid!r}; rename one so their "
                    "IDs differ"
                )
            seen_ids[tid] = tname
            diff = _as_int(
                t.get("difficulty", 3),
                f"difficulty for topic {tname!r} in exam {name!r}")
            if not 1 <= diff <= 5:
                raise ValueError(
                    f"difficulty for topic {tname!r} in exam {name!r} "
                    f"must be between 1 and 5, got {diff}; use 1 "
                    "(easy) to 5 (hard)"
                )
            prior = seen_difficulties.get(tid)
            if prior is not None and prior[0] != diff:
                raise ValueError(
                    f"topic {tname!r} has conflicting difficulty "
                    f"declarations: difficulty {prior[0]} in exam "
                    f"{prior[1]!r} and difficulty {diff} in exam "
                    f"{name!r}; a shared topic holds one memory "
                    "state with one difficulty, so make the "
                    "difficulty the same in both exams, or rename "
                    "one entry if they are different topics"
                )
            seen_difficulties.setdefault(tid, (diff, name))
            w = _as_finite_number(
                t.get("weight", 1.0),
                f"weight for topic {tname!r} in exam {name!r}")
            if w <= 0:
                raise ValueError(
                    f"weight for topic {tname!r} in exam {name!r} must "
                    f"be greater than 0, got {w}; give the topic a "
                    "positive weight"
                )
        norm_exams.append({"name": name, "day": day,
                           "priority": priority, "topics": topics})
    normalized = {
        "daily_budget_minutes": daily_cap,
        "session_minutes": session_minutes,
        "rest_days": sorted(set(rest)),
        "objective_policy": objective_policy,
        "fairness_floor": fairness_floor,
        "exams": norm_exams,
    }
    # The heterogeneous blocks appear only when declared, so a
    # config without them keeps exactly its previous shape.
    if config.get("activity_templates") is not None:
        normalized["activity_templates"] = activity_templates
    if availability is not None:
        normalized["availability"] = availability
    knowledge = _validate_knowledge(
        config.get("knowledge"), known_topic_ids=set(seen_ids))
    if knowledge is not None:
        normalized["knowledge"] = knowledge
    return normalized


def topic_id(name: str) -> str:
    """Stable ID for a knowledge topic, derived from its display name.

    The same name always maps to the same ID, so a topic shared by two
    exams is one knowledge state with two exam bindings. Names that
    slug to nothing are rejected.
    """
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    if not slug:
        raise ValueError(f"topic name {name!r} has no usable ID")
    return slug


def load_config(path: str) -> dict:
    """Parse an exams YAML file into a normalized config dict.

    Malformed input is rejected with an explicit error naming the
    exam or topic and what to fix, instead of a bare KeyError or a
    silently truncated number.
    """
    with open(path) as f:
        cfg = yaml.safe_load(f)
    if not isinstance(cfg, dict):
        raise ValueError(
            f"exams file at {path} must contain settings and an 'exams' "
            "list" + ("; the file is empty" if cfg is None
                      else f", got {type(cfg).__name__}")
        )
    raw_exams = cfg.get("exams", [])
    if not isinstance(raw_exams, list):
        raise ValueError(
            f"'exams' in {path} must be a list of exams, got "
            f"{raw_exams!r}"
        )
    exams = []
    for ex in raw_exams:
        if not isinstance(ex, dict):
            raise ValueError(
                f"each exam in {path} must be a mapping with a name, a "
                f"day and a topics list, got {ex!r}"
            )
        name = ex.get("name")
        if name is None:
            raise ValueError(
                f"an exam in {path} is missing its 'name'; add a name "
                "to the exam entry"
            )
        if "day" not in ex:
            raise ValueError(
                f"exam {name!r} in {path} is missing its 'day'; add the "
                "exam day as a whole number of days from today"
            )
        raw_topics = ex.get("topics", [])
        if not isinstance(raw_topics, list):
            raise ValueError(
                f"'topics' for exam {name!r} in {path} must be a list, "
                f"got {raw_topics!r}"
            )
        topics = []
        for t in raw_topics:
            if not isinstance(t, dict) or "name" not in t:
                raise ValueError(
                    f"a topic in exam {name!r} in {path} is missing its "
                    "'name'; add a name to the topic entry"
                )
            topics.append(
                {
                    "name": str(t["name"]),
                    "difficulty": t.get("difficulty", 3),
                    "weight": t.get("weight", 1.0),
                }
            )
        exams.append(
            {"name": str(name), "day": ex["day"],
             "priority": ex.get("priority", 1.0), "topics": topics}
        )
    return validate_config({
        "daily_budget_minutes": cfg.get("daily_budget_minutes", 120),
        "session_minutes": cfg.get("session_minutes", 25),
        "rest_days": cfg.get("rest_days", []),
        "objective_policy": cfg.get("objective_policy", "legacy"),
        "fairness_floor": cfg.get("fairness_floor"),
        "activity_templates": cfg.get("activity_templates"),
        "availability": cfg.get("availability"),
        "knowledge": cfg.get("knowledge"),
        "exams": exams,
    })


def policy_from_config(config: dict):
    """The objective policy a config declares (legacy by default).

    Priorities come from the per-exam `priority` entries (1.0 when
    absent); the mode and fairness floor come from the top-level
    `objective_policy` and `fairness_floor` settings. A config
    without any of them is the legacy weighted sum.
    """
    from .planner import ObjectivePolicy

    priorities = tuple(
        (ex["name"], ex.get("priority", 1.0))
        for ex in config.get("exams", []))
    return ObjectivePolicy(
        mode=config.get("objective_policy", "legacy"),
        priorities=priorities,
        fairness_floor=config.get("fairness_floor"))


def policy_from_state(state: dict):
    """The objective policy a state carries (legacy by default).

    The mode and floor live on the state's `objective_policy`
    record when one was stored (by `plan` with an objective
    choice), else on the state's config; priorities always come
    from the config's per-exam entries. A state written before
    policies existed has neither and plans as legacy.
    """
    from .planner import ObjectivePolicy

    config = state.get("config", {})
    stored = state.get("objective_policy") or {}
    if not isinstance(stored, dict):
        raise ValueError(
            f"objective_policy in state must be an object, got "
            f"{type(stored).__name__}"
        )
    priorities = tuple(
        (ex["name"], ex.get("priority", 1.0))
        for ex in config.get("exams", []))
    return ObjectivePolicy(
        mode=stored.get("mode", config.get("objective_policy", "legacy")),
        priorities=priorities,
        fairness_floor=stored.get("fairness_floor",
                                  config.get("fairness_floor")))


def day0_today(state: dict) -> int:
    """Day offset of today relative to the plan's day zero."""
    try:
        d0 = datetime.strptime(state["day0"], "%Y-%m-%d").date()
    except (ValueError, TypeError, KeyError) as e:
        raise ValueError(
            f"state 'day0' must be a date like YYYY-MM-DD, got "
            f"{state.get('day0')!r}; fix the state file or rebuild it "
            "with `plan`"
        ) from e
    return (date.today() - d0).days


def new_state(config: dict) -> dict:
    """Fresh state from a config. Day zero is today.

    Knowledge topics get stable IDs (one memory state per topic),
    separately from exam-topic bindings (topic ID + weight per exam;
    the deadline comes from the exam). Two exams can share one topic
    without overwriting each other's objectives. A duplicate name
    within a single exam is rejected.
    """
    config = validate_config(config)
    topics: dict[str, dict] = {}
    exams = []
    for ex in config["exams"]:
        bindings = []
        seen: set[str] = set()
        for t in ex["topics"]:
            tid = topic_id(t["name"])
            if tid in seen:
                raise ValueError(
                    f"duplicate topic {t['name']!r} in exam {ex['name']!r}: "
                    "list it once or rename one entry"
                )
            seen.add(tid)
            if tid not in topics:
                topics[tid] = {
                    "name": t["name"],
                    "difficulty": t["difficulty"],
                    "S": None,  # filled from difficulty on first use
                    "S_source": "default",  # or "fitted" once logs personalize it
                    "last_review": None,
                }
            bindings.append({"id": tid, "weight": t["weight"]})
        exams.append({"name": ex["name"], "day": ex["day"],
                      "priority": ex.get("priority", 1.0),
                      "topics": bindings})
    new_config = dict(config)
    new_config["exams"] = exams
    from .planner import OBJECTIVE_POLICY_VERSION

    return {
        "schema_version": SCHEMA_VERSION,
        "day0": date.today().isoformat(),
        "config": new_config,
        # The objective policy is versioned on its own record, so an
        # older state without it keeps planning as legacy, and a
        # stored policy from an unknown version fails loudly.
        "objective_policy": {
            "mode": config.get("objective_policy", "legacy"),
            "version": OBJECTIVE_POLICY_VERSION,
            "fairness_floor": config.get("fairness_floor"),
        },
        "topics": topics,
        "history": [],
        "plan": {},
    }


def migrate_state(state: dict) -> dict:
    """Return `state` in the current schema version, migrating in memory.

    Legacy version 0 (no "schema_version" key) predates stable topic
    IDs: topics were keyed by display name with the exam, deadline and
    weight stored on the topic, and a topic shared by two exams kept
    only the last exam's association. Migration rebuilds the bindings
    from the config's exam topic lists (the same source new_state
    uses), so a shared topic becomes one memory state with one binding
    per exam and no binding is lost. Migrating a current state changes
    nothing, and migrating twice is the same as migrating once. The
    input dict is never mutated and nothing is written to disk here:
    a state that cannot be migrated raises ValueError, and any file it
    came from is left exactly as it was.
    """
    if not isinstance(state, dict):
        raise ValueError(
            f"state must be a JSON object, got {type(state).__name__}"
        )
    version = state.get("schema_version", 0)
    if version == SCHEMA_VERSION:
        return state
    if version != 0:
        raise ValueError(
            f"unsupported state schema_version {version!r}; this build "
            f"understands 0 (legacy) through {SCHEMA_VERSION}"
        )
    try:
        return _migrate_v0(state)
    except (KeyError, TypeError, AttributeError) as e:
        raise ValueError(
            f"legacy state is malformed and cannot be migrated: {e}; "
            "fix the state file or rebuild it with `plan`"
        ) from e


def validate_state(state: dict) -> dict:
    """Check a persisted state dict (current schema) and return it.

    Rejects a malformed day0, an empty or duplicate exam set, exam
    days that are missing or negative, bindings that name a topic the
    state does not hold, topics bound to no exam, nonfinite or
    non-positive stability, difficulty outside 1 to 5, and history
    entries with a bad day, a recall outside 0 to 1, or a review day
    earlier than the same topic's previous review. History entries
    that name a topic by display name (migrated legacy states) are
    tolerated: only their shape and ranges are checked, matching the
    as-of rule that treats them as unusable for replay rather than
    as an error. Every rejection names the bad value and what to fix.
    """
    if not isinstance(state, dict):
        raise ValueError(
            f"state must be a JSON object, got {type(state).__name__}; "
            "fix the state file or rebuild it with `plan`"
        )
    try:
        datetime.strptime(state["day0"], "%Y-%m-%d")
    except (ValueError, TypeError, KeyError) as e:
        raise ValueError(
            f"state 'day0' must be a date like YYYY-MM-DD, got "
            f"{state.get('day0')!r}; fix the state file or rebuild it "
            "with `plan`"
        ) from e
    config = state.get("config")
    if not isinstance(config, dict):
        raise ValueError(
            "state is missing its 'config' object; fix the state file "
            "or rebuild it with `plan`"
        )
    _as_positive_int(
        config.get("session_minutes", 25), "session_minutes in state")
    _as_positive_int(
        config.get("daily_budget_minutes", 120),
        "daily_budget_minutes in state")
    rest_days = config.get("rest_days", [])
    if not isinstance(rest_days, (list, tuple, set)):
        raise ValueError(
            f"rest_days in state must be a list of day offsets, got "
            f"{rest_days!r}"
        )
    for d in rest_days:
        dv = _as_int(d, "rest day in state")
        if dv < 0:
            raise ValueError(
                f"rest day in state must be 0 or later, got {dv}"
            )
    # Stored activity templates and availability are optional; when
    # present they must still validate, so a corrupted entry fails
    # loudly instead of reaching the heterogeneous planner.
    _validate_activity_templates(config.get("activity_templates"))
    _validate_availability(config.get("availability"))
    topics = state.get("topics")
    if not isinstance(topics, dict):
        raise ValueError(
            "state is missing its 'topics' object; fix the state file "
            "or rebuild it with `plan`"
        )
    # A stored knowledge block is optional; when present it must
    # still validate against the topics the state holds, so a
    # corrupted prerequisite graph fails loudly on load.
    knowledge = _validate_knowledge(config.get("knowledge"),
                                    known_topic_ids=set(topics))
    knowledge_item_ids = ({i["id"] for i in knowledge["items"]}
                          if knowledge else set())
    exams = config.get("exams")
    if not isinstance(exams, list) or not exams:
        raise ValueError(
            "state config needs at least one exam; fix the state file "
            "or rebuild it with `plan`"
        )
    # The stored objective policy is optional: a state written
    # before policies existed has none and plans as legacy. When
    # present it must name a known mode, a known version, and a
    # fairness floor in [0, 1].
    stored_policy = state.get("objective_policy")
    if stored_policy is not None:
        from .planner import OBJECTIVE_MODES, OBJECTIVE_POLICY_VERSION

        if not isinstance(stored_policy, dict):
            raise ValueError(
                f"objective_policy in state must be an object, got "
                f"{type(stored_policy).__name__}"
            )
        mode = stored_policy.get("mode", "legacy")
        if mode not in OBJECTIVE_MODES:
            raise ValueError(
                f"objective_policy in state has unknown mode {mode!r}; "
                f"choose one of {list(OBJECTIVE_MODES)}"
            )
        version = stored_policy.get("version", OBJECTIVE_POLICY_VERSION)
        if version != OBJECTIVE_POLICY_VERSION:
            raise ValueError(
                f"objective_policy in state has unsupported version "
                f"{version!r}; this build understands version "
                f"{OBJECTIVE_POLICY_VERSION}"
            )
        floor = stored_policy.get("fairness_floor")
        if floor is not None:
            floor_num = _as_finite_number(
                floor, "fairness floor in state objective_policy")
            if not 0.0 <= floor_num <= 1.0:
                raise ValueError(
                    f"fairness floor in state objective_policy must be "
                    f"between 0 and 1, got {floor_num}"
                )
    seen_exams: set[str] = set()
    bound_ids: set[str] = set()
    for ex in exams:
        if not isinstance(ex, dict):
            raise ValueError(
                f"each exam in state config must be an object, got {ex!r}"
            )
        name = ex.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(
                "every exam in state config needs a non-empty 'name'"
            )
        if name in seen_exams:
            raise ValueError(
                f"duplicate exam {name!r} in state config: exam names "
                "must be unique; fix the state file or rebuild it with "
                "`plan`"
            )
        seen_exams.add(name)
        day = _as_int(ex.get("day"), f"day for exam {name!r} in state")
        if day < 0:
            raise ValueError(
                f"day for exam {name!r} in state must be 0 or later, "
                f"got {day}"
            )
        priority = _as_finite_number(
            ex.get("priority", 1.0),
            f"priority for exam {name!r} in state")
        if priority <= 0:
            raise ValueError(
                f"priority for exam {name!r} in state must be greater "
                f"than 0, got {priority}"
            )
        bindings = ex.get("topics")
        if not isinstance(bindings, list) or not bindings:
            raise ValueError(
                f"exam {name!r} in state needs at least one topic binding"
            )
        seen_in_exam: set[str] = set()
        for b in bindings:
            if not isinstance(b, dict):
                raise ValueError(
                    f"each binding in exam {name!r} must be an object, "
                    f"got {b!r}"
                )
            bid = b.get("id")
            if not isinstance(bid, str) or not bid:
                raise ValueError(
                    f"exam {name!r} in state has a binding without a "
                    "topic ID; fix the state file or rebuild it with "
                    "`plan`"
                )
            if bid in seen_in_exam:
                raise ValueError(
                    f"duplicate topic {bid!r} in exam {name!r} in state: "
                    "list it once"
                )
            seen_in_exam.add(bid)
            if bid not in topics:
                raise ValueError(
                    f"exam {name!r} in state binds unknown topic "
                    f"{bid!r}; add the topic to the state or remove "
                    "the binding"
                )
            w = _as_finite_number(
                b.get("weight", 1.0),
                f"weight for topic {bid!r} in exam {name!r} in state")
            if w <= 0:
                raise ValueError(
                    f"weight for topic {bid!r} in exam {name!r} in state "
                    f"must be greater than 0, got {w}"
                )
            bound_ids.add(bid)
    for tid, t in topics.items():
        if not isinstance(t, dict):
            raise ValueError(
                f"topic {tid!r} in state must be an object, got {t!r}"
            )
        if tid not in bound_ids:
            raise ValueError(
                f"topic {tid!r} in state is not bound to any exam; bind "
                "it to an exam or remove it from the state"
            )
        diff = _as_int(
            t.get("difficulty", 3), f"difficulty for topic {tid!r} in state")
        if not 1 <= diff <= 5:
            raise ValueError(
                f"difficulty for topic {tid!r} in state must be between "
                f"1 and 5, got {diff}"
            )
        s_val = t.get("S")
        if s_val is not None:
            s_num = _as_finite_number(
                s_val, f"stability for topic {tid!r} in state")
            if s_num <= 0:
                raise ValueError(
                    f"stability for topic {tid!r} in state must be "
                    f"greater than 0, got {s_num}"
                )
        lr = t.get("last_review")
        if lr is not None:
            lr_num = _as_int(
                lr, f"last_review for topic {tid!r} in state")
            if lr_num < 0:
                raise ValueError(
                    f"last_review for topic {tid!r} in state must be 0 "
                    f"or later, got {lr_num}"
                )
    history = state.get("history", [])
    if not isinstance(history, list):
        raise ValueError(
            f"history in state must be a list, got {type(history).__name__}"
        )
    seen_event_ids: set[str] = set()
    for i, h in enumerate(history):
        if not isinstance(h, dict):
            raise ValueError(
                f"history entry {i} in state must be an object, got {h!r}"
            )
        day = _as_int(h.get("day"), f"day for history entry {i} in state")
        if day < 0:
            raise ValueError(
                f"history entry {i} in state has day {day}; review days "
                "must be 0 or later"
            )
        minutes = _as_int(
            h.get("minutes", 0), f"minutes for history entry {i} in state")
        if minutes < 0:
            raise ValueError(
                f"history entry {i} in state has minutes {minutes}; "
                "logged minutes must be 0 or later"
            )
        recall = h.get("recall")
        if recall is not None:
            r_num = _as_finite_number(
                recall, f"recall for history entry {i} in state")
            if not 0.0 <= r_num <= 1.0:
                raise ValueError(
                    f"recall for history entry {i} in state must be "
                    f"between 0 and 1, got {r_num}; log the fraction "
                    "actually remembered"
                )
        interval = h.get("interval")
        if interval is not None:
            iv = _as_int(
                interval, f"interval for history entry {i} in state")
            if iv < 0:
                raise ValueError(
                    f"history entry {i} in state has interval {iv}; "
                    "intervals must be 0 or later"
                )
        # The ledger is append-only in recording order, so a
        # backfilled event (recorded late, dated earlier) sits after
        # later-dated entries. That is valid: replay sorts events
        # into event order, and no entry is ever rewritten or
        # dropped to make the stored order chronological.
        # Typed activity fields (A07): optional on old entries, and
        # validated when present. A logged activity names its kind,
        # its item novelty, and whether assistance or feedback was
        # involved; bad values fail loudly instead of being stored.
        from .activities import ACTIVITY_KINDS, ITEM_NOVELTY

        kind = h.get("activity")
        if kind is not None and kind not in ACTIVITY_KINDS:
            raise ValueError(
                f"history entry {i} in state has activity {kind!r}; "
                f"choose one of {list(ACTIVITY_KINDS)}"
            )
        item = h.get("item")
        if item is not None and item not in ITEM_NOVELTY:
            raise ValueError(
                f"history entry {i} in state has item {item!r}; "
                f"mark a new problem 'novel' and a repeat 'repeated'"
            )
        # A logged session may name the declared knowledge item it
        # practiced (A11 part 1); that is the linked evidence the
        # prerequisite gate reports. Optional on old entries, and
        # when a knowledge block is declared the item must be one
        # it declares.
        knowledge_item = h.get("knowledge_item")
        if knowledge_item is not None:
            if not isinstance(knowledge_item, str) \
                    or not knowledge_item:
                raise ValueError(
                    f"history entry {i} in state has knowledge_item "
                    f"{knowledge_item!r}; use a declared item ID"
                )
            if knowledge and knowledge_item not in knowledge_item_ids:
                raise ValueError(
                    f"history entry {i} in state names knowledge "
                    f"item {knowledge_item!r}, which the knowledge "
                    "block does not declare"
                )
        for flag in ("assistance", "feedback", "activity_explicit"):
            flag_v = h.get(flag)
            if flag_v is not None and not isinstance(flag_v, bool):
                raise ValueError(
                    f"history entry {i} in state has {flag} "
                    f"{flag_v!r}; use true or false"
                )
        # Observation identity (A03): optional on old entries, and
        # validated when present. An event ID names one observation
        # and is never reused; the session date and the recording
        # time stamp when it happened and when it was logged.
        event_id = h.get("event_id")
        if event_id is not None:
            if not isinstance(event_id, str) or not event_id:
                raise ValueError(
                    f"history entry {i} in state has event_id "
                    f"{event_id!r}; use a non-empty string"
                )
            if event_id in seen_event_ids:
                raise ValueError(
                    f"history entries share event_id {event_id!r}; "
                    "every logged observation needs its own ID"
                )
            seen_event_ids.add(event_id)
        event_at = h.get("event_at")
        if event_at is not None:
            try:
                datetime.strptime(event_at, "%Y-%m-%d")
            except (ValueError, TypeError):
                raise ValueError(
                    f"history entry {i} in state has event_at "
                    f"{event_at!r}; use a date like YYYY-MM-DD"
                )
        recorded_at = h.get("recorded_at")
        if recorded_at is not None:
            if not isinstance(recorded_at, str):
                raise ValueError(
                    f"history entry {i} in state has recorded_at "
                    f"{recorded_at!r}; use an ISO timestamp string"
                )
            try:
                datetime.fromisoformat(recorded_at)
            except ValueError:
                raise ValueError(
                    f"history entry {i} in state has recorded_at "
                    f"{recorded_at!r}; use an ISO timestamp"
                )
        entry_session = h.get("session_id")
        if entry_session is not None and (
                not isinstance(entry_session, str) or not entry_session):
            raise ValueError(
                f"history entry {i} in state has session_id "
                f"{entry_session!r}; use a non-empty string"
            )
        planned = h.get("planned_minutes")
        if planned is not None:
            planned_num = _as_int(
                planned,
                f"planned_minutes for history entry {i} in state")
            if planned_num < 0:
                raise ValueError(
                    f"history entry {i} in state has planned_minutes "
                    f"{planned_num}; planned minutes must be 0 or later"
                )
    plan = state.get("plan", {})
    if not isinstance(plan, dict):
        raise ValueError(
            f"plan in state must be an object, got {type(plan).__name__}"
        )
    for pday, sessions in plan.items():
        if not isinstance(sessions, list):
            raise ValueError(
                f"plan for day {pday!r} in state must be a list of "
                "sessions"
            )
        for j, s in enumerate(sessions):
            if not isinstance(s, dict):
                raise ValueError(
                    f"plan session {j} on day {pday!r} in state must "
                    f"be an object, got {s!r}"
                )
            sid = s.get("session_id")
            if sid is not None and (
                    not isinstance(sid, str) or not sid):
                raise ValueError(
                    f"plan session {j} on day {pday!r} in state has "
                    f"session_id {sid!r}; use a non-empty string"
                )
            status = s.get("status")
            if status is not None and status not in PLAN_SESSION_STATUSES:
                raise ValueError(
                    f"plan session {j} on day {pday!r} in state has "
                    f"status {status!r}; choose one of "
                    f"{list(PLAN_SESSION_STATUSES)}"
                )
            reason = s.get("reason")
            if reason is not None and (
                    not isinstance(reason, str) or not reason):
                raise ValueError(
                    f"plan session {j} on day {pday!r} in state has "
                    f"reason {reason!r}; use a non-empty string"
                )
            actual = s.get("actual_minutes")
            if actual is not None:
                actual_num = _as_int(
                    actual,
                    f"actual_minutes for plan session {j} on day "
                    f"{pday!r} in state")
                if actual_num < 0:
                    raise ValueError(
                        f"plan session {j} on day {pday!r} in state "
                        f"has actual_minutes {actual_num}; logged "
                        "minutes must be 0 or later"
                    )
    return state


def _migrate_v0(state: dict) -> dict:
    """Migrate a legacy (version 0) state dict to the current format."""
    config = state.get("config")
    legacy_topics = state.get("topics")
    if not isinstance(config, dict) or not isinstance(legacy_topics, dict):
        raise ValueError(
            "legacy state is missing its 'config' or 'topics' object; "
            "cannot migrate"
        )
    if "day0" not in state:
        raise ValueError("legacy state is missing 'day0'; cannot migrate")

    def memory_for(name: str, difficulty) -> dict:
        mem = legacy_topics.get(name)
        if mem is None:
            return {
                "name": name,
                "difficulty": difficulty,
                "S": None,
                "S_source": "default",
                "last_review": None,
            }
        if not isinstance(mem, dict):
            raise ValueError(
                f"legacy topic {name!r} is not an object; cannot migrate"
            )
        return {
            "name": name,
            "difficulty": mem.get("difficulty", difficulty),
            "S": mem.get("S"),
            "S_source": mem.get("S_source", "default"),
            "last_review": mem.get("last_review"),
        }

    topics: dict[str, dict] = {}
    exams = []
    for ex in config.get("exams", []):
        bindings = []
        seen: set[str] = set()
        for t in ex["topics"]:
            tid = topic_id(t["name"])
            if tid in seen:
                raise ValueError(
                    f"duplicate topic {t['name']!r} in exam {ex['name']!r}: "
                    "list it once or rename one entry"
                )
            seen.add(tid)
            if tid not in topics:
                topics[tid] = memory_for(t["name"], t.get("difficulty", 3))
            bindings.append({"id": tid, "weight": t.get("weight", 1.0)})
        exams.append({"name": ex["name"], "day": ex["day"],
                      "priority": ex.get("priority", 1.0),
                      "topics": bindings})
    # A legacy topic no exam references still carries memory state;
    # keep it rather than dropping logged progress.
    for name, mem in legacy_topics.items():
        tid = topic_id(name)
        if tid not in topics:
            fallback = mem.get("difficulty") if isinstance(mem, dict) else None
            topics[tid] = memory_for(name, fallback)
    new_config = dict(config)
    new_config["exams"] = exams
    # The policy fields are optional on older states: migration fills
    # the legacy defaults, so a migrated state matches what new_state
    # builds from the same config today.
    new_config.setdefault("objective_policy", "legacy")
    new_config.setdefault("fairness_floor", None)
    return {
        "schema_version": SCHEMA_VERSION,
        "day0": state["day0"],
        "config": new_config,
        "topics": topics,
        "history": state.get("history", []),
        "plan": state.get("plan", {}),
    }


def save_state(state: dict, path: str = DEFAULT_STATE) -> None:
    """Write `state` to `path`, preserving a backup of the previous file.

    The previous state file, when one exists, is copied to
    ``<path>.bak`` before the new state is written, so a save never
    destroys the last good state: the backup always holds the
    immediately previous saved state and nothing older. A first save
    creates no backup. The backup is a byte copy of the previous
    file, so it round-trips through load_state exactly as the file
    it came from did.

    The write itself is atomic: the new state goes to a temporary
    file in the same directory and is then moved over the target, so
    an interrupted write leaves the previous valid file in place
    instead of a half-written one. The temporary file takes the
    target's permissions when one exists.
    """
    state["schema_version"] = SCHEMA_VERSION
    if os.path.exists(path):
        shutil.copyfile(path, path + ".bak")
    directory = os.path.dirname(os.path.abspath(path))
    try:
        mode = os.stat(path).st_mode
    except OSError:
        mode = 0o644
    fd, tmp = tempfile.mkstemp(dir=directory,
                               prefix=".studyforge-state-", suffix=".tmp")
    try:
        os.chmod(tmp, mode)
        with os.fdopen(fd, "w") as f:
            json.dump(state, f, indent=1)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def load_state(path: str = DEFAULT_STATE) -> dict:
    if not os.path.exists(path):
        raise SystemExit(f"no state file at {path}; run `plan` first")
    with open(path) as f:
        try:
            state = json.load(f)
        except json.JSONDecodeError as e:
            raise ValueError(
                f"state file at {path} is not valid JSON: {e}"
            ) from e
    return validate_state(migrate_state(state))


def _asof_topic_state(state: dict, tid: str, day: int):
    """One topic's memory state as of `day`, or None if unavailable.

    Mirrors the planner's as-of rule: only events strictly before
    `day` may inform the estimate. If every logged review precedes
    `day`, the stored state already is the as-of state. Otherwise the
    state is rebuilt by replaying the topic's ID-keyed history entries
    before `day` in canonical event order under the same rules `log`
    applied at the time: an acquisition establishes, a successful
    retrieval grows stability, and feedback alone, a reread, an
    unknown outcome, and a failed retrieval change nothing. An entry
    with no recorded activity at all predates activity kinds and
    replays as the plain review it was. The stability refit over the
    pre-day intervals applies as it did to the stored state then.

    Returns None when the recorded history does not cover the stored
    state: a migrated legacy state, whose history entries name topics
    by display name, has no ID-keyed events backing its (S,
    last_review), so the as-of state cannot be reconstructed and the
    caller must mark the estimate unavailable rather than evaluating
    it from today's state.
    """
    from .activities import Activity, apply_activity
    from .memory import TopicState, fit_stability

    t = state["topics"][tid]
    lr = t["last_review"]
    if lr is None or lr < day:
        return TopicState(
            name=t["name"],
            difficulty=t["difficulty"],
            S=t["S"],
            last_review=lr,
        )
    event_days = [
        int(h["day"]) for h in state.get("history", [])
        if isinstance(h, dict) and h.get("topic") == tid
        and isinstance(h.get("day"), int)
        and not isinstance(h.get("day"), bool)
    ]
    if not event_days or max(event_days) < lr:
        return None
    ts = TopicState(name=t["name"], difficulty=t["difficulty"])
    pairs: list[tuple[int | None, float | None]] = []
    effective_day: int | None = None
    entries = (_replayable_entries(state, tid, as_of=day - 1)
               if day > 0 else [])
    for h in entries:
        d = int(h["day"])
        interval = (None if effective_day is None
                    else d - effective_day)
        pairs.append((interval, h.get("recall")))
        if "activity" not in h and "activity_explicit" not in h:
            ts.review(d, R=h.get("recall"))
            if h.get("recall") is None or h.get("recall") > 0:
                effective_day = d
            continue
        kind = h.get("activity")
        if h.get("activity_explicit") is False or kind is None:
            kind = ("retrieval" if h.get("recall") is not None
                    or ts.last_review is not None else "learn")
        try:
            activity = Activity(
                kind=kind, day=d, minutes=int(h["minutes"]),
                correctness=h.get("recall"), item=h.get("item"),
                assistance=bool(h.get("assistance", False)),
                feedback=bool(h.get("feedback", False)))
            result = apply_activity(ts, activity)
        except ValueError:
            continue
        if result.outcome in ("established", "success"):
            effective_day = d
    S_fit = fit_stability(pairs)
    if S_fit is not None:
        ts.S = S_fit
    return ts


def readiness(state: dict, today: int) -> dict[str, dict]:
    """Per-exam readiness: weight normalized recall across its topics.

    For each exam, readiness = sum(weight * predicted recall at exam day)
    / sum(weights), using no further study. A topic bound to several
    exams contributes to each with that binding's weight and deadline,
    over the one shared memory state.

    The estimate is as-of the exam day. For an exam still in the
    future, the current memory state is the as-of state. For an exam
    on or before `today`, the estimate is historical: each topic's
    state is rebuilt as of the exam day (see _asof_topic_state), so
    reviews logged after the exam never leak into it. When a bound
    topic's as-of state cannot be reconstructed, the exam's readiness
    is None (unavailable) instead of a number evaluated from today's
    state. Returns {exam_name: {"readiness": 0..1 or None,
    "days_left": int, "topics": n}}.
    """
    from .memory import TopicState

    out: dict[str, dict] = {}
    for ex in state["config"]["exams"]:
        num, den = 0.0, 0.0
        unavailable = False
        for b in ex["topics"]:
            if ex["day"] > today:
                t = state["topics"][b["id"]]
                ts = TopicState(
                    name=t["name"],
                    difficulty=t["difficulty"],
                    S=t["S"],
                    last_review=t["last_review"],
                )
            else:
                ts = _asof_topic_state(state, b["id"], ex["day"])
                if ts is None:
                    unavailable = True
                    break
            num += b["weight"] * ts.recall_on(ex["day"])
            den += b["weight"]
        out[ex["name"]] = {
            "readiness": None if unavailable else (num / den if den else 0.0),
            "days_left": ex["day"] - today,
            "topics": len(ex["topics"]),
        }
    return out


# Canonical replay order for same-day events. The ledger stores the
# day an event happened, not a time of day, so same-day events have
# no recorded order to preserve: acquisition replays before the
# retrieval family, and feedback last. Together with the content
# tie-breakers in _event_sort_key this makes replay a function of
# the event set alone, so a backfilled event replays exactly as if
# it had been logged on time, whatever order the ledger stored.
_ACTIVITY_RANK = {
    "learn": 0,
    "worked-example": 0,
    "retrieval": 1,
    "explain": 1,
    "practice-problem": 1,
    "feedback": 2,
}


def _event_sort_key(entry: dict) -> tuple:
    """Canonical event-order key for one history entry.

    Day first, then the activity family, then the event content.
    The event ID is only the final tie-breaker between events whose
    content is identical, where the order cannot change the result.
    Recording time and stored position never participate, so the
    same events replay identically however they were logged.
    """
    kind = entry.get("activity")
    if entry.get("activity_explicit") is False or kind is None:
        # A derived kind follows the outcome: an observed recall is
        # a retrieval; no outcome on a fresh topic is acquisition.
        rank = 1 if entry.get("recall") is not None else 0
    else:
        rank = _ACTIVITY_RANK.get(kind, 1)
    recall = entry.get("recall")
    return (
        int(entry["day"]),
        rank,
        kind or "",
        int(entry["minutes"]),
        (0, float(recall)) if recall is not None else (1, 0.0),
        entry.get("item") or "",
        bool(entry.get("assistance", False)),
        bool(entry.get("feedback", False)),
        entry.get("event_id") or "",
    )


def _replayable_entries(state: dict, tid: str,
                        as_of: int | None) -> list[dict]:
    """One topic's ID-keyed events in canonical event order.

    Only events dated on or before `as_of` are included when an
    as-of day is given; later events stay in the ledger untouched
    and simply do not inform the derived state yet. Entries that
    cannot form an activity (a bad day, a non-positive session
    length) are skipped, as are entries naming a topic by display
    name (migrated legacy states), which cannot be attributed to
    one topic.
    """
    entries = []
    for h in state.get("history", []):
        if not isinstance(h, dict) or h.get("topic") != tid:
            continue
        day = h.get("day")
        minutes = h.get("minutes")
        if (isinstance(day, bool) or not isinstance(day, int) or day < 0
                or isinstance(minutes, bool)
                or not isinstance(minutes, int) or minutes <= 0):
            continue
        if as_of is not None and day > as_of:
            continue
        entries.append(h)
    return sorted(entries, key=_event_sort_key)


def _check_as_of(as_of) -> int | None:
    if as_of is None:
        return None
    if isinstance(as_of, bool) or not isinstance(as_of, int) or as_of < 0:
        raise ValueError(
            f"as_of must be a whole day offset of 0 or later, got "
            f"{as_of!r}"
        )
    return as_of


def replay_topic_events(state: dict, tid: str,
                        as_of: int | None = None) -> dict:
    """Replay one topic's events and report the derived memory.

    Events replay in canonical event order (see _event_sort_key)
    through the same update rule `log` uses, so a skipped planned
    session, which is not an event, never moves memory, and a
    backfilled event lands exactly where it would have landed if
    logged on time. An entry whose kind was derived rather than
    chosen (`activity_explicit` false, or a pre-A07 entry with no
    kind) derives its kind at its replay position: retrieval when
    a recall was observed or the topic was already established,
    learn otherwise. Fit intervals are recomputed from event
    order, never read from the stored entry, so backfilling an
    earlier event corrects every later interval. An interval
    measures days since the last effective review (an acquisition
    that established the topic, or a successful retrieval): the
    events that change nothing (feedback alone, an unknown
    outcome, a failed retrieval, a reread) never restart that
    clock, matching the memory state they leave untouched.

    Returns the derived (S, last_review, S_source), the fitted
    stability and usable pair count behind it, and a trace with
    one record per replayed event (effective kind and outcome).
    The input state is never mutated.
    """
    from .activities import Activity, apply_activity
    from .memory import TopicState, fit_stability

    as_of = _check_as_of(as_of)
    t = state["topics"][tid]
    ts = TopicState(name=t["name"], difficulty=t["difficulty"])
    trace = []
    pairs: list[tuple[int | None, float | None]] = []
    # Day of the last effective review: the fit clock. Only an
    # event that stamps last_review (established or success)
    # moves it.
    effective_day: int | None = None
    for h in _replayable_entries(state, tid, as_of):
        kind = h.get("activity")
        if h.get("activity_explicit") is False or kind is None:
            kind = ("retrieval" if h.get("recall") is not None
                    or ts.last_review is not None else "learn")
        try:
            activity = Activity(
                kind=kind,
                day=int(h["day"]),
                minutes=int(h["minutes"]),
                correctness=h.get("recall"),
                item=h.get("item"),
                assistance=bool(h.get("assistance", False)),
                feedback=bool(h.get("feedback", False)),
            )
        except ValueError:
            continue
        result = apply_activity(ts, activity)
        interval = (None if effective_day is None
                    else int(h["day"]) - effective_day)
        if result.outcome in ("established", "success"):
            effective_day = int(h["day"])
        pairs.append((interval, h.get("recall")))
        trace.append({
            "event_id": h.get("event_id"),
            "day": int(h["day"]),
            "activity": kind,
            "activity_recorded": (
                "activity" in h or "activity_explicit" in h),
            "minutes": int(h["minutes"]),
            "outcome": result.outcome,
            "label": result.label,
            "interval": interval,
            "recall": h.get("recall"),
        })
    S_fit = fit_stability(pairs)
    S_source = "default"
    if S_fit is not None:
        ts.S = S_fit
        S_source = "fitted"
    return {
        "S": ts.S,
        "last_review": ts.last_review,
        "S_source": S_source,
        "S_fit": S_fit,
        "n_fit_pairs": sum(
            1 for iv, rc in pairs
            if iv is not None and rc is not None and iv > 0),
        "trace": trace,
    }


def replay_history(state: dict,
                   as_of: int | None = None) -> dict[str, dict]:
    """Rebuild each topic's memory state from its logged history.

    For every topic, the ID-keyed history entries replay in
    canonical event order through the same update rule `log` uses
    (one Activity per entry, then a stability refit over intervals
    recomputed from event order), so the rebuilt (S, last_review,
    S_source) is the stored state when the history is complete,
    whether the events were logged on time or backfilled later.
    With `as_of` given, only events dated on or before that day
    replay: the derived state is the true state after the last
    executed action up to that day, and later events remain in the
    ledger for a later replay. Entries that name a topic by
    display name (migrated legacy states) cannot be attributed to
    one topic and are skipped, so replay of such a state covers
    only its ID-keyed events. The input state is never mutated.
    """
    as_of = _check_as_of(as_of)
    out: dict[str, dict] = {}
    for tid in state.get("topics", {}):
        replayed = replay_topic_events(state, tid, as_of=as_of)
        out[tid] = {
            "S": replayed["S"],
            "last_review": replayed["last_review"],
            "S_source": replayed["S_source"],
        }
    return out


def plan_history(state: dict, tid: str,
                 as_of: int | None = None) -> list[tuple]:
    """One topic's history in the planner's entry form.

    Each entry is (day, recall, kind, minutes) in canonical event
    order, with the effective activity kind the replay derived, so
    the planner's as-of reconstruction credits each event exactly as
    `log` did. An entry with no recorded activity at all predates
    activity kinds: its kind is None and it replays as the plain
    review it was. With `as_of` given, only events dated on or
    before that day are included.
    """
    trace = replay_topic_events(state, tid, as_of=as_of)["trace"]
    return [
        (record["day"], record["recall"],
         record["activity"] if record["activity_recorded"] else None,
         record["minutes"])
        for record in trace
    ]
