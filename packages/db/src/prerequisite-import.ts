/**
 * Writing a prerequisite graph into a catalog.
 *
 * Prerequisites hang off a catalog, not off a course, because that is the
 * whole premise: a 1444 student and a 1447 student take the same course under
 * different rules. So this replaces the rules for one catalog and touches no
 * other.
 *
 * Replace rather than append. There is no unique index on
 * `prerequisite_group` and there should not be: a course can legitimately
 * have several groups. Re-importing therefore deletes the catalog's existing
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
 */
import type { PrerequisiteGroupDraft } from "@nahj/core";
import { and, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";
import {
  catalog,
  course,
  prerequisiteCoverage,
  prerequisiteGroup,
  prerequisiteOption,
  program,
} from "./schema.js";

/**
 * Where a schedule sheet's capture is filed in the raw layer. One function,
 * because the importer writes under this key and the explorer's provenance
 * footer reads it back, and two spellings would fail with no error at all.
 */
export function scheduleSnapshotKey(programCode: string, admissionYear: number): string {
  return `schedule:${programCode}:${admissionYear}`;
}

/** The same, for a catalog whose rules came from the ABET syllabi. */
export function syllabusSnapshotKey(programCode: string, admissionYear: number): string {
  return `syllabus:${programCode}:${admissionYear}`;
}
export interface PrerequisiteImportResult {
  readonly groups: number;
  readonly options: number;
  readonly needsReview: number;
  /** Requirements naming a course nahj holds no row for. */
  readonly unresolved: readonly string[];
  /** Courses in the draft nahj holds no row for. */
  readonly skipped: readonly string[];
  /** Courses left as they were because their rules in this catalog came from Banner. */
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
 * from any other source leaves a course alone whose rules in this catalog
 * came from Banner, and says so. A course Banner said has none has no group to
 * show it, so its coverage row is what marks it.
 */
export async function importPrerequisites(
  db: Database,
  catalogId: number,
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

  const rows = await db
    .select({ id: course.id, code: course.code })
    .from(course)
    .where(inArray(course.code, [...codes]));
  const idByCode = new Map(rows.map((row) => [row.code, row.id]));

  const fromBanner = new Set<number>();
  if (derivedFrom !== "banner_prerequisites" && idByCode.size > 0) {
    const ids = [...idByCode.values()];
    const held = await db
      .selectDistinct({ courseId: prerequisiteGroup.courseId })
      .from(prerequisiteGroup)
      .where(
        and(
          eq(prerequisiteGroup.catalogId, catalogId),
          eq(prerequisiteGroup.derivedFrom, "banner_prerequisites"),
          inArray(prerequisiteGroup.courseId, ids),
        ),
      );
    const covered = await db
      .select({ courseId: prerequisiteCoverage.courseId })
      .from(prerequisiteCoverage)
      .where(
        and(
          eq(prerequisiteCoverage.catalogId, catalogId),
          eq(prerequisiteCoverage.derivedFrom, "banner_prerequisites"),
          inArray(prerequisiteCoverage.courseId, ids),
        ),
      );
    for (const row of [...held, ...covered]) fromBanner.add(row.courseId);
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

  // Clear what this catalog already holds for these courses, so a re-import
  // replaces rather than accumulates. Options cascade with their group.
  const courseIds = [
    ...new Set([
      ...writable.map((group) => idByCode.get(group.courseCode)!),
      ...replaces
        .map((code) => idByCode.get(code))
        .filter((id): id is number => id !== undefined && !fromBanner.has(id)),
    ]),
  ];
  if (courseIds.length > 0) {
    await db
      .delete(prerequisiteGroup)
      .where(
        and(
          eq(prerequisiteGroup.catalogId, catalogId),
          inArray(prerequisiteGroup.courseId, courseIds),
        ),
      );
  }

  let optionCount = 0;
  let reviewCount = 0;
  for (const group of writable) {
    const missing = group.options
      .map((option) => option.requiresCourseCode)
      .filter((code) => !idByCode.has(code));
    for (const code of missing) unresolved.add(code);

    const note = missing.length
      ? [group.noteAr, `${missing.join(", ")} is not a course in this catalog`]
          .filter(Boolean)
          .join("; ")
      : group.noteAr;
    const needsReview = group.needsReview || missing.length > 0;
    if (needsReview) reviewCount++;

    const [inserted] = await db
      .insert(prerequisiteGroup)
      .values({
        catalogId,
        courseId: idByCode.get(group.courseCode)!,
        kind: group.kind,
        minCompletedCredits:
          group.minCompletedCredits === null ? null : String(group.minCompletedCredits),
        minLevel: group.minLevel,
        noteAr: note,
        derivedFrom,
        // The parser read this outright rather than inferring it, and a
        // group carrying an unresolvable code is flagged rather than
        // discounted: confidence is about the reading, not the data.
        confidence: "1.0",
        needsReview,
      })
      .returning({ id: prerequisiteGroup.id });

    const options = group.options
      .map((option) => idByCode.get(option.requiresCourseCode))
      .filter((id): id is number => id !== undefined);
    if (options.length > 0) {
      await db.insert(prerequisiteOption).values(
        options.map((requiresCourseId, index) => ({
          groupId: inserted!.id,
          requiresCourseId,
          minGrade: group.options[index]?.minGrade ?? null,
        })),
      );
      optionCount += options.length;
    }
  }

  const coveredIds = [
    ...new Set(
      replaces
        .map((code) => idByCode.get(code))
        .filter((id): id is number => id !== undefined && !fromBanner.has(id)),
    ),
  ];
  if (coveredIds.length > 0) {
    await db
      .insert(prerequisiteCoverage)
      .values(coveredIds.map((courseId) => ({ catalogId, courseId, derivedFrom, observedAt })))
      .onConflictDoUpdate({
        target: [prerequisiteCoverage.catalogId, prerequisiteCoverage.courseId],
        set: { derivedFrom: sql`excluded.derived_from`, observedAt: sql`excluded.observed_at` },
      });
  }

  return {
    groups: writable.length,
    options: optionCount,
    needsReview: reviewCount,
    unresolved: [...unresolved],
    skipped: [...skipped],
    keptFromBanner: [...keptFromBanner],
  };
}

/** How many groups a catalog holds, and how many of them want a human. */
export async function prerequisiteCounts(
  db: Database,
  catalogId: number,
): Promise<{ groups: number; needsReview: number }> {
  const rows = await db
    .select({
      groups: sql<number>`count(*)::int`,
      needsReview: sql<number>`count(*) FILTER (WHERE ${prerequisiteGroup.needsReview})::int`,
    })
    .from(prerequisiteGroup)
    .where(eq(prerequisiteGroup.catalogId, catalogId));
  return { groups: rows[0]?.groups ?? 0, needsReview: rows[0]?.needsReview ?? 0 };
}

/** The catalog a programme and cohort name, or null if it has not been imported. */
export async function findCatalog(
  db: Database,
  programCode: string,
  admissionYear: number,
): Promise<number | null> {
  const rows = await db
    .select({ id: catalog.id })
    .from(catalog)
    .innerJoin(program, eq(program.id, catalog.programId))
    .where(and(eq(program.code, programCode), eq(catalog.admissionYear, admissionYear)));
  return rows[0]?.id ?? null;
}
