/**
 * Reads for the course pages.
 *
 * A course means different things to different students, which is the whole
 * premise of the project: CS1461 is one of nineteen a CS student picks three
 * of, and may be required outright in another department's plan or absent
 * from a third. So a course is never returned on its own, it is returned with
 * its placements, one per current plan it appears in, each saying which
 * department and in what role.
 *
 * A course with no placement in any plan we show is still a real row,
 * because a plan or Banner listed it. It comes back with an empty placement
 * list rather than a 404, and the page says so.
 */
import { searchTerms } from "@nahj/core";
import type { InArgs } from "@libsql/client";

import type { Database } from "./client.js";
import { scheduleSnapshotKey, syllabusSnapshotKey } from "./prerequisite-import.js";
import { all, asDate, first, marks } from "./sql.js";

/** A current plan of a department the site shows, joined as `p` and `d`. */
const SHOWN = "p.status = 'current' AND d.short_code IS NOT NULL";

export interface CoursePlacement {
  readonly planId: number;
  /** The department's short code, such as 'CS'. */
  readonly department: string;
  /** The programme name the plan's report prints. */
  readonly planTitleAr: string | null;
  readonly statedYear: number | null;
  /** Set when the course is required outright in this plan. */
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
  readonly credits: number | null;
}

export interface CourseDetail extends CourseRow {
  readonly placements: readonly CoursePlacement[];
  /**
   * Prerequisite groups recorded for this course in the plans shown. Zero
   * means nothing has been recorded, which is not the same as no
   * prerequisites and must never be rendered as though it were.
   */
  readonly prerequisiteGroupCount: number;
}

export interface CourseSearchOptions {
  readonly query?: string;
  /** Only the courses one plan places, required or in a pool. */
  readonly planId?: number;
  /** Narrows to courses that sit in a pool rather than required. */
  readonly onlyElective?: boolean;
  readonly limit?: number;
}

const COURSE_COLUMNS = "co.code, co.subject, co.number, co.title_ar, co.title_en, co.credits";

interface CourseColumns {
  code: string;
  subject: string;
  number: string;
  title_ar: string | null;
  title_en: string | null;
  credits: number | null;
}

function toCourseRow(row: CourseColumns): CourseRow {
  return {
    code: row.code,
    subject: row.subject,
    number: row.number,
    titleAr: row.title_ar,
    titleEn: row.title_en,
    credits: row.credits,
  };
}

/**
 * The courses the shown plans place, narrowed by a query.
 *
 * A word of three characters or more is looked up in the trigram index, so
 * a search reads index entries rather than every course, which Turso bills.
 * A query with no such word, such as "cs", matches the start of a code
 * instead, on the code's own unique index.
 */
export async function searchCourses(
  db: Database,
  options: CourseSearchOptions = {},
): Promise<CourseRow[]> {
  const limit = Math.min(options.limit ?? 50, 200);
  const query = (options.query ?? "").trim();
  const terms = searchTerms(query);
  const plan = options.planId ?? null;

  const args: InArgs = [plan, plan, plan, plan, options.onlyElective ? 1 : 0];
  let narrowed = "";
  if (terms.length > 0) {
    narrowed = "AND co.id IN (SELECT rowid FROM course_search WHERE course_search MATCH ?)";
    args.push(terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(" AND "));
  } else if (query !== "") {
    const prefix = query.replace(/\s+/g, "").toUpperCase();
    narrowed = "AND co.code >= ? AND co.code < ?";
    args.push(prefix, prefix + "\u{10FFFF}");
  }
  args.push(limit);

  const rows = await all<CourseColumns>(
    db,
    `WITH placed AS (
       SELECT pc.course_id, 0 AS in_pool
         FROM plan_course pc JOIN plan p ON p.id = pc.plan_id JOIN department d ON d.code = p.department_code
        WHERE ${SHOWN} AND (? IS NULL OR p.id = ?)
       UNION ALL
       SELECT epc.course_id, 1
         FROM elective_pool_course epc
         JOIN elective_pool e ON e.id = epc.pool_id
         JOIN plan p ON p.id = e.plan_id JOIN department d ON d.code = p.department_code
        WHERE ${SHOWN} AND (? IS NULL OR p.id = ?)
     )
     SELECT ${COURSE_COLUMNS}
       FROM course co
      WHERE co.id IN (SELECT course_id FROM placed WHERE ? = 0 OR in_pool = 1)
        ${narrowed}
      ORDER BY co.code
      LIMIT ?`,
    args,
  );
  return rows.map(toCourseRow);
}

export async function courseByCode(db: Database, code: string): Promise<CourseDetail | null> {
  const row = await first<CourseColumns & { id: number; prerequisite_group_count: number }>(
    db,
    `SELECT co.id, ${COURSE_COLUMNS},
            (SELECT count(*) FROM prerequisite_group g
               JOIN plan p ON p.id = g.plan_id JOIN department d ON d.code = p.department_code
              WHERE g.course_id = co.id AND ${SHOWN}) AS prerequisite_group_count
       FROM course co WHERE co.code = ?`,
    [code],
  );
  if (!row) return null;

  const placements = await all<{
    plan_id: number;
    department: string;
    plan_title_ar: string | null;
    stated_year: number | null;
    kind: string | null;
    level: number | null;
    pool_name_ar: string | null;
    pool_kind: string | null;
    pool_choose_count: number | null;
    pool_size: number | null;
  }>(
    db,
    `SELECT p.id AS plan_id, d.short_code AS department, p.title_ar AS plan_title_ar, p.stated_year,
            pc.kind, pc.level, NULL AS pool_name_ar, NULL AS pool_kind,
            NULL AS pool_choose_count, NULL AS pool_size
       FROM plan_course pc
       JOIN plan p ON p.id = pc.plan_id JOIN department d ON d.code = p.department_code
      WHERE pc.course_id = ? AND ${SHOWN}
     UNION ALL
     SELECT p.id, d.short_code, p.title_ar, p.stated_year, NULL, NULL,
            e.name_ar, e.kind, e.choose_count,
            (SELECT count(*) FROM elective_pool_course x WHERE x.pool_id = e.id)
       FROM elective_pool_course epc
       JOIN elective_pool e ON e.id = epc.pool_id
       JOIN plan p ON p.id = e.plan_id JOIN department d ON d.code = p.department_code
      WHERE epc.course_id = ? AND ${SHOWN}
     ORDER BY 2`,
    [row.id, row.id],
  );

  return {
    ...toCourseRow(row),
    prerequisiteGroupCount: row.prerequisite_group_count,
    placements: placements.map((entry) => ({
      planId: entry.plan_id,
      department: entry.department,
      planTitleAr: entry.plan_title_ar,
      statedYear: entry.stated_year,
      kind: entry.kind,
      level: entry.level,
      poolNameAr: entry.pool_name_ar,
      poolKind: entry.pool_kind,
      poolChooseCount: entry.pool_choose_count,
      poolSize: entry.pool_size,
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
  readonly minCompletedCredits: number | null;
  readonly minLevel: number | null;
  readonly noteAr: string | null;
  readonly needsReview: boolean;
  readonly derivedFrom: string;
  /** Alternatives within this group: any one of them satisfies it. */
  readonly options: readonly PrerequisiteOptionRow[];
}

export interface PlanPrerequisites {
  readonly planId: number;
  readonly department: string;
  readonly planTitleAr: string | null;
  readonly statedYear: number | null;
  /** ANDed: every group must be satisfied. Empty only where `coveredBy` says a source stated none. */
  readonly groups: readonly PrerequisiteGroupRow[];
  /** The source that stated this course's rules in this plan, "none" included, where one is recorded. */
  readonly coveredBy: string | null;
}

interface GroupColumns {
  group_id: number;
  course_code: string;
  kind: string;
  min_completed_credits: number | null;
  min_level: number | null;
  note_ar: string | null;
  needs_review: number;
  derived_from: string;
}

/**
 * The groups a filter over `prerequisite_group g` (joined to `course c`,
 * `plan p` and `department d`) selects, each with its options. Two reads and
 * a join in memory, where Postgres built the JSON itself.
 */
async function groupsWhere(
  db: Database,
  where: string,
  args: InArgs,
): Promise<(GroupColumns & { plan_id: number; options: PrerequisiteOptionRow[] })[]> {
  const from = `FROM prerequisite_group g
    JOIN course c ON c.id = g.course_id
    JOIN plan p ON p.id = g.plan_id
    JOIN department d ON d.code = p.department_code
    WHERE ${where}`;
  const [groups, options] = await Promise.all([
    all<GroupColumns & { plan_id: number }>(
      db,
      `SELECT g.id AS group_id, g.plan_id, c.code AS course_code, g.kind, g.min_completed_credits,
              g.min_level, g.note_ar, g.needs_review, g.derived_from
       ${from}
       ORDER BY c.code, g.id`,
      args,
    ),
    all<{ group_id: number; code: string; title_ar: string | null; min_grade: string | null }>(
      db,
      `SELECT o.group_id, rc.code, rc.title_ar, o.min_grade
         FROM prerequisite_option o
         JOIN course rc ON rc.id = o.requires_course_id
        WHERE o.group_id IN (SELECT g.id ${from})
        ORDER BY rc.code`,
      args,
    ),
  ]);
  const byGroup = new Map<number, PrerequisiteOptionRow[]>();
  for (const option of options) {
    const list = byGroup.get(option.group_id) ?? [];
    list.push({ code: option.code, titleAr: option.title_ar, minGrade: option.min_grade });
    byGroup.set(option.group_id, list);
  }
  return groups.map((group) => ({ ...group, options: byGroup.get(group.group_id) ?? [] }));
}

function toGroupRow(row: GroupColumns & { options: PrerequisiteOptionRow[] }): PrerequisiteGroupRow {
  return {
    groupId: row.group_id,
    kind: row.kind,
    minCompletedCredits: row.min_completed_credits,
    minLevel: row.min_level,
    noteAr: row.note_ar,
    needsReview: row.needs_review === 1,
    derivedFrom: row.derived_from,
    options: row.options,
  };
}

/**
 * What a course requires, per department's current plan, because each
 * department states its own rules (Khalid, 2026-12-06).
 *
 * A plan with no groups is absent from the result rather than present and
 * empty, unless a source covered the course there, when it comes back with no
 * groups and `coveredBy` naming the source that said "none". The page must not
 * render "no prerequisites" for a plan nobody has recorded any for, which is
 * why the caller is told which plans hold the course as well.
 */
export async function coursePrerequisites(db: Database, code: string): Promise<PlanPrerequisites[]> {
  const [groups, coverage] = await Promise.all([
    groupsWhere(db, `c.code = ? AND ${SHOWN}`, [code]),
    all<{ plan_id: number; department: string; title_ar: string | null; stated_year: number | null; covered_by: string }>(
      db,
      `SELECT p.id AS plan_id, d.short_code AS department, p.title_ar, p.stated_year,
              pc.derived_from AS covered_by
         FROM prerequisite_coverage pc
         JOIN course c ON c.id = pc.course_id AND c.code = ?
         JOIN plan p ON p.id = pc.plan_id JOIN department d ON d.code = p.department_code
        WHERE ${SHOWN}`,
      [code],
    ),
  ]);
  const plans = groups.length > 0
    ? await all<{ plan_id: number; department: string; title_ar: string | null; stated_year: number | null }>(
        db,
        `SELECT p.id AS plan_id, d.short_code AS department, p.title_ar, p.stated_year
           FROM plan p JOIN department d ON d.code = p.department_code
          WHERE p.id IN (${marks(new Set(groups.map((g) => g.plan_id)).size)})`,
        [...new Set(groups.map((g) => g.plan_id))],
      )
    : [];

  const coveredBy = new Map(coverage.map((row) => [row.plan_id, row.covered_by]));
  const byPlan = new Map<number, PlanPrerequisites>();
  for (const plan of [...plans, ...coverage]) {
    if (byPlan.has(plan.plan_id)) continue;
    byPlan.set(plan.plan_id, {
      planId: plan.plan_id,
      department: plan.department,
      planTitleAr: plan.title_ar,
      statedYear: plan.stated_year,
      groups: groups.filter((group) => group.plan_id === plan.plan_id).map(toGroupRow),
      coveredBy: coveredBy.get(plan.plan_id) ?? null,
    });
  }
  return [...byPlan.values()].sort((a, b) => a.department.localeCompare(b.department));
}

/** Courses that name this one as a prerequisite in a shown plan: what taking it opens up. */
export async function unlockedBy(
  db: Database,
  code: string,
): Promise<{ code: string; titleAr: string | null; department: string }[]> {
  const rows = await all<{ code: string; title_ar: string | null; department: string }>(
    db,
    `SELECT DISTINCT c.code, c.title_ar, d.short_code AS department
       FROM prerequisite_option o
       JOIN course rc ON rc.id = o.requires_course_id AND rc.code = ?
       JOIN prerequisite_group g ON g.id = o.group_id
       JOIN plan p ON p.id = g.plan_id JOIN department d ON d.code = p.department_code
       JOIN course c ON c.id = g.course_id
      WHERE ${SHOWN}
      ORDER BY c.code, d.short_code`,
    [code],
  );
  return rows.map((row) => ({ code: row.code, titleAr: row.title_ar, department: row.department }));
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
  const [terms, sections] = await Promise.all([
    all<{ code: string; name_ar: string | null; sections_synced_at: number | null }>(
      db,
      "SELECT code, name_ar, sections_synced_at FROM term WHERE sections_synced_at IS NOT NULL ORDER BY code DESC",
    ),
    all<{
      term_code: string;
      crn: string;
      section_number: string | null;
      campus: string | null;
      instructor_id: number | null;
      instructor_name: string | null;
      instructor_raw: string | null;
    }>(
      db,
      `SELECT s.term_code, s.crn, s.section_number, s.campus, s.instructor_id,
              i.canonical_name_ar AS instructor_name, s.instructor_raw
         FROM section s
         JOIN course c ON c.id = s.course_id AND c.code = ?
         LEFT JOIN instructor i ON i.id = s.instructor_id
        ORDER BY s.campus NULLS LAST, s.section_number NULLS LAST, s.crn`,
      [code],
    ),
  ]);
  return terms.map((term) => ({
    termCode: term.code,
    termNameAr: term.name_ar,
    capturedAt: asDate(term.sections_synced_at),
    sections: sections
      .filter((row) => row.term_code === term.code)
      .map((row) => ({
        crn: row.crn,
        sectionNumber: row.section_number,
        campus: row.campus,
        instructorId: row.instructor_id,
        instructorName: row.instructor_name,
        instructorRaw: row.instructor_raw,
      })),
  }));
}

/**
 * Every rule one plan holds, keyed by the course it constrains.
 *
 * A course no source has covered is absent rather than mapped to an empty
 * list, and the caller must read absence as "nobody has said", the only
 * reading that cannot overstate what a student may take. An empty list is a
 * source saying the course has none, which `prerequisite_coverage` records;
 * zero groups alone could never say it.
 */
export async function planPrerequisites(
  db: Database,
  planId: number,
): Promise<Map<string, PrerequisiteGroupRow[]>> {
  const [groups, covered] = await Promise.all([
    groupsWhere(db, "g.plan_id = ?", [planId]),
    all<{ course_code: string }>(
      db,
      `SELECT c.code AS course_code
         FROM prerequisite_coverage pc JOIN course c ON c.id = pc.course_id
        WHERE pc.plan_id = ?`,
      [planId],
    ),
  ]);

  const byCourse = new Map<string, PrerequisiteGroupRow[]>();
  for (const group of groups) {
    byCourse.set(group.course_code, [...(byCourse.get(group.course_code) ?? []), toGroupRow(group)]);
  }
  for (const row of covered) {
    if (!byCourse.has(row.course_code)) byCourse.set(row.course_code, []);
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
 * The capture a plan's rules were read from, for the provenance footer.
 * Banner's capture when the plan holds rules derived from it, since that
 * import replaces every course it covers; otherwise the newest of a schedule
 * sheet and a set of syllabi, since an import of either replaces the plan's
 * rules. Null when none left a snapshot, in which case the page falls back to
 * naming the source kind alone.
 */
export async function prerequisiteCapture(
  db: Database,
  plan: { readonly planId: number; readonly department: string; readonly statedYear: number | null },
): Promise<PrerequisiteCapture | null> {
  const year = plan.statedYear ?? 0;
  const schedule = scheduleSnapshotKey(plan.department, year);
  const row = await first<{ key: string; source: string; url: string | null; fetched_at: number }>(
    db,
    `WITH from_banner AS (
       SELECT EXISTS (SELECT 1 FROM prerequisite_group
                       WHERE plan_id = ? AND derived_from = 'banner_prerequisites')
           OR EXISTS (SELECT 1 FROM prerequisite_coverage
                       WHERE plan_id = ? AND derived_from = 'banner_prerequisites') AS yes
     )
     SELECT r.key, r.source, r.url, r.fetched_at
       FROM raw_snapshot r, from_banner
      WHERE (from_banner.yes AND r.source = 'banner_prerequisites')
         OR (NOT from_banner.yes AND r.key IN (?, ?))
      ORDER BY r.fetched_at DESC
      LIMIT 1`,
    [plan.planId, plan.planId, schedule, syllabusSnapshotKey(plan.department, year)],
  );
  if (!row) return null;
  return {
    document: row.source === "banner_prerequisites" ? "banner" : row.key === schedule ? "schedule" : "syllabus",
    source: row.source,
    url: row.url,
    fetchedAt: new Date(row.fetched_at),
  };
}
