/**
 * Reads for the instructor pages.
 *
 * P3 lives in the shape of these types. `ratings` is a list, one entry per
 * source, each carrying its own figure, its own scale, its own review count
 * and its own link. There is no field here that could hold a combined number,
 * because the moment one exists something will populate it: unirate's 90.8%
 * over 87 reviews and qeeem's figure over 22 are different measurements of
 * different populations, and averaging them produces a number nobody
 * published and nobody can check.
 *
 * A rating whose `scorePercent` is null is not a zero. It means the source
 * lists the instructor and nobody has rated them, which the page has to say
 * in words rather than draw as an empty bar.
 */
import { normalizeName } from "@nahj/core";
import { sql } from "drizzle-orm";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";

export interface InstructorRatingRow {
  readonly source: string;
  /**
   * Which profile on that source. A person can have more than one: unirate
   * holds several pages for eight of them, and each page has its own score.
   */
  readonly externalId: string | null;
  /** Null means nobody has rated them. Never render this as zero. */
  readonly scorePercent: number | null;
  /** What the source itself published, kept verbatim. */
  readonly rawScore: string | null;
  readonly rawScale: string | null;
  readonly reviewCount: number | null;
  readonly url: string | null;
  readonly observedAt: Date | null;
}

export interface InstructorListRow {
  readonly id: number;
  readonly nameAr: string;
  readonly department: string | null;
  readonly bestReviewCount: number;
  readonly ratings: readonly InstructorRatingRow[];
}

export interface InstructorProfile extends InstructorListRow {
  readonly collegeCode: string | null;
  /** Profiles that fold to this name and nobody has confirmed are the same person. */
  readonly unconfirmedAliases: readonly { rawName: string; source: string; url: string | null }[];
}

const RATINGS_JSON = sql`
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'source',       r.source,
      'externalId',   r.external_id,
      'scorePercent', r.score_percent,
      'rawScore',     r.raw_score,
      'rawScale',     r.raw_scale,
      'reviewCount',  r.review_count,
      'url',          r.url,
      'observedAt',   r.observed_at
    ) ORDER BY r.source)
    FROM instructor_rating_current r
    WHERE r.instructor_id = i.id
  ), '[]'::jsonb)`;

interface RawRating {
  source: string;
  externalId: string | null;
  scorePercent: string | number | null;
  rawScore: string | null;
  rawScale: string | null;
  reviewCount: number | null;
  url: string | null;
  observedAt: string | null;
}

function toRatings(value: unknown): InstructorRatingRow[] {
  return ((value as RawRating[]) ?? []).map((row) => ({
    source: row.source,
    externalId: row.externalId,
    scorePercent: row.scorePercent === null ? null : Number(row.scorePercent),
    rawScore: row.rawScore,
    rawScale: row.rawScale,
    reviewCount: row.reviewCount,
    url: row.url,
    observedAt: row.observedAt ? new Date(row.observedAt) : null,
  }));
}

/**
 * Search by folded name, so 'د. محمد العتيبي' finds 'محمد بن عبدالله العتيبي'.
 * Ordered by how much evidence there is rather than alphabetically: an
 * instructor with 87 reviews is more likely the one being looked for than one
 * with none.
 */
export async function searchInstructors(
  db: Database,
  options: { query?: string; department?: string; limit?: number } = {},
): Promise<InstructorListRow[]> {
  const limit = Math.min(options.limit ?? 30, 100);
  const key = options.query ? normalizeName(options.query) : "";
  const department = options.department ?? "";

  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      i.id, i.canonical_name_ar AS name_ar, i.department,
      COALESCE((SELECT max(r.review_count) FROM instructor_rating_current r
                 WHERE r.instructor_id = i.id), 0) AS best_review_count,
      ${RATINGS_JSON} AS ratings
    FROM instructor i
    WHERE (${key} = '' OR i.normalized_key % ${key} OR i.normalized_key ILIKE ${"%" + key + "%"})
      AND (${department} = '' OR i.department = ${department})
    ORDER BY
      CASE WHEN ${key} = '' THEN 0 ELSE similarity(i.normalized_key, ${key}) END DESC,
      best_review_count DESC,
      i.canonical_name_ar
    LIMIT ${limit}`);

  return rows.map((row) => ({
    id: Number(row["id"]),
    nameAr: String(row["name_ar"]),
    department: row["department"] === null ? null : String(row["department"]),
    bestReviewCount: Number(row["best_review_count"]),
    ratings: toRatings(row["ratings"]),
  }));
}

export async function instructorById(
  db: Database,
  id: number,
): Promise<InstructorProfile | null> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      i.id, i.canonical_name_ar AS name_ar, i.department, i.college_code,
      COALESCE((SELECT max(r.review_count) FROM instructor_rating_current r
                 WHERE r.instructor_id = i.id), 0) AS best_review_count,
      ${RATINGS_JSON} AS ratings,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('rawName', a.raw_name, 'source', a.source, 'url', NULL))
        FROM instructor_alias a
        WHERE a.instructor_id = i.id AND a.confirmed = false
      ), '[]'::jsonb) AS unconfirmed
    FROM instructor i
    WHERE i.id = ${id}`);

  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row["id"]),
    nameAr: String(row["name_ar"]),
    department: row["department"] === null ? null : String(row["department"]),
    collegeCode: row["college_code"] === null ? null : String(row["college_code"]),
    bestReviewCount: Number(row["best_review_count"]),
    ratings: toRatings(row["ratings"]),
    unconfirmedAliases:
      (row["unconfirmed"] as InstructorProfile["unconfirmedAliases"]) ?? [],
  };
}

export interface TaughtCourse {
  readonly code: string;
  readonly titleAr: string | null;
  readonly sections: number;
  /** As printed, the campuses those sections sit at. */
  readonly campuses: readonly string[];
}

export interface TermTeaching {
  readonly termCode: string;
  readonly termNameAr: string | null;
  /** When the term's section listing was captured. */
  readonly capturedAt: Date | null;
  readonly courses: readonly TaughtCourse[];
}

/**
 * What a person teaches in every term whose section listing is captured,
 * newest first, from the sections whose first-listed name was ruled to be
 * them. A section where they are a later name is not counted, because no
 * ruling covers that name, so a term with no courses means nothing is linked,
 * not that they teach nothing.
 */
export async function instructorTeaching(db: Database, instructorId: number): Promise<TermTeaching[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT
      t.code AS term_code, t.name_ar AS term_name_ar, t.sections_synced_at,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'code', taught.code, 'titleAr', taught.title_ar,
          'sections', taught.sections, 'campuses', taught.campuses
        ) ORDER BY taught.sections DESC, taught.code)
        FROM (
          SELECT c.code, c.title_ar, count(*)::int AS sections,
            COALESCE(array_agg(DISTINCT s.campus) FILTER (WHERE s.campus IS NOT NULL), '{}') AS campuses
          FROM section s
          JOIN course c ON c.id = s.course_id
          WHERE s.term_code = t.code AND s.instructor_id = ${instructorId}
          GROUP BY c.code, c.title_ar
        ) taught
      ), '[]'::jsonb) AS courses
    FROM term t
    WHERE t.sections_synced_at IS NOT NULL
    ORDER BY t.code DESC`);

  return rows.map((row) => ({
    termCode: String(row["term_code"]),
    termNameAr: row["term_name_ar"] === null ? null : String(row["term_name_ar"]),
    capturedAt: row["sections_synced_at"] ? new Date(String(row["sections_synced_at"])) : null,
    courses: (row["courses"] as TermTeaching["courses"]) ?? [],
  }));
}

/**
 * How many people a source lists, rated or not. People rather than profiles,
 * because unirate holds several pages for some of them.
 */
export async function instructorsOnSource(db: Database, source: SourceKindValue): Promise<number> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT count(DISTINCT instructor_id)::int AS count
    FROM instructor_rating_current
    WHERE source = ${source}::source_kind`);
  return Number(rows[0]?.["count"] ?? 0);
}

export async function instructorDepartments(db: Database): Promise<{ name: string; count: number }[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    SELECT department AS name, count(*)::int AS count
    FROM instructor WHERE department IS NOT NULL
    GROUP BY department ORDER BY count DESC, department`);
  return rows.map((row) => ({ name: String(row["name"]), count: Number(row["count"]) }));
}
