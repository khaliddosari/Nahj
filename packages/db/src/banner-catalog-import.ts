/**
 * Writing Banner's course listing into `course`, `college` and `department`.
 *
 * The listing covers every college, so this fills in what the course table
 * never knew: which college and department a course belongs to, and what
 * Banner says it is worth. Idempotent, and safe to run for any term in any
 * order.
 *
 * A plan is the authority for a course's title and credits, so a course a plan
 * already described keeps both. Banner fills them only where they were empty,
 * and every disagreement is returned so a person can look at it: which of the
 * two is right is not something an import should decide.
 *
 * A title the plan's report cut short is not a disagreement: the two sources
 * print the same title, and only Banner prints all of it. That one takes
 * Banner's in full and is returned as a completion. See `isClippedTitle`.
 *
 * An older capture never overwrites a newer one. The comparison is on the term
 * code, which sorts the way terms happen, so importing 144820 and then 144810
 * leaves the later facts in place.
 *
 * Writes go in batches of a thousand courses, each atomic. A run cut off
 * between two is finished by running it again, which is safe because every
 * write is an upsert.
 */
import type { InStatement } from "@libsql/client";
import type { BannerCourseDraft } from "@nahj/core";
import { comparableTitle, foldSearchText, isClippedTitle } from "@nahj/core";

import type { Database } from "./client.js";
import { chunks, lookup, marks, NOW_MS, stmt } from "./sql.js";

export interface BannerCatalogImportOptions {
  readonly term: string;
  /** When the listing was captured, which is not when it was imported. */
  readonly capturedAt: Date;
}

export interface Disagreement {
  readonly code: string;
  readonly plan: string;
  readonly banner: string;
}

export interface BannerCatalogImportResult {
  readonly inserted: number;
  readonly updated: number;
  /** Courses a newer capture had already described, left as they were. */
  readonly keptNewer: number;
  readonly creditDisagreements: readonly Disagreement[];
  readonly titleDisagreements: readonly Disagreement[];
  /** Plan titles the report cut short, now Banner's in full. */
  readonly titleCompletions: readonly Disagreement[];
  /** Departments Banner named without a college, so no course is filed under them. */
  readonly departmentsWithoutCollege: readonly string[];
}

interface StoredCourse {
  code: string;
  title_ar: string | null;
  title_en: string | null;
  credits: number | null;
  banner_term: string | null;
}

const ROWS_PER_STATEMENT = 100;
const STATEMENTS_PER_BATCH = 10;

export async function importBannerCatalog(
  db: Database,
  drafts: readonly BannerCourseDraft[],
  options: BannerCatalogImportOptions,
): Promise<BannerCatalogImportResult> {
  const stored = await lookup<StoredCourse>(
    db,
    (m) => `SELECT code, title_ar, title_en, credits, banner_term FROM course WHERE code IN (${m})`,
    drafts.map((draft) => draft.code),
  );
  const known = new Map(stored.map((row) => [row.code, row]));

  const colleges = new Map<string, string | null>();
  const departments = new Map<string, { college: string; name: string | null }>();
  const orphaned = new Set<string>();
  for (const draft of drafts) {
    if (draft.collegeCode !== null && !colleges.get(draft.collegeCode)) {
      colleges.set(draft.collegeCode, draft.collegeNameAr);
    }
    if (draft.departmentCode === null) continue;
    if (draft.collegeCode === null) {
      orphaned.add(draft.departmentCode);
    } else if (!departments.get(draft.departmentCode)?.name) {
      departments.set(draft.departmentCode, { college: draft.collegeCode, name: draft.departmentNameAr });
    }
  }
  for (const code of departments.keys()) orphaned.delete(code);

  let inserted = 0;
  let updated = 0;
  let keptNewer = 0;
  const creditDisagreements: Disagreement[] = [];
  const titleDisagreements: Disagreement[] = [];
  const titleCompletions: Disagreement[] = [];

  const rows = drafts.map((draft) => {
    const row = known.get(draft.code);
    if (!row) inserted++;
    else if (row.banner_term === null || row.banner_term <= options.term) updated++;
    else keptNewer++;

    let title = row?.title_ar ?? draft.titleAr;
    if (row && row.credits !== null && draft.credits !== null && row.credits !== draft.credits) {
      creditDisagreements.push({ code: draft.code, plan: String(row.credits), banner: String(draft.credits) });
    }
    if (row?.title_ar && draft.titleAr) {
      const pair = { code: draft.code, plan: row.title_ar, banner: draft.titleAr };
      if (isClippedTitle(row.title_ar, draft.titleAr)) {
        title = draft.titleAr;
        titleCompletions.push(pair);
      } else if (comparableTitle(row.title_ar) !== comparableTitle(draft.titleAr)) {
        titleDisagreements.push(pair);
      }
    }
    const department = draft.departmentCode !== null && departments.has(draft.departmentCode)
      ? draft.departmentCode
      : null;
    return [
      draft.code,
      draft.subject,
      draft.number,
      title,
      row?.credits ?? draft.credits,
      draft.collegeCode,
      department,
      draft.credits,
      draft.lectureHours,
      options.term,
      options.capturedAt,
      foldSearchText(draft.code, title, row?.title_en),
    ];
  });

  const setup: InStatement[] = [];
  for (const slice of chunks([...colleges], ROWS_PER_STATEMENT)) {
    setup.push(
      stmt(
        `INSERT INTO college (code, name_ar) VALUES ${slice.map(() => "(?, ?)").join(", ")}
         ON CONFLICT (code) DO UPDATE SET name_ar = coalesce(college.name_ar, excluded.name_ar)`,
        slice.flat(),
      ),
    );
  }
  for (const slice of chunks([...departments], ROWS_PER_STATEMENT)) {
    setup.push(
      stmt(
        `INSERT INTO department (code, college_code, name_ar) VALUES ${slice.map(() => "(?, ?, ?)").join(", ")}
         ON CONFLICT (code) DO UPDATE SET
           college_code = excluded.college_code,
           name_ar = coalesce(department.name_ar, excluded.name_ar)`,
        slice.flatMap(([code, entry]) => [code, entry.college, entry.name]),
      ),
    );
  }
  if (setup.length > 0) await db.batch(setup, "write");

  const statements = chunks(rows, ROWS_PER_STATEMENT).map((slice) =>
    stmt(
      `INSERT INTO course (code, subject, number, title_ar, credits, college_code, department_code,
                           banner_credit_hours, banner_lecture_hours, banner_term, banner_fetched_at,
                           search_text)
       VALUES ${slice.map(() => `(${marks(12)})`).join(", ")}
       ON CONFLICT (code) DO UPDATE SET
         title_ar = excluded.title_ar,
         credits = excluded.credits,
         college_code = excluded.college_code,
         department_code = excluded.department_code,
         banner_credit_hours = excluded.banner_credit_hours,
         banner_lecture_hours = excluded.banner_lecture_hours,
         banner_term = excluded.banner_term,
         banner_fetched_at = excluded.banner_fetched_at,
         search_text = excluded.search_text,
         updated_at = ${NOW_MS}
       WHERE course.banner_term IS NULL OR course.banner_term <= excluded.banner_term`,
      slice.flat(),
    ),
  );
  for (const batch of chunks(statements, STATEMENTS_PER_BATCH)) await db.batch(batch, "write");

  return {
    inserted,
    updated,
    keptNewer,
    creditDisagreements,
    titleDisagreements,
    titleCompletions,
    departmentsWithoutCollege: [...orphaned].sort(),
  };
}
