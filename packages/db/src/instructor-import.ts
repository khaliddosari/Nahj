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
 * `confirmed = 0`, which is what the unconfirmed index exists to find, and
 * **no rating**: a score shown on the wrong professor's page is the failure
 * PLAN 4.11 is about.
 *
 * `college_code` is never written. The capture carries a department and no
 * college, and migration 012 removed the CCIS default from that column for
 * this exact import.
 *
 * A full run is thousands of profiles, so the statements go in batches, each
 * person's whole in one. Every write is an upsert or a replace at the
 * capture's own time, so a run cut off between batches is finished by
 * running it again.
 */
import type { InStatement } from "@libsql/client";
import type { UnirateCapture } from "@nahj/core";

import type { Database } from "./client.js";
import type { SourceKindValue } from "./raw-layer.js";
import { all, chunks, first, marks, stmt } from "./sql.js";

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

interface Profile {
  readonly externalId: string;
  readonly nameAr: string;
  readonly normalizedKey: string;
  readonly scorePercent: number | null;
  readonly rawScore: string | null;
  readonly reviewCount: number | null;
  readonly profileUrl: string | null;
}

const PEOPLE_PER_BATCH = 100;
const ID_OF = "(SELECT id FROM instructor WHERE normalized_key = ?)";

function rating(source: string, key: string, profile: Profile, observedAt: number): InStatement {
  return stmt(
    `INSERT INTO instructor_rating
       (instructor_id, source, external_id, score_percent, raw_score, raw_scale, review_count, url, observed_at)
     VALUES (${ID_OF}, ?, ?, ?, ?, 'percent', ?, ?, ?)`,
    [
      key,
      source,
      profile.externalId,
      profile.scorePercent,
      profile.rawScore,
      profile.reviewCount,
      profile.profileUrl,
      observedAt,
    ],
  );
}

export async function importUnirate(
  db: Database,
  capture: UnirateCapture,
  source: SourceKindValue = "unirate",
): Promise<InstructorImportResult> {
  const observedAt = (capture.scrapedAt ?? new Date()).getTime();
  const written = new Set<string>();
  const collisionByKey = new Map(capture.collisions.map((entry) => [entry.normalizedKey, entry]));
  let ratings = 0;
  let unrated = 0;
  let aliases = 0;
  const people: InStatement[][] = [];

  for (const person of capture.instructors) {
    const collision = collisionByKey.get(person.normalizedKey);
    const ownDepartments = [person, ...(collision?.merged ?? [])]
      .map((page) => page.department)
      .filter((department): department is string => department !== null);
    const department =
      ownDepartments.length === 0
        ? "coalesce(instructor.department, excluded.department)"
        : `CASE WHEN instructor.department IS NULL OR instructor.department IN (${marks(ownDepartments.length)})
                THEN excluded.department ELSE instructor.department END`;
    written.add(person.normalizedKey);

    // A profile nobody has rated still gets a row: it records that we looked
    // and found no rating, which is a different thing from not being on the
    // site at all. The score is null rather than zero. P6.
    people.push([
      stmt(
        `INSERT INTO instructor (canonical_name_ar, normalized_key, department) VALUES (?, ?, ?)
         ON CONFLICT (normalized_key) DO UPDATE SET department = ${department}`,
        [
          person.nameAr,
          person.normalizedKey,
          collision ? collision.department : person.department,
          ...ownDepartments,
        ],
      ),
      stmt(
        `INSERT INTO instructor_alias (instructor_id, source, external_id, raw_name, normalized_key, confidence, confirmed)
         VALUES (${ID_OF}, ?, ?, ?, ?, 1.0, 1)
         ON CONFLICT (source, external_id) DO UPDATE SET
           instructor_id = excluded.instructor_id,
           raw_name = excluded.raw_name,
           normalized_key = excluded.normalized_key`,
        [person.normalizedKey, source, person.externalId, person.nameAr, person.normalizedKey],
      ),
      stmt(`DELETE FROM instructor_rating WHERE instructor_id = ${ID_OF} AND source = ? AND observed_at = ?`, [
        person.normalizedKey,
        source,
        observedAt,
      ]),
      rating(source, person.normalizedKey, person, observedAt),
    ]);
    aliases++;
    if (person.scorePercent === null) unrated++;
    else ratings++;
  }

  let queued = 0;
  let mergedProfiles = 0;
  for (const collision of capture.collisions) {
    if (!written.has(collision.normalizedKey)) continue;
    const key = collision.normalizedKey;
    const statements: InStatement[] = [];

    // Same folded name, same stated department: one person the site holds
    // twice. The alias is confirmed and the profile keeps its own rating,
    // because that rating is this person's. Both show, side by side, each
    // with its own count and link; combining them would be the thing P3
    // forbids.
    for (const profile of collision.merged) {
      statements.push(
        stmt(
          `INSERT INTO instructor_alias (instructor_id, source, external_id, raw_name, normalized_key, confidence, confirmed)
           VALUES (${ID_OF}, ?, ?, ?, ?, 1.0, 1)
           ON CONFLICT (source, external_id) DO UPDATE SET
             instructor_id = excluded.instructor_id, raw_name = excluded.raw_name, confirmed = 1`,
          [key, source, profile.externalId, profile.nameAr, profile.normalizedKey],
        ),
        stmt(
          `DELETE FROM instructor_rating
            WHERE instructor_id = ${ID_OF} AND source = ? AND external_id = ? AND observed_at = ?`,
          [key, source, profile.externalId, observedAt],
        ),
        rating(source, key, profile, observedAt),
      );
      if (profile.scorePercent === null) unrated++;
      else ratings++;
      mergedProfiles++;
      aliases++;
    }

    // The strings are identical, which is certain. Whether they are one
    // person is not, and `confirmed` is what says so.
    for (const profile of collision.queued) {
      statements.push(
        stmt(
          `INSERT INTO instructor_alias (instructor_id, source, external_id, raw_name, normalized_key, confidence, confirmed)
           VALUES (${ID_OF}, ?, ?, ?, ?, 1.0, 0)
           ON CONFLICT (source, external_id) DO UPDATE SET
             instructor_id = excluded.instructor_id, raw_name = excluded.raw_name`,
          [key, source, profile.externalId, profile.nameAr, key],
        ),
      );
      queued++;
      aliases++;
    }
    people.push(statements);
  }

  for (const batch of chunks(people, PEOPLE_PER_BATCH)) await db.batch(batch.flat(), "write");

  return { instructors: written.size, aliases, ratings, unrated, queued, merged: mergedProfiles };
}

/** The review queue: aliases a human has not confirmed. */
export async function unconfirmedAliases(
  db: Database,
): Promise<{ rawName: string; externalId: string | null }[]> {
  const rows = await all<{ raw_name: string; external_id: string | null }>(
    db,
    "SELECT raw_name, external_id FROM instructor_alias WHERE confirmed = 0",
  );
  return rows.map((row) => ({ rawName: row.raw_name, externalId: row.external_id }));
}

/** Instructors with no college recorded, which after a unirate import is all of them. */
export async function instructorsWithoutCollege(db: Database): Promise<number> {
  const row = await first<{ n: number }>(db, "SELECT count(*) AS n FROM instructor WHERE college_code IS NULL");
  return row?.n ?? 0;
}
