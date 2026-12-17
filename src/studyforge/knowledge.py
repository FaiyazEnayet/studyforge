"""Prerequisite DAG and multi-skill item tagging (A11 part 1).

A topic is atomic, but solving a proof or physics problem can
require multiple underlying skills, and reviewing one area may not
establish its prerequisites. This module is the foundation half of
that structure: an optional declared prerequisite DAG over skills
plus an item-to-skill incidence map, with validation and gate
observability.

The conservative gate defined here is a reporting rule, not a
benefit model. Practice on an advanced item is gated on a stated
minimum of prerequisite activity for every prerequisite ancestor
skill of the item's tagged skills. Activity counts two ways, always
reported separately: direct logged activity on the topic a
prerequisite skill is bound to, and linked evidence from a logged
shared item tagged with that skill. No transfer multiplier is
invented and no cross-skill benefit number is attached to either
count: ``cross_skill_benefit`` is always None until a specified
rule, backed by item-level logs, replaces it. Planner gating and
the ablation against the independent-topic model are part 2; the
planner and memory model do not read this module, so declaring a
knowledge block changes no plan by itself.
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
