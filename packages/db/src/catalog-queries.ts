/**
 * Reads for the public site.
 *
 * Every one of these carries its own provenance out with it: which source the
 * rows came from and when that source was captured. P2 is not a footer
 * component, it is a property of the query, because a page can only show
 * where a number came from if the number arrives with it.
 *
 * Plain SQL through the driver rather than the query builder, for the reason
 * status.ts gives: these are reporting reads over joins and aggregates, and
 * the typed schema buys nothing that the row types below do not.
 */
import { sql } from "drizzle-orm";

import type { Database } from "./client.js";

export interface ProgrammeSummary {
  readonly programCode: string;
  readonly programNameAr: string;
  readonly admissionYear: number;
  readonly catalogId: number;
  readonly courseCount: number;
  readonly poolCount: number;
  readonly capturedAt: Date | null;
}

export interface CatalogCourseRow {
  readonly code: string;
  readonly titleAr: string | null;
  readonly credits: string | null;
  readonly level: number | null;
  readonly kind: string;
}

export interface CatalogPoolRow {
  readonly poolId: number;
  readonly nameAr: string;
  readonly kind: string | null;
  readonly chooseCount: number | null;
  readonly minCredits: string | null;
  readonly courses: readonly { code: string; titleAr: string | null; credits: string | null }[];
}

export interface SourceFreshness {
  readonly source: string;
  readonly lastSuccess: Date | null;
  readonly status: string | null;
}

export async function listProgrammes(db: Database): Promise<ProgrammeSummary[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      p.code                          AS program_code,
      p.name_ar                       AS program_name_ar,
      c.admission_year                AS admission_year,
      c.id                            AS catalog_id,
      c.scraped_at                    AS captured_at,
      (SELECT count(*) FROM catalog_requirement r WHERE r.catalog_id = c.id)
        + COALESCE((SELECT sum(ep.choose_count) FROM elective_pool ep WHERE ep.catalog_id = c.id), 0)
                                      AS course_count,
      (SELECT count(*) FROM elective_pool ep WHERE ep.catalog_id = c.id) AS pool_count
    FROM catalog c
    JOIN program p ON p.id = c.program_id
    ORDER BY p.code, c.admission_year DESC`);

  return rows.map((row) => ({
    programCode: String(row["program_code"]),
    programNameAr: String(row["program_name_ar"]),
    admissionYear: Number(row["admission_year"]),
    catalogId: Number(row["catalog_id"]),
    courseCount: Number(row["course_count"]),
    poolCount: Number(row["pool_count"]),
    capturedAt: row["captured_at"] ? new Date(String(row["captured_at"])) : null,
  }));
}

export async function catalogByProgramme(
  db: Database,
  programCode: string,
  admissionYear: number,
): Promise<ProgrammeSummary | null> {
  const all = await listProgrammes(db);
  return (
    all.find(
      (entry) => entry.programCode === programCode && entry.admissionYear === admissionYear,
    ) ?? null
  );
}

export async function requiredCourses(
  db: Database,
  catalogId: number,
): Promise<CatalogCourseRow[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT co.code, co.title_ar, co.credits, r.level, r.kind
    FROM catalog_requirement r
    JOIN course co ON co.id = r.course_id
    WHERE r.catalog_id = ${catalogId}
    ORDER BY r.level NULLS LAST, co.code`);
  return rows.map((row) => ({
    code: String(row["code"]),
    titleAr: row["title_ar"] === null ? null : String(row["title_ar"]),
    credits: row["credits"] === null ? null : String(row["credits"]),
    level: row["level"] === null ? null : Number(row["level"]),
    kind: String(row["kind"]),
  }));
}

export async function electivePools(db: Database, catalogId: number): Promise<CatalogPoolRow[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      ep.id AS pool_id, ep.name_ar, ep.choose_count, ep.min_credits,
      ep.kind,
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('code', co.code, 'titleAr', co.title_ar, 'credits', co.credits)
                          ORDER BY co.code)
           FROM elective_pool_course epc
           JOIN course co ON co.id = epc.course_id
          WHERE epc.pool_id = ep.id),
        '[]'::jsonb) AS courses
    FROM elective_pool ep
    WHERE ep.catalog_id = ${catalogId}
    ORDER BY ep.id`);

  return rows.map((row) => ({
    poolId: Number(row["pool_id"]),
    nameAr: String(row["name_ar"]),
    kind: row["kind"] === null ? null : String(row["kind"]),
    chooseCount: row["choose_count"] === null ? null : Number(row["choose_count"]),
    minCredits: row["min_credits"] === null ? null : String(row["min_credits"]),
    courses: (row["courses"] as CatalogPoolRow["courses"]) ?? [],
  }));
}

/**
 * When each source last succeeded. P6: a source that has not refreshed in 30
 * days gets a banner, and this is the question that answers, which is not the
 * same question as when a page's content last changed.
 */
export async function sourceFreshness(db: Database): Promise<SourceFreshness[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT source, last_success, last_status FROM source_freshness ORDER BY source`);
  return rows.map((row) => ({
    source: String(row["source"]),
    lastSuccess: row["last_success"] ? new Date(String(row["last_success"])) : null,
    status: row["last_status"] === null ? null : String(row["last_status"]),
  }));
}

/**
 * Every course code a catalog holds, required or in an elective pool.
 *
 * An importer needs this to say what its source named that the plan does not.
 * A course with no prerequisites produces no group, so it reaches
 * `importPrerequisites` not at all and cannot be reported from there: without
 * this, a source row the plan has never heard of disappears in silence, which
 * is the one outcome P1 does not allow.
 */
export async function catalogCourseCodes(db: Database, catalogId: number): Promise<Set<string>> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT co.code
    FROM catalog_requirement r
    JOIN course co ON co.id = r.course_id
    WHERE r.catalog_id = ${catalogId}
    UNION
    SELECT co.code
    FROM elective_pool ep
    JOIN elective_pool_course epc ON epc.pool_id = ep.id
    JOIN course co ON co.id = epc.course_id
    WHERE ep.catalog_id = ${catalogId}`);
  return new Set(rows.map((row) => String(row["code"])));
}
