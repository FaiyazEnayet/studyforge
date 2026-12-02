"""A03: non-destructive planner execution and append-only observations."""

import json
import os
from datetime import datetime, timedelta

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.memory import initial_stability

EXAMS = os.path.join(os.path.dirname(__file__), "..", "exams.yaml")


def run(args):
    cli.main(args)


def _small_config():
    return {
        "exams": [{"name": "Midterm", "day": 7, "topics": [
            {"name": "Probability", "difficulty": 3, "weight": 0.6},
            {"name": "Algebra", "difficulty": 2, "weight": 0.4},
        ]}],
        "rest_days": [],
        "daily_budget_minutes": 60,
        "session_minutes": 25,
    }


def test_plan_refuses_to_wipe_history_without_reset(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "0"])
    with pytest.raises(SystemExit, match="already holds 1 logged observation"):
        run(["--state", sp, "plan", "--exams", EXAMS])
    # the refused plan left the history exactly as it was
    assert len(st.load_state(sp)["history"]) == 1
    # an explicit reset rebuilds from scratch
    run(["--state", sp, "plan", "--exams", EXAMS, "--reset"])
    assert st.load_state(sp)["history"] == []


def test_plan_twice_without_history_still_works(tmp_path):
    # A state with no history rebuilds freely, which is how a model
    # flag re-tags a fresh plan.
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS, "--model", "hlr"])
    assert st.load_state(sp)["model_version"] == "hlr/1.0"
    run(["--state", sp, "plan", "--exams", EXAMS])
    assert st.load_state(sp)["model_version"] == "exponential/1.0"


def test_log_assigns_stable_event_identity(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "0"])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "2", "--recall", "0.8"])
    state = st.load_state(sp)
    history = state["history"]
    assert len(history) == 2
    ids = [h["event_id"] for h in history]
    assert all(isinstance(i, str) and i for i in ids)
    assert len(set(ids)) == 2
    day0 = datetime.strptime(state["day0"], "%Y-%m-%d").date()
    assert history[0]["event_at"] == day0.isoformat()
    assert history[1]["event_at"] == (day0 + timedelta(days=2)).isoformat()
    for h in history:
        datetime.fromisoformat(h["recorded_at"])


def test_duplicate_log_refused(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    args = ["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
            "--day", "0"]
    run(args)
    before = st.load_state(sp)
    with pytest.raises(SystemExit, match="already logged"):
        run(args)
    after = st.load_state(sp)
    assert len(after["history"]) == 1
    assert after["topics"]["rotation"]["S"] == before["topics"]["rotation"]["S"]
    assert (after["topics"]["rotation"]["last_review"]
            == before["topics"]["rotation"]["last_review"])
    # a log that differs (another day, a recorded recall) is not a
    # duplicate and is accepted
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "2", "--recall", "0.8"])
    assert len(st.load_state(sp)["history"]) == 2


def test_duplicate_log_with_explicit_activity(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    base = ["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
            "--day", "0"]
    run(base + ["--activity", "learn"])
    # the same command with the same explicit activity is a duplicate
    with pytest.raises(SystemExit, match="already logged"):
        run(base + ["--activity", "learn"])
    # the same session under a different explicit activity is a
    # different command and is accepted
    run(base + ["--activity", "worked-example"])
    assert len(st.load_state(sp)["history"]) == 2


def test_log_reconciles_planned_session(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    state = st.load_state(sp)
    planned = state["plan"]["0"][0]
    tid, minutes = planned["topic"], planned["minutes"]
    assert planned["status"] == "pending"
    assert planned["session_id"] == st.session_id(0, tid, minutes)
    run(["--state", sp, "log", "--topic", tid, "--minutes", str(minutes),
         "--day", "0"])
    state = st.load_state(sp)
    session = [s for s in state["plan"]["0"] if s["topic"] == tid][0]
    assert session["status"] == "completed"
    assert session["actual_minutes"] == minutes
    entry = state["history"][0]
    assert entry["session_id"] == session["session_id"]
    assert entry["planned_minutes"] == minutes


def test_replan_preserves_observations_and_past_sessions(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    state = st.load_state(sp)
    before_counts = {d: len(state["plan"].get(d, [])) for d in ("0", "1")}
    first = state["plan"]["0"][0]
    run(["--state", sp, "log", "--topic", first["topic"], "--minutes",
         str(first["minutes"]), "--day", "0"])
    run(["--state", sp, "replan", "--today", "2"])
    state = st.load_state(sp)
    assert len(state["history"]) == 1
    # no past session was dropped, and none is left pending
    for d in ("0", "1"):
        assert len(state["plan"].get(d, [])) == before_counts[d]
        for s in state["plan"].get(d, []):
            assert s["status"] in ("completed", "skipped"), s
            assert s["session_id"]
    # the logged session is still completed with its actual minutes
    done = [s for s in state["plan"]["0"]
            if s["topic"] == first["topic"]]
    assert done and done[0]["status"] == "completed"
    assert done[0]["actual_minutes"] == first["minutes"]
    # a session whose day passed with no log is skipped, with a reason
    skipped = [s for d in ("0", "1") for s in state["plan"].get(d, [])
               if s["status"] == "skipped"]
    assert skipped
    assert all(s.get("reason") == "day-passed" for s in skipped)


def test_store_plan_marks_dropped_future_sessions_superseded():
    state = st.new_state(_small_config())
    old_plan = {
        "0": [{"topic": "probability", "minutes": 25,
               "session_id": st.session_id(0, "probability", 25),
               "status": "pending"}],
        "5": [{"topic": "probability", "minutes": 25,
               "session_id": st.session_id(5, "probability", 25),
               "status": "pending"}],
        "6": [{"topic": "algebra", "minutes": 25,
               "session_id": st.session_id(6, "algebra", 25),
               "status": "completed", "actual_minutes": 25}],
    }
    cli._store_plan(state, {0: [("probability", 25)]}, today=2,
                    previous=old_plan)
    # the kept session holds its record
    assert state["plan"]["0"][0]["status"] == "pending"
    # the dropped future session is kept as superseded, with a reason
    assert state["plan"]["5"][0]["status"] == "superseded"
    assert state["plan"]["5"][0]["reason"] == "replanned"
    assert (state["plan"]["5"][0]["session_id"]
            == st.session_id(5, "probability", 25))
    # a completed session is never rewritten by a replan
    assert state["plan"]["6"][0]["status"] == "completed"


def test_store_plan_marks_passed_sessions_skipped():
    state = st.new_state(_small_config())
    old_plan = {
        "0": [{"topic": "probability", "minutes": 25,
               "session_id": st.session_id(0, "probability", 25),
               "status": "pending"}],
    }
    cli._store_plan(state, {3: [("probability", 25)]}, today=2,
                    previous=old_plan)
    assert state["plan"]["0"][0]["status"] == "skipped"
    assert state["plan"]["0"][0]["reason"] == "day-passed"


def test_save_state_atomic_on_interrupted_write(tmp_path, monkeypatch):
    sp = tmp_path / "state.json"
    state = st.new_state(_small_config())
    st.save_state(state, str(sp))
    before = sp.read_bytes()

    def boom(*args, **kwargs):
        raise RuntimeError("simulated crash mid-write")

    monkeypatch.setattr(st.json, "dump", boom)
    with pytest.raises(RuntimeError, match="simulated crash"):
        st.save_state(state, str(sp))
    # the previous valid file is untouched, and no temp file remains
    assert sp.read_bytes() == before
    assert json.loads(sp.read_text())["schema_version"] == st.SCHEMA_VERSION
    assert [p.name for p in tmp_path.iterdir()
            if p.name.startswith(".studyforge-state-")] == []


def test_save_state_leaves_no_temp_files(tmp_path):
    sp = tmp_path / "state.json"
    st.save_state(st.new_state(_small_config()), str(sp))
    st.save_state(st.load_state(str(sp)), str(sp))
    assert [p.name for p in tmp_path.iterdir()
            if p.name.startswith(".studyforge-state-")] == []
    assert (tmp_path / "state.json.bak").exists()


def test_replay_reproduces_memory_state(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "0"])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "2", "--recall", "0.8"])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "5", "--recall", "0.6"])
    run(["--state", sp, "log", "--topic", "Rotation", "--minutes", "25",
         "--day", "9", "--recall", "0.9"])
    state = st.load_state(sp)
    replayed = st.replay_history(state)
    for tid, t in state["topics"].items():
        r = replayed[tid]
        expected_S = (t["S"] if t["S"] is not None
                      else initial_stability(t["difficulty"]))
        assert r["S"] == pytest.approx(expected_S)
        assert r["last_review"] == t["last_review"]
        assert r["S_source"] == t.get("S_source", "default")
    # Rotation gathered enough pairs to fit, and the replay finds it
    assert state["topics"]["rotation"]["S_source"] == "fitted"


def test_old_state_without_event_fields_still_loads(tmp_path):
    sp = tmp_path / "state.json"
    state = st.new_state(_small_config())
    state["history"] = [
        {"day": 0, "topic": "probability", "minutes": 25,
         "interval": None, "recall": None,
         "activity": "learn", "item": None,
         "assistance": False, "feedback": False},
    ]
    state["plan"] = {"0": [{"topic": "probability", "minutes": 25}]}
    with open(sp, "w") as f:
        json.dump(state, f)
    loaded = st.load_state(str(sp))
    assert len(loaded["history"]) == 1
    # replay covers the ID-keyed entry even without an event ID
    replayed = st.replay_history(loaded)
    assert replayed["probability"]["last_review"] == 0


def test_session_ids_stable_across_replan(tmp_path):
    sp = str(tmp_path / "state.json")
    run(["--state", sp, "plan", "--exams", EXAMS])
    before = st.load_state(sp)["plan"]
    run(["--state", sp, "replan", "--today", "0"])
    after = st.load_state(sp)["plan"]
    assert before.keys() == after.keys()
    for day, sessions in before.items():
        after_by_key = {(s["topic"], s["minutes"]): s
                        for s in after[day]}
        for s in sessions:
            kept = after_by_key[(s["topic"], s["minutes"])]
            assert kept["session_id"] == s["session_id"]
            assert kept["status"] == "pending"


def test_duplicate_event_ids_rejected(tmp_path):
    sp = tmp_path / "state.json"
    state = st.new_state(_small_config())
    entry = {"day": 0, "topic": "probability", "minutes": 25,
             "interval": None, "recall": None, "activity": "learn",
             "item": None, "assistance": False, "feedback": False,
             "event_id": "abc", "event_at": "2026-12-02",
             "recorded_at": "2026-12-02T10:00:00+00:00"}
    state["history"] = [entry, dict(entry)]
    with open(sp, "w") as f:
        json.dump(state, f)
    with pytest.raises(ValueError, match="share event_id"):
        st.load_state(str(sp))


def test_unknown_session_status_rejected(tmp_path):
    sp = tmp_path / "state.json"
    state = st.new_state(_small_config())
    state["plan"] = {"0": [{"topic": "probability", "minutes": 25,
                            "session_id": "session-0-probability-25",
                            "status": "done"}]}
    with open(sp, "w") as f:
        json.dump(state, f)
    with pytest.raises(ValueError, match="status 'done'"):
        st.load_state(str(sp))
