"""Turn scraped study-plan HTML into the catalog tables.

Two things here are load-bearing:

1. Course codes arrive in Arabic on some pages and Latin on others. 'عال 1110'
   and 'CS 1110' are the same course, and if we get that wrong the whole
   prerequisite graph is nonsense. SUBJECT_ALIASES is the single place that
   mapping lives.

2. Prerequisite cells are free text: 'عال 1110', 'عال 1110 + عال 1120',
   'عال 1110 أو عال 1130', 'اجتياز 90 ساعة'. We parse the common shapes
   deterministically and flag the rest for review rather than guessing. An
   LLM pass can pick up the flagged remainder later, cheaply, because there
   will only be a handful.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

from nahj import db
from nahj.ingest.base import latest_payloads
from nahj.ingest.plans_sharepoint import DEPARTMENT_PAGES, normalise_digits

log = logging.getLogger(__name__)

# Arabic subject prefixes to canonical Latin subject codes.
SUBJECT_ALIASES: dict[str, str] = {
    "عال": "CS",
    "حال": "CS",
    "حاسب": "CS",
    "cs": "CS",
    "csc": "CS",
    "نظم": "IS",
    "is": "IS",
    "تقن": "IT",
    "it": "IT",
    "درم": "IST",
    "معل": "IST",
    "ist": "IST",
    "ريض": "MATH",
    "math": "MATH",
    "حصء": "STAT",
    "stat": "STAT",
    "نجل": "ENG",
    "eng": "ENG",
}

AND_SPLIT_RE = re.compile(r"\s*(?:\+|،|,|&|\bو\b(?!\s*أو))\s*")
OR_SPLIT_RE = re.compile(r"\s*(?:\bأو\b|\bاو\b|\bor\b|/)\s*")
CODE_RE = re.compile(r"([A-Za-z]{2,4}|[ء-ي]{2,6})\s*[-\s]?\s*(\d{3,4})")
CREDIT_RULE_RE = re.compile(r"(?:اجتياز|إتمام|انهاء|إنهاء|completion of)?\s*(\d{2,3})\s*(?:ساعة|ساعات|hours?|credit)")
LEVEL_RULE_RE = re.compile(r"المستوى\s*(\d{1,2})")

NO_PREREQ_MARKERS = {"", "-", "--", "لا يوجد", "لايوجد", "none", "n/a", "لا شيء"}


def canonical_subject(raw: str) -> str | None:
    key = raw.strip().lower()
    if key in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[key]
    # Latin codes we have not seen before are still usable as-is.
    if re.fullmatch(r"[a-z]{2,4}", key):
        return key.upper()
    return None


def course_code(subject_raw: str, number: str) -> str | None:
    subject = canonical_subject(subject_raw)
    if not subject:
        return None
    return f"{subject}{number}"


@dataclass(slots=True)
class PrereqGroup:
    """One ANDed clause. `options` are ORed within it."""

    options: list[str] = field(default_factory=list)
    min_credits: float | None = None
    min_level: int | None = None


@dataclass(slots=True)
class PrereqParse:
    groups: list[PrereqGroup] = field(default_factory=list)
    unparsed: str | None = None

    @property
    def ok(self) -> bool:
        return bool(self.groups) and self.unparsed is None


def parse_prerequisites(raw: str | None) -> PrereqParse:
    """Parse a prerequisite cell into AND-groups of OR-options.

    Returns an empty parse for 'no prerequisite'. Sets `unparsed` when part of
    the text could not be understood, which flags the row for human review
    instead of silently dropping a rule.
    """
    if raw is None:
        return PrereqParse()

    text = normalise_digits(str(raw)).strip()
    if text.lower() in NO_PREREQ_MARKERS:
        return PrereqParse()

    result = PrereqParse()
    leftovers: list[str] = []

    for clause in AND_SPLIT_RE.split(text):
        clause = clause.strip()
        if not clause or clause.lower() in NO_PREREQ_MARKERS:
            continue

        group = PrereqGroup()

        level_match = LEVEL_RULE_RE.search(clause)
        if level_match:
            group.min_level = int(level_match.group(1))

        # A credit rule only counts when there is no course code in the clause,
        # otherwise '90' in a course number would be read as an hour threshold.
        if not CODE_RE.search(clause):
            credit_match = CREDIT_RULE_RE.search(clause)
            if credit_match:
                group.min_credits = float(credit_match.group(1))

        for option in OR_SPLIT_RE.split(clause):
            match = CODE_RE.search(option)
            if not match:
                continue
            code = course_code(match.group(1), match.group(2))
            if code:
                group.options.append(code)

        if group.options or group.min_credits or group.min_level:
            result.groups.append(group)
        else:
            leftovers.append(clause)

    if leftovers:
        result.unparsed = " | ".join(leftovers)
    return result


def parse_credits(raw: str) -> float | None:
    match = re.search(r"\d+(?:\.\d+)?", normalise_digits(raw or ""))
    return float(match.group()) if match else None


def upsert_course(code: str, title: str | None, credits: float | None) -> int:
    subject = re.match(r"([A-Za-z]+)", code).group(1)
    number = code[len(subject):]
    return db.scalar(
        """
        INSERT INTO course (code, subject, number, title_ar, credits)
        VALUES (%s, %s, %s, %s, %s)
        ON CONFLICT (code) DO UPDATE
            SET title_ar   = COALESCE(EXCLUDED.title_ar, course.title_ar),
                credits    = COALESCE(EXCLUDED.credits, course.credits),
                updated_at = now()
        RETURNING id
        """,
        (code, subject, number, title, credits),
    )


def upsert_program(code: str, name_ar: str, name_en: str | None, url: str | None) -> int:
    return db.scalar(
        """
        INSERT INTO program (code, name_ar, name_en, source_url)
        VALUES (%s, %s, %s, %s)
        ON CONFLICT (code) DO UPDATE
            SET name_ar = EXCLUDED.name_ar, name_en = EXCLUDED.name_en
        RETURNING id
        """,
        (code, name_ar, name_en, url),
    )


def upsert_catalog(program_id: int, admission_year: int, url: str | None) -> int:
    return db.scalar(
        """
        INSERT INTO catalog (program_id, admission_year, source_url, scraped_at)
        VALUES (%s, %s, %s, now())
        ON CONFLICT (program_id, admission_year) DO UPDATE
            SET source_url = EXCLUDED.source_url, scraped_at = now()
        RETURNING id
        """,
        (program_id, admission_year, url),
    )


def run(admission_year: int) -> dict[str, int]:
    """Normalise the current plan snapshots into one catalog year.

    `admission_year` is explicit and required. The SharePoint pages show the
    plan currently in force without saying which cohorts it applies to, so
    that judgement stays with a human rather than being guessed.
    """
    stats = {"courses": 0, "requirements": 0, "prereq_groups": 0, "flagged": 0}

    for row in latest_payloads("sharepoint_plan", "sharepoint:department:"):
        payload = row["payload"]
        code = payload["program_code"]
        meta = DEPARTMENT_PAGES.get(code, {})

        program_id = upsert_program(
            code, payload.get("name_ar") or meta.get("name_ar", code),
            payload.get("name_en") or meta.get("name_en"), row["url"],
        )
        catalog_id = upsert_catalog(program_id, admission_year, row["url"])

        for table in payload.get("tables", []):
            heading = (table.get("heading") or "") + (table.get("caption") or "")
            kind = _infer_requirement_kind(heading)

            for entry in table.get("rows", []):
                code_str = course_code(entry["subject_raw"], entry["number"])
                if not code_str:
                    continue

                course_id = upsert_course(
                    code_str, entry.get("title"), parse_credits(entry.get("credits_raw", ""))
                )
                stats["courses"] += 1

                level = None
                if entry.get("level_raw"):
                    m = re.search(r"\d+", entry["level_raw"])
                    level = int(m.group()) if m else None

                db.execute(
                    """
                    INSERT INTO catalog_requirement (catalog_id, course_id, kind, level)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (catalog_id, course_id) DO UPDATE
                        SET kind = EXCLUDED.kind, level = COALESCE(EXCLUDED.level, catalog_requirement.level)
                    """,
                    (catalog_id, course_id, kind, level),
                )
                stats["requirements"] += 1

                parsed = parse_prerequisites(entry.get("prereq_raw"))
                if parsed.groups or parsed.unparsed:
                    _write_prereqs(catalog_id, course_id, parsed, entry.get("prereq_raw"))
                    stats["prereq_groups"] += len(parsed.groups)
                    if parsed.unparsed:
                        stats["flagged"] += 1

    log.info("plan normalisation: %s", stats)
    return stats


def _write_prereqs(catalog_id: int, course_id: int, parsed: PrereqParse, raw: str | None) -> None:
    # Replace rather than merge: the plan page is the source of truth, so a
    # rule that disappeared upstream must disappear here too.
    db.execute(
        "DELETE FROM prerequisite_group WHERE catalog_id = %s AND course_id = %s",
        (catalog_id, course_id),
    )

    for group in parsed.groups:
        group_id = db.scalar(
            """
            INSERT INTO prerequisite_group
                (catalog_id, course_id, min_completed_credits, min_level, note_ar, needs_review)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (catalog_id, course_id, group.min_credits, group.min_level, raw, False),
        )
        for code in group.options:
            required_id = db.scalar("SELECT id FROM course WHERE code = %s", (code,))
            if required_id is None:
                # Forward reference to a course we have not seen yet. Create a
                # stub so the edge survives; a later table fills in the title.
                required_id = upsert_course(code, None, None)
            db.execute(
                """
                INSERT INTO prerequisite_option (group_id, requires_course_id)
                VALUES (%s, %s) ON CONFLICT DO NOTHING
                """,
                (group_id, required_id),
            )

    if parsed.unparsed:
        db.execute(
            """
            INSERT INTO prerequisite_group
                (catalog_id, course_id, note_ar, needs_review, confidence)
            VALUES (%s, %s, %s, true, 0.0)
            """,
            (catalog_id, course_id, parsed.unparsed),
        )


def _infer_requirement_kind(heading: str) -> str:
    text = heading.lower()
    if any(w in text for w in ("اختيار", "elective")):
        return "program_elective"
    if any(w in text for w in ("متطلب الجامعة", "متطلبات الجامعة", "university")):
        return "university_required"
    if any(w in text for w in ("متطلب الكلية", "متطلبات الكلية", "college")):
        return "college_required"
    return "program_required"


def needs_review() -> list[dict]:
    return db.query(
        """
        SELECT pg.id, c.code, p.code AS program, cat.admission_year, pg.note_ar
          FROM prerequisite_group pg
          JOIN course  c   ON c.id = pg.course_id
          JOIN catalog cat ON cat.id = pg.catalog_id
          JOIN program p   ON p.id = cat.program_id
         WHERE pg.needs_review
         ORDER BY p.code, c.code
        """
    )
