"""Day arguments are validated the same way by every command.

log, replan and compare-durations already refuse a negative day.
status, what-if, explain and compare used to accept one silently,
and what-if accepted an extra-time day that cannot hold a session
(before today, or past the last exam day) and reported it as a
real no-change answer. These tests pin the consistent refusal.
"""
import os

import pytest

from studyforge import cli

EXAMS = os.path.join(os.path.dirname(__file__), "..", "exams.yaml")


def _planned(tmp_path):
    sp = str(tmp_path / "state.json")
    cli.main(["--state", sp, "plan", "--exams", EXAMS, "--seed", "0"])
    return sp


@pytest.mark.parametrize("argv", [
    ["status", "--today", "-1"],
    ["what-if", "--day", "1", "--extra-minutes", "60", "--today", "-1"],
    ["explain", "--today", "-1"],
    ["compare", "--today", "-1"],
])
def test_negative_today_refused(tmp_path, argv):
    sp = _planned(tmp_path)
    with pytest.raises(SystemExit, match="--today must be 0 or later"):
        cli.main(["--state", sp] + argv)


def test_what_if_day_before_today_refused(tmp_path):
    sp = _planned(tmp_path)
    with pytest.raises(SystemExit, match="before today"):
        cli.main(["--state", sp, "what-if", "--day", "1",
                  "--extra-minutes", "60", "--today", "5"])


def test_what_if_day_past_last_exam_refused(tmp_path):
    sp = _planned(tmp_path)
    with pytest.raises(SystemExit, match="last exam day"):
        cli.main(["--state", sp, "what-if", "--day", "10000",
                  "--extra-minutes", "60", "--today", "0"])


def test_what_if_negative_day_refused(tmp_path):
    sp = _planned(tmp_path)
    with pytest.raises(SystemExit, match="--day must be 0 or later"):
        cli.main(["--state", sp, "what-if", "--day", "-2",
                  "--extra-minutes", "60", "--today", "0"])
