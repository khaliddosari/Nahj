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
import { connect, type Database } from "@nahj/db";
import { sql } from "drizzle-orm";

interface AliasRow extends Record<string, unknown> {
  instructor_id: number;
  kept_name: string;
  kept_department: string | null;
  kept_score: string | null;
  kept_reviews: number | null;
  raw_name: string;
  external_id: string | null;
  source: string;
  queued_department: string | null;
  queued_url: string | null;
}

async function instructors(db: Database): Promise<void> {
  const rows = await db.execute<AliasRow>(sql`
    SELECT
      i.id AS instructor_id,
      i.canonical_name_ar AS kept_name,
      i.department        AS kept_department,
      (SELECT r.score_percent FROM instructor_rating_current r
        WHERE r.instructor_id = i.id ORDER BY r.review_count DESC NULLS LAST LIMIT 1) AS kept_score,
      (SELECT r.review_count FROM instructor_rating_current r
        WHERE r.instructor_id = i.id ORDER BY r.review_count DESC NULLS LAST LIMIT 1) AS kept_reviews,
      a.raw_name, a.external_id, a.source::text AS source,
      -- The queued profile's own department and link are not on the alias
      -- row, and they are the evidence the decision turns on. They are in
      -- the capture, which is why the raw layer keeps it.
      (SELECT d->>'department' FROM raw_snapshot s,
              jsonb_array_elements(s.payload->'doctors') d
        WHERE s.source = a.source AND d->>'doctor_key' = a.external_id
        ORDER BY s.fetched_at DESC LIMIT 1) AS queued_department,
      (SELECT d->>'profile_url' FROM raw_snapshot s,
              jsonb_array_elements(s.payload->'doctors') d
        WHERE s.source = a.source AND d->>'doctor_key' = a.external_id
        ORDER BY s.fetched_at DESC LIMIT 1) AS queued_url
    FROM instructor_alias a
    JOIN instructor i ON i.id = a.instructor_id
    WHERE a.confirmed = false
    ORDER BY i.canonical_name_ar, a.raw_name`);

  if (rows.length === 0) {
    console.log("\nNo unconfirmed instructor aliases.");
    return;
  }

  console.log(`\n${rows.length} profiles share a folded name with an instructor and are unconfirmed.`);
  console.log("Same person, or two people with the same name? Nahj will not guess.\n");

  for (const row of rows) {
    const score = row.kept_score === null ? "no rating" : `${Number(row.kept_score)}%`;
    console.log(`  instructor ${row.instructor_id}  ${row.kept_name}`);
    console.log(`    kept     ${row.kept_department ?? "no department"}  ${score} over ${row.kept_reviews ?? 0}`);
    console.log(
      `    queued   ${row.queued_department ?? "no department"}  ${row.raw_name}` +
        `  [${row.source}:${row.external_id ?? "?"}]`,
    );
    // The queued profile carries no rating by design: it may be someone
    // else's. Its page is linked so the two can be compared directly.
    if (row.queued_url) console.log(`             ${row.queued_url}`);
    console.log("");
  }
  console.log("Merging is automatic when the names fold together and each page states a department,");
  console.log("whichever department it is. These state none, so they wait. To rule one the same");
  console.log("person, add it to UNIRATE_SAME_PERSON in packages/core/src/unirate-rulings.ts and re-import.");
}

interface PrereqRow extends Record<string, unknown> {
  code: string;
  title_ar: string | null;
  program_code: string;
  admission_year: number;
  note_ar: string | null;
  options: string[];
}

async function prereqs(db: Database): Promise<void> {
  const rows = await db.execute<PrereqRow>(sql`
    SELECT c.code, c.title_ar, p.code AS program_code, cat.admission_year, g.note_ar,
           array_remove(array_agg(rc.code), NULL) AS options
    FROM prerequisite_group g
    JOIN course c ON c.id = g.course_id
    JOIN catalog cat ON cat.id = g.catalog_id
    JOIN program p ON p.id = cat.program_id
    LEFT JOIN prerequisite_option o ON o.group_id = g.id
    LEFT JOIN course rc ON rc.id = o.requires_course_id
    WHERE g.needs_review
    GROUP BY c.code, c.title_ar, p.code, cat.admission_year, g.id, g.note_ar
    ORDER BY p.code, c.code`);

  if (rows.length === 0) {
    console.log("\nNo prerequisite rules are flagged for review.");
    return;
  }

  console.log(`\n${rows.length} prerequisite rules are flagged.\n`);
  for (const row of rows) {
    console.log(`  ${row.code}  ${row.title_ar ?? ""}`);
    console.log(`    ${row.program_code} cohort ${row.admission_year}`);
    if (row.options.length > 0) console.log(`    requires ${row.options.join(" or ")}`);
    if (row.note_ar) console.log(`    ${row.note_ar}`);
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
