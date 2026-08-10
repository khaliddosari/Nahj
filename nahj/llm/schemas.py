"""Pydantic schemas for every structured LLM output.

These are the contract. If the model returns something that does not validate,
it never reaches the database. That is the whole defence against a model
inventing a course code that looks plausible.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

# --- transcript extraction ---------------------------------------------

class TranscriptCourse(BaseModel):
    raw_code: str = Field(description="Course code exactly as printed, e.g. 'عال 1110' or 'CS1110'")
    title: str | None = Field(default=None, description="Course title as printed")
    term: str | None = Field(default=None, description="Term label as printed, e.g. '1445-1'")
    grade: str | None = Field(default=None, description="Letter grade as printed, e.g. 'A+', 'ج'")
    credits: float | None = Field(default=None, description="Credit hours")
    status: Literal["completed", "in_progress", "withdrawn", "failed", "transferred"] = "completed"


class TranscriptExtraction(BaseModel):
    admission_year: int | None = Field(
        default=None, description="Hijri year the student joined, e.g. 1445"
    )
    program_name: str | None = Field(default=None, description="Major as printed")
    gpa: float | None = None
    gpa_scale: float | None = Field(default=None, description="4.0 or 5.0")
    completed_credits: float | None = None
    current_level: int | None = None
    courses: list[TranscriptCourse] = Field(default_factory=list)
    extraction_notes: str | None = Field(
        default=None, description="Anything unclear or unreadable in the document"
    )


# --- recommendation ----------------------------------------------------

class ElectiveRecommendation(BaseModel):
    course_code: str = Field(description="Must be one of the eligible course codes provided")
    rank: int = Field(ge=1, description="1 is the strongest recommendation")
    fit_reason_ar: str = Field(description="Why this suits this specific student, in Arabic")
    difficulty_note_ar: str | None = Field(
        default=None, description="Honest note on workload, grounded in the review data given"
    )
    caution_ar: str | None = Field(
        default=None, description="Anything the student should know before registering"
    )


class SemesterPlan(BaseModel):
    course_codes: list[str] = Field(description="A workable combination for one semester")
    rationale_ar: str
    combined_load_note_ar: str | None = None


class RecommendationResult(BaseModel):
    recommendations: list[ElectiveRecommendation]
    suggested_semester: SemesterPlan | None = None
    data_gaps_ar: str | None = Field(
        default=None,
        description="What the recommendation could not account for because data was missing",
    )


# --- messy document normalisation --------------------------------------

class PrereqRuleOption(BaseModel):
    course_codes: list[str] = Field(description="Codes that satisfy this clause; any one is enough")


class PrereqRule(BaseModel):
    course_code: str
    all_of: list[PrereqRuleOption] = Field(
        default_factory=list, description="Every clause must be satisfied"
    )
    min_completed_credits: float | None = None
    min_level: int | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    note: str | None = None


class PrereqExtraction(BaseModel):
    admission_year: int | None = None
    program_hint: str | None = None
    rules: list[PrereqRule] = Field(default_factory=list)
