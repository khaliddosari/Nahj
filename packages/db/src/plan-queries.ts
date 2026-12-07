/**
 * Reads for the public site: each department's current plan.
 *
 * Every one of these carries its own provenance out with it: which source the
 * rows came from and when that source was captured. P2 is not a footer
 * component, it is a property of the query, because a page can only show
 * where a number came from if the number arrives with it.
 *
 * The site shows the departments that carry a short code, and only their
 * current plans (Khalid, 2026-12-06). A superseded plan is history, kept and
 * never shown as what a student follows now.
 */
import type { Database } from "./client.js";
import { all, asDate, first, lookup } from "./sql.js";

export interface PlanSummary {
  readonly planId: number;
  /** The short code a URL carries, such as 'CS'. */
  readonly department: string;
  readonly departmentNameAr: string | null;
  /** The programme name the report prints. */
  readonly titleAr: string | null;
  /** The year the report states: which edition this is. */
  readonly statedYear: number | null;
  readonly courseCount: number;
  readonly poolCount: number;
  readonly capturedAt: Date;
  readonly sourceUrl: string | null;
}

export interface PlanCourseRow {
  readonly code: string;
  readonly titleAr: string | null;
  readonly credits: number | null;
  readonly level: number | null;
  readonly kind: string;
}

export interface PlanPoolRow {
  readonly poolId: number;
  readonly nameAr: string;
  readonly kind: string | null;
  readonly chooseCount: number | null;
  readonly minCredits: number | null;
  readonly courses: readonly { code: string; titleAr: string | null; credits: number | null }[];
}

export interface SourceFreshness {
  readonly source: string;
  readonly lastSuccess: Date | null;
  readonly status: string | null;
}

const SUMMARY = `
  SELECT
    p.id AS plan_id, d.short_code AS department, d.name_ar AS department_name_ar,
    p.title_ar, p.stated_year, p.captured_at, p.source_url,
    (SELECT count(*) FROM plan_course pc WHERE pc.plan_id = p.id)
      + coalesce((SELECT sum(e.choose_count) FROM elective_pool e WHERE e.plan_id = p.id), 0) AS course_count,
    (SELECT count(*) FROM elective_pool e WHERE e.plan_id = p.id) AS pool_count
  FROM plan p
  JOIN department d ON d.code = p.department_code
  WHERE p.status = 'current' AND d.short_code IS NOT NULL`;

interface SummaryRow {
  plan_id: number;
  department: string;
  department_name_ar: string | null;
  title_ar: string | null;
  stated_year: number | null;
  captured_at: number;
  source_url: string | null;
  course_count: number;
  pool_count: number;
}

function toSummary(row: SummaryRow): PlanSummary {
  return {
    planId: row.plan_id,
    department: row.department,
    departmentNameAr: row.department_name_ar,
    titleAr: row.title_ar,
    statedYear: row.stated_year,
    courseCount: row.course_count,
    poolCount: row.pool_count,
    capturedAt: new Date(row.captured_at),
    sourceUrl: row.source_url,
  };
}

/** Every shown department's current plan, by short code. */
export async function currentPlans(db: Database): Promise<PlanSummary[]> {
  const rows = await all<SummaryRow>(db, `${SUMMARY} ORDER BY d.short_code`);
  return rows.map(toSummary);
}

/** The current plan of the department a URL or a flag names, or null. */
export async function currentPlan(db: Database, department: string): Promise<PlanSummary | null> {
  const row = await first<SummaryRow>(db, `${SUMMARY} AND d.short_code = ?`, [department.toUpperCase()]);
  return row ? toSummary(row) : null;
}

/** The courses a plan requires outright. Pool courses are in `electivePools`. */
export async function requiredCourses(db: Database, planId: number): Promise<PlanCourseRow[]> {
  const rows = await all<{ code: string; title_ar: string | null; credits: number | null; level: number | null; kind: string }>(
    db,
    `SELECT co.code, coalesce(co.title_ar, pc.title_ar) AS title_ar,
            coalesce(pc.credits, co.credits) AS credits, pc.level, pc.kind
       FROM plan_course pc
       JOIN course co ON co.id = pc.course_id
      WHERE pc.plan_id = ?
      ORDER BY pc.level NULLS LAST, co.code`,
    [planId],
  );
  return rows.map((row) => ({
    code: row.code,
    titleAr: row.title_ar,
    credits: row.credits,
    level: row.level,
    kind: row.kind,
  }));
}

export async function electivePools(db: Database, planId: number): Promise<PlanPoolRow[]> {
  const [pools, members] = await Promise.all([
    all<{ id: number; name_ar: string; kind: string | null; choose_count: number | null; min_credits: number | null }>(
      db,
      "SELECT id, name_ar, kind, choose_count, min_credits FROM elective_pool WHERE plan_id = ? ORDER BY id",
      [planId],
    ),
    all<{ pool_id: number; code: string; title_ar: string | null; credits: number | null }>(
      db,
      `SELECT epc.pool_id, co.code, co.title_ar, co.credits
         FROM elective_pool e
         JOIN elective_pool_course epc ON epc.pool_id = e.id
         JOIN course co ON co.id = epc.course_id
        WHERE e.plan_id = ?
        ORDER BY co.code`,
      [planId],
    ),
  ]);
  return pools.map((pool) => ({
    poolId: pool.id,
    nameAr: pool.name_ar,
    kind: pool.kind,
    chooseCount: pool.choose_count,
    minCredits: pool.min_credits,
    courses: members
      .filter((member) => member.pool_id === pool.id)
      .map((member) => ({ code: member.code, titleAr: member.title_ar, credits: member.credits })),
  }));
}

/**
 * When each source last succeeded. P6: a source that has not refreshed in 30
 * days gets a banner, and this is the question that answers, which is not the
 * same question as when a page's content last changed.
 */
export async function sourceFreshness(db: Database): Promise<SourceFreshness[]> {
  const rows = await all<{ source: string; last_success: number | null; last_status: string | null }>(
    db,
    "SELECT source, last_success, last_status FROM source_freshness ORDER BY source",
  );
  return rows.map((row) => ({
    source: row.source,
    lastSuccess: asDate(row.last_success),
    status: row.last_status,
  }));
}

/**
 * Every course code a plan holds, required or in an elective pool.
 *
 * An importer needs this to say what its source named that the plan does not.
 * A course with no prerequisites produces no group, so it reaches
 * `importPrerequisites` not at all and cannot be reported from there: without
 * this, a source row the plan has never heard of disappears in silence, which
 * is the one outcome P1 does not allow.
 */
export async function planCourseCodes(db: Database, planId: number): Promise<Set<string>> {
  const rows = await all<{ code: string }>(
    db,
    `SELECT co.code FROM plan_course pc JOIN course co ON co.id = pc.course_id WHERE pc.plan_id = ?
     UNION
     SELECT co.code FROM elective_pool e
       JOIN elective_pool_course epc ON epc.pool_id = e.id
       JOIN course co ON co.id = epc.course_id
      WHERE e.plan_id = ?`,
    [planId, planId],
  );
  return new Set(rows.map((row) => row.code));
}

/** The name of each of these courses that Nahj holds one for. */
export async function courseTitles(db: Database, codes: readonly string[]): Promise<Map<string, string>> {
  const rows = await lookup<{ code: string; title_ar: string }>(
    db,
    (m) => `SELECT code, title_ar FROM course WHERE title_ar IS NOT NULL AND code IN (${m})`,
    codes,
  );
  return new Map(rows.map((row) => [row.code, row.title_ar]));
}
