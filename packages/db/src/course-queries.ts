/**
 * Reads for the course pages.
 *
 * A course means different things to different students, which is the whole
 * premise of the project: عال1461 is one of nineteen a CS student picks three
 * of, and may be required outright for another programme or absent from a
 * third. So a course is never returned on its own, it is returned with its
 * placements, one per catalog it appears in, each saying which cohort and in
 * what role.
 *
 * A course with no placement in any catalog we hold is still a real row,
 * because the plan listed it. It comes back with an empty placement list
 * rather than a 404, and the page says so.
 */
import { sql } from "drizzle-orm";

import type { Database } from "./client.js";

export interface CoursePlacement {
  readonly catalogId: number;
  readonly programCode: string;
  readonly programNameAr: string;
  readonly admissionYear: number;
  /** Set when the course is required outright in this catalog. */
  readonly kind: string | null;
  readonly level: number | null;
  /** Set when the course is one of the options in a pool. */
  readonly poolNameAr: string | null;
  readonly poolKind: string | null;
  readonly poolChooseCount: number | null;
  readonly poolSize: number | null;
}

export interface CourseRow {
  readonly code: string;
  readonly subject: string;
  readonly number: string;
  readonly titleAr: string | null;
  readonly titleEn: string | null;
  readonly credits: string | null;
}

export interface CourseDetail extends CourseRow {
  readonly placements: readonly CoursePlacement[];
  /**
   * Prerequisite groups recorded for this course, per catalog. Empty means
   * nothing has been recorded, which is not the same as no prerequisites and
   * must never be rendered as though it were.
   */
  readonly prerequisiteGroupCount: number;
}

export interface CourseSearchOptions {
  readonly query?: string;
  readonly catalogId?: number;
  /** 'elective' narrows to courses that sit in a pool rather than required. */
  readonly onlyElective?: boolean;
  readonly limit?: number;
}

export async function searchCourses(
  db: Database,
  options: CourseSearchOptions = {},
): Promise<CourseRow[]> {
  const limit = Math.min(options.limit ?? 50, 200);
  const query = (options.query ?? "").trim();
  const catalogId = options.catalogId ?? 0;
  const onlyElective = options.onlyElective ?? false;

  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT DISTINCT co.code, co.subject, co.number, co.title_ar, co.title_en, co.credits
    FROM course co
    WHERE (${query} = '' OR co.code ILIKE ${"%" + query + "%"} OR co.title_ar ILIKE ${"%" + query + "%"})
      AND (
        ${catalogId} = 0
        OR EXISTS (SELECT 1 FROM catalog_requirement r
                    WHERE r.course_id = co.id AND r.catalog_id = ${catalogId}
                      AND ${onlyElective} = false)
        OR EXISTS (SELECT 1 FROM elective_pool_course epc
                     JOIN elective_pool ep ON ep.id = epc.pool_id
                    WHERE epc.course_id = co.id AND ep.catalog_id = ${catalogId})
      )
      AND (
        ${onlyElective} = false
        OR EXISTS (SELECT 1 FROM elective_pool_course epc WHERE epc.course_id = co.id)
      )
    ORDER BY co.code
    LIMIT ${limit}`);

  return rows.map(toCourseRow);
}

function toCourseRow(row: Record<string, unknown>): CourseRow {
  return {
    code: String(row["code"]),
    subject: String(row["subject"]),
    number: String(row["number"]),
    titleAr: row["title_ar"] === null ? null : String(row["title_ar"]),
    titleEn: row["title_en"] === null ? null : String(row["title_en"]),
    credits: row["credits"] === null ? null : String(row["credits"]),
  };
}

export async function courseByCode(db: Database, code: string): Promise<CourseDetail | null> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT co.id, co.code, co.subject, co.number, co.title_ar, co.title_en, co.credits,
      (SELECT count(*)::int FROM prerequisite_group g WHERE g.course_id = co.id)
        AS prerequisite_group_count
    FROM course co WHERE co.code = ${code}`);
  const row = rows[0];
  if (!row) return null;

  const placements = await db.execute<Record<string, unknown>>(sql`
    SELECT
      c.id AS catalog_id, p.code AS program_code, p.name_ar AS program_name_ar,
      c.admission_year, r.kind, r.level,
      NULL::text AS pool_name_ar, NULL::text AS pool_kind,
      NULL::int AS pool_choose_count, NULL::int AS pool_size
    FROM catalog_requirement r
    JOIN catalog c ON c.id = r.catalog_id
    JOIN program p ON p.id = c.program_id
    WHERE r.course_id = ${row["id"]}

    UNION ALL

    SELECT
      c.id, p.code, p.name_ar, c.admission_year,
      NULL::requirement_kind, NULL::int,
      ep.name_ar, ep.kind::text, ep.choose_count,
      (SELECT count(*)::int FROM elective_pool_course x WHERE x.pool_id = ep.id)
    FROM elective_pool_course epc
    JOIN elective_pool ep ON ep.id = epc.pool_id
    JOIN catalog c ON c.id = ep.catalog_id
    JOIN program p ON p.id = c.program_id
    WHERE epc.course_id = ${row["id"]}

    ORDER BY 4 DESC, 2`);

  return {
    ...toCourseRow(row),
    prerequisiteGroupCount: Number(row["prerequisite_group_count"]),
    placements: placements.map((entry) => ({
      catalogId: Number(entry["catalog_id"]),
      programCode: String(entry["program_code"]),
      programNameAr: String(entry["program_name_ar"]),
      admissionYear: Number(entry["admission_year"]),
      kind: entry["kind"] === null ? null : String(entry["kind"]),
      level: entry["level"] === null ? null : Number(entry["level"]),
      poolNameAr: entry["pool_name_ar"] === null ? null : String(entry["pool_name_ar"]),
      poolKind: entry["pool_kind"] === null ? null : String(entry["pool_kind"]),
      poolChooseCount:
        entry["pool_choose_count"] === null ? null : Number(entry["pool_choose_count"]),
      poolSize: entry["pool_size"] === null ? null : Number(entry["pool_size"]),
    })),
  };
}
