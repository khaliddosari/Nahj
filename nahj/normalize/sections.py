"""Fold captured Banner data into terms, sections and meetings.

Banner's JSON field names are stable across deployments but not universal, so
every read goes through `_first` with a list of candidate keys. When the
university upgrades and a field moves, the fix is adding one string here
rather than rewriting the normaliser.
"""

from __future__ import annotations

import logging
import re
from datetime import time
from typing import Any

from nahj import db
from nahj.ingest.base import latest_payloads
from nahj.normalize import instructors
from nahj.normalize.plans import course_code, upsert_course

log = logging.getLogger(__name__)


def _first(record: dict, *keys: str, default: Any = None) -> Any:
    for key in keys:
        if key in record and record[key] not in (None, ""):
            return record[key]
    return default


def _parse_time(value: Any) -> time | None:
    """Banner gives '0800' or '08:00'."""
    if value in (None, ""):
        return None
    text = re.sub(r"[^\d]", "", str(value))
    if len(text) != 4:
        return None
    try:
        return time(int(text[:2]), int(text[2:]))
    except ValueError:
        return None


def _days_string(meeting: dict) -> str:
    """Banner exposes one boolean per weekday. Fold to a compact string."""
    mapping = [
        ("sunday", "U"), ("monday", "M"), ("tuesday", "T"),
        ("wednesday", "W"), ("thursday", "R"), ("friday", "F"), ("saturday", "S"),
    ]
    return "".join(letter for key, letter in mapping if meeting.get(key))


def upsert_term(code: str, description: str | None = None) -> None:
    season, hijri = _term_parts(code)
    db.execute(
        """
        INSERT INTO term (code, name_ar, hijri_year, season, sections_synced_at)
        VALUES (%s, %s, %s, %s, now())
        ON CONFLICT (code) DO UPDATE
            SET name_ar = COALESCE(EXCLUDED.name_ar, term.name_ar),
                sections_synced_at = now()
        """,
        (code, description, hijri, season),
    )


def _term_parts(code: str) -> tuple[str | None, int | None]:
    """Banner term codes look like YYYYSS: year then semester digit."""
    if not re.fullmatch(r"\d{6}", code or ""):
        return None, None
    year = int(code[:4])
    suffix = code[4:]
    season = {"10": "first", "20": "second", "30": "summer",
              "11": "first", "21": "second", "31": "summer"}.get(suffix)
    return season, year


def run(term: str | None = None) -> dict[str, int]:
    stats = {"sections": 0, "meetings": 0, "unmatched_courses": 0, "unmatched_instructors": 0}

    for row in latest_payloads("banner_terms", "banner:terms"):
        for entry in row["payload"].get("terms", []):
            if isinstance(entry, dict) and entry.get("code"):
                upsert_term(str(entry["code"]), entry.get("description"))

    prefix = f"banner:sections:{term}:" if term else "banner:sections:"
    for row in latest_payloads("banner_sections", prefix):
        payload = row["payload"]
        term_code = str(payload.get("term"))
        upsert_term(term_code)

        for record in payload.get("sections", []):
            section_id = _upsert_section(term_code, record, stats)
            if section_id is None:
                continue
            stats["sections"] += 1
            stats["meetings"] += _upsert_meetings(section_id, record)

    # Mark the newest synced term current so the app knows what "now" means.
    if term:
        db.execute("UPDATE term SET is_current = (code = %s)", (term,))

    log.info("section normalisation: %s", stats)
    return stats


def _upsert_section(term_code: str, record: dict, stats: dict) -> int | None:
    subject = _first(record, "subject", "subjectCode")
    number = _first(record, "courseNumber", "courseNumberDisplay")
    if not subject or not number:
        return None

    code = course_code(str(subject), str(number))
    if not code:
        stats["unmatched_courses"] += 1
        return None

    title = _first(record, "courseTitle", "title")
    credits = _first(record, "creditHours", "creditHourLow")
    course_id = upsert_course(code, title, float(credits) if credits else None)

    instructor_raw = _instructor_name(record)
    instructor_id = None
    if instructor_raw:
        match = instructors.resolve(instructor_raw, "banner_sections", None)
        if match:
            instructor_id = match.instructor_id
        else:
            stats["unmatched_instructors"] += 1

    crn = str(_first(record, "courseReferenceNumber", "crn", default=""))
    if not crn:
        return None

    return db.scalar(
        """
        INSERT INTO section
            (term_code, course_id, crn, section_number, instructor_id, instructor_raw,
             campus, seats_capacity, seats_taken, seats_available, status, observed_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
        ON CONFLICT (term_code, crn) DO UPDATE
            SET course_id       = EXCLUDED.course_id,
                instructor_id   = COALESCE(EXCLUDED.instructor_id, section.instructor_id),
                instructor_raw  = COALESCE(EXCLUDED.instructor_raw, section.instructor_raw),
                seats_capacity  = EXCLUDED.seats_capacity,
                seats_taken     = EXCLUDED.seats_taken,
                seats_available = EXCLUDED.seats_available,
                status          = EXCLUDED.status,
                observed_at     = now()
        RETURNING id
        """,
        (
            term_code,
            course_id,
            crn,
            _first(record, "sequenceNumber", "sectionNumber"),
            instructor_id,
            instructor_raw,
            _first(record, "campusDescription", "campus"),
            _first(record, "maximumEnrollment"),
            _first(record, "enrollment"),
            _first(record, "seatsAvailable"),
            _first(record, "openSection", "status"),
        ),
    )


def _instructor_name(record: dict) -> str | None:
    faculty = record.get("faculty")
    if isinstance(faculty, list) and faculty:
        primary = next((f for f in faculty if f.get("primaryIndicator")), faculty[0])
        return _first(primary, "displayName", "name")
    return _first(record, "instructor", "instructorName")


def _upsert_meetings(section_id: int, record: dict) -> int:
    faculty_meetings = record.get("meetingsFaculty") or record.get("meetingTime") or []
    if isinstance(faculty_meetings, dict):
        faculty_meetings = [faculty_meetings]

    db.execute("DELETE FROM section_meeting WHERE section_id = %s", (section_id,))

    count = 0
    for wrapper in faculty_meetings:
        meeting = wrapper.get("meetingTime", wrapper) if isinstance(wrapper, dict) else {}
        if not meeting:
            continue
        db.execute(
            """
            INSERT INTO section_meeting
                (section_id, days, begin_time, end_time, building, room, meeting_type)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                section_id,
                _days_string(meeting),
                _parse_time(_first(meeting, "beginTime")),
                _parse_time(_first(meeting, "endTime")),
                _first(meeting, "buildingDescription", "building"),
                _first(meeting, "room"),
                _first(meeting, "meetingTypeDescription", "meetingType"),
            ),
        )
        count += 1
    return count
