"""RFC 5545 iCalendar export of a study plan.

A plan only helps if it reaches the calendar a student actually
opens. This module renders the live sessions as a standard
``.ics`` file that Google Calendar, Apple Calendar, Outlook, and
Thunderbird import directly, with no third-party dependency.

Times are floating local times: the plan knows a date and a start
time of day, not a timezone, so no timezone is invented. A session
block starts at ``start_time`` each day, sessions run back to back
with ``break_minutes`` between them, and a day whose block would
run past midnight is refused rather than wrapped into the next
date, because the plan never scheduled it there.

Event UIDs are deterministic hashes of the session identity, so
re-exporting an unchanged plan produces the same UIDs and a
calendar import updates events instead of duplicating them.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

# RFC 5545 lines are at most 75 octets, folded with CRLF + one space.
_MAX_LINE_OCTETS = 75
_START_TIME = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
# C0 controls other than tab have no place in calendar text; tab is
# kept. CR and LF are handled by escaping before this runs.
_CONTROLS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


@dataclass(frozen=True)
class CalendarSession:
    """One planned session to place on a calendar."""

    day: int
    topic: str
    minutes: int
    exams: tuple[str, ...] = ()

    def __post_init__(self):
        if isinstance(self.day, bool) or not isinstance(self.day, int):
            raise ValueError(
                f"day must be an integer offset, got {self.day!r}")
        if self.day < 0:
            raise ValueError(f"day must be 0 or later, got {self.day}")
        if not isinstance(self.topic, str) or not self.topic.strip():
            raise ValueError(
                f"topic must be a non-empty name, got {self.topic!r}")
        if isinstance(self.minutes, bool) or not isinstance(
                self.minutes, int):
            raise ValueError(
                f"minutes must be an integer, got {self.minutes!r}")
        if self.minutes <= 0:
            raise ValueError(
                f"minutes must be positive, got {self.minutes}")
        exams = tuple(self.exams)
        for exam in exams:
            if not isinstance(exam, str) or not exam.strip():
                raise ValueError(
                    f"exam names must be non-empty, got {exam!r}")
        object.__setattr__(self, "exams", exams)


def parse_start_time(value: str) -> tuple[int, int]:
    """An ``HH:MM`` 24-hour start time as ``(hour, minute)``."""
    if not isinstance(value, str):
        raise ValueError(
            f"start time must be HH:MM, got {value!r}")
    match = _START_TIME.match(value.strip())
    if not match:
        raise ValueError(
            f"start time must be HH:MM in 24-hour time, got {value!r}")
    return int(match.group(1)), int(match.group(2))


def escape_text(value: str) -> str:
    """Escape a value for an RFC 5545 TEXT property."""
    text = _CONTROLS.sub("", str(value))
    text = text.replace("\\", "\\\\")
    text = text.replace(";", "\\;").replace(",", "\\,")
    text = text.replace("\r\n", "\\n").replace("\r", "\\n")
    return text.replace("\n", "\\n")


def fold_line(line: str) -> list[str]:
    """Fold one logical line to at most 75 octets per physical line.

    Folding never splits a multi-byte UTF-8 character: the cut
    backs off to the last whole character that fits.
    """
    raw = line.encode("utf-8")
    if len(raw) <= _MAX_LINE_OCTETS:
        return [line]
    parts = []
    budget = _MAX_LINE_OCTETS
    while raw:
        cut = min(budget, len(raw))
        while cut > 0:
            try:
                chunk = raw[:cut].decode("utf-8")
                break
            except UnicodeDecodeError:
                cut -= 1
        else:  # pragma: no cover - a character is at most 4 octets
            raise ValueError("cannot fold line within 75 octets")
        parts.append(chunk if not parts else " " + chunk)
        raw = raw[cut:]
        budget = _MAX_LINE_OCTETS - 1  # the continuation space
    return parts


def _uid(session: CalendarSession, when: date, occurrence: int) -> str:
    identity = json.dumps(
        [
            when.isoformat(),
            session.day,
            session.topic,
            list(session.exams),
            session.minutes,
            occurrence,
        ],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    return f"{digest[:32]}@studyforge"


def build_icalendar(sessions, day0: date, *,
                    start_time: str = "09:00",
                    break_minutes: int = 5,
                    dtstamp: datetime | None = None,
                    calendar_name: str = "StudyForge study plan") -> str:
    """Render sessions as an iCalendar document (CRLF line endings).

    ``day0`` is the calendar date of plan day 0. Sessions keep the
    order given within each day. ``dtstamp`` defaults to now in
    UTC; tests pass it explicitly for a deterministic document.
    """
    if not isinstance(day0, date) or isinstance(day0, datetime):
        raise ValueError(f"day0 must be a date, got {day0!r}")
    if isinstance(break_minutes, bool) or not isinstance(
            break_minutes, int):
        raise ValueError(
            f"break minutes must be an integer, got {break_minutes!r}")
    if break_minutes < 0 or break_minutes > 240:
        raise ValueError(
            f"break minutes must be between 0 and 240, "
            f"got {break_minutes}")
    if not isinstance(calendar_name, str) or not calendar_name.strip():
        raise ValueError(
            f"calendar name must be non-empty, got {calendar_name!r}")
    hour, minute = parse_start_time(start_time)
    if dtstamp is None:
        stamp = datetime.now(timezone.utc)
    elif not isinstance(dtstamp, datetime) or dtstamp.tzinfo is None:
        raise ValueError(
            "dtstamp must be a timezone-aware datetime, "
            f"got {dtstamp!r}")
    else:
        stamp = dtstamp.astimezone(timezone.utc)
    stamp_text = stamp.strftime("%Y%m%dT%H%M%SZ")

    ordered = sorted(enumerate(sessions),
                       key=lambda pair: (pair[1].day, pair[0]))
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//StudyForge//Study Plan//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{escape_text(calendar_name.strip())}",
    ]
    seen: dict[tuple, int] = {}
    cursor_day: int | None = None
    cursor = 0  # minutes after midnight on cursor_day
    for _, session in ordered:
        if not isinstance(session, CalendarSession):
            raise ValueError(
                f"sessions must be CalendarSession, got {session!r}")
        if session.day != cursor_day:
            cursor_day = session.day
            cursor = hour * 60 + minute
        start = cursor
        end = start + session.minutes
        if end > 24 * 60:
            raise ValueError(
                f"day {session.day} sessions run past midnight from a "
                f"{start_time} start; choose an earlier --start-time "
                f"or a shorter --break-minutes")
        try:
            when = day0 + timedelta(days=session.day)
            end_when = when + timedelta(days=1) if end == 24 * 60 else when
        except OverflowError:
            raise ValueError(
                f"day {session.day} is past the last representable "
                f"date from {day0.isoformat()}") from None
        end_clock = 0 if end == 24 * 60 else end
        key = (session.day, session.topic, session.exams,
               session.minutes)
        occurrence = seen.get(key, 0)
        seen[key] = occurrence + 1
        exams = ", ".join(session.exams)
        summary = f"Study: {session.topic}"
        if exams:
            summary += f" ({exams})"
        description = (
            f"{session.minutes} minute study session, "
            f"plan day {session.day}.")
        if exams:
            description += f" For: {exams}."
        lines += [
            "BEGIN:VEVENT",
            f"UID:{_uid(session, when, occurrence)}",
            f"DTSTAMP:{stamp_text}",
            f"DTSTART:{when:%Y%m%d}T{start // 60:02d}{start % 60:02d}00",
            f"DTEND:{end_when:%Y%m%d}T{end_clock // 60:02d}"
            f"{end_clock % 60:02d}00",
            f"SUMMARY:{escape_text(summary)}",
            f"DESCRIPTION:{escape_text(description)}",
            "CATEGORIES:StudyForge",
            "STATUS:CONFIRMED",
            "TRANSP:OPAQUE",
            "SEQUENCE:0",
            "END:VEVENT",
        ]
        cursor = end + break_minutes
    lines.append("END:VCALENDAR")
    physical: list[str] = []
    for line in lines:
        physical.extend(fold_line(line))
    return "\r\n".join(physical) + "\r\n"
