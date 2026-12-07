/**
 * Reads for the instructor pages.
 *
 * P3 lives in the shape of these types. `ratings` is a list, one entry per
 * profile, each carrying its own figure, its own scale, its own review count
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
import { normalizeName, ratio } from "@nahj/core";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";
import { all, asDate, chunks, first, marks } from "./sql.js";

export interface InstructorRatingRow {
  readonly source: string;
  /**
   * Which profile on that source. A person can have more than one: unirate
   * holds several pages for some of them, and each page has its own score.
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

interface RatingColumns {
  instructor_id: number;
  source: string;
  external_id: string | null;
  score_percent: number | null;
  raw_score: string | null;
  raw_scale: string | null;
  review_count: number | null;
  url: string | null;
  observed_at: number | null;
}

/** The current reading of every profile of these instructors, by instructor. */
async function currentRatings(db: Database, ids: readonly number[]): Promise<Map<number, InstructorRatingRow[]>> {
  const byInstructor = new Map<number, InstructorRatingRow[]>();
  for (const slice of chunks(ids, 500)) {
    const rows = await all<RatingColumns>(
      db,
      `SELECT instructor_id, source, external_id, score_percent, raw_score, raw_scale,
              review_count, url, observed_at
         FROM instructor_rating_current
        WHERE instructor_id IN (${marks(slice.length)})
        ORDER BY source, external_id`,
      [...slice],
    );
    for (const row of rows) {
      const list = byInstructor.get(row.instructor_id) ?? [];
      list.push({
        source: row.source,
        externalId: row.external_id,
        scorePercent: row.score_percent,
        rawScore: row.raw_score,
        rawScale: row.raw_scale,
        reviewCount: row.review_count,
        url: row.url,
        observedAt: asDate(row.observed_at),
      });
      byInstructor.set(row.instructor_id, list);
    }
  }
  return byInstructor;
}

function bestReviewCount(ratings: readonly InstructorRatingRow[]): number {
  return ratings.reduce((best, rating) => Math.max(best, rating.reviewCount ?? 0), 0);
}

interface Candidate {
  id: number;
  name_ar: string;
  department: string | null;
  normalized_key: string;
}

/**
 * Search by folded name, so 'د. محمد العتيبي' finds 'محمد بن عبدالله العتيبي'.
 *
 * The trigram index finds everyone sharing a word of three letters or more
 * with the query. Those holding more of the query's words come first, then
 * the nearer by core's ratio, so a middle name the query left out costs less
 * than a first name it got wrong. Ties, and a listing with no query, go by
 * how much evidence there is rather than alphabetically: an instructor with
 * 87 reviews is more likely the one being looked for than one with none.
 */
export async function searchInstructors(
  db: Database,
  options: { query?: string; department?: string; limit?: number } = {},
): Promise<InstructorListRow[]> {
  const limit = Math.min(options.limit ?? 30, 100);
  const key = options.query ? normalizeName(options.query) : "";
  const department = options.department ?? "";
  const words = [...new Set(key.split(" ").filter((word) => [...word].length >= 3))];

  const columns = "SELECT i.id, i.canonical_name_ar AS name_ar, i.department, i.normalized_key FROM instructor i";
  const inDepartment = "(? = '' OR i.department = ?)";
  let candidates: Candidate[];
  if (key === "") {
    candidates = await all<Candidate>(db, `${columns} WHERE ${inDepartment}`, [department, department]);
  } else if (words.length > 0) {
    candidates = await all<Candidate>(
      db,
      `${columns}
        WHERE i.id IN (SELECT rowid FROM instructor_search WHERE instructor_search MATCH ?)
          AND ${inDepartment}`,
      [words.map((word) => `"${word.replaceAll('"', '""')}"`).join(" OR "), department, department],
    );
  } else {
    const pattern = `%${key.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    candidates = await all<Candidate>(
      db,
      `${columns} WHERE i.normalized_key LIKE ? ESCAPE '\\' AND ${inDepartment}`,
      [pattern, department, department],
    );
  }

  const ratings = await currentRatings(db, candidates.map((candidate) => candidate.id));
  const ranked = candidates
    .map((candidate) => {
      const own = ratings.get(candidate.id) ?? [];
      return {
        candidate,
        own,
        best: bestReviewCount(own),
        held: words.filter((word) => candidate.normalized_key.includes(word)).length,
        score: key === "" ? 0 : ratio(candidate.normalized_key, key),
      };
    })
    .sort(
      (a, b) =>
        b.held - a.held ||
        b.score - a.score ||
        b.best - a.best ||
        a.candidate.name_ar.localeCompare(b.candidate.name_ar, "ar"),
    );

  return ranked.slice(0, limit).map(({ candidate, own, best }) => ({
    id: candidate.id,
    nameAr: candidate.name_ar,
    department: candidate.department,
    bestReviewCount: best,
    ratings: own,
  }));
}

export async function instructorById(db: Database, id: number): Promise<InstructorProfile | null> {
  const row = await first<{ id: number; name_ar: string; department: string | null; college_code: string | null }>(
    db,
    "SELECT id, canonical_name_ar AS name_ar, department, college_code FROM instructor WHERE id = ?",
    [id],
  );
  if (!row) return null;
  const [ratings, unconfirmed] = await Promise.all([
    currentRatings(db, [id]),
    all<{ raw_name: string; source: string }>(
      db,
      "SELECT raw_name, source FROM instructor_alias WHERE instructor_id = ? AND confirmed = 0 ORDER BY id",
      [id],
    ),
  ]);
  const own = ratings.get(id) ?? [];
  return {
    id: row.id,
    nameAr: row.name_ar,
    department: row.department,
    collegeCode: row.college_code,
    bestReviewCount: bestReviewCount(own),
    ratings: own,
    unconfirmedAliases: unconfirmed.map((alias) => ({ rawName: alias.raw_name, source: alias.source, url: null })),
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
  const [terms, taught] = await Promise.all([
    all<{ code: string; name_ar: string | null; sections_synced_at: number | null }>(
      db,
      "SELECT code, name_ar, sections_synced_at FROM term WHERE sections_synced_at IS NOT NULL ORDER BY code DESC",
    ),
    all<{ term_code: string; code: string; title_ar: string | null; sections: number; campuses: string }>(
      db,
      `SELECT s.term_code, c.code, c.title_ar, count(*) AS sections,
              json_group_array(DISTINCT s.campus) AS campuses
         FROM section s JOIN course c ON c.id = s.course_id
        WHERE s.instructor_id = ?
        GROUP BY s.term_code, c.code, c.title_ar`,
      [instructorId],
    ),
  ]);
  return terms.map((term) => ({
    termCode: term.code,
    termNameAr: term.name_ar,
    capturedAt: asDate(term.sections_synced_at),
    courses: taught
      .filter((row) => row.term_code === term.code)
      .sort((a, b) => b.sections - a.sections || a.code.localeCompare(b.code))
      .map((row) => ({
        code: row.code,
        titleAr: row.title_ar,
        sections: row.sections,
        campuses: (JSON.parse(row.campuses) as (string | null)[])
          .filter((campus): campus is string => campus !== null)
          .sort(),
      })),
  }));
}

/**
 * How many people a source lists, rated or not. People rather than profiles,
 * because unirate holds several pages for some of them.
 */
export async function instructorsOnSource(db: Database, source: SourceKindValue): Promise<number> {
  const row = await first<{ count: number }>(
    db,
    "SELECT count(DISTINCT instructor_id) AS count FROM instructor_rating_current WHERE source = ?",
    [source],
  );
  return row?.count ?? 0;
}

export async function instructorDepartments(db: Database): Promise<{ name: string; count: number }[]> {
  return all<{ name: string; count: number }>(
    db,
    `SELECT department AS name, count(*) AS count
       FROM instructor WHERE department IS NOT NULL
      GROUP BY department ORDER BY count DESC, department`,
  );
}
