"""Unit tests for schedule conflict, fatigue, and deadline diagnostics."""

from __future__ import annotations

import math

import pytest

from studyforge.schedule_diagnostics import ScheduledBlock, diagnose_schedule


def test_clean_balanced_schedule_has_no_issues() -> None:
    blocks = [
        ScheduledBlock("b1", "t1", day_index=0, start_minute=540, end_minute=600, deadline_day=3),
        ScheduledBlock("b2", "t2", day_index=0, start_minute=615, end_minute=675, deadline_day=3),
        ScheduledBlock("b3", "t3", day_index=1, start_minute=540, end_minute=660, deadline_day=4),
    ]
    report = diagnose_schedule(blocks)
    assert report.is_clean
    assert report.total_minutes == 240
    assert report.active_days == 2
    assert report.max_daily_minutes == 120
    assert math.isclose(report.daily_load_cv, 0.0)


def test_detects_overlap_fatigue_and_deadlines() -> None:
    blocks = [
        ScheduledBlock("b1", "t1", day_index=0, start_minute=60, end_minute=150, deadline_day=0),
        ScheduledBlock("b2", "t2", day_index=0, start_minute=140, end_minute=200, deadline_day=None),
        ScheduledBlock("b3", "t3", day_index=2, start_minute=60, end_minute=120, deadline_day=1),
    ]
    report = diagnose_schedule(
        blocks,
        max_consecutive_minutes=120,
        min_break_minutes=10,
        min_deadline_buffer_days=1,
    )
    kinds = {issue.kind for issue in report.issues}
    assert "overlap" in kinds
    assert "fatigue_run" in kinds
    assert "tight_deadline" in kinds
    assert "missed_deadline" in kinds


def test_rejects_invalid_block_and_duplicates() -> None:
    with pytest.raises(ValueError, match="start_minute < end_minute"):
        ScheduledBlock("bad", "t1", day_index=0, start_minute=100, end_minute=100)

    b = ScheduledBlock("dup", "t1", day_index=0, start_minute=0, end_minute=30)
    with pytest.raises(ValueError, match="duplicate block_id"):
        diagnose_schedule([b, b])
