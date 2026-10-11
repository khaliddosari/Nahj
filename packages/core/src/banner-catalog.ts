/**
 * Banner's course listing for a term, read into courses.
 *
 * The listing covers every college, so nothing here assumes CCIS: the college
 * and department are read off each row and left empty when a row does not
 * state one. A course gets the canonical code every other source gives it, so
 * the Banner row for CS 1111 and the plan's row for CS 1111 are one course.
 *
 * A row Nahj cannot turn into a course is counted and named, never dropped
 * quietly: a subject Banner lists is a course code, so a subject missing from
 * `banner-subjects.ts` means the list needs a line, and that is what the
 * reject log is for.
 */
import { normaliseDigits } from "./prereq.js";
import { bannerSubject } from "./subjects.js";
import { tidyText } from "./text.js";

export interface BannerCourseDraft {
  /** Canonical, such as CS1111 or ترخ1320. */
  readonly code: string;
  readonly subject: string;
  /** Exactly as Banner writes it, leading zeros included: 0001 and 001 are different courses. */
  readonly number: string;
  /** The subject code as Banner prints it. */
  readonly bannerSubject: string;
  readonly titleAr: string | null;
  /** The single value Banner states. Empty for a range, which is not a number of credits. */
  readonly credits: number | null;
  readonly lectureHours: number | null;
  readonly collegeCode: string | null;
  readonly collegeNameAr: string | null;
  readonly departmentCode: string | null;
  readonly departmentNameAr: string | null;
}

export interface BannerRejection {
  readonly reason: string;
  readonly subject: string | null;
  readonly count: number;
  readonly example: string | null;
}

export interface BannerCatalogDraft {
  readonly courses: readonly BannerCourseDraft[];
  readonly rejected: readonly BannerRejection[];
  readonly warnings: readonly string[];
  /** Courses whose credit hours are a range, so none is stored. */
  readonly creditRanges: readonly string[];
}

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** Collects rejections by reason and subject, keeping the first row as the example. */
export class RejectionLog {
  private readonly entries = new Map<string, { reason: string; subject: string | null; count: number; example: string | null }>();

  add(reason: string, subject: string | null, example: string | null): void {
    const key = `${reason}\u0001${subject ?? ""}`;
    const entry = this.entries.get(key);
    if (entry) entry.count++;
    else this.entries.set(key, { reason, subject, count: 1, example });
  }

  list(): BannerRejection[] {
    return [...this.entries.values()];
  }
}

export function normaliseBannerCatalog(rows: unknown): BannerCatalogDraft {
  if (!Array.isArray(rows)) throw new Error("a Banner course list is an array of courses");

  const courses: BannerCourseDraft[] = [];
  const seen = new Set<string>();
  const rejected = new RejectionLog();
  const warnings: string[] = [];
  const creditRanges: string[] = [];

  for (const row of rows) {
    const subjectCode = isRow(row) ? text(row["subjectCode"]) ?? text(row["subject"]) : null;
    const rawNumber = isRow(row) ? text(row["courseNumber"]) : null;
    if (!isRow(row) || subjectCode === null || rawNumber === null) {
      rejected.add("not a course row", null, null);
      continue;
    }

    const number = normaliseDigits(rawNumber);
    const subject = bannerSubject(subjectCode);
    if (subject === null) {
      rejected.add("subject is not in Banner's list", subjectCode, `${subjectCode} ${number}`);
      continue;
    }

    const code = `${subject}${number}`;
    if (seen.has(code)) {
      warnings.push(`${code} appears more than once; the first row is kept`);
      continue;
    }
    seen.add(code);

    const range = row["creditHourHigh"] !== null && row["creditHourHigh"] !== undefined;
    const low = row["creditHourLow"];
    let credits: number | null = null;
    if (range) {
      creditRanges.push(code);
    } else if (typeof low === "number" && Number.isFinite(low)) {
      credits = low;
    } else if (low !== null && low !== undefined) {
      warnings.push(`${code} has credit hours that are not a number: ${JSON.stringify(low)}`);
    }
    const lecture = row["lectureHourLow"];

    courses.push({
      code,
      subject,
      number,
      bannerSubject: subjectCode,
      titleAr: tidyText(row["courseTitle"]),
      credits,
      lectureHours: typeof lecture === "number" && Number.isFinite(lecture) ? lecture : null,
      collegeCode: text(row["collegeCode"]),
      collegeNameAr: tidyText(row["college"]),
      departmentCode: text(row["departmentCode"]),
      departmentNameAr: tidyText(row["department"]),
    });
  }

  return { courses, rejected: rejected.list(), warnings, creditRanges };
}
