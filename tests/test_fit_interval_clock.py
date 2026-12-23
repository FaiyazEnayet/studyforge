"""Fit intervals measure from the last effective review.

Feedback alone, an unknown outcome, a failed retrieval, and a
reread change nothing in the memory state, so none of them may
restart the clock a stability fit measures recall against. Before
the fix, a feedback entry the day before each retrieval made a
10-day interval read as 1 day and fitted stability came out ten
times too small.
"""

import math

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.evaluations import _observations_for
from studyforge.models import get_model
from studyforge.models.base import HistoryEvent, _usable_pairs


def _state_with(history):
    config = st.validate_config({"exams": [{
        "name": "Final", "day": 120,
        "topics": [{"name": "Limits", "difficulty": 3,
                    "weight": 1.0}]}]})
    state = st.new_state(config)
    state["history"] = [
        {"event_id": f"e{i}", "day": day, "topic": "limits",
         "minutes": 25, "recall": recall, "activity": kind,
         "activity_explicit": True}
        for i, (day, kind, recall) in enumerate(history)]
    return state


def test_feedback_does_not_restart_the_fit_clock():
    history = [(0, "learn", None)]
    for cycle in range(3):
        history.append((9 + 10 * cycle, "feedback", None))
        history.append((10 + 10 * cycle, "retrieval", 0.5))
    replayed = st.replay_topic_events(_state_with(history), "limits")
    # Three (10 days, 0.5) pairs fit S = 10 / ln 2 exactly. The
    # old clock read (1, 0.5) pairs and fitted a tenth of that.
    assert replayed["n_fit_pairs"] == 3
    assert replayed["S_fit"] == pytest.approx(10.0 / math.log(2))
    assert replayed["S"] == pytest.approx(10.0 / math.log(2))
    intervals = [r["interval"] for r in replayed["trace"]
                 if r["activity"] == "retrieval"]
    assert intervals == [10, 10, 10]


def test_unknown_failure_and_reread_do_not_restart_the_clock():
    history = [
        (0, "learn", None),
        (4, "retrieval", None),      # unknown outcome
        (6, "learn", None),          # reread of an established topic
        (8, "retrieval", 0.0),       # failed retrieval
        (10, "retrieval", 0.5),      # measured from day 0, not day 8
        (18, "retrieval", 0.0),      # measured from day 10
        (20, "retrieval", 0.5),      # measured from day 10, not 18
    ]
    replayed = st.replay_topic_events(_state_with(history), "limits")
    by_day = {r["day"]: r for r in replayed["trace"]}
    assert by_day[8]["interval"] == 8
    assert by_day[10]["interval"] == 10
    assert by_day[18]["interval"] == 8
    assert by_day[20]["interval"] == 10
    assert replayed["last_review"] == 20


def test_model_pairs_and_fit_ignore_a_failed_clock_reset():
    events = [HistoryEvent(0, None)]
    for cycle in range(3):
        events.append(HistoryEvent(9 + 10 * cycle, 0.0))
        events.append(HistoryEvent(10 + 10 * cycle, 0.5))
    assert _usable_pairs(events) == [
        (9.0, 0.0), (10.0, 0.5)] * 3
    # A trailing failed retrieval stamps nothing, so the fitted
    # state still counts elapsed time from the last success.
    fitted = get_model("exponential").fit(
        [HistoryEvent(0, None), HistoryEvent(9, 0.0)])
    assert fitted.last_review == 0
    fitted = get_model("exponential").fit(events)
    assert fitted.last_review == 30


def test_personalization_observations_use_the_effective_clock():
    events = [HistoryEvent(0, None), HistoryEvent(9, 0.0),
              HistoryEvent(10, 0.5)]
    observations = _observations_for("limits", "Final", events)
    assert [(o.interval, o.recall) for o in observations] == [
        (9.0, 0.0), (10.0, 0.5)]


def test_cli_calibration_reports_the_effective_interval_fit(
        tmp_path, capsys):
    history = [(0, "learn", None)]
    for cycle in range(14):
        history.append((9 + 10 * cycle, "feedback", None))
        history.append((10 + 10 * cycle, "retrieval", 0.5))
    state = _state_with(history)
    path = str(tmp_path / "state.json")
    st.save_state(state, path)
    cli.main(["--state", path, "calibration"])
    out = capsys.readouterr().out
    # Fourteen (10, 0.5) reports clear the effective-sample bar; the
    # shrunk fit lands well above the difficulty default of 1.0.
    # The old 1-day intervals fitted near 1.44 before shrinkage.
    assert "Limits: S " in out
    reported = float(out.split("Limits: S ")[1].split(" ")[0])
    assert reported > 4.0
