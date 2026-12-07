/**
 * `nahj review instructors` and `nahj review prereqs`: the human queues.
 *
 * Read-only on purpose. Both queues exist because something could not be
 * decided from the data, and the deciding is Khalid's; printing them with
 * enough context to decide is the part a command can do. An instructor
 * ruling is applied by adding it to UNIRATE_SAME_PERSON and re-importing, so
 * it lives in the repository rather than in one database. Applying a
 * prerequisite decision is not built yet.
 */
import { all, connect, type Database } from "@nahj/db";

export interface QueuedProfile {
  readonly instructorId: number;
  readonly keptName: string;
  readonly keptDepartment: string | null;
  readonly keptScore: number | null;
  readonly keptReviews: number | null;
  readonly rawName: string;
  readonly externalId: string | null;
  readonly source: string;
  readonly queuedDepartment: string | null;
  readonly queuedUrl: string | null;
}

// The queued profile's own department and link are not on the alias row, and
// they are the evidence the decision turns on. They are in the capture, which
// is why the raw layer keeps it: the original capture's `doctors` array, or
// the newer scraper's bare array, which names the same facts differently.
const queuedProfile = (value: string) => `
  (SELECT ${value}
     FROM raw_snapshot s,
          json_each(s.payload, CASE json_type(s.payload) WHEN 'array' THEN '$' ELSE '$.doctors' END) d
    WHERE s.source = a.source
      AND trim(coalesce(d.value ->> '$.doctor_key', d.value ->> '$.key')) = a.external_id
    ORDER BY s.fetched_at DESC
    LIMIT 1)`;

export async function unconfirmedProfiles(db: Database): Promise<QueuedProfile[]> {
  const rows = await all<{
    instructor_id: number;
    kept_name: string;
    kept_department: string | null;
    kept_score: number | null;
    kept_reviews: number | null;
    raw_name: string;
    external_id: string | null;
    source: string;
    queued_department: string | null;
    queued_url: string | null;
  }>(
    db,
    `SELECT
       i.id AS instructor_id,
       i.canonical_name_ar AS kept_name,
       i.department        AS kept_department,
       (SELECT r.score_percent FROM instructor_rating_current r
         WHERE r.instructor_id = i.id ORDER BY r.review_count DESC NULLS LAST LIMIT 1) AS kept_score,
       (SELECT r.review_count FROM instructor_rating_current r
         WHERE r.instructor_id = i.id ORDER BY r.review_count DESC NULLS LAST LIMIT 1) AS kept_reviews,
       a.raw_name, a.external_id, a.source,
       ${queuedProfile("d.value ->> '$.department'")} AS queued_department,
       ${queuedProfile("coalesce(d.value ->> '$.profile_url', d.value ->> '$.url')")} AS queued_url
     FROM instructor_alias a
     JOIN instructor i ON i.id = a.instructor_id
     WHERE a.confirmed = 0
     ORDER BY i.canonical_name_ar, a.raw_name`,
  );
  return rows.map((row) => ({
    instructorId: row.instructor_id,
    keptName: row.kept_name,
    keptDepartment: row.kept_department,
    keptScore: row.kept_score,
    keptReviews: row.kept_reviews,
    rawName: row.raw_name,
    externalId: row.external_id,
    source: row.source,
    queuedDepartment: row.queued_department || null,
    queuedUrl: row.queued_url || null,
  }));
}

export interface FlaggedRule {
  readonly code: string;
  readonly titleAr: string | null;
  readonly department: string | null;
  readonly statedYear: number | null;
  readonly noteAr: string | null;
  readonly options: readonly string[];
}

/** Only current plans: a flag on a superseded plan is history, which no ruling can change. */
export async function flaggedRules(db: Database): Promise<FlaggedRule[]> {
  const rows = await all<{
    code: string;
    title_ar: string | null;
    department: string | null;
    stated_year: number | null;
    note_ar: string | null;
    options: string;
  }>(
    db,
    `SELECT c.code, c.title_ar, d.short_code AS department, p.stated_year, g.note_ar,
            json_group_array(rc.code) FILTER (WHERE rc.code IS NOT NULL) AS options
       FROM prerequisite_group g
       JOIN course c ON c.id = g.course_id
       JOIN plan p ON p.id = g.plan_id
       JOIN department d ON d.code = p.department_code
       LEFT JOIN prerequisite_option o ON o.group_id = g.id
       LEFT JOIN course rc ON rc.id = o.requires_course_id
      WHERE g.needs_review = 1 AND p.status = 'current'
      GROUP BY g.id
      ORDER BY d.short_code, c.code, g.id`,
  );
  return rows.map((row) => ({
    code: row.code,
    titleAr: row.title_ar,
    department: row.department,
    statedYear: row.stated_year,
    noteAr: row.note_ar,
    options: (JSON.parse(row.options) as string[]).sort(),
  }));
}

async function instructors(db: Database): Promise<void> {
  const rows = await unconfirmedProfiles(db);
  if (rows.length === 0) {
    console.log("\nNo unconfirmed instructor aliases.");
    return;
  }

  console.log(`\n${rows.length} profiles share a folded name with an instructor and are unconfirmed.`);
  console.log("Same person, or two people with the same name? Nahj will not guess.\n");

  for (const row of rows) {
    const score = row.keptScore === null ? "no rating" : `${row.keptScore}%`;
    console.log(`  instructor ${row.instructorId}  ${row.keptName}`);
    console.log(`    kept     ${row.keptDepartment ?? "no department"}  ${score} over ${row.keptReviews ?? 0}`);
    console.log(
      `    queued   ${row.queuedDepartment ?? "no department"}  ${row.rawName}` +
        `  [${row.source}:${row.externalId ?? "?"}]`,
    );
    // The queued profile carries no rating by design: it may be someone
    // else's. Its page is linked so the two can be compared directly.
    if (row.queuedUrl) console.log(`             ${row.queuedUrl}`);
    console.log("");
  }
  console.log("Merging is automatic when the names fold together and each page states a department,");
  console.log("whichever department it is. These state none, so they wait. To rule one the same");
  console.log("person, add it to UNIRATE_SAME_PERSON in packages/core/src/unirate-rulings.ts and re-import.");
}

async function prereqs(db: Database): Promise<void> {
  const rows = await flaggedRules(db);
  if (rows.length === 0) {
    console.log("\nNo prerequisite rules are flagged for review.");
    return;
  }

  console.log(`\n${rows.length} prerequisite rules are flagged.\n`);
  for (const row of rows) {
    console.log(`  ${row.code}  ${row.titleAr ?? ""}`);
    console.log(`    ${row.department ?? "a department with no short code"}, the ${row.statedYear ?? "undated"} plan`);
    if (row.options.length > 0) console.log(`    requires ${row.options.join(" or ")}`);
    if (row.noteAr) console.log(`    ${row.noteAr}`);
    console.log("");
  }
}

export async function review(argv: readonly string[]): Promise<void> {
  const which = argv[0];
  if (which !== "instructors" && which !== "prereqs") {
    throw new Error("usage: nahj review instructors|prereqs");
  }
  const { db, close } = connect();
  try {
    if (which === "instructors") await instructors(db);
    else await prereqs(db);
  } finally {
    await close();
  }
}
