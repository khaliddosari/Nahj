/**
 * Writing a normalised plan into the catalog tables.
 *
 * Everything here is idempotent. Importing the same capture twice must leave
 * the database in the state one import would, because the realistic use is
 * re-running after fixing a parser bug rather than starting from an empty
 * database. Every insert names the unique index it conflicts on, and the
 * pool membership of a catalog is replaced wholesale rather than added to,
 * so a course dropped from a pool between exports actually disappears.
 *
 * `college_code` is passed explicitly rather than left to its default. The
 * default says CCIS, and a row that asserts a college nobody observed is the
 * P2 violation migration 012 exists to prevent. Here it happens to be true,
 * and it is true because the page says so.
 *
 * A requirement whose kind could not be established is **not** written.
 * `catalog_requirement.kind` is NOT NULL, and the only alternatives to
 * skipping are inventing a kind or failing the whole import. It is returned
 * in `skipped` so the caller can refuse to call the import a success.
 *
 * A title the report cut short never overwrites the full one Banner gave the
 * same course, or a re-import would cut it again. See `isClippedTitle`.
 */
import type { CatalogDraft } from "@nahj/core";
import { isClippedTitle } from "@nahj/core";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import {
  catalog,
  catalogRequirement,
  course,
  electivePool,
  electivePoolCourse,
  program,
} from "./schema.js";

export interface CatalogImportOptions {
  /** Where the capture came from. P2: every row can say where it is from. */
  readonly sourceUrl: string | null;
  /** When the capture was taken, which is not when it was parsed. */
  readonly capturedAt: Date;
  readonly collegeCode: string;
}

export interface CatalogImportResult {
  readonly programId: number;
  readonly catalogId: number;
  readonly courses: number;
  readonly requirements: number;
  readonly pools: number;
  readonly poolCourses: number;
  /** Requirements that could not be written, with why. */
  readonly skipped: readonly string[];
  /** Courses whose stored title is this plan's, uncut, and was left in place. */
  readonly fullTitlesKept: readonly string[];
}

type Db = PostgresJsDatabase<Record<string, never>>;

export async function importCatalog(
  db: Db,
  draft: CatalogDraft,
  options: CatalogImportOptions,
): Promise<CatalogImportResult> {
  if (draft.admissionYear === null) {
    throw new Error(
      `${draft.programCode}: the capture states no admission year, and a catalog cannot be keyed without one`,
    );
  }

  const [programRow] = await db
    .insert(program)
    .values({
      code: draft.programCode,
      nameAr: draft.programNameAr,
      collegeCode: options.collegeCode,
      sourceUrl: options.sourceUrl,
    })
    .onConflictDoUpdate({
      target: program.code,
      set: {
        nameAr: draft.programNameAr,
        collegeCode: options.collegeCode,
        sourceUrl: options.sourceUrl,
      },
    })
    .returning({ id: program.id });

  const [catalogRow] = await db
    .insert(catalog)
    .values({
      programId: programRow!.id,
      admissionYear: draft.admissionYear,
      sourceUrl: options.sourceUrl,
      scrapedAt: options.capturedAt,
    })
    .onConflictDoUpdate({
      target: [catalog.programId, catalog.admissionYear],
      set: { sourceUrl: options.sourceUrl, scrapedAt: options.capturedAt },
    })
    .returning({ id: catalog.id });

  const catalogId = catalogRow!.id;
  const courseIds = new Map<string, number>();
  const fullTitlesKept: string[] = [];

  if (draft.courses.length > 0) {
    const stored = await db
      .select({ code: course.code, titleAr: course.titleAr })
      .from(course)
      .where(inArray(course.code, draft.courses.map((item) => item.code)));
    const titles = new Map(stored.map((row) => [row.code, row.titleAr]));
    for (const item of draft.courses) {
      const full = titles.get(item.code);
      if (full && item.titleAr && isClippedTitle(item.titleAr, full)) fullTitlesKept.push(item.code);
    }

    const rows = await db
      .insert(course)
      .values(
        draft.courses.map((item) => ({
          code: item.code,
          subject: item.subject,
          number: item.number,
          titleAr: item.titleAr || null,
          credits: item.credits === null ? null : String(item.credits),
        })),
      )
      .onConflictDoUpdate({
        target: course.code,
        set: {
          titleAr: sql`CASE WHEN ${inArray(course.code, fullTitlesKept)} THEN ${course.titleAr} ELSE excluded.title_ar END`,
          credits: sql`excluded.credits`,
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: course.id, code: course.code });
    for (const row of rows) courseIds.set(row.code, row.id);
  }

  const skipped: string[] = [];
  const requirementRows = draft.requirements.flatMap((requirement) => {
    const courseId = courseIds.get(requirement.courseCode);
    if (requirement.kind === null) {
      skipped.push(`${requirement.courseCode}: no requirement kind established`);
      return [];
    }
    if (courseId === undefined) {
      skipped.push(`${requirement.courseCode}: required but not among the parsed courses`);
      return [];
    }
    return [{ catalogId, courseId, kind: requirement.kind, level: requirement.level }];
  });

  if (requirementRows.length > 0) {
    await db
      .insert(catalogRequirement)
      .values(requirementRows)
      .onConflictDoUpdate({
        target: [catalogRequirement.catalogId, catalogRequirement.courseId],
        set: { kind: sql`excluded.kind`, level: sql`excluded.level` },
      });
  }

  let poolCourses = 0;
  for (const pool of draft.pools) {
    const [poolRow] = await db
      .insert(electivePool)
      .values({
        catalogId,
        code: pool.code,
        nameAr: pool.nameAr,
        kind: pool.kind,
        chooseCount: pool.chooseCount,
        minCredits: pool.minCredits === null ? null : String(pool.minCredits),
      })
      .onConflictDoUpdate({
        target: [electivePool.catalogId, electivePool.code],
        set: {
          nameAr: pool.nameAr,
          kind: pool.kind,
          chooseCount: pool.chooseCount,
          minCredits: pool.minCredits === null ? null : String(pool.minCredits),
        },
      })
      .returning({ id: electivePool.id });

    const memberIds = pool.courseCodes
      .map((code) => courseIds.get(code))
      .filter((id): id is number => id !== undefined);

    // Replaced rather than added to, so a course dropped from a pool between
    // exports stops being an option instead of lingering as one.
    await db.delete(electivePoolCourse).where(eq(electivePoolCourse.poolId, poolRow!.id));
    if (memberIds.length > 0) {
      await db
        .insert(electivePoolCourse)
        .values(memberIds.map((courseId) => ({ poolId: poolRow!.id, courseId })));
      poolCourses += memberIds.length;
    }
    if (memberIds.length !== pool.courseCodes.length) {
      skipped.push(
        `pool '${pool.code}': ${pool.courseCodes.length - memberIds.length} courses were not among the parsed courses`,
      );
    }
  }

  // A requirement removed from the plan between exports has to go, or the
  // catalog keeps asserting something the source stopped saying.
  const keptCourseIds = requirementRows.map((row) => row.courseId);
  await db
    .delete(catalogRequirement)
    .where(
      keptCourseIds.length > 0
        ? and(
            eq(catalogRequirement.catalogId, catalogId),
            notInArray(catalogRequirement.courseId, keptCourseIds),
          )
        : eq(catalogRequirement.catalogId, catalogId),
    );

  const keptPoolCodes = draft.pools.map((pool) => pool.code);
  await db
    .delete(electivePool)
    .where(
      keptPoolCodes.length > 0
        ? and(
            eq(electivePool.catalogId, catalogId),
            notInArray(electivePool.code, keptPoolCodes),
          )
        : eq(electivePool.catalogId, catalogId),
    );

  return {
    programId: programRow!.id,
    catalogId,
    courses: courseIds.size,
    requirements: requirementRows.length,
    pools: draft.pools.length,
    poolCourses,
    skipped,
    fullTitlesKept,
  };
}
