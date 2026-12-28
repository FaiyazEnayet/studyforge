import csv
import os
from datetime import date, datetime, timezone

import pytest

from studyforge import cli
from studyforge import state as st
from studyforge.icalendar import (
    CalendarSession,
    build_icalendar,
    escape_text,
    fold_line,
    parse_start_time,
)

EXAMS = os.path.join(os.path.dirname(__file__), "..", "exams.yaml")
STAMP = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)


def unfold(text):
    return text.replace("\r\n ", "")


def test_sessions_run_back_to_back_with_breaks():
    text = build_icalendar(
        [CalendarSession(0, "Rotation", 25, ("Physics I Midterm",)),
         CalendarSession(0, "Kinematics", 25),
         CalendarSession(2, "Rotation", 50)],
        date(2026, 12, 28), start_time="09:00", break_minutes=5,
        dtstamp=STAMP)
    assert text.startswith("BEGIN:VCALENDAR\r\n")
    assert text.endswith("END:VCALENDAR\r\n")
    assert "DTSTART:20261228T090000" in text
    assert "DTEND:20261228T092500" in text
    assert "DTSTART:20261228T093000" in text
    assert "DTSTART:20261230T090000" in text
    assert "DTEND:20261230T095000" in text
    assert "SUMMARY:Study: Rotation (Physics I Midterm)" in text
    assert "DTSTAMP:20261228T120000Z" in text


def test_uids_are_stable_and_duplicates_distinct():
    sessions = [CalendarSession(0, "Rotation", 25),
                CalendarSession(0, "Rotation", 25)]
    first = build_icalendar(sessions, date(2026, 12, 28),
                            dtstamp=STAMP)
    second = build_icalendar(sessions, date(2026, 12, 28),
                             dtstamp=STAMP)
    assert first == second
    uids = [line for line in first.split("\r\n")
            if line.startswith("UID:")]
    assert len(uids) == 2 and uids[0] != uids[1]


def test_text_escaping_and_control_stripping():
    assert escape_text("a,b;c\\d\ne\r\nf\x07g") == \
        "a\\,b\\;c\\\\d\\ne\\nfg"
    text = build_icalendar(
        [CalendarSession(0, "Limits, part 1; review", 25,
                         ("Calc, Final",))],
        date(2026, 12, 28), dtstamp=STAMP)
    assert "SUMMARY:Study: Limits\\, part 1\\; review " \
           "(Calc\\, Final)" in unfold(text)


def test_folding_never_exceeds_75_octets_or_splits_utf8():
    topic = "Thermodynamics " + "é" * 60
    text = build_icalendar([CalendarSession(0, topic, 25)],
                           date(2026, 12, 28), dtstamp=STAMP)
    for line in text.split("\r\n"):
        assert len(line.encode("utf-8")) <= 75
    assert topic in unfold(text)
    assert fold_line("x" * 75) == ["x" * 75]
    assert fold_line("x" * 76) == ["x" * 75, " x"]


def test_midnight_end_rolls_to_next_date():
    text = build_icalendar([CalendarSession(0, "Rotation", 60)],
                           date(2026, 12, 28), start_time="23:00",
                           dtstamp=STAMP)
    assert "DTEND:20261229T000000" in text
    assert "T240000" not in text


def test_past_midnight_and_bad_inputs_refused():
    with pytest.raises(ValueError, match="past midnight"):
        build_icalendar(
            [CalendarSession(0, "Rotation", 25),
             CalendarSession(0, "Kinematics", 25)],
            date(2026, 12, 28), start_time="23:30", dtstamp=STAMP)
    for bad in ("24:00", "9:60", "nine", "09:00:00", ""):
        with pytest.raises(ValueError):
            parse_start_time(bad)
    assert parse_start_time("23:59") == (23, 59)
    with pytest.raises(ValueError):
        CalendarSession(-1, "Rotation", 25)
    with pytest.raises(ValueError):
        CalendarSession(0, "Rotation", True)
    with pytest.raises(ValueError):
        CalendarSession(0, "  ", 25)
    with pytest.raises(ValueError):
        build_icalendar([], date(2026, 12, 28), break_minutes=-1)
    with pytest.raises(ValueError):
        build_icalendar([], date(2026, 12, 28),
                        dtstamp=datetime(2026, 12, 28))


def test_empty_plan_is_a_valid_empty_calendar():
    text = build_icalendar([], date(2026, 12, 28), dtstamp=STAMP)
    assert "BEGIN:VEVENT" not in text
    assert text.count("BEGIN:VCALENDAR") == 1


def planned_state(tmp_path):
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", EXAMS])
    return sp


def test_cli_export_ics_uses_display_names_and_live_sessions(tmp_path):
    sp = planned_state(tmp_path)
    state = st.load_state(sp)
    topic = sorted(state["topics"])[0]
    state["plan"] = {
        "0": [{"topic": topic, "minutes": 25, "status": "pending"},
              {"topic": topic, "minutes": 25, "status": "skipped"}],
    }
    st.save_state(state, sp)
    out = str(tmp_path / "plan.ics")
    cli.main(["--state", sp, "export", "--format", "ics",
              "--out", out, "--start-time", "18:30",
              "--break-minutes", "10"])
    with open(out, newline="") as f:
        text = f.read()
    assert text.count("BEGIN:VEVENT") == 1
    assert "T183000" in text
    assert state["topics"][topic]["name"] in unfold(text)


def test_cli_export_refuses_state_path_and_ics_flags_on_csv(tmp_path):
    sp = planned_state(tmp_path)
    before = open(sp).read()
    with pytest.raises(SystemExit, match="state file"):
        cli.main(["--state", sp, "export", "--format", "csv",
                  "--out", sp])
    assert open(sp).read() == before
    with pytest.raises(SystemExit, match="ics"):
        cli.main(["--state", sp, "export", "--format", "csv",
                  "--out", str(tmp_path / "plan.csv"),
                  "--start-time", "09:00"])


def test_cli_csv_cells_cannot_become_formulas(tmp_path):
    sp = planned_state(tmp_path)
    state = st.load_state(sp)
    # A topic ID is a slug, so the formula risk rides on the exam
    # name, which is free user text.
    state["config"]["exams"][0]["name"] = "=2+5+cmd|' /C calc'!A0"
    topic = state["config"]["exams"][0]["topics"][0]["id"]
    state["plan"] = {"0": [{"topic": topic, "minutes": 25,
                            "status": "pending"}]}
    st.save_state(state, sp)
    out = str(tmp_path / "plan.csv")
    cli.main(["--state", sp, "export", "--format", "csv",
              "--out", out])
    with open(out) as f:
        rows = list(csv.DictReader(f))
    assert rows[0]["exam"].startswith("'=")


def test_uids_distinguish_commas_and_delimiters_in_identity():
    sessions = [
        CalendarSession(0, "Rotation", 25, ("A,B",)),
        CalendarSession(0, "Rotation", 25, ("A", "B")),
        CalendarSession(0, "Rotation", 25, ("A, B",)),
        CalendarSession(0, "Rotation", 25, ("A", " B")),
        CalendarSession(0, "A\x1fB", 25, ("C",)),
        CalendarSession(0, "A", 25, ("B\x1fC",)),
    ]
    first = build_icalendar(sessions, date(2026, 12, 28), dtstamp=STAMP)
    second = build_icalendar(sessions, date(2026, 12, 28), dtstamp=STAMP)
    assert first == second
    uids = [
        line for line in unfold(first).split("\r\n")
        if line.startswith("UID:")
    ]
    assert len(uids) == len(sessions)
    assert len(set(uids)) == len(sessions)
