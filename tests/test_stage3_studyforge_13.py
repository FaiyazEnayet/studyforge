"""A13: execution-aware receding-horizon replanning.

The replanner replays the actual event ledger up to the as-of day,
locks the completed past, optimizes only the remaining feasible
days, and attributes every change in the remaining plan to time
passing, a new observation, a changed exam weight, or changed
availability. A skipped review is not an event and must never move
memory; a backfilled event replays exactly as if logged on time;
the same event history yields a byte-identical remaining plan; and
no replan erases history.
"""

import copy
import json
import math
import os
import shutil

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.memory import initial_stability
from studyforge.planner import PlanTopic, build_plan
from studyforge.replan import (
    DIFF_REASONS,
    plan_diff_to_json,
    receding_horizon_replan,
)

EXAMS_YAML = """\
daily_budget_minutes: 50
session_minutes: 25
rest_days: []
exams:
  - name: "Midterm"
    day: 7
    topics:
      - { name: "Algebra", difficulty: 3, weight: 0.5 }
      - { name: "Probability", difficulty: 3, weight: 0.5 }
"""


def run(args):
    cli.main(args)


def planned_state(tmp_path, name="state.json", cap=50):
    exams = tmp_path / "exams.yaml"
    exams.write_text(EXAMS_YAML.replace(
        "daily_budget_minutes: 50", f"daily_budget_minutes: {cap}"))
    sp = str(tmp_path / name)
    run(["--state", sp, "plan", "--exams", str(exams)])
    return sp


def log(sp, topic, day, recall=None, minutes=25, extra=()):
    args = ["--state", sp, "log", "--topic", topic,
            "--minutes", str(minutes), "--day", str(day)]
    if recall is not None:
        args += ["--recall", str(recall)]
    run(args + list(extra))


def pending_sessions(state):
    out = []
    for day, sessions in state["plan"].items():
        for s in sessions:
            if s.get("status", "pending") == "pending":
                out.append((int(day), s["topic"], s["minutes"]))
    return sorted(out)


def remaining_plan_bytes(state):
    remaining = {
        day: [s for s in sessions
              if s.get("status", "pending") == "pending"]
        for day, sessions in sorted(state["plan"].items(),
                                    key=lambda kv: int(kv[0]))
    }
    remaining = {d: s for d, s in remaining.items() if s}
    return json.dumps(remaining, sort_keys=True,
                      separators=(",", ":")).encode()


def stage(diff, reason):
    matches = [s for s in diff["stages"] if s["reason"] == reason]
    assert len(matches) == 1
    return matches[0]


def test_stage3_studyforge_13_skipped_review_does_not_update_memory(tmp_path):
    sp = planned_state(tmp_path)
    before = st.load_state(sp)
    assert pending_sessions(before)
    run(["--state", sp, "replan", "--today", "3"])
    after = st.load_state(sp)
    # Sessions on days 0-2 were planned and never logged: skipped.
    skipped = [s for d in ("0", "1", "2")
               for s in after["plan"].get(d, [])
               if s.get("status") == "skipped"]
    assert skipped
    # Memory is exactly the fresh state: a skipped review is not a
    # completed review, so neither stability nor last review moved.
    for tid, topic in after["topics"].items():
        assert topic["last_review"] is None
        assert topic["S"] in (None, initial_stability(
            topic["difficulty"]))
        assert topic == before["topics"][tid]
    # Independent oracle: the remaining plan is the plan built from
    # fresh memory starting day 3, not from memory credited with
    # the skipped sessions.
    topics = [
        PlanTopic("algebra", [("Midterm", 0.5, 7)],
                  initial_stability(3), None, difficulty=3, history=[]),
        PlanTopic("probability", [("Midterm", 0.5, 7)],
                  initial_stability(3), None, difficulty=3, history=[]),
    ]
    oracle, _ = build_plan(topics, 7, 50, 25, set(), start_day=3)
    expected = sorted(
        (day, name, 25) for name, days in oracle.items() for day in days)
    assert pending_sessions(after) == expected


def test_stage3_studyforge_13_backfill_replay_matches_on_time(tmp_path):
    on_time = planned_state(tmp_path, "on-time.json")
    log(on_time, "Algebra", 0)
    log(on_time, "Algebra", 2, recall=0.8)
    log(on_time, "Algebra", 5, recall=0.6)

    backfilled = planned_state(tmp_path, "backfilled.json")
    log(backfilled, "Algebra", 5, recall=0.6)
    log(backfilled, "Algebra", 0)
    log(backfilled, "Algebra", 2, recall=0.8)

    a = st.load_state(on_time)
    b = st.load_state(backfilled)
    assert len(b["history"]) == 3
    # The ledger keeps recording order; replay runs in event order.
    assert [h["day"] for h in b["history"]] == [5, 0, 2]
    assert b["topics"]["algebra"] == a["topics"]["algebra"]
    assert st.replay_history(b) == st.replay_history(a)
    # Hand check: learn day 0 (S stays 1.0), recall 0.8 on day 2
    # (S = 1.2), recall 0.6 on day 5 (S = 1.2 * 1.4 = 1.68).
    assert a["topics"]["algebra"]["S"] == pytest.approx(1.68)
    assert a["topics"]["algebra"]["last_review"] == 5


def test_stage3_studyforge_13_backfill_derived_kind_uses_event_order(tmp_path):
    # No recall recorded: the first session in event order is
    # acquisition, later ones are unknown-outcome retrievals. That
    # derivation must follow event order, not logging order.
    on_time = planned_state(tmp_path, "on-time.json")
    log(on_time, "Algebra", 0)
    log(on_time, "Algebra", 5)

    backfilled = planned_state(tmp_path, "backfilled.json")
    log(backfilled, "Algebra", 5)
    log(backfilled, "Algebra", 0)

    a = st.load_state(on_time)["topics"]["algebra"]
    b = st.load_state(backfilled)["topics"]["algebra"]
    assert b == a
    assert a["last_review"] == 0
    assert a["S"] == pytest.approx(initial_stability(3))


def test_stage3_studyforge_13_backfill_fit_intervals_recomputed(tmp_path):
    # Recalls follow exp(-interval / 2.0) exactly; logging the same
    # events in reverse order must recover the same fitted S, which
    # needs intervals recomputed in event order.
    sp = planned_state(tmp_path)
    log(sp, "Algebra", 9, recall=round(math.exp(-4 / 2.0), 4))
    log(sp, "Algebra", 5, recall=round(math.exp(-3 / 2.0), 4))
    log(sp, "Algebra", 2, recall=round(math.exp(-2 / 2.0), 4))
    log(sp, "Algebra", 0, recall=0)
    topic = st.load_state(sp)["topics"]["algebra"]
    assert topic["S"] == pytest.approx(2.0, rel=1e-3)
    assert topic["S_source"] == "fitted"
    assert topic["last_review"] == 9


def test_stage3_studyforge_13_replay_as_of_excludes_later_events(tmp_path):
    sp = planned_state(tmp_path)
    log(sp, "Algebra", 0)
    log(sp, "Algebra", 2, recall=0.8)
    log(sp, "Algebra", 5, recall=0.6)
    state = st.load_state(sp)
    as_of_1 = st.replay_history(state, as_of=1)["algebra"]
    assert as_of_1["last_review"] == 0
    assert as_of_1["S"] == pytest.approx(1.0)
    as_of_2 = st.replay_history(state, as_of=2)["algebra"]
    assert as_of_2["last_review"] == 2
    assert as_of_2["S"] == pytest.approx(1.2)
    full = st.replay_history(state)["algebra"]
    assert full["last_review"] == 5
    assert full["S"] == pytest.approx(1.68)
    # Replay never mutates the ledger it reads.
    assert len(state["history"]) == 3


def test_stage3_studyforge_13_replan_never_schedules_in_the_past(tmp_path):
    sp = planned_state(tmp_path)
    log(sp, "Algebra", 0)
    log(sp, "Probability", 1, recall=0.7)
    run(["--state", sp, "replan", "--today", "4"])
    state = st.load_state(sp)
    assert pending_sessions(state)
    assert all(day >= 4 for day, _, _ in pending_sessions(state))
    # Past the last exam there is nothing left to schedule, and the
    # replan still succeeds without inventing past sessions.
    run(["--state", sp, "replan", "--today", "30"])
    state = st.load_state(sp)
    assert pending_sessions(state) == []
    assert len(state["history"]) == 2


def test_stage3_studyforge_13_same_history_byte_identical_plan(tmp_path):
    sp = planned_state(tmp_path)
    log(sp, "Algebra", 0)
    log(sp, "Probability", 2, recall=0.7)
    copies = []
    for name in ("copy-a.json", "copy-b.json", "copy-c.json"):
        dst = str(tmp_path / name)
        shutil.copyfile(sp, dst)
        copies.append(dst)
    # The third copy carries the same ledger in the opposite stored
    # order; replay canonicalizes it.
    shuffled = st.load_state(copies[2])
    shuffled["history"] = list(reversed(shuffled["history"]))
    st.save_state(shuffled, copies[2])

    results = []
    for i, path in enumerate(copies):
        diff_out = str(tmp_path / f"diff-{i}.json")
        run(["--state", path, "replan", "--today", "3",
             "--diff-out", diff_out])
        with open(diff_out, "rb") as f:
            diff_bytes = f.read()
        results.append(
            (remaining_plan_bytes(st.load_state(path)), diff_bytes))
    assert results[0] == results[1] == results[2]


def test_stage3_studyforge_13_on_time_and_backfill_same_remaining_plan(
        tmp_path):
    on_time = planned_state(tmp_path, "on-time.json")
    log(on_time, "Algebra", 0)
    log(on_time, "Algebra", 2, recall=0.8)
    backfilled = planned_state(tmp_path, "backfilled.json")
    log(backfilled, "Algebra", 2, recall=0.8)
    log(backfilled, "Algebra", 0)
    for path in (on_time, backfilled):
        run(["--state", path, "replan", "--today", "3"])
    assert (remaining_plan_bytes(st.load_state(on_time))
            == remaining_plan_bytes(st.load_state(backfilled)))


def test_stage3_studyforge_13_replan_erases_no_history(tmp_path):
    sp = planned_state(tmp_path)
    log(sp, "Algebra", 0)
    before = st.load_state(sp)
    history_before = copy.deepcopy(before["history"])
    past_before = {d: copy.deepcopy(s) for d, s in before["plan"].items()
                   if int(d) < 3}
    run(["--state", sp, "replan", "--today", "3"])
    after = st.load_state(sp)
    assert after["history"] == history_before
    # Every past session record survives; dropped future sessions
    # are kept as superseded rather than deleted.
    for day, sessions in past_before.items():
        kept_ids = {s["session_id"] for s in after["plan"][day]}
        assert {s["session_id"] for s in sessions} <= kept_ids
    all_ids_before = {s["session_id"]
                      for sessions in before["plan"].values()
                      for s in sessions}
    all_ids_after = {s["session_id"]
                     for sessions in after["plan"].values()
                     for s in sessions}
    assert all_ids_before <= all_ids_after


def test_stage3_studyforge_13_diff_attributes_time_passing_only(tmp_path):
    sp = planned_state(tmp_path)
    diff_out = str(tmp_path / "diff.json")
    run(["--state", sp, "replan", "--today", "2",
         "--diff-out", diff_out])
    diff = json.loads(open(diff_out).read())
    assert [s["reason"] for s in diff["stages"]] == list(DIFF_REASONS)
    for reason in ("new-observation", "exam-weight-change",
                   "availability-change"):
        assert stage(diff, reason)["added"] == []
        assert stage(diff, reason)["removed"] == []
    time_stage = stage(diff, "time-passing")
    assert time_stage["added"] == diff["added"]
    assert time_stage["removed"] == diff["removed"]
    # Sessions that fell into the past are removals due to time.
    assert diff["removed"]
    assert all(item["day"] >= 0 for item in diff["removed"])


def test_stage3_studyforge_13_diff_attributes_new_observation(tmp_path):
    # One session a day: the topics compete, so an observation that
    # establishes Algebra moves the remaining allocation.
    sp = planned_state(tmp_path, cap=25)
    log(sp, "Algebra", 0, recall=0.1)
    diff_out = str(tmp_path / "diff.json")
    run(["--state", sp, "replan", "--today", "0",
         "--diff-out", diff_out])
    diff = json.loads(open(diff_out).read())
    for reason in ("time-passing", "exam-weight-change",
                   "availability-change"):
        assert stage(diff, reason)["added"] == []
        assert stage(diff, reason)["removed"] == []
    obs = stage(diff, "new-observation")
    assert obs["added"] == diff["added"]
    assert obs["removed"] == diff["removed"]
    assert obs["added"] or obs["removed"]


def test_stage3_studyforge_13_diff_attributes_exam_weight_change(tmp_path):
    sp = planned_state(tmp_path, cap=25)
    diff_out = str(tmp_path / "diff.json")
    run(["--state", sp, "replan", "--today", "0",
         "--exam-weight", "Midterm:Algebra=5",
         "--diff-out", diff_out])
    diff = json.loads(open(diff_out).read())
    for reason in ("time-passing", "new-observation",
                   "availability-change"):
        assert stage(diff, reason)["added"] == []
        assert stage(diff, reason)["removed"] == []
    weight = stage(diff, "exam-weight-change")
    assert weight["added"] == diff["added"]
    assert weight["removed"] == diff["removed"]
    assert weight["added"] or weight["removed"]
    # The new weight persists in the stored config.
    state = st.load_state(sp)
    binding = [b for ex in state["config"]["exams"]
               for b in ex["topics"] if b["id"] == "algebra"][0]
    assert binding["weight"] == 5.0


def test_stage3_studyforge_13_diff_attributes_availability_change(tmp_path):
    sp = planned_state(tmp_path)
    diff_out = str(tmp_path / "diff.json")
    run(["--state", sp, "replan", "--today", "0",
         "--daily-cap", "25", "--diff-out", diff_out])
    diff = json.loads(open(diff_out).read())
    for reason in ("time-passing", "new-observation",
                   "exam-weight-change"):
        assert stage(diff, reason)["added"] == []
        assert stage(diff, reason)["removed"] == []
    avail = stage(diff, "availability-change")
    assert avail["added"] == diff["added"]
    assert avail["removed"] == diff["removed"]
    assert avail["removed"]
    state = st.load_state(sp)
    assert state["config"]["daily_budget_minutes"] == 25
    # The remaining plan respects the new cap.
    for day, sessions in state["plan"].items():
        pending = [s for s in sessions
                   if s.get("status", "pending") == "pending"]
        assert sum(s["minutes"] for s in pending) <= 25


def test_stage3_studyforge_13_unplanned_study_and_feedback_replay(tmp_path):
    sp = planned_state(tmp_path)
    # Unplanned study counts: it is an actual event even though no
    # planned session matches it.
    log(sp, "Algebra", 1, recall=0.9, minutes=40)
    topic = st.load_state(sp)["topics"]["algebra"]
    assert topic["last_review"] == 1
    assert topic["S"] > initial_stability(3)
    # Feedback alone is recorded and moves nothing.
    log(sp, "Algebra", 2, minutes=10, extra=("--activity", "feedback"))
    after = st.load_state(sp)
    assert after["topics"]["algebra"] == topic
    assert len(after["history"]) == 2
    result = receding_horizon_replan(after, as_of=3)
    assert result["memory"]["algebra"]["last_review"] == 1
    assert all(day >= 3 for days in result["plan"].values()
               for day in days)


def test_stage3_studyforge_13_legacy_state_without_context_replans(tmp_path):
    sp = planned_state(tmp_path)
    state = st.load_state(sp)
    state.pop("replan_context", None)
    st.save_state(state, sp)
    diff_out = str(tmp_path / "diff.json")
    run(["--state", sp, "replan", "--today", "2",
         "--diff-out", diff_out])
    diff = json.loads(open(diff_out).read())
    # Without a previous snapshot the net diff is reported honestly
    # as unattributed instead of inventing a cause.
    assert diff["attribution"] == "unattributed"
    assert diff["stages"] == []
    after = st.load_state(sp)
    assert after["replan_context"]["as_of"] == 2
    assert pending_sessions(after)


def test_stage3_studyforge_13_replan_input_validation(tmp_path):
    sp = planned_state(tmp_path)
    before = open(sp, "rb").read()
    for args in (
        ["replan", "--today", "-1"],
        ["replan", "--today", "0", "--daily-cap", "0"],
        ["replan", "--today", "0", "--exam-weight", "Midterm:Nope=2"],
        ["replan", "--today", "0", "--exam-weight", "Nope:Algebra=2"],
        ["replan", "--today", "0", "--exam-weight", "Midterm:Algebra=0"],
        ["replan", "--today", "0", "--exam-weight", "Algebra=2"],
    ):
        with pytest.raises(SystemExit):
            run(["--state", sp] + args)
    assert open(sp, "rb").read() == before


def test_stage3_studyforge_13_diff_json_is_deterministic(tmp_path):
    sp = planned_state(tmp_path)
    log(sp, "Probability", 1, recall=0.5)
    state = st.load_state(sp)
    first = receding_horizon_replan(state, as_of=2)
    second = receding_horizon_replan(copy.deepcopy(state), as_of=2)
    assert plan_diff_to_json(first["diff"]) == plan_diff_to_json(
        second["diff"])
    assert first["plan"] == second["plan"]
    assert first["objective"] == second["objective"]
    # The library call is pure: the input state is untouched.
    assert state == st.load_state(sp)
    assert os.path.exists(sp)
