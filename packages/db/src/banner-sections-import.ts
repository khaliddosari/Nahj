/**
 * Writing Banner's section listing into `term`, `section` and `section_meeting`.
 *
 * Idempotent: a section is keyed on its term and CRN, so importing the same
 * capture twice leaves what one import would, and re-importing after a fix
 * replaces a section's meetings instead of adding to them.
 *
 * Three things this deliberately does not do:
 *
 * - It never touches `instructor_id`. The importer stores the name exactly as
 *   Banner printed it in `instructor_raw`, and whether that is a person Nahj
 *   already knows is a ruling for a human. A link someone made stays when the
 *   section is re-imported.
 * - It never deletes. A section present in the database for this term and
 *   absent from the capture is counted and returned, not removed: whether it
 *   was cancelled or the capture was partial is not something the file says.
 * - It never lets an older capture overwrite a newer one.
 *
 * A section whose course is not in `course` cannot be written, because
 * `section.course_id` is required. Import the term's course listing first.
 */
import type { BannerSectionDraft, BannerTerm } from "@nahj/core";
import { eq, inArray, sql } from "drizzle-orm";

import type { Database } from "./client.js";
import { course, section, sectionMeeting, term } from "./schema.js";

export interface BannerSectionsImportOptions {
  readonly term: BannerTerm;
  /** When the listing was captured, which is not when it was imported. */
  readonly capturedAt: Date;
}

export interface BannerSectionsImportResult {
  readonly inserted: number;
  readonly updated: number;
  /** Sections a newer capture had already described, left as they were. */
  readonly keptNewer: number;
  readonly meetings: number;
  /** Sections skipped because their course is not in `course`, by course code. */
  readonly missingCourses: readonly { readonly code: string; readonly sections: number }[];
  /** Sections stored for this term that the capture does not list. Not deleted. */
  readonly absentFromCapture: number;
}

const CHUNK = 1000;

export async function importBannerSections(
  db: Database,
  drafts: readonly BannerSectionDraft[],
  options: BannerSectionsImportOptions,
): Promise<BannerSectionsImportResult> {
  const { term: info, capturedAt } = options;

  // `is_current` is left alone on purpose: which term students are choosing
  // for is Khalid's to say, not something a file can.
  await db
    .insert(term)
    .values({
      code: info.code,
      nameAr: info.nameAr,
      hijriYear: info.hijriYear,
      season: info.season,
      sectionsSyncedAt: capturedAt,
    })
    .onConflictDoUpdate({
      target: term.code,
      set: {
        nameAr: sql`COALESCE(excluded.name_ar, ${term.nameAr})`,
        hijriYear: sql`excluded.hijri_year`,
        season: sql`excluded.season`,
        sectionsSyncedAt: sql`GREATEST(${term.sectionsSyncedAt}, excluded.sections_synced_at)`,
      },
    });

  const codes = [...new Set(drafts.map((draft) => draft.courseCode))];
  const courseIds = new Map<string, number>();
  for (let at = 0; at < codes.length; at += CHUNK) {
    const rows = await db
      .select({ id: course.id, code: course.code })
      .from(course)
      .where(inArray(course.code, codes.slice(at, at + CHUNK)));
    for (const row of rows) courseIds.set(row.code, row.id);
  }

  const missing = new Map<string, number>();
  const writable = drafts.filter((draft) => {
    if (courseIds.has(draft.courseCode)) return true;
    missing.set(draft.courseCode, (missing.get(draft.courseCode) ?? 0) + 1);
    return false;
  });

  let inserted = 0;
  let updated = 0;
  let keptNewer = 0;
  let meetings = 0;

  for (let at = 0; at < writable.length; at += CHUNK) {
    const chunk = writable.slice(at, at + CHUNK);
    const rows = await db
      .insert(section)
      .values(
        chunk.map((draft) => ({
          termCode: info.code,
          courseId: courseIds.get(draft.courseCode)!,
          crn: draft.crn,
          sectionNumber: draft.sectionNumber,
          instructorRaw: draft.instructorRaw,
          campus: draft.campus,
          gender: draft.gender,
          seatsCapacity: draft.seatsCapacity,
          seatsTaken: draft.seatsTaken,
          seatsAvailable: draft.seatsAvailable,
          status: draft.status,
          observedAt: capturedAt,
        })),
      )
      .onConflictDoUpdate({
        target: [section.termCode, section.crn],
        set: {
          courseId: sql`excluded.course_id`,
          sectionNumber: sql`excluded.section_number`,
          instructorRaw: sql`excluded.instructor_raw`,
          campus: sql`excluded.campus`,
          gender: sql`excluded.gender`,
          seatsCapacity: sql`excluded.seats_capacity`,
          seatsTaken: sql`excluded.seats_taken`,
          seatsAvailable: sql`excluded.seats_available`,
          status: sql`excluded.status`,
          observedAt: sql`excluded.observed_at`,
        },
        setWhere: sql`${section.observedAt} <= excluded.observed_at`,
      })
      .returning({ id: section.id, crn: section.crn, inserted: sql<boolean>`(xmax = 0)` });

    const idByCrn = new Map(rows.map((row) => [row.crn, row.id]));
    for (const row of rows) {
      if (row.inserted) inserted++;
      else updated++;
    }
    keptNewer += chunk.length - rows.length;

    if (rows.length > 0) {
      await db.delete(sectionMeeting).where(inArray(sectionMeeting.sectionId, rows.map((row) => row.id)));
    }
    const meetingRows = chunk.flatMap((draft) => {
      const sectionId = idByCrn.get(draft.crn);
      if (sectionId === undefined) return [];
      return draft.meetings.map((meeting) => ({
        sectionId,
        days: meeting.days,
        beginTime: meeting.beginTime,
        endTime: meeting.endTime,
        building: meeting.building,
        room: meeting.room,
        meetingType: meeting.meetingType,
      }));
    });
    for (let from = 0; from < meetingRows.length; from += CHUNK) {
      await db.insert(sectionMeeting).values(meetingRows.slice(from, from + CHUNK));
    }
    meetings += meetingRows.length;
  }

  // Every writable section is stored by now, so what the term holds beyond
  // them is exactly what this capture does not list.
  const [stored] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(section)
    .where(eq(section.termCode, info.code));

  return {
    inserted,
    updated,
    keptNewer,
    meetings,
    missingCourses: [...missing].map(([code, sections]) => ({ code, sections })).sort((a, b) => b.sections - a.sections),
    absentFromCapture: (stored?.count ?? 0) - writable.length,
  };
}
