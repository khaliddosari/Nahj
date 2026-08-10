"""Transcript parsing.

The student uploads their own transcript. Nahj never logs into anything on
their behalf and never sees a password. This is the one place an LLM earns
its keep on ingestion: transcripts are unstructured PDFs with mixed Arabic
and English, inconsistent layouts between years, and sometimes they are
scans rather than text.

Privacy rules enforced here, not just documented:
    * Only course codes, grades, credits, terms, admission year and GPA are
      persisted. Name and student ID are never extracted or stored.
    * The uploaded file is not written to disk by this module. It is read,
      parsed, and the bytes go out of scope.
    * Nothing is saved until the student confirms the extraction, because an
      OCR error on a grade would quietly corrupt every later recommendation.
"""

from __future__ import annotations

import base64
import io
import logging
import re
from typing import Any

from nahj import db
from nahj.config import settings
from nahj.llm import client
from nahj.llm.schemas import TranscriptExtraction
from nahj.normalize.plans import course_code

log = logging.getLogger(__name__)

MAX_PAGES = 8

EXTRACT_PROMPT = """استخرج البيانات الأكاديمية من هذا السجل الأكاديمي.

استخرج فقط:
- سنة القبول (هجرية)
- التخصص
- المعدل التراكمي ومقياسه (5 أو 4)
- عدد الساعات المكتملة
- المستوى الحالي
- كل مقرر: الرمز كما هو مكتوب، الاسم، الفصل، التقدير، عدد الساعات، والحالة

لا تستخرج اسم الطالب ولا الرقم الجامعي ولا أي معلومة شخصية أخرى.

إذا كان أي حقل غير واضح أو غير مقروء، اتركه فارغاً واذكره في extraction_notes.
لا تخمّن التقديرات. تقدير خاطئ أسوأ من تقدير مفقود."""


def _pdf_to_images(data: bytes, max_pages: int = MAX_PAGES) -> list[str]:
    """Render PDF pages to data URLs for the vision model.

    Rendering rather than extracting text handles scanned transcripts, which
    are common enough that text extraction alone would fail for a chunk of
    students.
    """
    try:
        import pypdfium2 as pdfium
    except ImportError as exc:
        raise RuntimeError(
            "pypdfium2 is required for transcript parsing: pip install pypdfium2"
        ) from exc

    pdf = pdfium.PdfDocument(io.BytesIO(data))
    urls: list[str] = []
    for index in range(min(len(pdf), max_pages)):
        bitmap = pdf[index].render(scale=2.0)
        image = bitmap.to_pil()
        buffer = io.BytesIO()
        image.save(buffer, format="PNG", optimize=True)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
        urls.append(f"data:image/png;base64,{encoded}")
    return urls


def _extract_text(data: bytes) -> str:
    """Cheap path. If the PDF has a real text layer we can skip vision
    entirely, which costs a fraction as much."""
    try:
        import pypdfium2 as pdfium
    except ImportError:
        return ""
    try:
        pdf = pdfium.PdfDocument(io.BytesIO(data))
        chunks = []
        for index in range(min(len(pdf), MAX_PAGES)):
            chunks.append(pdf[index].get_textpage().get_text_range())
        return "\n".join(chunks)
    except Exception:
        return ""


def parse(data: bytes, filename: str = "transcript.pdf") -> TranscriptExtraction:
    """Parse a transcript into structured data. Does not touch the database."""
    cfg = settings()

    text = _extract_text(data) if filename.lower().endswith(".pdf") else ""
    # A transcript with a usable text layer has plenty of digits and letters.
    has_text_layer = len(re.sub(r"\s", "", text)) > 400

    if has_text_layer:
        log.info("transcript has a text layer, using the cheap text path")
        result, usage = client.complete(
            f"{EXTRACT_PROMPT}\n\n---\n\n{text[:60000]}",
            model=cfg.model_transcript,
            schema=TranscriptExtraction,
            temperature=0.0,
            max_tokens=4096,
        )
    else:
        log.info("no text layer, rendering pages for the vision model")
        images = (
            _pdf_to_images(data)
            if filename.lower().endswith(".pdf")
            else [f"data:image/png;base64,{base64.b64encode(data).decode('ascii')}"]
        )
        result, usage = client.complete(
            EXTRACT_PROMPT,
            model=cfg.model_transcript,
            schema=TranscriptExtraction,
            images=images,
            temperature=0.0,
            max_tokens=4096,
        )

    log.info(
        "transcript parsed: %d courses, %d tokens, $%.6f",
        len(result.courses),
        usage["prompt_tokens"] + usage["completion_tokens"],
        usage["cost_usd"],
    )
    return result


def preview(extraction: TranscriptExtraction) -> dict[str, Any]:
    """What the student confirms before anything is written.

    Course codes are resolved against the catalog here so unmatched ones are
    visible in the confirmation step rather than discovered later.
    """
    rows = []
    for course in extraction.courses:
        match = re.search(r"([A-Za-z]{2,4}|[ء-ي]{2,6})\s*[-\s]?\s*(\d{3,4})", course.raw_code)
        canonical = course_code(match.group(1), match.group(2)) if match else None
        known = bool(canonical) and db.scalar(
            "SELECT 1 FROM course WHERE code = %s", (canonical,)
        )
        rows.append(
            {
                "raw_code": course.raw_code,
                "canonical_code": canonical,
                "recognised": bool(known),
                "title": course.title,
                "term": course.term,
                "grade": course.grade,
                "credits": course.credits,
                "status": course.status,
            }
        )

    return {
        "admission_year": extraction.admission_year,
        "program_name": extraction.program_name,
        "gpa": extraction.gpa,
        "gpa_scale": extraction.gpa_scale,
        "completed_credits": extraction.completed_credits,
        "current_level": extraction.current_level,
        "courses": rows,
        "unrecognised_count": sum(1 for r in rows if not r["recognised"]),
        "notes": extraction.extraction_notes,
    }


def save(user_id: str, extraction: TranscriptExtraction, program_code: str | None = None) -> dict:
    """Persist a confirmed extraction. Call only after the student says yes."""
    program_id = None
    catalog_id = None

    if program_code:
        program_id = db.scalar("SELECT id FROM program WHERE code = %s", (program_code,))
    if program_id and extraction.admission_year:
        catalog_id = db.scalar(
            "SELECT id FROM catalog WHERE program_id = %s AND admission_year = %s",
            (program_id, extraction.admission_year),
        )

    # One transaction: a half-saved transcript would silently corrupt every
    # later eligibility check, which is worse than a failed upload.
    with db.transaction() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO student
                (user_id, program_id, admission_year, catalog_id, gpa, gpa_scale,
                 completed_credits, current_level, transcript_parsed_at, transcript_confirmed)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now(), true)
            ON CONFLICT (user_id) DO UPDATE
                SET program_id           = COALESCE(EXCLUDED.program_id, student.program_id),
                    admission_year       = COALESCE(EXCLUDED.admission_year, student.admission_year),
                    catalog_id           = COALESCE(EXCLUDED.catalog_id, student.catalog_id),
                    gpa                  = EXCLUDED.gpa,
                    gpa_scale            = COALESCE(EXCLUDED.gpa_scale, student.gpa_scale),
                    completed_credits    = EXCLUDED.completed_credits,
                    current_level        = EXCLUDED.current_level,
                    transcript_parsed_at = now(),
                    transcript_confirmed = true,
                    updated_at           = now()
            """,
            (
                user_id, program_id, extraction.admission_year, catalog_id,
                extraction.gpa, extraction.gpa_scale,
                extraction.completed_credits, extraction.current_level,
            ),
        )

        cur.execute("DELETE FROM student_course WHERE user_id = %s", (user_id,))

        for course in extraction.courses:
            match = re.search(
                r"([A-Za-z]{2,4}|[ء-ي]{2,6})\s*[-\s]?\s*(\d{3,4})", course.raw_code
            )
            canonical = course_code(match.group(1), match.group(2)) if match else None
            cur.execute(
                """
                INSERT INTO student_course
                    (user_id, course_id, raw_course_code, raw_title, term_code,
                     grade, credits, status)
                VALUES (
                    %s,
                    (SELECT id FROM course WHERE code = %s),
                    %s, %s, %s, %s, %s, %s
                )
                ON CONFLICT (user_id, raw_course_code, term_code) DO UPDATE
                    SET grade = EXCLUDED.grade, status = EXCLUDED.status
                """,
                (
                    user_id, canonical, course.raw_code, course.title,
                    course.term, course.grade, course.credits, course.status,
                ),
            )

    return {"saved": len(extraction.courses), "catalog_id": catalog_id}
