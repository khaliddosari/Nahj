"""Fold scraped ratings into instructor records.

Scores from both sources are stored side by side, never blended. unirate uses
percentages over one population, qeeem uses its own scale over another, and
averaging them produces a number nobody can defend when a student asks where
it came from. The app shows both, with counts and timestamps.
"""

from __future__ import annotations

import logging

from nahj import db
from nahj.ingest.base import latest_payloads
from nahj.normalize import instructors

log = logging.getLogger(__name__)


def _insert_rating(
    instructor_id: int,
    source: str,
    external_id: str | None,
    score_five: float | None,
    raw_score: str | None,
    raw_scale: str,
    review_count: int | None,
    url: str | None,
) -> bool:
    """Append a rating observation, but only when something actually changed.

    Weekly crons on a slow-moving dataset would otherwise pile up identical
    rows and make the history useless.
    """
    latest = db.query_one(
        """
        SELECT score, review_count FROM instructor_rating
         WHERE instructor_id = %s AND source = %s
         ORDER BY observed_at DESC LIMIT 1
        """,
        (instructor_id, source),
    )
    if latest is not None:
        same_score = (
            latest["score"] is None and score_five is None
        ) or (
            latest["score"] is not None
            and score_five is not None
            and abs(float(latest["score"]) - score_five) < 0.005
        )
        if same_score and latest["review_count"] == review_count:
            return False

    db.execute(
        """
        INSERT INTO instructor_rating
            (instructor_id, source, external_id, score, raw_score, raw_scale, review_count, url)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (instructor_id, source, external_id, score_five, raw_score, raw_scale, review_count, url),
    )
    return True


def run_unirate() -> dict[str, int]:
    stats = {"seen": 0, "matched": 0, "new_instructors": 0, "ratings": 0, "flagged": 0}

    for row in latest_payloads("unirate", "unirate:doctor:"):
        payload = row["payload"]
        name = payload.get("raw_name")
        if not name:
            continue
        stats["seen"] += 1

        match = instructors.resolve(
            name, "unirate", payload.get("external_id"), payload.get("department")
        )
        if not match:
            continue
        stats["matched"] += 1
        stats["new_instructors"] += int(match.created)
        stats["flagged"] += int(match.needs_review)

        if _insert_rating(
            match.instructor_id,
            "unirate",
            payload.get("external_id"),
            payload.get("score_five"),
            str(payload.get("score_percent")) if payload.get("score_percent") is not None else None,
            "percent",
            payload.get("review_count"),
            payload.get("url") or row["url"],
        ):
            stats["ratings"] += 1

    log.info("unirate normalisation: %s", stats)
    return stats


def run_qeeem() -> dict[str, int]:
    stats = {"seen": 0, "matched": 0, "new_instructors": 0, "ratings": 0, "flagged": 0}

    for row in latest_payloads("qeeem", "qeeem:lecturer:"):
        payload = row["payload"]
        name = payload.get("raw_name")
        if not name:
            continue
        stats["seen"] += 1

        match = instructors.resolve(
            name, "qeeem", payload.get("external_id"), payload.get("department")
        )
        if not match:
            continue
        stats["matched"] += 1
        stats["new_instructors"] += int(match.created)
        stats["flagged"] += int(match.needs_review)

        if _insert_rating(
            match.instructor_id,
            "qeeem",
            payload.get("external_id"),
            payload.get("score_five"),
            str(payload.get("score_raw")) if payload.get("score_raw") is not None else None,
            "inferred",
            payload.get("review_count"),
            row["url"],
        ):
            stats["ratings"] += 1

    log.info("qeeem normalisation: %s", stats)
    return stats


def run() -> dict[str, dict[str, int]]:
    return {"unirate": run_unirate(), "qeeem": run_qeeem()}
