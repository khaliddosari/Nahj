/**
 * Writing a parsed unirate capture into the instructor tables.
 *
 * Two rules shape everything here.
 *
 * **An import never overwrites what another source already established.**
 * Today unirate is the only writer, so the question looks academic; the
 * moment qeeem or a Banner section list also writes instructors, an import
 * that clobbers `canonical_name_ar` with its own spelling would quietly
 * undo a better one. Conflicts therefore fill what is empty and leave the
 * rest alone. The one thing unirate may move is its own earlier choice: a
 * department one of the person's own unirate pages states, which shifts to
 * whichever their pages hold the most reviews in once a merge changes that.
 *
 * **A collision merges only when something says it is one person.** Two
 * unirate profiles whose names fold to one key may be one person with a
 * duplicate profile or two people who share a name. The parser merges them
 * on the department rule or on one of Khalid's rulings, and a merged profile
 * keeps its own rating. Anything else gets an `instructor_alias` row with
 * `confirmed = false`, which is what the unconfirmed index exists to find,
 * and **no rating**: a score shown on the wrong professor's page is the
 * failure PLAN 4.11 is about.
 *
 * `college_code` is never written. The capture carries a department and no
 * college, and migration 012 removed the CCIS default from that column for
 * this exact import.
 */
import type { UnirateCapture } from "@nahj/core";
import { and, eq, isNull, sql } from "drizzle-orm";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";
import { instructor, instructorAlias, instructorRating } from "./schema.js";

export interface InstructorImportResult {
  readonly instructors: number;
  readonly aliases: number;
  readonly ratings: number;
  /** Ratings not written because nobody has rated that instructor yet. */
  readonly unrated: number;
  /** Profiles queued for a human instead of being merged onto an instructor. */
  readonly queued: number;
  /** Duplicate profiles merged onto an existing instructor, with their ratings. */
  readonly merged: number;
}

export async function importUnirate(
  db: Database,
  capture: UnirateCapture,
  source: SourceKindValue = "unirate",
): Promise<InstructorImportResult> {
  const observedAt = capture.scrapedAt ?? new Date();
  const idsByKey = new Map<string, number>();
  const collisionByKey = new Map(capture.collisions.map((entry) => [entry.normalizedKey, entry]));
  let ratings = 0;
  let unrated = 0;
  let aliases = 0;

  for (const person of capture.instructors) {
    const collision = collisionByKey.get(person.normalizedKey);
    const ownDepartments = [person, ...(collision?.merged ?? [])]
      .map((page) => page.department)
      .filter((department): department is string => department !== null);
    const [row] = await db
      .insert(instructor)
      .values({
        canonicalNameAr: person.nameAr,
        normalizedKey: person.normalizedKey,
        department: collision ? collision.department : person.department,
      })
      .onConflictDoUpdate({
        target: instructor.normalizedKey,
        set: {
          department:
            ownDepartments.length === 0
              ? sql`coalesce(${instructor.department}, excluded.department)`
              : sql`CASE WHEN ${instructor.department} IS NULL
                      OR ${instructor.department} IN (${sql.join(
                        ownDepartments.map((department) => sql`${department}`),
                        sql`, `,
                      )})
                    THEN excluded.department ELSE ${instructor.department} END`,
        },
      })
      .returning({ id: instructor.id });

    const instructorId = row!.id;
    idsByKey.set(person.normalizedKey, instructorId);

    await db
      .insert(instructorAlias)
      .values({
        instructorId,
        source,
        externalId: person.externalId,
        rawName: person.nameAr,
        normalizedKey: person.normalizedKey,
        confidence: "1.0",
        confirmed: true,
      })
      .onConflictDoUpdate({
        target: [instructorAlias.source, instructorAlias.externalId],
        set: { instructorId, rawName: person.nameAr, normalizedKey: person.normalizedKey },
      });
    aliases++;

    // A profile nobody has rated still gets a row: it records that we looked
    // and found no rating, which is a different thing from not being on the
    // site at all. The score is null rather than zero. P6.
    await db
      .delete(instructorRating)
      .where(
        and(
          eq(instructorRating.instructorId, instructorId),
          eq(instructorRating.source, source),
          eq(instructorRating.observedAt, observedAt),
        ),
      );
    await db.insert(instructorRating).values({
      instructorId,
      source,
      externalId: person.externalId,
      scorePercent: person.scorePercent === null ? null : String(person.scorePercent),
      rawScore: person.rawScore,
      rawScale: "percent",
      reviewCount: person.reviewCount,
      url: person.profileUrl,
      observedAt,
    });
    if (person.scorePercent === null) unrated++;
    else ratings++;
  }

  let queued = 0;
  let mergedProfiles = 0;
  for (const collision of capture.collisions) {
    const instructorId = idsByKey.get(collision.normalizedKey);
    if (instructorId === undefined) continue;

    // Same folded name, same stated department: one person the site holds
    // twice. The alias is confirmed and the profile keeps its own rating,
    // because that rating is this person's. Both show, side by side, each
    // with its own count and link; combining them would be the thing P3
    // forbids.
    for (const profile of collision.merged) {
      await db
        .insert(instructorAlias)
        .values({
          instructorId,
          source,
          externalId: profile.externalId,
          rawName: profile.nameAr,
          normalizedKey: profile.normalizedKey,
          confidence: "1.0",
          confirmed: true,
        })
        .onConflictDoUpdate({
          target: [instructorAlias.source, instructorAlias.externalId],
          set: { instructorId, rawName: profile.nameAr, confirmed: true },
        });
      await db
        .delete(instructorRating)
        .where(
          and(
            eq(instructorRating.instructorId, instructorId),
            eq(instructorRating.source, source),
            eq(instructorRating.externalId, profile.externalId),
            eq(instructorRating.observedAt, observedAt),
          ),
        );
      await db.insert(instructorRating).values({
        instructorId,
        source,
        externalId: profile.externalId,
        scorePercent: profile.scorePercent === null ? null : String(profile.scorePercent),
        rawScore: profile.rawScore,
        rawScale: "percent",
        reviewCount: profile.reviewCount,
        url: profile.profileUrl,
        observedAt,
      });
      if (profile.scorePercent === null) unrated++;
      else ratings++;
      mergedProfiles++;
      aliases++;
    }

    for (const profile of collision.queued) {
      await db
        .insert(instructorAlias)
        .values({
          instructorId,
          source,
          externalId: profile.externalId,
          rawName: profile.nameAr,
          normalizedKey: collision.normalizedKey,
          // The strings are identical, which is certain. Whether they are
          // one person is not, and `confirmed` is what says so.
          confidence: "1.0",
          confirmed: false,
        })
        .onConflictDoUpdate({
          target: [instructorAlias.source, instructorAlias.externalId],
          set: { instructorId, rawName: profile.nameAr },
        });
      queued++;
      aliases++;
    }
  }

  return { instructors: idsByKey.size, aliases, ratings, unrated, queued, merged: mergedProfiles };
}

/** The review queue: aliases a human has not confirmed. */
export async function unconfirmedAliases(
  db: Database,
): Promise<{ rawName: string; externalId: string | null }[]> {
  return db
    .select({ rawName: instructorAlias.rawName, externalId: instructorAlias.externalId })
    .from(instructorAlias)
    .where(eq(instructorAlias.confirmed, false));
}

/** Instructors with no college recorded, which after a unirate import is all of them. */
export async function instructorsWithoutCollege(db: Database): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(instructor)
    .where(isNull(instructor.collegeCode));
  return rows[0]?.n ?? 0;
}
