"""A11 part 2 of 2: planner gating and held-out ablation.

End-to-end gating on the part 1 foundation under one specified
conservative rule, plus an offline fixture ablation against the
independent-topic model on held-out items. No cross-skill benefit
is modeled and no DAS3H-style baseline is invented: item-level
logs with sufficient data do not exist here.
"""

import pytest
import yaml

from studyforge import cli
from studyforge import state as st
from studyforge.knowledge import KnowledgeGraph
from studyforge.planner import (
    PlanTopic,
    build_plan,
    knowledge_ablation,
    objective,
)


def fixture_block(minimum=1):
    return {
        "skills": [
            {"name": "Algebra", "topic": "Algebra"},
            {"name": "Limits", "topic": "Limits"},
            {"name": "Derivatives", "topic": "Derivatives"},
            {"name": "Proof Writing"},
        ],
        "prerequisites": [
            ["Algebra", "Limits"],
            ["Limits", "Derivatives"],
            ["Algebra", "Proof Writing"],
        ],
        "items": [
            {"name": "Chain rule proof",
             "skills": ["Derivatives", "Proof Writing"],
             "topic": "Derivatives"},
            {"name": "Limit drill", "skills": ["Limits", "Algebra"]},
            {"name": "Derivative drill", "skills": ["Derivatives"],
             "topic": "Derivatives"},
        ],
        "gate": {"min_prerequisite_activity": minimum},
    }


def fixture_topics():
    # Derivatives carries the weight, so the independent-topic
    # planner schedules it on day 0, before any prerequisite
    # activity exists. That is the violation the gate must repair.
    return [
        PlanTopic("algebra", [("Calc", 1.0, 14)], 2.0, None),
        PlanTopic("limits", [("Calc", 1.0, 14)], 2.0, None),
        PlanTopic("derivatives", [("Calc", 5.0, 14)], 2.0, None),
    ]


# Independent oracle, written separately from the implementation:
# a session on a topic needs, for every prerequisite ancestor of
# the skills bound to that topic, at least `minimum` activity from
# history or planned sessions on strictly earlier days. Direct
# activity is a session on the prerequisite skill's bound topic;
# linked evidence is a logged item tagged with that skill.
ANCESTORS = {
    "algebra": [],
    "limits": ["algebra"],
    "derivatives": ["algebra", "limits"],
}
SKILL_TOPIC = {"algebra": "algebra", "limits": "limits",
               "derivatives": "derivatives"}
ITEM_SKILLS = {"limit-drill": ["limits", "algebra"],
               "chain-rule-proof": ["derivatives", "proof-writing"],
               "derivative-drill": ["derivatives"]}


def oracle_violations(plan, history=(), minimum=1):
    bad = []
    for topic, days in plan.items():
        for day in days:
            for skill in ANCESTORS.get(topic, []):
                count = 0
                for entry in history:
                    if entry.get("topic") == SKILL_TOPIC[skill]:
                        count += 1
                    elif skill in ITEM_SKILLS.get(
                            entry.get("knowledge_item"), []):
                        count += 1
                count += sum(1 for d in plan.get(SKILL_TOPIC[skill], [])
                             if d < day)
                if count < minimum:
                    bad.append((topic, day, skill, count))
    return bad


def test_stage3_studyforge_11_part_2_acceptance_foundation_holds():
    block = fixture_block()
    block["prerequisites"].append(["Derivatives", "Algebra"])
    with pytest.raises(ValueError, match="cycle"):
        KnowledgeGraph.from_dict(block)
    graph = KnowledgeGraph.from_dict(fixture_block())
    assert graph.topological_order() == (
        "algebra", "limits", "derivatives", "proof-writing")
    shuffled = fixture_block()
    shuffled["skills"] = list(reversed(shuffled["skills"]))
    shuffled["prerequisites"] = list(reversed(shuffled["prerequisites"]))
    assert (KnowledgeGraph.from_dict(shuffled).topological_order()
            == graph.topological_order())
    # Shared bindings retained: one algebra topic, two exam bindings.
    config = {
        "exams": [
            {"name": "Calc", "day": 14, "topics": [
                {"name": "Algebra", "difficulty": 2, "weight": 1.0},
                {"name": "Limits", "difficulty": 3, "weight": 1.0},
                {"name": "Derivatives", "difficulty": 3,
                 "weight": 5.0}]},
            {"name": "Proofs", "day": 21, "topics": [
                {"name": "Algebra", "difficulty": 2, "weight": 1.0}]},
        ],
        "knowledge": fixture_block(),
    }
    state = st.new_state(config)
    bound = [ex["name"] for ex in state["config"]["exams"]
             for b in ex["topics"] if b["id"] == "algebra"]
    assert bound == ["Calc", "Proofs"]
    assert graph.incidence()["chain-rule-proof"] == (
        "derivatives", "proof-writing")


def test_stage3_studyforge_11_part_2_legacy_plan_unchanged():
    topics = fixture_topics()
    plan_a, obj_a = build_plan(topics, 14, 25, 25, set(), start_day=0)
    stats = {}
    plan_b, obj_b = build_plan(
        topics, 14, 25, 25, set(), start_day=0, stats=stats,
        knowledge=None, knowledge_history=[])
    assert plan_a == plan_b
    assert obj_a == obj_b
    assert "knowledge_gate" not in stats
    # The independent-topic fixture really does violate the gate,
    # so the gated tests below are not vacuous.
    assert oracle_violations(plan_a)


def test_stage3_studyforge_11_part_2_gated_plan_respects_gate():
    topics = fixture_topics()
    graph = KnowledgeGraph.from_dict(fixture_block())
    stats = {}
    plan, obj = build_plan(
        topics, 14, 25, 25, set(), start_day=0, stats=stats,
        knowledge=graph, knowledge_history=[])
    assert oracle_violations(plan) == []
    # Derivatives waits for algebra and limits activity first.
    assert min(plan["derivatives"]) > min(plan["algebra"])
    assert min(plan["derivatives"]) > min(plan["limits"])
    # Feasibility preserved: one 25-minute session per day at most,
    # every session before the exam day.
    per_day = {}
    for days in plan.values():
        for day in days:
            assert 0 <= day < 14
            per_day[day] = per_day.get(day, 0) + 1
    assert all(n <= 1 for n in per_day.values())
    # Objective is the planner objective of the gated plan itself;
    # gating changes timing only, never a modeled benefit.
    assert obj == objective(topics, plan, as_of=0)
    report = stats["knowledge_gate"]
    assert report["cross_skill_benefit"] is None
    assert report["deferred"] or report["dropped"]
    assert report["violations_after"] == 0
    assert report["violations_before"] >= 1
    # Deterministic.
    plan2, obj2 = build_plan(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        knowledge=KnowledgeGraph.from_dict(fixture_block()),
        knowledge_history=[])
    assert (plan2, obj2) == (plan, obj)


def test_stage3_studyforge_11_part_2_history_satisfies_gate():
    graph = KnowledgeGraph.from_dict(fixture_block())
    independent, _ = build_plan(
        fixture_topics(), 14, 25, 25, set(), start_day=0)
    # Direct logged activity on both prerequisite topics.
    history = [{"topic": "algebra", "knowledge_item": None},
               {"topic": "limits", "knowledge_item": None}]
    stats = {}
    plan, _ = build_plan(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        stats=stats, knowledge=graph, knowledge_history=history)
    assert plan == independent
    assert stats["knowledge_gate"]["deferred"] == []
    assert stats["knowledge_gate"]["dropped"] == []
    # Linked evidence: one logged shared item tagged with both
    # prerequisite skills satisfies the gate the same way, and is
    # reported as evidence, never as a benefit.
    history = [{"topic": "limits", "knowledge_item": "limit-drill"}]
    plan, _ = build_plan(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        knowledge=graph, knowledge_history=history)
    assert plan == independent
    assert oracle_violations(plan, history) == []


def test_stage3_studyforge_11_part_2_unsatisfiable_gate_drops():
    # No prerequisite topic is planned and no history exists, so
    # every derivatives session is dropped and reported, while an
    # ungated topic keeps its sessions.
    topics = [
        PlanTopic("derivatives", [("Calc", 5.0, 7)], 2.0, None),
        PlanTopic("geometry", [("Calc", 1.0, 7)], 2.0, None),
    ]
    graph = KnowledgeGraph.from_dict(fixture_block())
    stats = {}
    plan, obj = build_plan(
        topics, 7, 50, 25, set(), start_day=0, stats=stats,
        knowledge=graph, knowledge_history=[])
    assert plan["derivatives"] == []
    assert plan["geometry"]
    assert stats["knowledge_gate"]["dropped"]
    assert all(d["topic"] == "derivatives"
               for d in stats["knowledge_gate"]["dropped"])
    assert obj == objective(topics, plan, as_of=0)


def test_stage3_studyforge_11_part_2_minimum_activity_enforced():
    graph = KnowledgeGraph.from_dict(fixture_block(minimum=2))
    plan, _ = build_plan(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        knowledge=graph, knowledge_history=[])
    assert oracle_violations(plan, minimum=2) == []


def test_stage3_studyforge_11_part_2_ablation_held_out_items():
    graph = KnowledgeGraph.from_dict(fixture_block())
    result = knowledge_ablation(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        knowledge=graph, knowledge_history=[],
        held_out_items=["chain-rule-proof", "derivative-drill"])
    assert result["label"] == "fixture_offline"
    assert result["cross_skill_benefit"] is None
    assert result["das3h_baseline"] is None
    assert "item-level" in result["das3h_note"]
    independent = result["independent_topic"]
    gated = result["gated"]
    # Held-out items: the independent-topic model starts their
    # bound topic before the gate holds; the gated planner never
    # does.
    assert independent["held_out_violations"] >= 1
    assert gated["held_out_violations"] == 0
    assert gated["gate_violations"] == 0
    assert independent["gate_violations"] >= 1
    for side in (independent, gated):
        assert side["sessions"] > 0
        assert side["objective"] > 0
        assert set(side["held_out"]) == {
            "chain-rule-proof", "derivative-drill"}
    # Deterministic, and the gated objective is reported as
    # measured on the fixture, whatever its direction.
    again = knowledge_ablation(
        fixture_topics(), 14, 25, 25, set(), start_day=0,
        knowledge=KnowledgeGraph.from_dict(fixture_block()),
        knowledge_history=[],
        held_out_items=["chain-rule-proof", "derivative-drill"])
    assert again == result
    with pytest.raises(ValueError, match="held-out"):
        knowledge_ablation(
            fixture_topics(), 14, 25, 25, set(), start_day=0,
            knowledge=graph, knowledge_history=[],
            held_out_items=["topology-proof"])


def config_dict(with_knowledge=True):
    config = {
        "daily_budget_minutes": 25,
        "session_minutes": 25,
        "rest_days": [],
        "exams": [
            {"name": "Calc", "day": 14, "topics": [
                {"name": "Algebra", "difficulty": 2, "weight": 1.0},
                {"name": "Limits", "difficulty": 3, "weight": 1.0},
                {"name": "Derivatives", "difficulty": 3,
                 "weight": 5.0}]},
        ],
    }
    if with_knowledge:
        config["knowledge"] = fixture_block()
    return config


def test_stage3_studyforge_11_part_2_cli_plan_gates_end_to_end(
        tmp_path, capsys):
    exams = tmp_path / "exams.yaml"
    exams.write_text(yaml.safe_dump(config_dict()))
    path = str(tmp_path / "state.json")
    cli.main(["--state", path, "plan", "--exams", str(exams)])
    out = capsys.readouterr().out
    assert "knowledge gate" in out.lower()
    state = st.load_state(path)
    plan = {}
    for day, sessions in state["plan"].items():
        for session in sessions:
            plan.setdefault(session["topic"], []).append(int(day))
    assert oracle_violations(plan) == []
    assert min(plan["derivatives"]) > min(plan["algebra"])
    assert min(plan["derivatives"]) > min(plan["limits"])
    # Without the block the same config plans exactly as the
    # independent-topic planner does, gate violations and all.
    exams2 = tmp_path / "exams2.yaml"
    exams2.write_text(yaml.safe_dump(config_dict(False)))
    path2 = str(tmp_path / "state2.json")
    cli.main(["--state", path2, "plan", "--exams", str(exams2)])
    capsys.readouterr()
    state2 = st.load_state(path2)
    plan2 = {}
    for day, sessions in state2["plan"].items():
        for session in sessions:
            plan2.setdefault(session["topic"], []).append(int(day))
    assert oracle_violations(plan2)
