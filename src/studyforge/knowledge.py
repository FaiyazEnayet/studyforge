"""Prerequisite DAG and multi-skill item tagging (A11).

A topic is atomic, but solving a proof or physics problem can
require multiple underlying skills, and reviewing one area may not
establish its prerequisites. This module holds that structure: an
optional declared prerequisite DAG over skills plus an
item-to-skill incidence map, with validation, gate observability,
and the planner gate that consumes it.

The conservative gate is the one specified cross-skill rule, and
it is a timing rule, not a benefit model. Practice on an advanced
item, or a planned session on a topic bound to an advanced skill,
is allowed only after a stated minimum of prerequisite activity
for every prerequisite ancestor skill. Activity counts two ways,
always reported separately: direct activity on the topic a
prerequisite skill is bound to, and linked evidence from a logged
shared item tagged with that skill. For planned sessions, only
history and sessions on strictly earlier days count. A session
that fails the gate is deferred to the earliest later feasible
day where the gate holds, with gate-satisfied sessions pulled
forward into slots the gate would otherwise leave empty, or
dropped when no feasible day remains; every deferral, pull
forward, and drop is reported. No transfer multiplier is invented
and no cross-skill benefit number is attached to either count:
``cross_skill_benefit`` is always None, and evidence never changes
a recall, stability, or objective value. Gating is opt-in through
declaring a knowledge block; without one, planning is unchanged.
"""

from __future__ import annotations

import heapq
import re
from dataclasses import dataclass

_STABLE_ID = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")


def slug_id(name: str, kind: str = "skill") -> str:
    """Stable ID derived from a display name, like topic IDs."""
    if not isinstance(name, str) or not name.strip():
        raise ValueError(f"every {kind} needs a non-empty name")
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    if not slug:
        raise ValueError(f"{kind} name {name!r} has no usable ID")
    return slug


def _explicit_id(raw, kind: str) -> str:
    if not isinstance(raw, str) or not _STABLE_ID.match(raw):
        raise ValueError(
            f"{kind} id {raw!r} is not a stable ID; use lowercase "
            "letters, digits and single hyphens, e.g. "
            "'linear-algebra'")
    return raw


@dataclass(frozen=True)
class Skill:
    id: str
    name: str
    topic: str | None = None

    def to_dict(self) -> dict:
        out = {"id": self.id, "name": self.name}
        if self.topic is not None:
            out["topic"] = self.topic
        return out


@dataclass(frozen=True)
class Item:
    id: str
    name: str
    skills: tuple
    topic: str | None = None

    def to_dict(self) -> dict:
        out = {"id": self.id, "name": self.name,
               "skills": list(self.skills)}
        if self.topic is not None:
            out["topic"] = self.topic
        return out


class KnowledgeGraph:
    """A validated prerequisite DAG with item-to-skill incidence."""

    def __init__(self, skills, prerequisites, items,
                 min_prerequisite_activity: int = 1):
        self.skills = tuple(skills)
        self.prerequisites = tuple(prerequisites)
        self.items = tuple(items)
        self.min_prerequisite_activity = min_prerequisite_activity
        self._skill_by_id = {s.id: s for s in self.skills}
        self._item_by_id = {i.id: i for i in self.items}
        self._direct_pre = {s.id: set() for s in self.skills}
        self._direct_dep = {s.id: set() for s in self.skills}
        for pre, dep in self.prerequisites:
            self._direct_pre[dep].add(pre)
            self._direct_dep[pre].add(dep)
        self._order = self._topological_order()

    # -- construction ------------------------------------------------

    @classmethod
    def from_dict(cls, raw, known_topic_ids=None) -> "KnowledgeGraph":
        if not isinstance(raw, dict):
            raise ValueError(
                f"knowledge must be a mapping with 'skills', got "
                f"{type(raw).__name__}")
        raw_skills = raw.get("skills")
        if not isinstance(raw_skills, list) or not raw_skills:
            raise ValueError(
                "knowledge needs at least one skill in its 'skills' "
                "list; declare the skills items can require")
        skills = []
        aliases: dict[str, str] = {}
        seen_names: dict[str, str] = {}
        for entry in raw_skills:
            if isinstance(entry, str):
                entry = {"name": entry}
            if not isinstance(entry, dict):
                raise ValueError(
                    f"each skill must be a name or a mapping, got "
                    f"{entry!r}")
            name = entry.get("name")
            name_slug = slug_id(name, "skill")
            sid = (_explicit_id(entry["id"], "skill")
                   if entry.get("id") is not None else name_slug)
            if sid in seen_names:
                raise ValueError(
                    f"skill names {seen_names[sid]!r} and {name!r} "
                    f"both map to the same ID {sid!r}; rename one "
                    "so their IDs differ")
            if name_slug in aliases and aliases[name_slug] != sid:
                raise ValueError(
                    f"skill name {name!r} maps to the same ID "
                    f"{name_slug!r} as another skill; rename one so "
                    "their IDs differ")
            seen_names[sid] = name
            aliases[sid] = sid
            aliases[name_slug] = sid
            topic = entry.get("topic")
            if topic is not None:
                topic = slug_id(topic, "topic")
                if (known_topic_ids is not None
                        and topic not in known_topic_ids):
                    raise ValueError(
                        f"skill {name!r} binds to topic {topic!r}, "
                        "which the config does not declare; bind it "
                        "to a declared topic or drop the binding")
            skills.append(Skill(id=sid, name=name, topic=topic))

        def resolve(ref, where: str) -> str:
            if not isinstance(ref, str) or not ref.strip():
                raise ValueError(
                    f"{where} must name a declared skill, got {ref!r}")
            key = ref if ref in aliases else slug_id(ref, "skill")
            if key not in aliases:
                raise ValueError(
                    f"{where} names skill {ref!r}, which is not "
                    "declared in knowledge.skills")
            return aliases[key]

        raw_edges = raw.get("prerequisites") or []
        if not isinstance(raw_edges, list):
            raise ValueError(
                f"knowledge.prerequisites must be a list of "
                f"[prerequisite, dependent] pairs, got {raw_edges!r}")
        edges = []
        seen_edges = set()
        for entry in raw_edges:
            if isinstance(entry, dict):
                pair = (entry.get("prerequisite"),
                        entry.get("dependent"))
            elif isinstance(entry, (list, tuple)) and len(entry) == 2:
                pair = (entry[0], entry[1])
            else:
                raise ValueError(
                    "each prerequisite must be a [prerequisite, "
                    f"dependent] pair, got {entry!r}")
            pre = resolve(pair[0], "a prerequisite")
            dep = resolve(pair[1], "a prerequisite")
            if pre == dep:
                raise ValueError(
                    f"skill {pre!r} cannot be its own prerequisite")
            if (pre, dep) in seen_edges:
                raise ValueError(
                    f"duplicate prerequisite {pre!r} -> {dep!r}; "
                    "declare it once")
            seen_edges.add((pre, dep))
            edges.append((pre, dep))

        raw_items = raw.get("items") or []
        if not isinstance(raw_items, list):
            raise ValueError(
                f"knowledge.items must be a list, got {raw_items!r}")
        items = []
        seen_item_names: dict[str, str] = {}
        for entry in raw_items:
            if not isinstance(entry, dict):
                raise ValueError(
                    f"each item must be a mapping with 'skills', "
                    f"got {entry!r}")
            name = entry.get("name")
            if entry.get("id") is not None:
                iid = _explicit_id(entry["id"], "item")
                if name is None:
                    name = iid
            else:
                iid = slug_id(name, "item")
            if iid in seen_item_names:
                raise ValueError(
                    f"item names {seen_item_names[iid]!r} and "
                    f"{name!r} both map to the same ID {iid!r}; "
                    "rename one so their IDs differ")
            seen_item_names[iid] = name
            raw_tagged = entry.get("skills")
            if not isinstance(raw_tagged, list) or not raw_tagged:
                raise ValueError(
                    f"item {name!r} must tag at least one skill in "
                    "its 'skills' list")
            tagged = [resolve(r, f"item {name!r}") for r in raw_tagged]
            if len(set(tagged)) != len(tagged):
                raise ValueError(
                    f"item {name!r} tags the same skill twice; "
                    "list each required skill once")
            topic = entry.get("topic")
            if topic is not None:
                topic = slug_id(topic, "topic")
                if (known_topic_ids is not None
                        and topic not in known_topic_ids):
                    raise ValueError(
                        f"item {name!r} binds to topic {topic!r}, "
                        "which the config does not declare; bind it "
                        "to a declared topic or drop the binding")
            items.append(Item(id=iid, name=name,
                              skills=tuple(tagged), topic=topic))

        gate = raw.get("gate") or {}
        if not isinstance(gate, dict):
            raise ValueError(
                f"knowledge.gate must be a mapping, got {gate!r}")
        minimum = gate.get("min_prerequisite_activity", 1)
        if isinstance(minimum, bool) or not isinstance(minimum, int) \
                or minimum < 1:
            raise ValueError(
                "gate.min_prerequisite_activity must be a whole "
                f"number of at least 1, got {minimum!r}")

        graph = cls(skills, edges, items, minimum)
        cycle = graph._find_cycle()
        if cycle is not None:
            raise ValueError(
                "prerequisite cycle detected: "
                + " -> ".join(cycle)
                + "; prerequisites must form a DAG, so remove one "
                "edge of the cycle")
        return graph

    def to_dict(self) -> dict:
        return {
            "skills": [s.to_dict() for s in self.skills],
            "prerequisites": [list(e) for e in self.prerequisites],
            "items": [i.to_dict() for i in self.items],
            "gate": {
                "min_prerequisite_activity":
                    self.min_prerequisite_activity},
        }

    # -- graph queries -----------------------------------------------

    def _find_cycle(self):
        """One cycle as a node path, or None. Deterministic DFS."""
        WHITE, GREY, BLACK = 0, 1, 2
        color = {s.id: WHITE for s in self.skills}
        stack: list[str] = []

        def visit(node):
            color[node] = GREY
            stack.append(node)
            for nxt in sorted(self._direct_dep[node]):
                if color[nxt] == GREY:
                    start = stack.index(nxt)
                    return stack[start:] + [nxt]
                if color[nxt] == WHITE:
                    found = visit(nxt)
                    if found is not None:
                        return found
            stack.pop()
            color[node] = BLACK
            return None

        for sid in sorted(color):
            if color[sid] == WHITE:
                found = visit(sid)
                if found is not None:
                    return found
        return None

    def _topological_order(self) -> tuple:
        """Kahn order, lexicographically smallest ready skill first,
        so the order depends only on the graph, never on the order
        skills or edges were declared in."""
        indegree = {sid: len(self._direct_pre[sid])
                    for sid in self._skill_by_id}
        ready = [sid for sid, d in indegree.items() if d == 0]
        heapq.heapify(ready)
        order = []
        while ready:
            node = heapq.heappop(ready)
            order.append(node)
            for dep in sorted(self._direct_dep[node]):
                indegree[dep] -= 1
                if indegree[dep] == 0:
                    heapq.heappush(ready, dep)
        return tuple(order)

    def topological_order(self) -> tuple:
        return self._order

    def _require_skill(self, skill_id: str) -> str:
        if skill_id not in self._skill_by_id:
            raise ValueError(f"unknown skill {skill_id!r}")
        return skill_id

    def prerequisites_of(self, skill_id: str) -> tuple:
        self._require_skill(skill_id)
        return tuple(s for s in self._order
                     if s in self._direct_pre[skill_id])

    def dependents_of(self, skill_id: str) -> tuple:
        self._require_skill(skill_id)
        return tuple(s for s in self._order
                     if s in self._direct_dep[skill_id])

    def _reachable(self, skill_id: str, adjacency) -> tuple:
        seen = set()
        frontier = list(adjacency[skill_id])
        while frontier:
            node = frontier.pop()
            if node in seen:
                continue
            seen.add(node)
            frontier.extend(adjacency[node])
        return tuple(s for s in self._order if s in seen)

    def ancestors_of(self, skill_id: str) -> tuple:
        """Every transitive prerequisite, in topological order."""
        self._require_skill(skill_id)
        return self._reachable(skill_id, self._direct_pre)

    def descendants_of(self, skill_id: str) -> tuple:
        self._require_skill(skill_id)
        return self._reachable(skill_id, self._direct_dep)

    # -- incidence ----------------------------------------------------

    def _require_item(self, item_id: str) -> Item:
        if item_id not in self._item_by_id:
            raise ValueError(f"unknown item {item_id!r}")
        return self._item_by_id[item_id]

    def skills_for_item(self, item_id: str) -> tuple:
        return self._require_item(item_id).skills

    def items_for_skill(self, skill_id: str) -> tuple:
        self._require_skill(skill_id)
        return tuple(i.id for i in self.items if skill_id in i.skills)

    def shared_skills(self, item_a: str, item_b: str) -> tuple:
        a = set(self.skills_for_item(item_a))
        return tuple(s for s in self.skills_for_item(item_b) if s in a)

    def incidence(self) -> dict:
        """The item-to-skill incidence map, every binding retained."""
        return {i.id: i.skills for i in self.items}

    # -- gate observability -------------------------------------------

    def gate(self, item_id: str, history=()) -> dict:
        """Evaluate the conservative gate for one item.

        Every prerequisite ancestor of the item's tagged skills
        (excluding the tagged skills themselves) needs at least
        ``min_prerequisite_activity`` logged activity, counted as
        direct activity on the skill's bound topic or linked
        evidence from a logged shared item tagged with the skill.
        Practicing the gated item itself never counts. The result
        reports counts and sources only; ``cross_skill_benefit``
        stays None because no transfer rule has been specified or
        measured.
        """
        item = self._require_item(item_id)
        own = set(item.skills)
        required = [s for s in self._order
                    if s not in own
                    and any(s in self.ancestors_of(tagged)
                            for tagged in item.skills)]
        entries = [h for h in (history or ()) if isinstance(h, dict)]
        prerequisites = []
        missing = []
        for sid in required:
            skill = self._skill_by_id[sid]
            tagged_items = set(self.items_for_skill(sid)) - {item_id}
            direct = linked = total = 0
            evidence_items = []
            for entry in entries:
                is_direct = (skill.topic is not None
                             and entry.get("topic") == skill.topic
                             and entry.get("knowledge_item") != item_id)
                is_linked = entry.get("knowledge_item") in tagged_items
                if is_direct:
                    direct += 1
                if is_linked:
                    linked += 1
                    if entry["knowledge_item"] not in evidence_items:
                        evidence_items.append(entry["knowledge_item"])
                if is_direct or is_linked:
                    total += 1
            satisfied = total >= self.min_prerequisite_activity
            if not satisfied:
                missing.append(sid)
            prerequisites.append({
                "skill": sid,
                "direct_activity": direct,
                "linked_evidence": linked,
                "total_activity": total,
                "evidence_items": evidence_items,
                "satisfied": satisfied,
            })
        return {
            "item": item_id,
            "allowed": not missing,
            "min_prerequisite_activity":
                self.min_prerequisite_activity,
            "prerequisites": prerequisites,
            "missing": missing,
            "cross_skill_benefit": None,
            "rule": (
                "each prerequisite ancestor skill needs at least "
                f"{self.min_prerequisite_activity} logged activity, "
                "direct on its bound topic or linked evidence from "
                "a shared item; evidence is reported, no benefit "
                "is modeled"),
        }

    # -- planner gating ------------------------------------------------

    def skills_for_topic(self, topic_id: str) -> tuple:
        """Skills a session on this topic practices: skills bound
        to the topic plus every skill tagged on an item bound to
        the topic, in topological order, each once."""
        found = {s.id for s in self.skills if s.topic == topic_id}
        for item in self.items:
            if item.topic == topic_id:
                found.update(item.skills)
        return tuple(s for s in self._order if s in found)

    def required_prerequisites(self, skill_ids) -> tuple:
        """Prerequisite ancestors of the given skills, excluding
        the skills themselves, in topological order."""
        own = set(skill_ids)
        return tuple(
            s for s in self._order
            if s not in own
            and any(s in self.ancestors_of(tagged)
                    for tagged in skill_ids))

    def _missing(self, required, entries) -> list:
        """Required skills below the activity minimum in entries.

        An entry counts once per skill: direct activity on the
        skill's bound topic, or linked evidence from a logged item
        tagged with the skill.
        """
        missing = []
        for sid in required:
            skill = self._skill_by_id[sid]
            tagged_items = set(self.items_for_skill(sid))
            total = 0
            for entry in entries:
                if not isinstance(entry, dict):
                    continue
                if (skill.topic is not None
                        and entry.get("topic") == skill.topic) or \
                        entry.get("knowledge_item") in tagged_items:
                    total += 1
            if total < self.min_prerequisite_activity:
                missing.append(sid)
        return missing

    def topic_gate(self, topic_id: str, history=()) -> dict:
        """Gate status for one planned session on a topic, given
        the activity entries that precede it."""
        skills = self.skills_for_topic(topic_id)
        required = self.required_prerequisites(skills)
        missing = self._missing(required, list(history or ()))
        return {
            "topic": topic_id,
            "skills": list(skills),
            "prerequisites": list(required),
            "missing": missing,
            "allowed": not missing,
            "min_prerequisite_activity":
                self.min_prerequisite_activity,
            "cross_skill_benefit": None,
        }

    def plan_gate_violations(self, plan, history=()) -> list:
        """Sessions whose gate fails on history plus strictly
        earlier planned days, in day then topic order."""
        entries = [h for h in (history or ()) if isinstance(h, dict)]
        sessions = sorted(
            (day, topic) for topic, days in plan.items()
            for day in days)
        violations = []
        placed_before = []
        index = 0
        for day in sorted({d for d, _ in sessions}):
            todays = [t for d, t in sessions if d == day]
            for topic in todays:
                gate = self.topic_gate(
                    topic, entries + placed_before)
                if not gate["allowed"]:
                    violations.append({
                        "topic": topic, "day": day,
                        "missing": gate["missing"]})
            placed_before.extend(
                {"topic": t, "knowledge_item": None} for t in todays)
            index += len(todays)
        return violations

    def apply_gate_to_plan(self, plan, history=(), *, horizon,
                           daily_cap, session_min, rest_days=(),
                           start_day=0, caps=None,
                           latest_day_by_topic=None):
        """Repair a plan so every session satisfies the gate.

        Days sweep forward from ``start_day``. A session is placed
        on its day when the gate holds on history plus sessions
        placed on strictly earlier days and the day has capacity
        (per-day cap, rest days closed, at most two sessions of
        one topic, before the topic's latest exam day). A gated
        session waits; slots it would leave empty are filled by
        pulling forward the earliest future sessions whose gate
        already holds, so prerequisite work moves up instead of
        the day sitting idle. Sessions still waiting at the
        horizon are dropped. Every move is reported; the input
        plan is not mutated and the result is deterministic.
        """
        rest = set(rest_days or ())
        latest = dict(latest_day_by_topic or {})
        history_entries = [h for h in (history or ())
                           if isinstance(h, dict)]
        original = sorted(
            (day, topic) for topic, days in plan.items()
            for day in days if day >= start_day)
        kept_early = {topic: sorted(
            d for d in days if d < start_day)
            for topic, days in plan.items()}
        violations_before = self.plan_gate_violations(
            plan, history_entries)
        pending = []          # (original_day, topic) waiting
        future = list(original)
        placed = {topic: list(days)
                  for topic, days in kept_early.items()}
        for topic in plan:
            placed.setdefault(topic, [])
        deferred, pulled, dropped = [], [], []
        evidence = list(history_entries)
        evidence.extend(
            {"topic": topic, "knowledge_item": None}
            for topic, days in kept_early.items() for _ in days)

        def cap_of(day):
            if caps is not None and day in caps:
                return caps[day]
            return daily_cap

        for day in range(start_day, horizon):
            todays = [s for s in future if s[0] == day]
            future = [s for s in future if s[0] != day]
            candidates = sorted(pending + todays)
            pending = []
            placed_today = []
            if day not in rest:
                slots = cap_of(day) // session_min

                def try_place(original_day, topic):
                    if len(placed_today) >= slots:
                        return False
                    if placed_today.count(topic) >= 2:
                        return False
                    if day >= latest.get(topic, horizon):
                        return False
                    if not self.topic_gate(topic, evidence)["allowed"]:
                        return False
                    placed_today.append(topic)
                    placed.setdefault(topic, []).append(day)
                    if day > original_day:
                        deferred.append({
                            "topic": topic, "from_day": original_day,
                            "to_day": day})
                    elif day < original_day:
                        pulled.append({
                            "topic": topic, "from_day": original_day,
                            "to_day": day})
                    return True

                waiting = []
                for original_day, topic in candidates:
                    if not try_place(original_day, topic):
                        waiting.append((original_day, topic))
                # Fill slots the gate left empty by pulling the
                # earliest future sessions whose gate holds.
                if waiting and len(placed_today) < slots:
                    still_future = []
                    for original_day, topic in future:
                        if len(placed_today) < slots and \
                                try_place(original_day, topic):
                            continue
                        still_future.append((original_day, topic))
                    future = still_future
                pending = waiting
            else:
                pending = candidates
            evidence.extend(
                {"topic": t, "knowledge_item": None}
                for t in placed_today)
        for original_day, topic in sorted(pending + future):
            if original_day >= start_day:
                dropped.append({"topic": topic, "from_day": original_day})
        result = {topic: sorted(days)
                  for topic, days in placed.items()}
        report = {
            "rule": (
                "a planned session on a topic bound to a skill is "
                "allowed only when every prerequisite ancestor "
                "skill has at least "
                f"{self.min_prerequisite_activity} activity from "
                "logged history or sessions on strictly earlier "
                "days; gated sessions defer, gate-satisfied "
                "sessions pull forward into empty slots, and "
                "sessions with no feasible day drop; evidence "
                "gates timing only and no benefit is modeled"),
            "min_prerequisite_activity":
                self.min_prerequisite_activity,
            "violations_before": len(violations_before),
            "violations_after": len(self.plan_gate_violations(
                result, history_entries)),
            "deferred": deferred,
            "pulled_forward": pulled,
            "dropped": dropped,
            "cross_skill_benefit": None,
        }
        return result, report

    def observability_report(self, history=()) -> dict:
        """Structure and gate status for every item, counts only."""
        return {
            "skills": len(self.skills),
            "prerequisite_edges": len(self.prerequisites),
            "items": len(self.items),
            "topological_order": list(self._order),
            "gates": [self.gate(i.id, history) for i in self.items],
            "cross_skill_benefit": None,
        }


def validate_knowledge(raw, known_topic_ids=None):
    """Normalized knowledge block, or None when undeclared."""
    if raw is None:
        return None
    return KnowledgeGraph.from_dict(
        raw, known_topic_ids=known_topic_ids).to_dict()
