/**
 * Writing one department's plan, as a plan report prints it.
 *
 * Which plan the report becomes is decided by the year it states, against the
 * department's current plan (Khalid, 2026-12-06 and 2026-12-07):
 *
 * - no current plan: it becomes the current one;
 * - a later year: it becomes current and the old plan is superseded, kept
 *   whole as history;
 * - the same year: it updates the current plan in place, unless it adds or
 *   drops a course, when the import stops and asks (`update` is the answer);
 * - an earlier year: it is recorded as history and never becomes current.
 *
 * A new plan is written as a draft and switched in by the same atomic batch
 * that fills it, so a reader sees the old plan or the new one, never half of
 * either. A draft left by a failed run is deleted by the next.
 *
 * A requirement whose kind could not be established is **not** written.
 * `plan_course.kind` is NOT NULL, and the only alternatives to skipping are
 * inventing a kind or failing the whole import. It is returned in `skipped`
 * so the caller can refuse to call the import a success.
 *
 * A title the report cut short never overwrites the full one Banner gave the
 * same course, or a re-import would cut it again. See `isClippedTitle`. The
 * plan's own rows keep what it printed, cut or not, since that is what it
 * said.
 */
import type { InStatement } from "@libsql/client";
import type { CatalogDraft } from "@nahj/core";
import { foldSearchText, isClippedTitle } from "@nahj/core";

import type { Database } from "./client.js";
import { all, chunks, first, lookup, marks, NOW_MS, stmt } from "./sql.js";

export interface PlanDepartment {
  /** Banner's department code. */
  readonly code: string;
  readonly collegeCode: string;
  readonly shortCode: string;
}

export interface PlanImportOptions {
  readonly department: PlanDepartment;
  /** Where the capture came from. P2: every row can say where it is from. */
  readonly sourceUrl: string | null;
  /** When the capture was taken, which is not when it was parsed. */
  readonly capturedAt: Date;
  /** A same-year report that adds or drops courses replaces the list only with this. */
  readonly update?: boolean;
  /** Decide and report, write nothing. */
  readonly dryRun?: boolean;
}

export type PlanImportOutcome = "created" | "superseded" | "updated" | "history" | "refused";

export interface PlanImportResult {
  readonly outcome: PlanImportOutcome;
  /** Why a refusal refused. */
  readonly reason: string | null;
  /** The plan written. Null on a dry run that would make a new one, or a refusal. */
  readonly planId: number | null;
  /** The plan this one superseded. */
  readonly supersededPlanId: number | null;
  /** Against the current plan of the same year: what the report adds and drops. */
  readonly added: readonly string[];
  readonly dropped: readonly string[];
  readonly courses: number;
  readonly requirements: number;
  readonly pools: number;
  readonly poolCourses: number;
  /** Requirements that could not be written, with why. */
  readonly skipped: readonly string[];
  /** Courses whose stored title is this plan's, uncut, and was left in place. */
  readonly fullTitlesKept: readonly string[];
}

const PLAN_CODES = `
  SELECT c.code FROM plan_course pc JOIN course c ON c.id = pc.course_id WHERE pc.plan_id = ?
  UNION
  SELECT c.code FROM elective_pool e
    JOIN elective_pool_course epc ON epc.pool_id = e.id
    JOIN course c ON c.id = epc.course_id
   WHERE e.plan_id = ?`;

export async function importPlan(
  db: Database,
  draft: CatalogDraft,
  options: PlanImportOptions,
): Promise<PlanImportResult> {
  const year = draft.statedYear;
  if (year === null) {
    throw new Error(
      `${draft.programCode}: the report states no year, so it cannot be placed among the department's plans`,
    );
  }
  const department = options.department;

  const parsed = new Map(draft.courses.map((item) => [item.code, item]));
  const skipped: string[] = [];
  const requirements = draft.requirements.filter((requirement) => {
    if (requirement.kind === null) {
      skipped.push(`${requirement.courseCode}: no requirement kind established`);
      return false;
    }
    if (!parsed.has(requirement.courseCode)) {
      skipped.push(`${requirement.courseCode}: required but not among the parsed courses`);
      return false;
    }
    return true;
  });
  const pools = draft.pools.map((pool) => {
    const members = [...new Set(pool.courseCodes.filter((code) => parsed.has(code)))];
    const missing = pool.courseCodes.filter((code) => !parsed.has(code)).length;
    if (missing > 0) {
      skipped.push(`pool '${pool.code}': ${missing} courses were not among the parsed courses`);
    }
    return { pool, members };
  });
  const planCodes = new Set([
    ...requirements.map((requirement) => requirement.courseCode),
    ...pools.flatMap((entry) => entry.members),
  ]);

  const current = await first<{ id: number; stated_year: number | null }>(
    db,
    "SELECT id, stated_year FROM plan WHERE department_code = ? AND status = 'current'",
    [department.code],
  );

  let outcome: PlanImportOutcome;
  let reason: string | null = null;
  let added: string[] = [];
  let dropped: string[] = [];
  if (!current) {
    outcome = "created";
  } else if ((current.stated_year ?? Number.NEGATIVE_INFINITY) < year) {
    outcome = "superseded";
  } else if (current.stated_year! > year) {
    const recorded = await first<{ id: number }>(
      db,
      "SELECT id FROM plan WHERE department_code = ? AND status = 'superseded' AND stated_year = ?",
      [department.code, year],
    );
    outcome = recorded ? "refused" : "history";
    if (recorded) reason = `the ${year} plan is already recorded as history, and history is never edited`;
  } else {
    const held = new Set(
      (await all<{ code: string }>(db, PLAN_CODES, [current.id, current.id])).map((row) => row.code),
    );
    added = [...planCodes].filter((code) => !held.has(code)).sort();
    dropped = [...held].filter((code) => !planCodes.has(code)).sort();
    const changesList = added.length > 0 || dropped.length > 0;
    outcome = changesList && !options.update ? "refused" : "updated";
    if (outcome === "refused") {
      reason = `the report states ${year}, the current plan's year, and adds or drops courses`;
    }
  }

  const poolCourses = pools.reduce((total, entry) => total + entry.members.length, 0);
  const base = {
    reason,
    supersededPlanId: outcome === "superseded" ? current!.id : null,
    added,
    dropped,
    courses: parsed.size,
    requirements: requirements.length,
    pools: pools.length,
    poolCourses,
    skipped,
  };

  const stored = await lookup<{ code: string; title_ar: string | null; title_en: string | null }>(
    db,
    (m) => `SELECT code, title_ar, title_en FROM course WHERE code IN (${m})`,
    [...parsed.keys()],
  );
  const storedByCode = new Map(stored.map((row) => [row.code, row]));
  const fullTitlesKept: string[] = [];
  for (const item of parsed.values()) {
    const full = storedByCode.get(item.code)?.title_ar;
    if (full && item.titleAr && isClippedTitle(item.titleAr, full)) fullTitlesKept.push(item.code);
  }

  if (outcome === "refused" || options.dryRun) {
    const planId = outcome === "updated" ? current!.id : null;
    return { outcome, ...base, planId, fullTitlesKept };
  }

  let planId: number;
  if (outcome === "updated") {
    planId = current!.id;
  } else {
    const opened = await db.batch(
      [
        stmt("INSERT INTO college (code) VALUES (?) ON CONFLICT (code) DO NOTHING", [department.collegeCode]),
        stmt(
          `INSERT INTO department (code, college_code, short_code) VALUES (?, ?, ?)
           ON CONFLICT (code) DO UPDATE SET short_code = excluded.short_code`,
          [department.code, department.collegeCode, department.shortCode],
        ),
        stmt("DELETE FROM plan WHERE department_code = ? AND status = 'draft'", [department.code]),
        stmt(
          `INSERT INTO plan (department_code, title_ar, stated_year, source, source_url, captured_at)
           VALUES (?, ?, ?, 'banner_catalog', ?, ?) RETURNING id`,
          [department.code, draft.programNameAr || null, year, options.sourceUrl, options.capturedAt],
        ),
      ],
      "write",
    );
    planId = Number(opened[3]!.rows[0]!["id"]);
  }

  const kept = new Set(fullTitlesKept);
  const statements: InStatement[] = [];
  for (const slice of chunks([...parsed.values()], 100)) {
    const args = slice.flatMap((item) => {
      const existing = storedByCode.get(item.code);
      const title = kept.has(item.code) ? existing!.title_ar : item.titleAr || existing?.title_ar || null;
      return [
        item.code,
        item.subject,
        item.number,
        title,
        item.credits,
        foldSearchText(item.code, title, existing?.title_en),
      ];
    });
    statements.push(
      stmt(
        `INSERT INTO course (code, subject, number, title_ar, credits, search_text)
         VALUES ${slice.map(() => `(${marks(6)})`).join(", ")}
         ON CONFLICT (code) DO UPDATE SET
           title_ar = excluded.title_ar,
           credits = coalesce(excluded.credits, course.credits),
           search_text = excluded.search_text,
           updated_at = ${NOW_MS}`,
        args,
      ),
    );
  }

  if (outcome === "updated") {
    statements.push(
      stmt("UPDATE plan SET title_ar = ?, source_url = ?, captured_at = ? WHERE id = ?", [
        draft.programNameAr || null,
        options.sourceUrl,
        options.capturedAt,
        planId,
      ]),
    );
    statements.push(stmt("DELETE FROM plan_course WHERE plan_id = ?", [planId]));
    statements.push(stmt("DELETE FROM elective_pool WHERE plan_id = ?", [planId]));
    if (dropped.length > 0) {
      const ids = `SELECT id FROM course WHERE code IN (${marks(dropped.length)})`;
      statements.push(
        stmt(`DELETE FROM prerequisite_group WHERE plan_id = ? AND course_id IN (${ids})`, [planId, ...dropped]),
        stmt(`DELETE FROM prerequisite_coverage WHERE plan_id = ? AND course_id IN (${ids})`, [planId, ...dropped]),
      );
    }
  }

  for (const requirement of requirements) {
    const item = parsed.get(requirement.courseCode)!;
    statements.push(
      stmt(
        `INSERT INTO plan_course (plan_id, course_id, kind, level, title_ar, credits)
         SELECT ?, id, ?, ?, ?, ? FROM course WHERE code = ?
         ON CONFLICT (plan_id, course_id) DO UPDATE SET
           kind = excluded.kind, level = excluded.level,
           title_ar = excluded.title_ar, credits = excluded.credits`,
        [planId, requirement.kind, requirement.level, item.titleAr || null, item.credits, item.code],
      ),
    );
  }

  for (const { pool, members } of pools) {
    statements.push(
      stmt(
        `INSERT INTO elective_pool (plan_id, code, name_ar, kind, choose_count, min_credits)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (plan_id, code) DO UPDATE SET
           name_ar = excluded.name_ar, kind = excluded.kind,
           choose_count = excluded.choose_count, min_credits = excluded.min_credits`,
        [planId, pool.code, pool.nameAr, pool.kind, pool.chooseCount, pool.minCredits],
      ),
    );
    for (const code of members) {
      statements.push(
        stmt(
          `INSERT INTO elective_pool_course (pool_id, course_id)
           SELECT e.id, c.id FROM elective_pool e, course c
            WHERE e.plan_id = ? AND e.code = ? AND c.code = ?
           ON CONFLICT DO NOTHING`,
          [planId, pool.code, code],
        ),
      );
    }
  }

  if (outcome === "superseded") {
    statements.push(
      stmt(`UPDATE plan SET status = 'superseded', superseded_at = ${NOW_MS} WHERE id = ?`, [current!.id]),
    );
  }
  if (outcome === "created" || outcome === "superseded") {
    statements.push(stmt("UPDATE plan SET status = 'current' WHERE id = ?", [planId]));
  }
  if (outcome === "history") {
    statements.push(stmt(`UPDATE plan SET status = 'superseded', superseded_at = ${NOW_MS} WHERE id = ?`, [planId]));
  }

  await db.batch(statements, "write");
  return { outcome, ...base, planId, fullTitlesKept };
}
