/**
 * Reading the ABET course syllabi.
 *
 * These carry the prerequisites for the 1445 and transit plans, and only
 * those: 1447 comes from a schedule sheet instead. Each course is a
 * two-column form rendered to PDF: a label on the left, its value on the
 * right, with a handful of rows carrying a second label/value pair further
 * across ("Course Number | CS 1100 | Course Name | Discrete Structures 1").
 *
 * The rule this module exists to enforce: a prerequisite is a vertical list,
 * and reading only its first line silently drops the rest. CS 1492 requires
 * CS 1481, CS 1343 and CS 1323 on three separate lines, and 13 courses
 * across the two documents are shaped that way, one of them with four. A
 * first-line read tells a student to register for a graduation project they
 * cannot take, which is P1 exactly.
 *
 * Stacked lines are read as AND. The document never writes "or" anywhere in
 * a prerequisite, and where it does join codes on one line it uses a comma,
 * which is also AND. Reading them as OR would be the unsafe direction: it
 * would understate what a student needs. This is the one place here that
 * interprets rather than transcribes, which is why it is written down.
 */

import { clusterRows, joinLeftToRight, type PositionedText, toCells } from "./geometry.js";
import { parsePrerequisites, type PrereqParse } from "./prereq.js";
import { courseCode } from "./subjects.js";

export interface FormRow {
  /** Empty when the row continues the value of the row above it. */
  readonly label: string;
  readonly value: string;
}

export interface SyllabusCourse {
  /** The code as printed, for example 'CS 1100'. */
  readonly rawCode: string;
  /** Canonical code, or null when the subject is not in the alias map. */
  readonly code: string | null;
  readonly titleEn: string;
  readonly credits: number | null;
  readonly contactHours: number | null;
  readonly levelText: string;
  readonly instructor: string;
  /** Every line of the prerequisite cell, joined, exactly as printed. */
  readonly prerequisitesRaw: string;
  /**
   * null when the page carried no prerequisite row at all, which is not the
   * same claim as an empty rule set. See P1 in CLAUDE.md: `evaluate` renders
   * null as uncertain and [] as a confident eligible.
   */
  readonly prerequisites: PrereqParse | null;
  readonly corequisitesRaw: string;
  readonly requirement: "required" | "elective" | "unknown";
  /**
   * Prerequisites in this course's own subject that the document never
   * describes. The transit plan has three, one of them required by five
   * courses, and each is one digit away from a real course. They are
   * reported and never corrected: a guessed prerequisite is the P1
   * catastrophe with extra steps. A reference to another subject is not
   * listed here, because a CS syllabus naming MATH1227 is a service course
   * rather than a typo.
   */
  readonly danglingPrerequisites: readonly string[];
  readonly warnings: readonly string[];
}

// The label column ends and the value column begins here. Taken from the
// documents: labels sit at x 54..128, values start at 162.
const VALUE_X = 158;
// Form rows are about 14pt apart.
const ROW_TOLERANCE = 3;

const COURSE_NUMBER_RE = /^\d*\.?\s*Course Number$/i;
const CREDIT_HOURS_RE = /^\d*\.?\s*Credit hours$/i;
const LEVEL_RE = /^Level\s*\/\s*Year$/i;
const INSTRUCTOR_RE = /^\d*\.?\s*Course$/i;
const PREREQ_RE = /^[a-z]?\.?\s*Prerequisites?$/i;
const COREQ_RE = /^Co-?requisites?$/i;
const REQUIREMENT_RE = /^[a-z]?\.?\s*Required,?$/i;
const CODE_IN_TEXT_RE = /^([A-Za-z]{2,4})\s*(\d{3,4})$/;

/**
 * Split a page into label/value rows. A row whose label column is empty is
 * kept rather than discarded, because that is how a multi-line value looks.
 */
export function readFormRows(items: readonly PositionedText[], valueX = VALUE_X): FormRow[] {
  return clusterRows(toCells(items), ROW_TOLERANCE).map((row) => ({
    label: joinLeftToRight(row.filter((cell) => cell.x < valueX)),
    value: joinLeftToRight(row.filter((cell) => cell.x >= valueX)),
  }));
}

function splitPair(value: string, separator: RegExp): [string, string] {
  const match = separator.exec(value);
  if (!match) return [value.trim(), ""];
  return [value.slice(0, match.index).trim(), value.slice(match.index + match[0].length).trim()];
}

function number(text: string): number | null {
  const match = /-?\d+(?:\.\d+)?/.exec(text);
  return match ? parseFloat(match[0]) : null;
}

interface Draft {
  rawCode: string;
  titleEn: string;
  credits: number | null;
  contactHours: number | null;
  levelText: string;
  instructor: string;
  prerequisiteLines: string[];
  sawPrerequisiteRow: boolean;
  corequisitesRaw: string;
  requirement: SyllabusCourse["requirement"];
}

function newDraft(rawCode: string, titleEn: string): Draft {
  return {
    rawCode,
    titleEn,
    credits: null,
    contactHours: null,
    levelText: "",
    instructor: "",
    prerequisiteLines: [],
    sawPrerequisiteRow: false,
    corequisitesRaw: "",
    requirement: "unknown",
  };
}

function finish(draft: Draft): SyllabusCourse {
  const warnings: string[] = [];

  const match = CODE_IN_TEXT_RE.exec(draft.rawCode.replace(/\s+/g, " ").trim());
  const code = match ? courseCode(match[1]!, match[2]!) : null;
  if (!match) warnings.push(`course number '${draft.rawCode}' is not a course code`);

  const prerequisitesRaw = draft.prerequisiteLines.join(" + ");
  let prerequisites: PrereqParse | null = null;
  if (!draft.sawPrerequisiteRow) {
    warnings.push("no prerequisite row on this course, so its prerequisites are unknown");
  } else {
    prerequisites = parsePrerequisites(prerequisitesRaw);
    if (prerequisites.unparsed !== null) {
      warnings.push(`prerequisite needs review: ${prerequisites.unparsed}`);
    }
  }
  if (draft.requirement === "unknown") {
    warnings.push("course is neither marked required nor elective");
  }

  return {
    rawCode: draft.rawCode,
    code,
    titleEn: draft.titleEn,
    credits: draft.credits,
    contactHours: draft.contactHours,
    levelText: draft.levelText,
    instructor: draft.instructor,
    prerequisitesRaw,
    prerequisites,
    corequisitesRaw: draft.corequisitesRaw,
    requirement: draft.requirement,
    danglingPrerequisites: [],
    warnings,
  };
}

const CANONICAL_CODE_RE = /^([A-Z]+)\d+$/;

function subjectOf(code: string | null): string | null {
  const match = code ? CANONICAL_CODE_RE.exec(code) : null;
  return match ? match[1]! : null;
}

/**
 * Second pass, because a dangling reference can only be seen once every
 * course in the document has been read.
 */
function markDangling(courses: readonly SyllabusCourse[]): SyllabusCourse[] {
  const described = new Set(courses.map((course) => course.code).filter(Boolean));
  return courses.map((course) => {
    const subject = subjectOf(course.code);
    const dangling = (course.prerequisites?.groups ?? [])
      .flatMap((group) => group.options)
      .filter((option) => subjectOf(option) === subject && !described.has(option));
    if (dangling.length === 0) return course;
    return {
      ...course,
      danglingPrerequisites: dangling,
      warnings: [
        ...course.warnings,
        `prerequisite ${dangling.join(", ")} is not described in this document`,
      ],
    };
  });
}

/**
 * Assemble form rows, from however many pages, into courses. A new course
 * starts at every Course Number row, so a course spanning a page break is
 * not a special case.
 */
export function assembleSyllabus(rows: readonly FormRow[]): SyllabusCourse[] {
  const out: SyllabusCourse[] = [];
  let draft: Draft | null = null;
  // Which field a bare continuation row extends. Only the prerequisite list
  // is known to wrap in a way that changes meaning; everything else is prose
  // we are not reassembling here.
  let continuing: "prerequisites" | null = null;

  for (const { label, value } of rows) {
    if (!label) {
      if (draft && continuing === "prerequisites" && value) draft.prerequisiteLines.push(value);
      continue;
    }
    continuing = null;

    if (COURSE_NUMBER_RE.test(label)) {
      if (draft) out.push(finish(draft));
      const [rawCode, titleEn] = splitPair(value, /\s*Course Name\s*/i);
      draft = newDraft(rawCode, titleEn);
      continue;
    }
    if (!draft) continue;

    if (CREDIT_HOURS_RE.test(label)) {
      const [credits, contact] = splitPair(value, /\s*Contact hours\s*/i);
      draft.credits = number(credits);
      draft.contactHours = number(contact);
    } else if (LEVEL_RE.test(label)) {
      draft.levelText = value;
    } else if (INSTRUCTOR_RE.test(label)) {
      draft.instructor ||= value;
    } else if (PREREQ_RE.test(label)) {
      draft.sawPrerequisiteRow = true;
      if (value) draft.prerequisiteLines.push(value);
      continuing = "prerequisites";
    } else if (COREQ_RE.test(label)) {
      draft.corequisitesRaw ||= value;
    } else if (REQUIREMENT_RE.test(label)) {
      const normalised = value.toLowerCase();
      if (normalised.startsWith("required")) draft.requirement = "required";
      else if (normalised.startsWith("elective")) draft.requirement = "elective";
    }
  }

  if (draft) out.push(finish(draft));
  return markDangling(out);
}
