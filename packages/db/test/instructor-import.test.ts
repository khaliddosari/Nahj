/**
 * The unirate importer against a real Postgres.
 *
 * The three properties worth holding: a rating nobody gave is stored as no
 * score rather than as zero, no row asserts a college the capture never
 * carried, and two profiles that fold to one name are one instructor with a
 * rating each, unless one states no department, when it is queued with none.
 *
 * Needs DATABASE_URL. Not part of `pnpm test`, which stays DB-free.
 */
import { parseUnirateCapture, type SamePersonRuling } from "@nahj/core";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { connect, type Connection } from "../src/client.js";
import { importUnirate } from "../src/instructor-import.js";
import { instructorsOnSource } from "../src/instructor-queries.js";
import { migrate } from "../src/migrate.js";

const databaseUrl = process.env["DATABASE_URL"];

function doctor(partial: Record<string, unknown> = {}) {
  return {
    doctor_key: "tst-aaa",
    name: "تجريبي محمد التجريبي",
    department: "قسم الاختبار",
    college: "",
    overall_rating: "88.5%",
    reviews_count: 12,
    profile_url: "https://unirate.xyz/doctor/tst-aaa",
    ...partial,
  };
}

function capture(doctors: Record<string, unknown>[], scrapedAt = "2026-08-22 05:52:13") {
  return parseUnirateCapture({
    university: "جامعة الاختبار",
    scraped_at: scrapedAt,
    doctors,
    reviews: [],
  });
}

describe.skipIf(!databaseUrl)("importUnirate", () => {
  let connection: Connection;
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    connection = connect(databaseUrl!);
  });

  afterAll(async () => {
    await sql`DELETE FROM instructor WHERE department = 'قسم الاختبار'`;
    await connection.close();
    await sql.end();
  });

  beforeEach(async () => {
    await sql`DELETE FROM instructor WHERE department = 'قسم الاختبار'`;
  });

  async function ratingFor(externalId: string) {
    const [row] = await sql`
      SELECT score_percent, raw_score, raw_scale, review_count
      FROM instructor_rating WHERE external_id = ${externalId}`;
    return row;
  }

  it("writes the instructor, its alias and its rating", async () => {
    const result = await importUnirate(connection.db, capture([doctor()]));
    expect(result).toMatchObject({ instructors: 1, aliases: 1, ratings: 1, unrated: 0, queued: 0 });
    const rating = await ratingFor("tst-aaa");
    expect(Number(rating!["score_percent"])).toBe(88.5);
    expect(rating!["raw_scale"]).toBe("percent");
  });

  it("stores an unrated profile as no score, keeping what the site printed", async () => {
    const result = await importUnirate(
      connection.db,
      capture([doctor({ overall_rating: "0%", reviews_count: 0 })]),
    );
    expect(result.unrated).toBe(1);
    const rating = await ratingFor("tst-aaa");
    expect(rating!["score_percent"]).toBe(null);
    expect(rating!["raw_score"]).toBe("0%");
    expect(rating!["review_count"]).toBe(0);
  });

  it("never writes a college, because the capture carries none", async () => {
    await importUnirate(connection.db, capture([doctor()]));
    const [row] = await sql`
      SELECT college_code, department FROM instructor WHERE department = 'قسم الاختبار'`;
    expect(row!["college_code"]).toBe(null);
    expect(row!["department"]).toBe("قسم الاختبار");
  });

  it("merges a folded-name collision across departments, each page keeping its rating", async () => {
    const result = await importUnirate(
      connection.db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({
          doctor_key: "tst-two",
          name: "احمد محمد التجريبي",
          department: "قسم الاختبار الثاني",
          overall_rating: "10%",
        }),
      ]),
    );
    expect(result).toMatchObject({ instructors: 1, merged: 1, queued: 0 });
    expect(Number((await ratingFor("tst-two"))!["score_percent"])).toBe(10);
    const [alias] = await sql`SELECT confirmed FROM instructor_alias WHERE external_id = 'tst-two'`;
    expect(alias!["confirmed"]).toBe(true);
  });

  it("counts the people a source lists, not their pages, rated or not", async () => {
    const before = await instructorsOnSource(connection.db, "unirate");
    await importUnirate(
      connection.db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({ doctor_key: "tst-two", name: "احمد محمد التجريبي", overall_rating: "10%" }),
        doctor({ doctor_key: "tst-three", name: "سعد التجريبي", overall_rating: "0%", reviews_count: 0 }),
      ]),
    );
    expect((await instructorsOnSource(connection.db, "unirate")) - before).toBe(2);
  });

  it("queues a folded-name collision whose page states no department", async () => {
    const result = await importUnirate(
      connection.db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({ doctor_key: "tst-two", name: "احمد محمد التجريبي", department: "", overall_rating: "10%" }),
      ]),
    );
    expect(result).toMatchObject({ instructors: 1, merged: 0, queued: 1 });

    // The queued profile must not have brought a score with it: it might
    // belong to a different person with the same name.
    expect(await ratingFor("tst-two")).toBeUndefined();
    const [alias] = await sql`SELECT confirmed FROM instructor_alias WHERE external_id = 'tst-two'`;
    expect(alias!["confirmed"]).toBe(false);
  });

  it("is idempotent, so a second import of one capture changes no counts", async () => {
    await importUnirate(connection.db, capture([doctor()]));
    await importUnirate(connection.db, capture([doctor()]));
    const [row] = await sql`
      SELECT
        (SELECT count(*) FROM instructor WHERE department = 'قسم الاختبار') AS people,
        (SELECT count(*) FROM instructor_rating WHERE external_id = 'tst-aaa') AS ratings,
        (SELECT count(*) FROM instructor_alias WHERE external_id = 'tst-aaa') AS aliases`;
    expect(Number(row!["people"])).toBe(1);
    expect(Number(row!["ratings"])).toBe(1);
    expect(Number(row!["aliases"])).toBe(1);
  });

  it("keeps a later capture as a second observation rather than overwriting", async () => {
    await importUnirate(connection.db, capture([doctor()], "2026-08-22 05:52:13"));
    await importUnirate(
      connection.db,
      capture([doctor({ overall_rating: "91.0%", reviews_count: 15 })], "2026-09-22 05:52:13"),
    );
    const rows = await sql`
      SELECT score_percent FROM instructor_rating
      WHERE external_id = 'tst-aaa' ORDER BY observed_at`;
    expect(rows).toHaveLength(2);
    // instructor_rating_current takes the newest per (instructor, source).
    const [current] = await sql`
      SELECT r.score_percent FROM instructor_rating_current r
      JOIN instructor i ON i.id = r.instructor_id
      WHERE i.department = 'قسم الاختبار'`;
    expect(Number(current!["score_percent"])).toBe(91);
  });

  it("fills a department it does not have without replacing one it does", async () => {
    await importUnirate(connection.db, capture([doctor()]));
    await importUnirate(connection.db, capture([doctor({ department: "قسم آخر" })]));
    const [row] = await sql`SELECT department FROM instructor WHERE normalized_key <> ''
      AND department IN ('قسم الاختبار', 'قسم آخر')`;
    expect(row!["department"]).toBe("قسم الاختبار");
  });
});

describe.skipIf(!databaseUrl)("importUnirate merging duplicates", () => {
  let connection: Connection;
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    connection = connect(databaseUrl!);
  });
  afterAll(async () => {
    await sql`DELETE FROM instructor WHERE department LIKE 'قسم الاختبار%'`;
    await connection.close();
    await sql.end();
  });
  beforeEach(async () => {
    await sql`DELETE FROM instructor WHERE department LIKE 'قسم الاختبار%'`;
  });

  function twin(key: string, name: string, department: string, score: string, reviews: number) {
    return {
      doctor_key: key,
      name,
      department,
      college: "",
      overall_rating: score,
      reviews_count: reviews,
      profile_url: `https://unirate.xyz/doctor/${key}`,
    };
  }

  function capture(doctors: Record<string, unknown>[], rulings: readonly SamePersonRuling[] = []) {
    return parseUnirateCapture(
      { university: "جامعة الاختبار", scraped_at: "2026-10-09 00:00:00", doctors, reviews: [] },
      rulings,
    );
  }

  const departmentOf = async (key: string) =>
    (
      await sql`SELECT i.department FROM instructor i
        JOIN instructor_alias a ON a.instructor_id = i.id WHERE a.external_id = ${key}`
    )[0]?.["department"];

  const pages = [
    twin("tst-a", "نورة التجريبي", "قسم الاختبار", "80%", 4),
    twin("tst-b", "نوره التجريبي", "قسم الاختبار الثاني", "90%", 30),
  ];
  const blank = [pages[0]!, { ...pages[1]!, department: "" }];
  const ruling: SamePersonRuling = { externalId: "tst-b", sameAs: "tst-a", name: "نورة التجريبي" };

  it("keeps one instructor and both of that person's ratings", async () => {
    const result = await importUnirate(
      connection.db,
      capture([
        twin("tst-a", "أحمد التجريبي", "قسم الاختبار", "80%", 4),
        twin("tst-b", "احمد التجريبي", "قسم الاختبار", "60%", 6),
      ]),
    );
    expect(result.instructors).toBe(1);
    expect(result.merged).toBe(1);
    expect(result.queued).toBe(0);

    const rows = await sql`
      SELECT external_id, score_percent FROM instructor_rating
      WHERE external_id IN ('tst-a', 'tst-b') ORDER BY external_id`;
    expect(rows).toHaveLength(2);
  });

  it("shows both profiles as current, which the old view hid", async () => {
    // Migration 014. Keyed only on (instructor, source), one of these two
    // disappeared, and which one was whichever the scan reached first.
    await importUnirate(
      connection.db,
      capture([
        twin("tst-a", "أحمد التجريبي", "قسم الاختبار", "80%", 4),
        twin("tst-b", "احمد التجريبي", "قسم الاختبار", "60%", 6),
      ]),
    );
    const current = await sql`
      SELECT r.external_id FROM instructor_rating_current r
      JOIN instructor i ON i.id = r.instructor_id
      WHERE i.department = 'قسم الاختبار' ORDER BY r.external_id`;
    expect(current.map((row) => row["external_id"])).toEqual(["tst-a", "tst-b"]);
  });

  it("files a person under the department their pages hold the most reviews in", async () => {
    await importUnirate(connection.db, capture(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار الثاني");
  });

  it("lets a ruling merge a page with no department, which then never decides the department", async () => {
    await importUnirate(connection.db, capture(blank, [ruling]));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار");
  });

  // The path the real database took: a page queued by an earlier rule, then
  // re-imported once a rule or a ruling says it is the same person.
  it("confirms a page an earlier import queued, gives it its rating, and moves the department", async () => {
    await importUnirate(connection.db, capture(blank));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار");
    await importUnirate(connection.db, capture(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار الثاني");
    const [alias] = await sql`SELECT confirmed FROM instructor_alias WHERE external_id = 'tst-b'`;
    expect(alias!["confirmed"]).toBe(true);
    const rated = await sql`SELECT 1 FROM instructor_rating WHERE external_id = 'tst-b'`;
    expect(rated).toHaveLength(1);
  });

  // Only a department one of this person's own unirate pages states is
  // unirate's to move. One that came from anywhere else stays.
  it("never replaces a department none of the person's pages states", async () => {
    await importUnirate(connection.db, capture(blank));
    await sql`UPDATE instructor SET department = 'قسم الاختبار من مصدر آخر'
      WHERE id = (SELECT instructor_id FROM instructor_alias WHERE external_id = 'tst-a')`;
    await importUnirate(connection.db, capture(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار من مصدر آخر");
  });

  it("confirms the merged aliases and leaves a page with no department unconfirmed", async () => {
    await importUnirate(
      connection.db,
      capture([
        twin("tst-a", "سارة التجريبي", "قسم الاختبار", "80%", 4),
        twin("tst-b", "ساره التجريبي", "قسم الاختبار الثاني", "60%", 6),
        twin("tst-c", "سارة التجريبي", "", "90%", 2),
      ]),
    );
    const aliases = await sql`
      SELECT external_id, confirmed FROM instructor_alias
      WHERE external_id LIKE 'tst-%' ORDER BY external_id`;
    expect(aliases.map((row) => [row["external_id"], row["confirmed"]])).toEqual([
      ["tst-a", true],
      ["tst-b", true],
      ["tst-c", false],
    ]);
    // The unmerged one brings no rating, since it may be someone else.
    const orphan = await sql`SELECT 1 FROM instructor_rating WHERE external_id = 'tst-c'`;
    expect(orphan).toHaveLength(0);
  });
});
