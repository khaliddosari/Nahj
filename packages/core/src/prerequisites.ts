/**
 * Turning parsed syllabus courses into prerequisite_group and
 * prerequisite_option rows.
 *
 * The rule this module exists for is the one P1 turns on. In the parsed
 * shape, "this course has no prerequisites" is an empty list and "nobody
 * recorded any" is null, and `evaluate` treats them differently on purpose.
 * In the database both would be the same thing: no rows. So an unknown is
 * written as a group that carries no options, no credit threshold and no
 * level threshold, and `needs_review = true`. Nothing about it can be
 * satisfied, so a course whose prerequisites were never recorded can never
 * be reported as one a student is eligible for, and it sits in the review
 * queue until someone looks.
 *
 * A prerequisite that resolves to no course is recorded exactly as the
 * document states it and flagged. The transit syllabi require CS 393, which
 * that document never describes, and the nearest real course is CS 392. The
 * flag is the fix; changing the 3 to a 2 would be a guess written into the
 * one table that must never contain one.
 */

import { type PrereqGroup, parsePrerequisites } from "./prereq.js";
import { type ScheduleCourse } from "./schedule.js";
import { type SyllabusCourse } from "./syllabus.js";

/** Mirrors the `prereq_kind` enum in migration 003. */
export type PrerequisiteKind = "prerequisite" | "corequisite" | "concurrent";

export interface PrerequisiteOptionDraft {
  readonly requiresCourseCode: string;
  readonly minGrade: string | null;
}

export interface PrerequisiteGroupDraft {
  readonly courseCode: string;
  readonly kind: PrerequisiteKind;
  readonly minCompletedCredits: number | null;
  readonly minLevel: number | null;
  /** The original text, whenever a human will need it to resolve the row. */
  readonly noteAr: string | null;
  readonly needsReview: boolean;
  readonly options: readonly PrerequisiteOptionDraft[];
}

export interface PrerequisiteDraft {
  readonly groups: readonly PrerequisiteGroupDraft[];
  readonly warnings: readonly string[];
}

const UNRECORDED_NOTE = "prerequisites were never recorded for this course";

function toOptions(group: PrereqGroup): PrerequisiteOptionDraft[] {
  // min_grade exists on the row but PrereqGroup cannot express one: a cell
  // carrying a grade qualifier is sent to review by the parser instead.
  return group.options.map((code) => ({ requiresCourseCode: code, minGrade: null }));
}

function groupsFor(
  course: { code: string | null; rawCode: string },
  kind: PrerequisiteKind,
  parsed: ReturnType<typeof parsePrerequisites>,
  dangling: readonly string[],
): PrerequisiteGroupDraft[] {
  const out: PrerequisiteGroupDraft[] = [];

  for (const group of parsed.groups) {
    const broken = group.options.filter((code) => dangling.includes(code));
    out.push({
      courseCode: course.code!,
      kind,
      minCompletedCredits: group.minCredits,
      minLevel: group.minLevel,
      noteAr:
        broken.length > 0
          ? `${broken.join(", ")} is required but described nowhere in the source`
          : null,
      needsReview: broken.length > 0,
      options: toOptions(group),
    });
  }

  if (parsed.unparsed !== null) {
    out.push({
      courseCode: course.code!,
      kind,
      minCompletedCredits: null,
      minLevel: null,
      noteAr: parsed.unparsed,
      needsReview: true,
      options: [],
    });
  }

  return out;
}

export function normaliseSyllabus(courses: readonly SyllabusCourse[]): PrerequisiteDraft {
  const groups: PrerequisiteGroupDraft[] = [];
  const warnings: string[] = [];

  for (const course of courses) {
    if (!course.code) {
      warnings.push(`skipped '${course.rawCode}', which is not a resolvable course code`);
      continue;
    }

    if (course.prerequisites === null) {
      groups.push({
        courseCode: course.code,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: UNRECORDED_NOTE,
        needsReview: true,
        options: [],
      });
    } else {
      groups.push(
        ...groupsFor(course, "prerequisite", course.prerequisites, course.danglingPrerequisites),
      );
    }

    if (course.corequisitesRaw) {
      groups.push(
        ...groupsFor(
          course,
          "corequisite",
          parsePrerequisites(course.corequisitesRaw),
          course.danglingPrerequisites,
        ),
      );
    }
  }

  return { groups, warnings };
}

/**
 * The schedule sheet reaching the same tables.
 *
 * Its dangling list is per sheet rather than per course, because the sheet is
 * one document and a requirement either names a row in it or does not. The
 * 1447 sheet has none: 69 requirements, every one resolving.
 */
export function normaliseSchedule(
  courses: readonly ScheduleCourse[],
  dangling: readonly string[] = [],
): PrerequisiteDraft {
  const groups: PrerequisiteGroupDraft[] = [];
  const warnings: string[] = [];

  for (const course of courses) {
    if (!course.code) {
      warnings.push(`skipped '${course.rawCode}', which is not a resolvable course code`);
      continue;
    }
    if (course.prerequisites === null) {
      groups.push({
        courseCode: course.code,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: UNRECORDED_NOTE,
        needsReview: true,
        options: [],
      });
      continue;
    }
    groups.push(
      ...groupsFor(
        { code: course.code, rawCode: course.rawCode },
        "prerequisite",
        course.prerequisites,
        dangling,
      ),
    );
  }

  return { groups, warnings };
}
