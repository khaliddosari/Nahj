"""Elective recommendation.

Division of labour, which is the whole design:

    Deterministic code decides WHAT the student may take. Eligibility,
    prerequisites, what is offered this term: all resolved in SQL and Python
    before the model is involved.

    The model decides HOW TO RANK AND EXPLAIN the shortlist, using the review
    data, curated profiles and the student's own grade pattern.

The model never sees a course it cannot recommend, so it cannot invent one,
and the schema validation rejects any code outside the eligible set anyway.

Cost control: the retrieved context is hashed and used as a cache key. A
student refreshing the page, or asking again an hour later with nothing
changed, costs nothing.
"""

from __future__ import annotations

import hashlib
import json
import logging
from typing import Any

from nahj import db
from nahj.config import settings
from nahj.engine import eligibility
from nahj.llm import client
from nahj.llm.schemas import RecommendationResult

log = logging.getLogger(__name__)

CACHE_HOURS = 24

SYSTEM_PROMPT = """أنت مستشار أكاديمي في كلية علوم الحاسب والمعلومات بجامعة الإمام محمد بن سعود الإسلامية.
مهمتك ترشيح المقررات الاختيارية للطالب بناءً على سجله الأكاديمي وتقييمات الطلاب السابقين.

قواعد صارمة:
- لا ترشح إلا من قائمة المقررات المتاحة المعطاة لك. لا تخترع رموز مقررات.
- اعتمد على البيانات المعطاة فقط. إذا لم تتوفر تقييمات لمقرر، قل ذلك صراحة بدلاً من التخمين.
- كن صادقاً بخصوص صعوبة المقررات. الطالب يحتاج معلومة دقيقة لا تشجيعاً.
- إذا كانت البيانات ناقصة، اذكر ذلك في حقل data_gaps_ar.
"""


def _student_context(user_id: str) -> dict[str, Any]:
    student = eligibility.load_student(user_id)

    # A compact signal of where the student is strong, which is more useful to
    # the model than a raw transcript dump and far cheaper in tokens.
    by_subject: dict[str, list[float]] = {}
    for course in student["completed"]:
        points = eligibility.grade_points(course.grade)
        if points is None or course.in_progress:
            continue
        subject = "".join(ch for ch in course.code if ch.isalpha()).upper()
        by_subject.setdefault(subject, []).append(points)

    strengths = {
        subject: round(sum(v) / len(v), 2)
        for subject, v in sorted(by_subject.items())
        if len(v) >= 2
    }

    return {
        "admission_year": student.get("admission_year"),
        "program": student.get("program_code"),
        "gpa": float(student["gpa"]) if student.get("gpa") else None,
        "gpa_scale": float(student.get("gpa_scale") or 5.0),
        "completed_credits": float(student.get("completed_credits") or 0),
        "current_level": student.get("current_level"),
        "completed_count": len([c for c in student["completed"] if not c.in_progress]),
        "average_by_subject": strengths,
        "in_progress": [c.code for c in student["completed"] if c.in_progress],
    }


def _elective_context(user_id: str, term_code: str | None) -> list[dict[str, Any]]:
    """Eligible electives, enriched with everything the model should weigh."""
    electives = eligibility.eligible_electives(user_id)
    eligible = [e for e in electives if e["eligible"]]
    if not eligible:
        return []

    codes = [e["code"] for e in eligible]
    enriched = db.query(
        """
        SELECT c.code,
               c.title_ar,
               c.credits,
               cp.summary_ar,
               cp.topics,
               cp.assessment,
               cp.math_intensity,
               cp.programming_intensity,
               cp.theory_intensity,
               cp.estimated_weekly_hours,
               cp.has_project,
               crs.review_count,
               crs.avg_difficulty,
               crs.avg_workload,
               crs.avg_usefulness,
               crs.avg_weekly_hours,
               (
                 SELECT jsonb_agg(DISTINCT jsonb_build_object(
                     'instructor', i.canonical_name_ar,
                     'ratings', (
                        SELECT jsonb_agg(jsonb_build_object(
                            'source', r.source, 'score', r.score, 'count', r.review_count))
                        FROM instructor_rating_current r WHERE r.instructor_id = i.id
                     )))
                 FROM section s
                 JOIN instructor i ON i.id = s.instructor_id
                 WHERE s.course_id = c.id AND (%s::text IS NULL OR s.term_code = %s)
               ) AS instructors,
               EXISTS (
                 SELECT 1 FROM section s
                 WHERE s.course_id = c.id AND (%s::text IS NULL OR s.term_code = %s)
               ) AS offered
          FROM course c
          LEFT JOIN course_profile cp        ON cp.course_id = c.id
          LEFT JOIN course_review_summary crs ON crs.course_id = c.id
         WHERE c.code = ANY(%s)
         ORDER BY c.code
        """,
        (term_code, term_code, term_code, term_code, codes),
    )

    # Sample review text gives the model something concrete to reason from.
    for row in enriched:
        row["sample_reviews"] = db.query(
            """
            SELECT cr.difficulty, cr.workload, cr.usefulness, cr.weekly_hours, cr.body_ar
              FROM course_review cr
              JOIN course c ON c.id = cr.course_id
             WHERE c.code = %s AND cr.status = 'approved' AND cr.body_ar IS NOT NULL
             ORDER BY cr.created_at DESC
             LIMIT 4
            """,
            (row["code"],),
        )
    return enriched


def _hash_context(payload: dict[str, Any]) -> str:
    blob = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:32]


def recommend(
    user_id: str,
    term_code: str | None = None,
    how_many: int = 5,
    use_cache: bool = True,
) -> dict[str, Any]:
    cfg = settings()

    student = _student_context(user_id)
    electives = _elective_context(user_id, term_code)

    if not electives:
        return {
            "recommendations": [],
            "data_gaps_ar": "لا توجد مقررات اختيارية مؤهل لها حالياً، أو لم يتم تحديد الخطة الدراسية.",
            "cached": False,
        }

    context = {"student": student, "electives": electives, "how_many": how_many}
    input_hash = _hash_context(context)

    if use_cache:
        cached = db.query_one(
            """
            SELECT result FROM recommendation
             WHERE user_id = %s AND input_hash = %s
               AND created_at > now() - interval '%s hours'
             ORDER BY created_at DESC LIMIT 1
            """,
            (user_id, input_hash, CACHE_HOURS),
        )
        if cached:
            log.info("recommendation cache hit for %s", user_id)
            return {**cached["result"], "cached": True}

    allowed = {e["code"] for e in electives}
    prompt = _build_prompt(student, electives, how_many)

    result, usage = client.complete(
        prompt,
        model=cfg.model_recommend,
        system=SYSTEM_PROMPT,
        schema=RecommendationResult,
        temperature=0.3,
    )

    # Belt and braces. The schema guarantees shape, not that the codes are real.
    result.recommendations = [r for r in result.recommendations if r.course_code in allowed]
    if result.suggested_semester:
        result.suggested_semester.course_codes = [
            c for c in result.suggested_semester.course_codes if c in allowed
        ]

    payload = result.model_dump()
    db.execute(
        """
        INSERT INTO recommendation
            (user_id, term_code, input_hash, model, result,
             prompt_tokens, completion_tokens, cost_usd, latency_ms)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            user_id, term_code, input_hash, usage["model"], json.dumps(payload, ensure_ascii=False),
            usage["prompt_tokens"], usage["completion_tokens"], usage["cost_usd"], usage["latency_ms"],
        ),
    )
    log.info(
        "recommendation for %s: %d results, %d tokens, $%.6f",
        user_id, len(result.recommendations),
        usage["prompt_tokens"] + usage["completion_tokens"], usage["cost_usd"],
    )
    return {**payload, "cached": False}


def _build_prompt(student: dict, electives: list[dict], how_many: int) -> str:
    lines = [
        "بيانات الطالب:",
        json.dumps(student, ensure_ascii=False, indent=2),
        "",
        f"المقررات الاختيارية المتاحة والمؤهل لها الطالب ({len(electives)} مقرر):",
        json.dumps(electives, ensure_ascii=False, indent=2, default=str),
        "",
        f"رتّب أفضل {how_many} مقررات لهذا الطالب تحديداً، مع سبب واضح لكل ترشيح.",
        "ثم اقترح تركيبة مقررات مناسبة لفصل واحد بحيث لا يكون العبء ثقيلاً.",
        "",
        "ملاحظات مهمة:",
        "- إذا كان review_count منخفضاً أو صفراً لمقرر، اذكر أن البيانات محدودة عنه.",
        "- إذا كان offered=false فالمقرر غير مطروح هذا الفصل، نبّه الطالب لذلك.",
        "- استخدم average_by_subject لفهم نقاط قوة الطالب.",
    ]
    return "\n".join(lines)
