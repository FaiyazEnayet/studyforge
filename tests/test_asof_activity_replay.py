"""As-of replay must credit only what each logged activity can support.

Scenario: a difficulty-3 topic (initial stability 1.0 day) is learned
on day 0, has one non-learning event on day 9, and a successful
retrieval on day 12, bound to a day-10 Midterm and a day-20 Final.
As of the Midterm only the day-0 acquisition exists, so Midterm
recall is exp(-10 / 1.0). The pre-fix as-of replay dropped the
activity kind, replayed every entry as a plain review, and read the
Midterm recall as about 0.778: the acquisition doubled stability and
the day-9 non-event stamped a fresh review the day before the exam.
"""
import math

import pytest

from studyforge import cli, state as st
from studyforge.planner import PlanTopic, simulate

MIDTERM_RECALL = math.exp(-10.0)
FINAL_RECALL = math.exp(-8.0 / 1.5)


def _topic(history):
    return PlanTopic(
        "t", [("Midterm", 1.0, 10), ("Final", 1.0, 20)],
        S=1.5, last_review=12, difficulty=3, history=history)


@pytest.mark.parametrize("kind,recall", [
    ("feedback", None),
    ("feedback", 0.9),
    ("learn", None),            # a reread
    ("worked-example", None),   # another worked example
    ("retrieval", None),        # unknown outcome
    ("explain", None),
    ("practice-problem", None),
    ("retrieval", 0.0),         # failed retrieval
])
def test_non_learning_event_does_not_move_asof_state(kind, recall):
    topic = _topic([
        (0, None, "learn", 25),
        (9, recall, kind, 25),
        (12, 0.5, "retrieval", 25),
    ])
    _, (midterm, final) = simulate(topic, [])
    assert midterm == pytest.approx(MIDTERM_RECALL)
    assert final == pytest.approx(FINAL_RECALL)


def test_acquisition_establishes_without_doubling_asof():
    topic = _topic([(0, None, "learn", 25), (12, 0.5, "retrieval", 25)])
    _, (midterm, _) = simulate(topic, [])
    assert midterm == pytest.approx(MIDTERM_RECALL)


def test_same_day_learn_and_retrieval_history_does_not_crash():
    # Logged retrieval-first in the ledger; canonical order replays
    # the acquisition first and the same-day retrieval is recorded
    # only, so as of the day-5 exam stability is still 1.0 from day 1.
    topic = PlanTopic(
        "t", [("Midterm", 1.0, 5), ("Final", 1.0, 20)],
        S=1.5, last_review=12, difficulty=3,
        history=[(1, 0.5, "retrieval", 25), (1, None, "learn", 25),
                 (12, 0.5, "retrieval", 25)])
    _, (midterm, _) = simulate(topic, [])
    assert midterm == pytest.approx(math.exp(-4.0))


def test_same_day_kindless_history_does_not_crash():
    topic = PlanTopic(
        "t", [("Midterm", 1.0, 5), ("Final", 1.0, 20)],
        S=2.0, last_review=12, difficulty=3,
        history=[(1, None), (1, 0.5), (12, 0.5)])
    _, recalls = simulate(topic, [])
    assert all(0.0 <= r <= 1.0 for r in recalls)


def test_asof_state_uses_fitted_stability_from_before_the_exam():
    # Three retrievals at 10-day intervals with recall 0.5 fit
    # S = 10 / ln 2 before the day-35 exam; the day-50 retrieval must
    # not leak in, and the transition-grown stability must not stand
    # in for the fitted value the stored state carried at the time.
    history = [(0, None, "learn", 25),
               (10, 0.5, "retrieval", 25),
               (20, 0.5, "retrieval", 25),
               (30, 0.5, "retrieval", 25),
               (50, 0.5, "retrieval", 25)]
    topic = PlanTopic(
        "t", [("Midterm", 1.0, 35), ("Final", 1.0, 60)],
        S=14.0, last_review=50, difficulty=3, history=history)
    _, (midterm, _) = simulate(topic, [])
    assert midterm == pytest.approx(math.exp(-5.0 / (10.0 / math.log(2))))


def _state_with_history(entries, S=1.5, last_review=12):
    config = {
        "exams": [
            {"name": "Midterm", "day": 10, "topics": [
                {"name": "Probability", "difficulty": 3, "weight": 1.0}]},
            {"name": "Final", "day": 20, "topics": [
                {"name": "Probability", "difficulty": 3, "weight": 1.0}]},
        ],
        "rest_days": [], "daily_budget_minutes": 120,
        "session_minutes": 25,
    }
    state = st.new_state(config)
    state["history"] = entries
    state["topics"]["probability"]["S"] = S
    state["topics"]["probability"]["last_review"] = last_review
    return state


def _entry(day, activity, recall, explicit=True):
    return {"event_id": f"e{day}-{activity}", "day": day,
            "topic": "probability", "minutes": 25, "interval": None,
            "recall": recall, "activity": activity,
            "activity_explicit": explicit, "item": None,
            "assistance": False, "feedback": False}


def test_readiness_past_exam_ignores_non_learning_events():
    state = _state_with_history([
        _entry(0, "learn", None),
        _entry(9, "feedback", None),
        _entry(12, "retrieval", 0.5),
    ])
    ready = st.readiness(state, today=13)
    assert ready["Midterm"]["readiness"] == pytest.approx(MIDTERM_RECALL)
    assert ready["Final"]["readiness"] == pytest.approx(FINAL_RECALL)


def test_plan_topics_carry_activity_kind_from_the_ledger():
    state = _state_with_history([
        _entry(0, "learn", None, explicit=False),
        _entry(9, "feedback", None),
        _entry(12, "retrieval", 0.5),
    ])
    topic = cli._plan_topics(state)[0]
    _, (midterm, _) = simulate(topic, [])
    assert midterm == pytest.approx(MIDTERM_RECALL)


def test_calibration_feedback_with_recall_is_not_an_observation(
        tmp_path, capsys):
    state = _state_with_history([
        _entry(0, "learn", None),
        _entry(9, "feedback", 0.5),
        _entry(12, "retrieval", 0.5),
    ], S=1.5, last_review=12)
    path = str(tmp_path / "state.json")
    st.save_state(state, path)
    cli.main(["--state", path, "calibration"])
    out = capsys.readouterr().out
    # Only the day-12 retrieval is a recall observation.
    assert "1 reports" in out
