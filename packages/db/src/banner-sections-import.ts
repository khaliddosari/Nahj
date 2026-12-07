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
 *
 * A hundred sections and their meetings go in each statement group, and ten
 * groups in each atomic batch, so a section is never stored without its
 * meetings.
 */
import type { InStatement } from "@libsql/client";
import type { BannerSectionDraft, BannerTerm } from "@nahj/core";

import type { Database } from "./client.js";
import { all, chunks, lookup, marks, stmt } from "./sql.js";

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

const SECTIONS_PER_GROUP = 100;
const GROUPS_PER_BATCH = 10;

/** Core reads Banner's times as HH:MM; the schema stores what SQLite's time() prints. */
export function storedTime(time: string | null): string | null {
  if (time === null) return null;
  if (/^\d{2}:\d{2}$/.test(time)) return `${time}:00`;
  if (/^\d{2}:\d{2}:\d{2}$/.test(time)) return time;
  throw new Error(`a meeting time must be HH:MM, got "${time}"`);
}

export async function importBannerSections(
  db: Database,
  drafts: readonly BannerSectionDraft[],
  options: BannerSectionsImportOptions,
): Promise<BannerSectionsImportResult> {
  const { term: info, capturedAt } = options;
  const observedAt = capturedAt.getTime();

  const courses = await lookup<{ id: number; code: string }>(
    db,
    (m) => `SELECT id, code FROM course WHERE code IN (${m})`,
    [...new Set(drafts.map((draft) => draft.courseCode))],
  );
  const courseIds = new Map(courses.map((row) => [row.code, row.id]));

  const missing = new Map<string, number>();
  const writable = drafts.filter((draft) => {
    if (courseIds.has(draft.courseCode)) return true;
    missing.set(draft.courseCode, (missing.get(draft.courseCode) ?? 0) + 1);
    return false;
  });

  const stored = await all<{ crn: string; observed_at: number }>(
    db,
    "SELECT crn, observed_at FROM section WHERE term_code = ?",
    [info.code],
  );
  const storedAt = new Map(stored.map((row) => [row.crn, row.observed_at]));
  const listed = new Set(writable.map((draft) => draft.crn));

  let inserted = 0;
  let updated = 0;
  let keptNewer = 0;
  const fresh = writable.filter((draft) => {
    const at = storedAt.get(draft.crn);
    if (at === undefined) inserted++;
    else if (at <= observedAt) updated++;
    else keptNewer++;
    return at === undefined || at <= observedAt;
  });

  // `is_current` is left alone on purpose: which term students are choosing
  // for is Khalid's to say, not something a file can.
  const groups: InStatement[][] = [
    [
      stmt(
        `INSERT INTO term (code, name_ar, hijri_year, season, sections_synced_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (code) DO UPDATE SET
           name_ar = coalesce(excluded.name_ar, term.name_ar),
           hijri_year = excluded.hijri_year,
           season = excluded.season,
           sections_synced_at = max(coalesce(term.sections_synced_at, 0), excluded.sections_synced_at)`,
        [info.code, info.nameAr, info.hijriYear, info.season, observedAt],
      ),
    ],
  ];

  let meetings = 0;
  for (const slice of chunks(fresh, SECTIONS_PER_GROUP)) {
    const group: InStatement[] = [
      stmt(
        `INSERT INTO section (term_code, course_id, crn, section_number, instructor_raw, campus, gender,
                              seats_capacity, seats_taken, seats_available, status, observed_at)
         VALUES ${slice.map(() => `(${marks(12)})`).join(", ")}
         ON CONFLICT (term_code, crn) DO UPDATE SET
           course_id = excluded.course_id,
           section_number = excluded.section_number,
           instructor_raw = excluded.instructor_raw,
           campus = excluded.campus,
           gender = excluded.gender,
           seats_capacity = excluded.seats_capacity,
           seats_taken = excluded.seats_taken,
           seats_available = excluded.seats_available,
           status = excluded.status,
           observed_at = excluded.observed_at
         WHERE section.observed_at <= excluded.observed_at`,
        slice.flatMap((draft) => [
          info.code,
          courseIds.get(draft.courseCode)!,
          draft.crn,
          draft.sectionNumber,
          draft.instructorRaw,
          draft.campus,
          draft.gender,
          draft.seatsCapacity,
          draft.seatsTaken,
          draft.seatsAvailable,
          draft.status,
          observedAt,
        ]),
      ),
      stmt(
        `DELETE FROM section_meeting WHERE section_id IN
           (SELECT id FROM section WHERE term_code = ? AND crn IN (${marks(slice.length)}))`,
        [info.code, ...slice.map((draft) => draft.crn)],
      ),
    ];
    const rows = slice.flatMap((draft) =>
      draft.meetings.map((meeting, index) => [
        draft.crn,
        index,
        meeting.days,
        storedTime(meeting.beginTime),
        storedTime(meeting.endTime),
        meeting.building,
        meeting.room,
        meeting.meetingType,
      ]),
    );
    if (rows.length > 0) {
      group.push(
        stmt(
          `INSERT INTO section_meeting (section_id, days, begin_time, end_time, building, room, meeting_type)
           SELECT s.id, m.column3, m.column4, m.column5, m.column6, m.column7, m.column8
             FROM (VALUES ${rows.map(() => `(${marks(8)})`).join(", ")}) AS m
             JOIN section s ON s.term_code = ? AND s.crn = m.column1
            ORDER BY s.id, m.column2`,
          [...rows.flat(), info.code],
        ),
      );
    }
    meetings += rows.length;
    groups.push(group);
  }

  for (const batch of chunks(groups, GROUPS_PER_BATCH)) await db.batch(batch.flat(), "write");

  return {
    inserted,
    updated,
    keptNewer,
    meetings,
    missingCourses: [...missing]
      .map(([code, sections]) => ({ code, sections }))
      .sort((a, b) => b.sections - a.sections),
    absentFromCapture: [...storedAt.keys()].filter((crn) => !listed.has(crn)).length,
  };
}
