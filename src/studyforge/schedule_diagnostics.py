"""Conflict, fatigue, load-balance, and deadline diagnostics for study plans."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence


@dataclass(frozen=True)
class ScheduledBlock:
    """Single scheduled study session in minutes since epoch or day start."""

    block_id: str
    topic_id: str
    day_index: int
    start_minute: int
    end_minute: int
    deadline_day: int | None = None

    def __post_init__(self) -> None:
        if not self.block_id.strip():
            raise ValueError("block_id must be non-empty")
        if not self.topic_id.strip():
            raise ValueError("topic_id must be non-empty")
        if isinstance(self.day_index, bool) or self.day_index < 0:
            raise ValueError("day_index must be a non-negative integer")
        if isinstance(self.start_minute, bool) or isinstance(self.end_minute, bool):
            raise TypeError("start_minute and end_minute must be integers")
        if self.start_minute < 0 or self.end_minute <= self.start_minute:
            raise ValueError("block must satisfy 0 <= start_minute < end_minute")
        if self.deadline_day is not None and (isinstance(self.deadline_day, bool) or self.deadline_day < 0):
            raise ValueError("deadline_day must be a non-negative integer or None")

    @property
    def duration_minutes(self) -> int:
        return self.end_minute - self.start_minute


@dataclass(frozen=True)
class ScheduleIssue:
    """Single detected conflict, fatigue violation, or deadline warning."""

    kind: str
    severity: str
    day_index: int
    block_ids: tuple[str, ...]
    detail: str


@dataclass(frozen=True)
class ScheduleDiagnosticsReport:
    """Diagnostic summary across a scheduled study plan."""

    n_blocks: int
    total_minutes: int
    active_days: int
    max_daily_minutes: int
    daily_load_cv: float
    issues: tuple[ScheduleIssue, ...]

    @property
    def is_clean(self) -> bool:
        return len(self.issues) == 0


def _daily_cv(daily_totals: Sequence[int]) -> float:
    if len(daily_totals) <= 1:
        return 0.0
    mean = sum(daily_totals) / len(daily_totals)
    if mean <= 0.0:
        return 0.0
    var = sum((x - mean) ** 2 for x in daily_totals) / len(daily_totals)
    return math.sqrt(var) / mean


def diagnose_schedule(
    blocks: Sequence[ScheduledBlock],
    *,
    max_consecutive_minutes: int = 120,
    min_break_minutes: int = 10,
    min_deadline_buffer_days: int = 1,
) -> ScheduleDiagnosticsReport:
    """Inspect a study schedule for overlaps, fatigue runs, and tight deadlines."""
    if max_consecutive_minutes < 1:
        raise ValueError("max_consecutive_minutes must be positive")
    if min_break_minutes < 0:
        raise ValueError("min_break_minutes must be non-negative")
    if min_deadline_buffer_days < 0:
        raise ValueError("min_deadline_buffer_days must be non-negative")

    seen_ids: set[str] = set()
    for blk in blocks:
        if blk.block_id in seen_ids:
            raise ValueError(f"duplicate block_id: {blk.block_id}")
        seen_ids.add(blk.block_id)

    issues: list[ScheduleIssue] = []
    by_day: dict[int, list[ScheduledBlock]] = {}
    for blk in blocks:
        by_day.setdefault(blk.day_index, []).append(blk)
        if blk.deadline_day is not None:
            slack = blk.deadline_day - blk.day_index
            if slack < 0:
                issues.append(
                    ScheduleIssue(
                        kind="missed_deadline",
                        severity="error",
                        day_index=blk.day_index,
                        block_ids=(blk.block_id,),
                        detail=f"Scheduled on day {blk.day_index} after deadline day {blk.deadline_day}.",
                    )
                )
            elif slack < min_deadline_buffer_days:
                issues.append(
                    ScheduleIssue(
                        kind="tight_deadline",
                        severity="warning",
                        day_index=blk.day_index,
                        block_ids=(blk.block_id,),
                        detail=f"Slack of {slack} day(s) is below buffer of {min_deadline_buffer_days}.",
                    )
                )

    daily_totals: list[int] = []
    for day in sorted(by_day):
        day_blocks = sorted(by_day[day], key=lambda b: (b.start_minute, b.end_minute, b.block_id))
        daily_totals.append(sum(b.duration_minutes for b in day_blocks))

        for i in range(len(day_blocks)):
            curr = day_blocks[i]
            for j in range(i + 1, len(day_blocks)):
                nxt = day_blocks[j]
                if nxt.start_minute < curr.end_minute:
                    issues.append(
                        ScheduleIssue(
                            kind="overlap",
                            severity="error",
                            day_index=day,
                            block_ids=(curr.block_id, nxt.block_id),
                            detail=f"Overlap between {curr.block_id} and {nxt.block_id} on day {day}.",
                        )
                    )
                else:
                    break

        run_ids: list[str] = [day_blocks[0].block_id]
        run_minutes = day_blocks[0].duration_minutes
        prev_end = day_blocks[0].end_minute

        for blk in day_blocks[1:]:
            gap = blk.start_minute - prev_end
            if gap < min_break_minutes:
                run_ids.append(blk.block_id)
                run_minutes += blk.duration_minutes
            else:
                if run_minutes > max_consecutive_minutes:
                    issues.append(
                        ScheduleIssue(
                            kind="fatigue_run",
                            severity="warning",
                            day_index=day,
                            block_ids=tuple(run_ids),
                            detail=f"Run of {run_minutes} min exceeds limit of {max_consecutive_minutes} min.",
                        )
                    )
                run_ids = [blk.block_id]
                run_minutes = blk.duration_minutes
            prev_end = max(prev_end, blk.end_minute)

        if run_minutes > max_consecutive_minutes:
            issues.append(
                ScheduleIssue(
                    kind="fatigue_run",
                    severity="warning",
                    day_index=day,
                    block_ids=tuple(run_ids),
                    detail=f"Run of {run_minutes} min exceeds limit of {max_consecutive_minutes} min.",
                )
            )

    issues.sort(key=lambda item: (item.severity, item.day_index, item.kind, item.block_ids))

    return ScheduleDiagnosticsReport(
        n_blocks=len(blocks),
        total_minutes=sum(daily_totals),
        active_days=len(daily_totals),
        max_daily_minutes=max(daily_totals, default=0),
        daily_load_cv=_daily_cv(daily_totals),
        issues=tuple(issues),
    )
