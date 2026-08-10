"""Prerequisite evaluation.

This module is deliberately free of LLM calls. Whether a student may register
for a course is a factual question with a right answer, and a wrong answer
here sends someone to the registrar with a broken schedule. The model gets to
be creative about recommendations; it does not get to be creative about
eligibility.

The core of the file is a pure function with no database access, so it can be
tested exhaustively against real plan rules. Everything else is plumbing.

Rule semantics
--------------
    * Groups are ANDed. Every group must be satisfied.
    * Within a group, satisfaction is ORed across: any listed course
      completed, or the credit threshold met, or the level threshold met.
      This mirrors how plan cells are written, where '90 hours' is its own
      clause rather than an extra condition on a course requirement.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

from nahj import db

log = logging.getLogger(__name__)

# Imam uses a 5.0 scale. Arabic letter grades appear on some transcripts.
GRADE_POINTS: dict[str, float] = {
    "A+": 5.0, "A": 4.75, "B+": 4.5, "B": 4.0, "C+": 3.5,
    "C": 3.0, "D+": 2.5, "D": 2.0, "F": 1.0,
    "أ+": 5.0, "أ": 4.75, "ب+": 4.5, "ب": 4.0, "ج+": 3.5,
    "ج": 3.0, "د+": 2.5, "د": 2.0, "هـ": 1.0, "ه": 1.0,
    "ممتاز مرتفع": 5.0, "ممتاز": 4.75, "جيد جدا مرتفع": 4.5,
    "جيد جدا": 4.0, "جيد مرتفع": 3.5, "جيد": 3.0, "مقبول مرتفع": 2.5,
    "مقبول": 2.0, "راسب": 1.0,
}

PASSING_THRESHOLD = 2.0


def grade_points(grade: str | None) -> float | None:
    if not grade:
        return None
    return GRADE_POINTS.get(grade.strip().upper()) or GRADE_POINTS.get(grade.strip())


def is_passing(grade: str | None) -> bool:
    points = grade_points(grade)
    return points is not None and points >= PASSING_THRESHOLD


@dataclass(frozen=True, slots=True)
class CompletedCourse:
    code: str
    grade: str | None = None
    credits: float = 0.0
    in_progress: bool = False


@dataclass(frozen=True, slots=True)
class RuleGroup:
    """One ANDed clause from the plan."""

    options: tuple[str, ...] = ()
    min_grades: tuple[str | None, ...] = ()
    min_credits: float | None = None
    min_level: int | None = None
    note: str | None = None
    needs_review: bool = False


@dataclass(slots=True)
class EligibilityResult:
    eligible: bool
    satisfied: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    #: Rules we could not evaluate. Surfaced to the student rather than
    #: silently treated as satisfied.
    uncertain: list[str] = field(default_factory=list)

    @property
    def trustworthy(self) -> bool:
        return not self.uncertain


def evaluate(
    groups: list[RuleGroup],
    completed: list[CompletedCourse],
    completed_credits: float = 0.0,
    current_level: int = 0,
    allow_in_progress: bool = False,
) -> EligibilityResult:
    """Pure. No database, no network. The whole point of this module.

    `allow_in_progress` answers "can I register for this next semester given
    what I am taking now", which is the question students actually ask during
    registration week.
    """
    passed: dict[str, CompletedCourse] = {}
    for course in completed:
        if course.in_progress and not allow_in_progress:
            continue
        if not course.in_progress and not is_passing(course.grade):
            continue
        passed[course.code.upper()] = course

    result = EligibilityResult(eligible=True)

    for group in groups:
        if group.needs_review:
            result.uncertain.append(group.note or "unparsed prerequisite rule")
            continue

        if group.min_credits is not None and completed_credits >= group.min_credits:
            result.satisfied.append(f"{group.min_credits:g} credit hours completed")
            continue

        if group.min_level is not None and current_level >= group.min_level:
            result.satisfied.append(f"level {group.min_level} reached")
            continue

        matched = False
        for index, code in enumerate(group.options):
            course = passed.get(code.upper())
            if course is None:
                continue
            required_grade = group.min_grades[index] if index < len(group.min_grades) else None
            if required_grade:
                have = grade_points(course.grade)
                need = grade_points(required_grade)
                if have is None or need is None or have < need:
                    continue
            result.satisfied.append(code)
            matched = True
            break

        if matched:
            continue

        result.eligible = False
        if group.options:
            result.missing.append(" or ".join(group.options))
        elif group.min_credits is not None:
            result.missing.append(f"{group.min_credits:g} credit hours")
        elif group.min_level is not None:
            result.missing.append(f"level {group.min_level}")
        else:
            result.uncertain.append(group.note or "empty prerequisite rule")

    return result


# --- database-backed helpers -------------------------------------------

def load_rules(catalog_id: int, course_id: int) -> list[RuleGroup]:
    rows = db.query(
        """
        SELECT pg.id, pg.min_completed_credits, pg.min_level, pg.note_ar, pg.needs_review,
               COALESCE(array_agg(c.code ORDER BY c.code)
                        FILTER (WHERE c.code IS NOT NULL), '{}') AS options,
               COALESCE(array_agg(po.min_grade ORDER BY c.code)
                        FILTER (WHERE c.code IS NOT NULL), '{}') AS min_grades
          FROM prerequisite_group pg
          LEFT JOIN prerequisite_option po ON po.group_id = pg.id
          LEFT JOIN course c ON c.id = po.requires_course_id
         WHERE pg.catalog_id = %s AND pg.course_id = %s AND pg.kind = 'prerequisite'
         GROUP BY pg.id
        """,
        (catalog_id, course_id),
    )
    return [
        RuleGroup(
            options=tuple(r["options"] or ()),
            min_grades=tuple(r["min_grades"] or ()),
            min_credits=float(r["min_completed_credits"]) if r["min_completed_credits"] else None,
            min_level=r["min_level"],
            note=r["note_ar"],
            needs_review=r["needs_review"],
        )
        for r in rows
    ]


def load_student(user_id: str) -> dict:
    student = db.query_one(
        """
        SELECT s.*, p.code AS program_code
          FROM student s
          LEFT JOIN program p ON p.id = s.program_id
         WHERE s.user_id = %s
        """,
        (user_id,),
    )
    if not student:
        raise ValueError(f"no student record for {user_id}")

    rows = db.query(
        """
        SELECT COALESCE(c.code, sc.raw_course_code) AS code,
               sc.grade, sc.credits, sc.status
          FROM student_course sc
          LEFT JOIN course c ON c.id = sc.course_id
         WHERE sc.user_id = %s
        """,
        (user_id,),
    )
    student["completed"] = [
        CompletedCourse(
            code=r["code"],
            grade=r["grade"],
            credits=float(r["credits"] or 0),
            in_progress=r["status"] == "in_progress",
        )
        for r in rows
    ]
    return student


def eligible_electives(user_id: str, allow_in_progress: bool = True) -> list[dict]:
    """Every elective in the student's catalog, with eligibility resolved.

    Returns ineligible ones too, with the reason. Students want to know what
    they are missing, not just what is open to them.
    """
    student = load_student(user_id)
    catalog_id = student.get("catalog_id")
    if not catalog_id:
        raise ValueError(
            "student has no catalog; set program and admission year first"
        )

    electives = db.query(
        """
        SELECT c.id AS course_id, c.code, c.title_ar, c.credits
          FROM catalog_requirement cr
          JOIN course c ON c.id = cr.course_id
         WHERE cr.catalog_id = %s AND cr.kind = 'program_elective'
         ORDER BY c.code
        """,
        (catalog_id,),
    )

    completed_codes = {c.code.upper() for c in student["completed"] if is_passing(c.grade)}
    out = []

    for elective in electives:
        if elective["code"].upper() in completed_codes:
            continue

        rules = load_rules(catalog_id, elective["course_id"])
        verdict = evaluate(
            rules,
            student["completed"],
            completed_credits=float(student.get("completed_credits") or 0),
            current_level=int(student.get("current_level") or 0),
            allow_in_progress=allow_in_progress,
        )
        out.append(
            {
                **elective,
                "eligible": verdict.eligible,
                "missing": verdict.missing,
                "satisfied": verdict.satisfied,
                "uncertain": verdict.uncertain,
                "trustworthy": verdict.trustworthy,
            }
        )

    return out
