/**
 * Writing a prerequisite graph into a plan.
 *
 * Prerequisites hang off a department's plan, not off a course: each
 * department has its own (Khalid, 2026-12-06), even where Banner's rule for a
 * course they share is the same in all three. So this replaces the rules for
 * one plan and touches no other.
 *
 * Replace rather than append. There is no unique index on
 * `prerequisite_group` and there should not be: a course can legitimately
 * have several groups. Re-importing therefore deletes the plan's existing
 * groups for the courses being written and inserts the new ones, which makes
 * a second run of the same sheet a no-op and a corrected sheet actually
 * correct rather than additive.
 *
 * A requirement naming a course nahj holds no row for is not written as an
 * option, because `prerequisite_option.requires_course_id` is a foreign key
 * and there is nothing to point at. The group is still written, carrying
 * `needs_review` and a note naming the missing code, so the requirement is
 * visible rather than silently absent. Dropping it would turn "you need
 * CS 1110 and we cannot find it" into "you need nothing".
 *
 * One atomic batch per plan: a reader never sees a course's old groups gone
 * and its new ones not yet there. Each group's options take its id from
 * `last_insert_rowid()`, which inserts into a WITHOUT ROWID table, as
 * `prerequisite_option` is, leave alone.
 */
import type { InStatement } from "@libsql/client";
import type { PrerequisiteGroupDraft } from "@nahj/core";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";
import { all, chunks, first, lookup, marks, stmt } from "./sql.js";

/**
 * Where a schedule sheet's capture is filed in the raw layer. One function,
 * because the importer writes under this key and the explorer's provenance
 * footer reads it back, and two spellings would fail with no error at all.
 */
export function scheduleSnapshotKey(department: string, statedYear: number): string {
  return `schedule:${department}:${statedYear}`;
}

/** The same, for a plan whose rules came from the ABET syllabi. */
export function syllabusSnapshotKey(department: string, statedYear: number): string {
  return `syllabus:${department}:${statedYear}`;
}

export interface PrerequisiteImportResult {
  readonly groups: number;
  readonly options: number;
  readonly needsReview: number;
  /** Requirements naming a course nahj holds no row for. */
  readonly unresolved: readonly string[];
  /** Courses in the draft nahj holds no row for. */
  readonly skipped: readonly string[];
  /** Courses left as they were because their rules in this plan came from Banner. */
  readonly keptFromBanner: readonly string[];
}

/**
 * `replaces` names courses whose rules this import states even where it
 * writes no group, as Banner does for a course it says has none. Their old
 * groups go too, so an older source's rule never outlives a newer "none", and
 * each is recorded in `prerequisite_coverage` as observed at `observedAt`, so
 * a reader can tell that "none" from a course no source has covered.
 *
 * Khalid's ruling of 2026-10-13: where Banner's prerequisite table and
 * another source both give a course's rules, Banner's stand. So an import
 * from any other source leaves a course alone whose rules in this plan came
 * from Banner, and says so. A course Banner said has none has no group to
 * show it, so its coverage row is what marks it.
 */
export async function importPrerequisites(
  db: Database,
  planId: number,
  groups: readonly PrerequisiteGroupDraft[],
  derivedFrom: SourceKindValue,
  replaces: readonly string[] = [],
  observedAt: Date = new Date(),
): Promise<PrerequisiteImportResult> {
  const codes = new Set<string>(replaces);
  for (const group of groups) {
    codes.add(group.courseCode);
    for (const option of group.options) codes.add(option.requiresCourseCode);
  }
  if (codes.size === 0) {
    return { groups: 0, options: 0, needsReview: 0, unresolved: [], skipped: [], keptFromBanner: [] };
  }

  const rows = await lookup<{ id: number; code: string }>(
    db,
    (m) => `SELECT id, code FROM course WHERE code IN (${m})`,
    [...codes],
  );
  const idByCode = new Map(rows.map((row) => [row.code, row.id]));

  const fromBanner = new Set<number>();
  if (derivedFrom !== "banner_prerequisites") {
    for (const slice of chunks([...idByCode.values()], 250)) {
      const ids = marks(slice.length);
      const held = await all<{ course_id: number }>(
        db,
        `SELECT course_id FROM prerequisite_group
          WHERE plan_id = ? AND derived_from = 'banner_prerequisites' AND course_id IN (${ids})
         UNION
         SELECT course_id FROM prerequisite_coverage
          WHERE plan_id = ? AND derived_from = 'banner_prerequisites' AND course_id IN (${ids})`,
        [planId, ...slice, planId, ...slice],
      );
      for (const row of held) fromBanner.add(row.course_id);
    }
  }
  const keptFromBanner = new Set<string>();

  const skipped = new Set<string>();
  const unresolved = new Set<string>();
  const writable = groups.filter((group) => {
    const id = idByCode.get(group.courseCode);
    if (id === undefined) {
      skipped.add(group.courseCode);
      return false;
    }
    if (fromBanner.has(id)) {
      keptFromBanner.add(group.courseCode);
      return false;
    }
    return true;
  });

  const stated = (code: string) => {
    const id = idByCode.get(code);
    return id !== undefined && !fromBanner.has(id) ? id : undefined;
  };
  const replacedIds = [...new Set(replaces.map(stated).filter((id): id is number => id !== undefined))];
  const clearedIds = [
    ...new Set([...writable.map((group) => idByCode.get(group.courseCode)!), ...replacedIds]),
  ];

  // Clear what this plan already holds for these courses, so a re-import
  // replaces rather than accumulates. Options cascade with their group.
  const statements: InStatement[] = chunks(clearedIds, 500).map((slice) =>
    stmt(`DELETE FROM prerequisite_group WHERE plan_id = ? AND course_id IN (${marks(slice.length)})`, [
      planId,
      ...slice,
    ]),
  );

  let optionCount = 0;
  let reviewCount = 0;
  for (const group of writable) {
    const missing = group.options
      .map((option) => option.requiresCourseCode)
      .filter((code) => !idByCode.has(code));
    for (const code of missing) unresolved.add(code);

    const note = missing.length
      ? [group.noteAr, `${missing.join(", ")} is not a course in this catalog`].filter(Boolean).join("; ")
      : group.noteAr;
    const needsReview = group.needsReview || missing.length > 0;
    if (needsReview) reviewCount++;

    // The parser read this outright rather than inferring it, and a group
    // carrying an unresolvable code is flagged rather than discounted:
    // confidence is about the reading, not the data.
    statements.push(
      stmt(
        `INSERT INTO prerequisite_group
           (plan_id, course_id, kind, min_completed_credits, min_level, note_ar, derived_from, confidence, needs_review)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1.0, ?)`,
        [
          planId,
          idByCode.get(group.courseCode)!,
          group.kind,
          group.minCompletedCredits,
          group.minLevel,
          note,
          derivedFrom,
          needsReview ? 1 : 0,
        ],
      ),
    );

    const options = group.options.flatMap((option) => {
      const id = idByCode.get(option.requiresCourseCode);
      return id === undefined ? [] : [[id, option.minGrade ?? null] as const];
    });
    if (options.length > 0) {
      statements.push(
        stmt(
          `INSERT INTO prerequisite_option (group_id, requires_course_id, min_grade)
           VALUES ${options.map(() => "(last_insert_rowid(), ?, ?)").join(", ")}
           ON CONFLICT DO NOTHING`,
          options.flat(),
        ),
      );
      optionCount += options.length;
    }
  }

  for (const slice of chunks(replacedIds, 200)) {
    statements.push(
      stmt(
        `INSERT INTO prerequisite_coverage (plan_id, course_id, derived_from, observed_at)
         VALUES ${slice.map(() => "(?, ?, ?, ?)").join(", ")}
         ON CONFLICT (plan_id, course_id) DO UPDATE SET
           derived_from = excluded.derived_from, observed_at = excluded.observed_at`,
        slice.flatMap((courseId) => [planId, courseId, derivedFrom, observedAt]),
      ),
    );
  }

  if (statements.length > 0) await db.batch(statements, "write");

  return {
    groups: writable.length,
    options: optionCount,
    needsReview: reviewCount,
    unresolved: [...unresolved],
    skipped: [...skipped],
    keptFromBanner: [...keptFromBanner],
  };
}

/** How many groups a plan holds, and how many of them want a human. */
export async function prerequisiteCounts(
  db: Database,
  planId: number,
): Promise<{ groups: number; needsReview: number }> {
  const row = await first<{ groups: number; needs_review: number | null }>(
    db,
    "SELECT count(*) AS groups, sum(needs_review) AS needs_review FROM prerequisite_group WHERE plan_id = ?",
    [planId],
  );
  return { groups: row?.groups ?? 0, needsReview: row?.needs_review ?? 0 };
}
