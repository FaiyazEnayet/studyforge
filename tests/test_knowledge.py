"""A11 part 1: prerequisite DAG and multi-skill item tagging.

Foundation half only: optional declared structure, validation, and
gate observability. No planner gating and no cross-skill benefit
model yet; those belong to part 2.
"""

import itertools
import random

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.knowledge import KnowledgeGraph, validate_knowledge


def fixture_block():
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
            {"name": "Derivative drill", "skills": ["Derivatives"]},
        ],
        "gate": {"min_prerequisite_activity": 1},
    }


# --- Independent oracle: brute force, written separately from the
# implementation. Reachability by repeated edge relaxation; a cycle
# exists exactly when some node reaches itself; a topological order
# is valid exactly when every edge points forward in it.

def oracle_reachable(edges):
    nodes = {n for edge in edges for n in edge}
    reach = {n: set() for n in nodes}
    for a, b in edges:
        reach[a].add(b)
    changed = True
    while changed:
        changed = False
        for a in nodes:
            grown = set(reach[a])
            for b in list(reach[a]):
                grown |= reach[b]
            if grown != reach[a]:
                reach[a] = grown
                changed = True
    return reach


def oracle_has_cycle(edges):
    reach = oracle_reachable(edges)
    return any(n in reach[n] for n in reach)


def oracle_topo_valid(order, edges, nodes):
    if sorted(order) != sorted(nodes) or len(set(order)) != len(order):
        return False
    pos = {n: i for i, n in enumerate(order)}
    return all(pos[a] < pos[b] for a, b in edges)


def test_stage3_studyforge_11_part_1_cycle_rejected_and_named():
    block = fixture_block()
    block["prerequisites"].append(["Derivatives", "Algebra"])
    with pytest.raises(ValueError, match="cycle"):
        KnowledgeGraph.from_dict(block)


def test_stage3_studyforge_11_part_1_self_loop_and_bad_edges_rejected():
    for edges in (
        [["Algebra", "Algebra"]],
        [["Algebra", "Limits"], ["Algebra", "Limits"]],
        [["Algebra", "Topology"]],
        [["Topology", "Limits"]],
    ):
        block = fixture_block()
        block["prerequisites"] = edges
        with pytest.raises(ValueError):
            KnowledgeGraph.from_dict(block)


def test_stage3_studyforge_11_part_1_topo_order_deterministic():
    graph = KnowledgeGraph.from_dict(fixture_block())
    assert graph.topological_order() == (
        "algebra", "limits", "derivatives", "proof-writing")
    # Declaration order does not change the order.
    shuffled = fixture_block()
    shuffled["skills"] = list(reversed(shuffled["skills"]))
    shuffled["prerequisites"] = list(reversed(shuffled["prerequisites"]))
    assert (KnowledgeGraph.from_dict(shuffled).topological_order()
            == graph.topological_order())
    edges = [tuple(e) for e in graph.to_dict()["prerequisites"]]
    assert oracle_topo_valid(
        graph.topological_order(), edges,
        [s["id"] for s in graph.to_dict()["skills"]])


def test_stage3_studyforge_11_part_1_oracle_random_dags_and_cycles():
    rng = random.Random(20261217)
    for trial in range(60):
        n = rng.randint(2, 9)
        names = [f"Skill {i}" for i in range(n)]
        ids = [f"skill-{i}" for i in range(n)]
        # Random DAG: edges only from lower to higher index.
        edges = [(ids[i], ids[j])
                 for i, j in itertools.combinations(range(n), 2)
                 if rng.random() < 0.35]
        block = {"skills": names,
                 "prerequisites": [list(e) for e in edges]}
        graph = KnowledgeGraph.from_dict(block)
        assert not oracle_has_cycle(edges)
        assert oracle_topo_valid(graph.topological_order(), edges, ids)
        reach = oracle_reachable(edges)
        for node in ids:
            reach.setdefault(node, set())
        for node in ids:
            assert set(graph.descendants_of(node)) == reach[node]
            assert set(graph.ancestors_of(node)) == {
                a for a in ids if node in reach[a]}
        # Closing any reachable pair into a loop must be rejected.
        pairs = [(a, b) for a in ids for b in reach[a]]
        if pairs:
            a, b = pairs[0]
            cyclic = {"skills": names,
                      "prerequisites": [list(e) for e in edges]
                      + [[b, a]]}
            assert oracle_has_cycle(edges + [(b, a)])
            with pytest.raises(ValueError, match="cycle"):
                KnowledgeGraph.from_dict(cyclic)


def test_stage3_studyforge_11_part_1_stable_ids_validated():
    # Colliding slugs from different names are rejected.
    with pytest.raises(ValueError, match="same ID"):
        KnowledgeGraph.from_dict(
            {"skills": ["Linear Algebra", "Linear-Algebra"]})
    # An explicit ID must already be in stable slug form.
    with pytest.raises(ValueError, match="stable"):
        KnowledgeGraph.from_dict(
            {"skills": [{"id": "Linear Algebra", "name": "LA"}]})
    # Explicit IDs are kept and references resolve by ID or name.
    graph = KnowledgeGraph.from_dict({
        "skills": [{"id": "la", "name": "Linear Algebra"},
                   {"name": "Eigenvalues"}],
        "prerequisites": [["Linear Algebra", "eigenvalues"]],
        "items": [{"id": "spectral-proof", "skills": ["la"]}],
    })
    assert graph.topological_order() == ("la", "eigenvalues")
    assert graph.skills_for_item("spectral-proof") == ("la",)
    # Round trip is exact.
    assert KnowledgeGraph.from_dict(graph.to_dict()).to_dict() \
        == graph.to_dict()


def test_stage3_studyforge_11_part_1_incidence_retains_shared_bindings():
    graph = KnowledgeGraph.from_dict(fixture_block())
    assert graph.skills_for_item("chain-rule-proof") == (
        "derivatives", "proof-writing")
    assert graph.items_for_skill("derivatives") == (
        "chain-rule-proof", "derivative-drill")
    assert graph.shared_skills("chain-rule-proof", "limit-drill") == ()
    assert graph.shared_skills("chain-rule-proof",
                               "derivative-drill") == ("derivatives",)
    incidence = graph.incidence()
    assert incidence["limit-drill"] == ("limits", "algebra")
    # Every declared binding survives normalization.
    total = sum(len(v) for v in incidence.values())
    assert total == 5


def test_stage3_studyforge_11_part_1_item_validation():
    for items in (
        [{"name": "X", "skills": []}],
        [{"name": "X", "skills": ["Topology"]}],
        [{"name": "X", "skills": ["Algebra", "algebra"]}],
        [{"name": "X", "skills": ["Algebra"]},
         {"name": "X", "skills": ["Limits"]}],
    ):
        block = fixture_block()
        block["items"] = items
        with pytest.raises(ValueError):
            KnowledgeGraph.from_dict(block)


def test_stage3_studyforge_11_part_1_gate_observability_no_invented_benefit():
    graph = KnowledgeGraph.from_dict(fixture_block())
    # No activity: every prerequisite ancestor is missing.
    gate = graph.gate("chain-rule-proof", history=[])
    assert gate["allowed"] is False
    assert gate["missing"] == ["algebra", "limits"]
    assert gate["cross_skill_benefit"] is None
    # Direct logged activity on the bound topics satisfies the gate.
    history = [{"topic": "algebra", "knowledge_item": None},
               {"topic": "limits", "knowledge_item": None}]
    gate = graph.gate("chain-rule-proof", history=history)
    assert gate["allowed"] is True
    assert gate["missing"] == []
    by_skill = {p["skill"]: p for p in gate["prerequisites"]}
    assert by_skill["algebra"]["direct_activity"] == 1
    assert by_skill["algebra"]["linked_evidence"] == 0
    # Linked evidence: a logged shared item tagged with the skill
    # counts, and is reported as evidence, never as a benefit.
    history = [{"topic": "limits", "knowledge_item": "limit-drill"}]
    gate = graph.gate("chain-rule-proof", history=history)
    assert gate["allowed"] is True
    by_skill = {p["skill"]: p for p in gate["prerequisites"]}
    assert by_skill["algebra"]["direct_activity"] == 0
    assert by_skill["algebra"]["linked_evidence"] == 1
    assert by_skill["algebra"]["evidence_items"] == ["limit-drill"]
    assert gate["cross_skill_benefit"] is None
    # Practicing the gated item itself is not prerequisite evidence.
    history = [{"topic": "derivatives", "knowledge_item": "chain-rule-proof"}]
    gate = graph.gate("chain-rule-proof", history=history)
    assert gate["allowed"] is False


def test_stage3_studyforge_11_part_1_gate_minimum_activity_configurable():
    block = fixture_block()
    block["gate"] = {"min_prerequisite_activity": 2}
    graph = KnowledgeGraph.from_dict(block)
    history = [{"topic": "algebra", "knowledge_item": None},
               {"topic": "limits", "knowledge_item": None}]
    assert graph.gate("chain-rule-proof", history)["allowed"] is False
    history += [{"topic": "algebra", "knowledge_item": None},
                {"topic": "limits", "knowledge_item": None}]
    assert graph.gate("chain-rule-proof", history)["allowed"] is True
    block["gate"] = {"min_prerequisite_activity": 0}
    with pytest.raises(ValueError):
        KnowledgeGraph.from_dict(block)


def config_with_knowledge():
    return {
        "exams": [
            {"name": "Calc", "day": 14, "topics": [
                {"name": "Algebra", "difficulty": 2, "weight": 1.0},
                {"name": "Limits", "difficulty": 3, "weight": 1.0},
                {"name": "Derivatives", "difficulty": 3, "weight": 1.0},
            ]},
            {"name": "Proofs", "day": 21, "topics": [
                {"name": "Algebra", "difficulty": 2, "weight": 1.0},
            ]},
        ],
        "knowledge": fixture_block(),
    }


def test_stage3_studyforge_11_part_1_config_and_state_round_trip():
    config = st.validate_config(config_with_knowledge())
    assert config["knowledge"]["gate"] == {
        "min_prerequisite_activity": 1}
    state = st.new_state(config_with_knowledge())
    # Shared topic binding retained: Algebra is one topic bound to
    # both exams, and the knowledge block survives into the state.
    assert list(state["topics"]).count("algebra") == 1
    bound = [ex["name"] for ex in state["config"]["exams"]
             for b in ex["topics"] if b["id"] == "algebra"]
    assert bound == ["Calc", "Proofs"]
    assert st.validate_state(state) is state
    graph = KnowledgeGraph.from_dict(state["config"]["knowledge"])
    assert graph.items_for_skill("algebra") == ("limit-drill",)
    # A binding to a topic the config does not declare is refused.
    bad = config_with_knowledge()
    bad["knowledge"]["skills"][0]["topic"] = "Topology"
    with pytest.raises(ValueError, match="topic"):
        st.validate_config(bad)


def test_stage3_studyforge_11_part_1_absent_block_legacy_shape():
    config = st.validate_config(
        {"exams": [{"name": "E", "day": 7, "topics": [
            {"name": "Algebra", "difficulty": 2, "weight": 1.0}]}]})
    assert "knowledge" not in config
    assert validate_knowledge(None) is None


def test_stage3_studyforge_11_part_1_cli_knowledge_read_only(
        tmp_path, capsys):
    state = st.new_state(config_with_knowledge())
    state["history"] = [
        {"day": 0, "topic": "algebra", "minutes": 25, "recall": 0.9,
         "knowledge_item": None},
        {"day": 1, "topic": "limits", "minutes": 25, "recall": 0.8,
         "knowledge_item": "limit-drill"},
    ]
    path = str(tmp_path / "state.json")
    st.save_state(state, path)
    before = open(path).read()
    cli.main(["--state", path, "knowledge"])
    out = capsys.readouterr().out
    assert "algebra" in out and "chain-rule-proof" in out
    assert "gate satisfied" in out
    assert "no cross-skill benefit" in out
    assert open(path).read() == before
    # Logging a declared item records it as linked evidence; an
    # undeclared item is refused by name.
    cli.main(["--state", path, "log", "--topic", "Derivatives",
              "--minutes", "25", "--day", "2", "--recall", "0.7",
              "--knowledge-item", "derivative-drill"])
    capsys.readouterr()
    logged = st.load_state(path)["history"][-1]
    assert logged["knowledge_item"] == "derivative-drill"
    with pytest.raises(SystemExit, match="unknown knowledge item"):
        cli.main(["--state", path, "log", "--topic", "Derivatives",
                  "--minutes", "25", "--day", "3",
                  "--knowledge-item", "topology-drill"])
