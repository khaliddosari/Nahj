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
import { scheduleSnapshotKey, syllabusSnapshotKey } from "./prerequisite-import.js";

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
  /** Only courses a catalog of this year places, required or in a pool. */
  readonly admissionYear?: number;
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
  const admissionYear = options.admissionYear ?? 0;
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
        ${admissionYear} = 0
        OR EXISTS (SELECT 1 FROM catalog_requirement r
                     JOIN catalog c ON c.id = r.catalog_id
                    WHERE r.course_id = co.id AND c.admission_year = ${admissionYear}
                      AND ${onlyElective} = false)
        OR EXISTS (SELECT 1 FROM elective_pool_course epc
                     JOIN elective_pool ep ON ep.id = epc.pool_id
                     JOIN catalog c ON c.id = ep.catalog_id
                    WHERE epc.course_id = co.id AND c.admission_year = ${admissionYear})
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

export interface PrerequisiteOptionRow {
  readonly code: string;
  readonly titleAr: string | null;
  readonly minGrade: string | null;
}

export interface PrerequisiteGroupRow {
  readonly groupId: number;
  readonly kind: string;
  readonly minCompletedCredits: string | null;
  readonly minLevel: number | null;
  readonly noteAr: string | null;
  readonly needsReview: boolean;
  readonly derivedFrom: string;
  /** Alternatives within this group: any one of them satisfies it. */
  readonly options: readonly PrerequisiteOptionRow[];
}

export interface CataloguePrerequisites {
  readonly catalogId: number;
  readonly programCode: string;
  readonly programNameAr: string;
  readonly admissionYear: number;
  /** ANDed: every group must be satisfied. Empty only where `coveredBy` says a source stated none. */
  readonly groups: readonly PrerequisiteGroupRow[];
  /** The source that stated this course's rules in this catalog, "none" included, where one is recorded. */
  readonly coveredBy: string | null;
}

const OPTIONS_OF_GROUP = sql`
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object('code', rc.code, 'titleAr', rc.title_ar,
                                        'minGrade', o.min_grade) ORDER BY rc.code)
    FROM prerequisite_option o JOIN course rc ON rc.id = o.requires_course_id
    WHERE o.group_id = g.id
  ), '[]'::jsonb)`;

function groupRow(row: Record<string, unknown>): PrerequisiteGroupRow {
  return {
    groupId: Number(row["group_id"]),
    kind: String(row["kind"]),
    minCompletedCredits:
      row["min_completed_credits"] === null ? null : String(row["min_completed_credits"]),
    minLevel: row["min_level"] === null ? null : Number(row["min_level"]),
    noteAr: row["note_ar"] === null ? null : String(row["note_ar"]),
    needsReview: Boolean(row["needs_review"]),
    derivedFrom: String(row["derived_from"]),
    options: (row["options"] as PrerequisiteGroupRow["options"]) ?? [],
  };
}

/**
 * What a course requires, per catalog, because that is the only way the
 * question has an answer: a 1444 student and a 1447 student take the same
 * course under different rules.
 *
 * A catalog with no groups is absent from the result rather than present and
 * empty, unless a source covered the course there, when it comes back with no
 * groups and `coveredBy` naming the source that said "none". The page must not
 * render "no prerequisites" for a cohort nobody has recorded any for, which is
 * why the caller is told which catalogs hold the course as well.
 */
export async function coursePrerequisites(
  db: Database,
  code: string,
): Promise<CataloguePrerequisites[]> {
  const [rows, coverage] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      SELECT
        cat.id AS catalog_id, p.code AS program_code, p.name_ar AS program_name_ar,
        cat.admission_year,
        g.id AS group_id, g.kind::text AS kind, g.min_completed_credits, g.min_level,
        g.note_ar, g.needs_review, g.derived_from::text AS derived_from,
        ${OPTIONS_OF_GROUP} AS options
      FROM prerequisite_group g
      JOIN course c ON c.id = g.course_id AND c.code = ${code}
      JOIN catalog cat ON cat.id = g.catalog_id
      JOIN program p ON p.id = cat.program_id
      ORDER BY cat.admission_year DESC, p.code, g.id`),
    db.execute<Record<string, unknown>>(sql`
      SELECT
        cat.id AS catalog_id, p.code AS program_code, p.name_ar AS program_name_ar,
        cat.admission_year, pc.derived_from::text AS covered_by
      FROM prerequisite_coverage pc
      JOIN course c ON c.id = pc.course_id AND c.code = ${code}
      JOIN catalog cat ON cat.id = pc.catalog_id
      JOIN program p ON p.id = cat.program_id`),
  ]);

  const coveredBy = new Map(coverage.map((row) => [Number(row["catalog_id"]), String(row["covered_by"])]));
  const byCatalog = new Map<number, CataloguePrerequisites>();
  const entry = (row: Record<string, unknown>): CataloguePrerequisites => {
    const catalogId = Number(row["catalog_id"]);
    return {
      catalogId,
      programCode: String(row["program_code"]),
      programNameAr: String(row["program_name_ar"]),
      admissionYear: Number(row["admission_year"]),
      groups: [],
      coveredBy: coveredBy.get(catalogId) ?? null,
    };
  };
  for (const row of rows) {
    const catalogId = Number(row["catalog_id"]);
    const existing = byCatalog.get(catalogId) ?? entry(row);
    byCatalog.set(catalogId, { ...existing, groups: [...existing.groups, groupRow(row)] });
  }
  for (const row of coverage) {
    const catalogId = Number(row["catalog_id"]);
    if (!byCatalog.has(catalogId)) byCatalog.set(catalogId, entry(row));
  }
  return [...byCatalog.values()].sort(
    (a, b) => b.admissionYear - a.admissionYear || a.programCode.localeCompare(b.programCode),
  );
}

/** Courses that name this one as a prerequisite: what taking it opens up. */
export async function unlockedBy(
  db: Database,
  code: string,
): Promise<{ code: string; titleAr: string | null; admissionYear: number }[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT DISTINCT c.code, c.title_ar, cat.admission_year
    FROM prerequisite_option o
    JOIN course rc ON rc.id = o.requires_course_id AND rc.code = ${code}
    JOIN prerequisite_group g ON g.id = o.group_id
    JOIN catalog cat ON cat.id = g.catalog_id
    JOIN course c ON c.id = g.course_id
    ORDER BY c.code`);
  return rows.map((row) => ({
    code: String(row["code"]),
    titleAr: row["title_ar"] === null ? null : String(row["title_ar"]),
    admissionYear: Number(row["admission_year"]),
  }));
}

export interface SectionRow {
  readonly crn: string;
  readonly sectionNumber: string | null;
  /** As printed, which is the only place Banner tells male and female sections apart. */
  readonly campus: string | null;
  /** Set only where someone ruled the first-listed name to be a person Nahj holds. */
  readonly instructorId: number | null;
  readonly instructorName: string | null;
  /** Every name Banner lists, the primary first, as printed. */
  readonly instructorRaw: string | null;
}

export interface TermSections {
  readonly termCode: string;
  readonly termNameAr: string | null;
  /** When the term's section listing was captured. */
  readonly capturedAt: Date | null;
  readonly sections: readonly SectionRow[];
}

/**
 * A course's sections in every term whose listing has been captured, newest
 * first. A captured term that lists none of them comes back with no sections
 * rather than not at all: "the listing names none" and "there is no listing"
 * are different things to tell a student.
 */
export async function courseSections(db: Database, code: string): Promise<TermSections[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      t.code AS term_code, t.name_ar AS term_name_ar, t.sections_synced_at,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'crn', s.crn, 'sectionNumber', s.section_number, 'campus', s.campus,
          'instructorId', s.instructor_id, 'instructorName', i.canonical_name_ar,
          'instructorRaw', s.instructor_raw
        ) ORDER BY s.campus, s.section_number, s.crn)
        FROM section s
        JOIN course c ON c.id = s.course_id AND c.code = ${code}
        LEFT JOIN instructor i ON i.id = s.instructor_id
        WHERE s.term_code = t.code
      ), '[]'::jsonb) AS sections
    FROM term t
    WHERE t.sections_synced_at IS NOT NULL
    ORDER BY t.code DESC`);

  return rows.map((row) => ({
    termCode: String(row["term_code"]),
    termNameAr: row["term_name_ar"] === null ? null : String(row["term_name_ar"]),
    capturedAt: row["sections_synced_at"] ? new Date(String(row["sections_synced_at"])) : null,
    sections: (row["sections"] as TermSections["sections"]) ?? [],
  }));
}

/**
 * Every rule one catalog holds, keyed by the course it constrains.
 *
 * A course no source has covered is absent rather than mapped to an empty
 * list, and the caller must read absence as "nobody has said", the only
 * reading that cannot overstate what a student may take. An empty list is a
 * source saying the course has none, which `prerequisite_coverage` records;
 * zero groups alone could never say it.
 */
export async function catalogPrerequisites(
  db: Database,
  catalogId: number,
): Promise<Map<string, PrerequisiteGroupRow[]>> {
  const [rows, covered] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      SELECT
        c.code AS course_code,
        g.id AS group_id, g.kind::text AS kind, g.min_completed_credits, g.min_level,
        g.note_ar, g.needs_review, g.derived_from::text AS derived_from,
        ${OPTIONS_OF_GROUP} AS options
      FROM prerequisite_group g
      JOIN course c ON c.id = g.course_id
      WHERE g.catalog_id = ${catalogId}
      ORDER BY c.code, g.id`),
    db.execute<Record<string, unknown>>(sql`
      SELECT c.code AS course_code
      FROM prerequisite_coverage pc
      JOIN course c ON c.id = pc.course_id
      WHERE pc.catalog_id = ${catalogId}`),
  ]);

  const byCourse = new Map<string, PrerequisiteGroupRow[]>();
  for (const row of rows) {
    const code = String(row["course_code"]);
    byCourse.set(code, [...(byCourse.get(code) ?? []), groupRow(row)]);
  }
  for (const row of covered) {
    const code = String(row["course_code"]);
    if (!byCourse.has(code)) byCourse.set(code, []);
  }
  return byCourse;
}

export interface PrerequisiteCapture {
  /** Which kind of document the rules were read from. */
  readonly document: "schedule" | "syllabus" | "banner";
  readonly source: string;
  readonly url: string | null;
  readonly fetchedAt: Date;
}

/**
 * The capture a catalog's rules were read from, for the provenance footer.
 * Banner's capture when the catalog holds rules derived from it, since that
 * import replaces every course it covers; otherwise the newest of a schedule
 * sheet and a set of syllabi, since an import of either replaces the
 * catalog's rules. Null when none left a snapshot, in which case the page
 * falls back to naming the source kind alone.
 */
export async function prerequisiteCapture(
  db: Database,
  programCode: string,
  admissionYear: number,
): Promise<PrerequisiteCapture | null> {
  const schedule = scheduleSnapshotKey(programCode, admissionYear);
  const rows = await db.execute<Record<string, unknown>>(sql`
    WITH from_banner AS (
      SELECT EXISTS (
        SELECT 1 FROM prerequisite_group g
        JOIN catalog cat ON cat.id = g.catalog_id
        JOIN program p ON p.id = cat.program_id
        WHERE p.code = ${programCode} AND cat.admission_year = ${admissionYear}
          AND g.derived_from = 'banner_prerequisites'
      ) OR EXISTS (
        SELECT 1 FROM prerequisite_coverage pc
        JOIN catalog cat ON cat.id = pc.catalog_id
        JOIN program p ON p.id = cat.program_id
        WHERE p.code = ${programCode} AND cat.admission_year = ${admissionYear}
          AND pc.derived_from = 'banner_prerequisites'
      ) AS yes
    )
    SELECT key, source::text AS source, url, fetched_at
    FROM raw_snapshot, from_banner
    WHERE (from_banner.yes AND source = 'banner_prerequisites')
       OR (NOT from_banner.yes AND key IN (${schedule}, ${syllabusSnapshotKey(programCode, admissionYear)}))
    ORDER BY fetched_at DESC
    LIMIT 1`);
  const row = rows[0];
  if (!row) return null;
  return {
    document:
      row["source"] === "banner_prerequisites" ? "banner" : row["key"] === schedule ? "schedule" : "syllabus",
    source: String(row["source"]),
    url: row["url"] === null ? null : String(row["url"]),
    fetchedAt: new Date(String(row["fetched_at"])),
  };
}
