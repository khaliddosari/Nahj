/**
 * Reading the two-semester schedule sheet.
 *
 * This is the only document that carries prerequisites for the current
 * cohort. The Banner plan report has no prerequisite column anywhere in its
 * twelve pages, so until this arrived every 1447 course was `null`: not "no
 * prerequisites" but "nobody has told us", which `evaluate` renders as
 * uncertain and keeps out of every eligible list.
 *
 * The sheet is a sequence of titled sections, each with its own header row:
 * Semester One through Eight, then the elective tracks. Rows between the
 * headers are courses, except the ones with no code, which stand in for a
 * choice the student has not made yet ("مقرر من المتطلبات الجامعية"). Those
 * are placeholders rather than courses and are counted, not parsed.
 *
 * Subjects are written in Latin here and in Arabic in the plan report, and
 * the sheet prints the Arabic course name beside each row, which is what
 * made the mapping checkable instead of a guess: matching the two documents
 * on that title, the numbers agree on all 53 courses. See `subjects.ts`.
 *
 * A comma in a prerequisite cell means AND. "CS 1312, STA 1011, MAT 1227" is
 * three requirements, not three alternatives, and `parsePrerequisites`
 * already reads it that way.
 */

import { parsePrerequisites, type PrereqParse } from "./prereq.js";
import { courseCode } from "./subjects.js";
import { foldSourceText } from "./text.js";

/** One cell, already stringified by whatever read the workbook. */
export type ScheduleCell = string;

export interface ScheduleCourse {
  /** The section heading this row sat under, verbatim. */
  readonly section: string;
  readonly rawCode: string;
  /** Canonical code, or null when the subject is not in the alias map. */
  readonly code: string | null;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly credits: number | null;
  /**
   * null when the sheet had no prerequisite column for this row at all. An
   * empty cell under a column that exists is the source saying there are
   * none, which is `{ groups: [], unparsed: null }` and a different claim.
   */
  readonly prerequisites: PrereqParse | null;
}

export interface ScheduleSheet {
  readonly courses: readonly ScheduleCourse[];
  /** Rows standing in for a choice not yet made. Not courses. */
  readonly placeholders: number;
  /** Prerequisites naming a course this sheet never defines. */
  readonly dangling: readonly { code: string; requiredBy: readonly string[] }[];
}

const HEADER_FIRST_CELL = "course code";
const TOTAL_ROW = "total";
const CODE_RE = /^([A-Za-z]{2,4}|[ء-ي]{2,6})\s*(\d{3,4})$/;

interface Columns {
  readonly code: number;
  readonly nameEn: number;
  readonly credits: number;
  readonly prerequisites: number;
  readonly nameAr: number;
}

function clean(cell: ScheduleCell | undefined): string {
  return foldSourceText(cell ?? "").replace(/\s+/g, " ").trim();
}

/** Read the column positions off the header row rather than assuming them. */
function columnsFrom(row: readonly ScheduleCell[]): Columns | null {
  const find = (needle: string): number =>
    row.findIndex((cell) => clean(cell).toLowerCase().startsWith(needle));
  const code = find(HEADER_FIRST_CELL);
  if (code < 0) return null;
  return {
    code,
    nameEn: find("course name"),
    credits: find("credit"),
    prerequisites: find("prerequisite"),
    // 'Course Name in Arabic' also starts with 'course name', so it is the
    // second such column rather than the first.
    nameAr: row.findIndex(
      (cell, index) => index > find("course name") && clean(cell).toLowerCase().includes("arabic"),
    ),
  };
}

function number(text: string): number | null {
  const value = parseFloat(text);
  return Number.isFinite(value) ? value : null;
}

export function parseScheduleSheet(rows: readonly (readonly ScheduleCell[])[]): ScheduleSheet {
  const courses: ScheduleCourse[] = [];
  let placeholders = 0;
  let section = "";
  let columns: Columns | null = null;

  for (const row of rows) {
    const first = clean(row[0]);
    const header = columnsFrom(row);
    if (header) {
      columns = header;
      continue;
    }
    if (first.toLowerCase() === TOTAL_ROW) continue;

    // A section heading is a merged cell, and a reader expands one of those
    // across every column it spans, so the row reads as the same text
    // repeated. That is the signal, rather than counting filled cells.
    const filledCells = row.map(clean).filter((cell) => cell.length > 0);
    if (filledCells.length > 0 && filledCells.every((cell) => cell === filledCells[0])) {
      section = filledCells[0]!;
      continue;
    }
    if (!columns) continue;

    const rawCode = clean(row[columns.code]);
    if (!rawCode) {
      if (filledCells.length > 0) placeholders++;
      continue;
    }

    const match = CODE_RE.exec(rawCode.replace(/\s+/g, " "));
    // 'CS 14xx' is the sheet's way of writing "an elective goes here", not a
    // course. A code shaped like a code whose subject happens to be unknown
    // is a different thing and is kept, with a null code.
    if (!match) {
      placeholders++;
      continue;
    }
    const prerequisiteCell = columns.prerequisites >= 0 ? clean(row[columns.prerequisites]) : null;
    courses.push({
      section,
      rawCode,
      code: courseCode(match[1]!, match[2]!),
      titleEn: columns.nameEn >= 0 ? clean(row[columns.nameEn]) : "",
      titleAr: columns.nameAr >= 0 ? clean(row[columns.nameAr]) : "",
      credits: columns.credits >= 0 ? number(clean(row[columns.credits])) : null,
      prerequisites: prerequisiteCell === null ? null : parsePrerequisites(prerequisiteCell),
    });
  }

  // A prerequisite naming a course the sheet never defines is reported, not
  // corrected. The real 1447 sheet has none; the transit syllabi had three.
  const defined = new Set(courses.map((course) => course.code).filter(Boolean));
  const dangling = new Map<string, string[]>();
  for (const course of courses) {
    for (const group of course.prerequisites?.groups ?? []) {
      for (const option of group.options) {
        if (defined.has(option)) continue;
        dangling.set(option, [...(dangling.get(option) ?? []), course.code ?? course.rawCode]);
      }
    }
  }

  return {
    courses,
    placeholders,
    dangling: [...dangling].map(([code, requiredBy]) => ({ code, requiredBy })),
  };
}
