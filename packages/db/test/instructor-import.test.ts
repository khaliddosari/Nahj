/**
 * The unirate importer and the instructor reads, on libSQL in memory.
 *
 * The three properties worth holding: a rating nobody gave is stored as no
 * score rather than as zero, no row asserts a college the capture never
 * carried, and two profiles that fold to one name are one instructor with a
 * rating each, unless one states no department, when it is queued with none.
 */
import type { Client } from "@libsql/client";
import { parseUnirateCapture, type SamePersonRuling } from "@nahj/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importUnirate } from "../src/instructor-import.js";
import { instructorById, instructorsOnSource, searchInstructors } from "../src/instructor-queries.js";
import { count, memoryDatabase, one, rows } from "./memory.js";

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

function capture(
  doctors: Record<string, unknown>[],
  scrapedAt = "2026-08-22 05:52:13",
  rulings: readonly SamePersonRuling[] = [],
) {
  return parseUnirateCapture({ university: "جامعة الاختبار", scraped_at: scrapedAt, doctors, reviews: [] }, rulings);
}

let db: Client;

beforeEach(async () => {
  db = await memoryDatabase();
});

const ratingFor = async (externalId: string) =>
  (
    await rows(db, "SELECT score_percent, raw_score, raw_scale, review_count FROM instructor_rating WHERE external_id = ?", [
      externalId,
    ])
  )[0];
const confirmedOf = async (externalId: string) =>
  (await one(db, "SELECT confirmed FROM instructor_alias WHERE external_id = ?", [externalId]))["confirmed"];

describe("importUnirate", () => {
  it("writes the instructor, its alias and its rating", async () => {
    const result = await importUnirate(db, capture([doctor()]));
    expect(result).toMatchObject({ instructors: 1, aliases: 1, ratings: 1, unrated: 0, queued: 0 });
    expect(await ratingFor("tst-aaa")).toMatchObject({ score_percent: 88.5, raw_scale: "percent" });
  });

  it("stores an unrated profile as no score, keeping what the site printed", async () => {
    const result = await importUnirate(db, capture([doctor({ overall_rating: "0%", reviews_count: 0 })]));
    expect(result.unrated).toBe(1);
    expect(await ratingFor("tst-aaa")).toMatchObject({ score_percent: null, raw_score: "0%", review_count: 0 });
  });

  it("never writes a college, because the capture carries none", async () => {
    await importUnirate(db, capture([doctor()]));
    expect(await one(db, "SELECT college_code, department FROM instructor")).toEqual({
      college_code: null,
      department: "قسم الاختبار",
    });
  });

  it("merges a folded-name collision across departments, each page keeping its rating", async () => {
    const result = await importUnirate(
      db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({ doctor_key: "tst-two", name: "احمد محمد التجريبي", department: "قسم الاختبار الثاني", overall_rating: "10%" }),
      ]),
    );
    expect(result).toMatchObject({ instructors: 1, merged: 1, queued: 0 });
    expect((await ratingFor("tst-two"))?.["score_percent"]).toBe(10);
    expect(await confirmedOf("tst-two")).toBe(1);
  });

  it("counts the people a source lists, not their pages, rated or not", async () => {
    await importUnirate(
      db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({ doctor_key: "tst-two", name: "احمد محمد التجريبي", overall_rating: "10%" }),
        doctor({ doctor_key: "tst-three", name: "سعد التجريبي", overall_rating: "0%", reviews_count: 0 }),
      ]),
    );
    expect(await instructorsOnSource(db, "unirate")).toBe(2);
  });

  it("queues a folded-name collision whose page states no department", async () => {
    const result = await importUnirate(
      db,
      capture([
        doctor({ doctor_key: "tst-one", name: "أحمد محمد التجريبي" }),
        doctor({ doctor_key: "tst-two", name: "احمد محمد التجريبي", department: "", overall_rating: "10%" }),
      ]),
    );
    expect(result).toMatchObject({ instructors: 1, merged: 0, queued: 1 });

    // The queued profile must not have brought a score with it: it might
    // belong to a different person with the same name.
    expect(await ratingFor("tst-two")).toBeUndefined();
    expect(await confirmedOf("tst-two")).toBe(0);
  });

  it("is idempotent, so a second import of one capture changes no counts", async () => {
    await importUnirate(db, capture([doctor()]));
    await importUnirate(db, capture([doctor()]));
    expect(await count(db, "SELECT 1 FROM instructor")).toBe(1);
    expect(await count(db, "SELECT 1 FROM instructor_rating")).toBe(1);
    expect(await count(db, "SELECT 1 FROM instructor_alias")).toBe(1);
  });

  it("keeps a later capture as a second observation rather than overwriting", async () => {
    await importUnirate(db, capture([doctor()], "2026-08-22 05:52:13"));
    await importUnirate(db, capture([doctor({ overall_rating: "91.0%", reviews_count: 15 })], "2026-09-22 05:52:13"));
    expect(await count(db, "SELECT 1 FROM instructor_rating WHERE external_id = 'tst-aaa'")).toBe(2);
    expect((await one(db, "SELECT score_percent FROM instructor_rating_current"))["score_percent"]).toBe(91);
  });

  it("fills a department it does not have without replacing one it does", async () => {
    await importUnirate(db, capture([doctor()]));
    await importUnirate(db, capture([doctor({ department: "قسم آخر" })]));
    expect((await one(db, "SELECT department FROM instructor"))["department"]).toBe("قسم الاختبار");
  });
});

describe("importUnirate merging duplicates", () => {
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

  const ruled = (doctors: Record<string, unknown>[], rulings: readonly SamePersonRuling[] = []) =>
    capture(doctors, "2026-10-09 00:00:00", rulings);

  const departmentOf = async (key: string) =>
    (
      await one(
        db,
        "SELECT i.department FROM instructor i JOIN instructor_alias a ON a.instructor_id = i.id WHERE a.external_id = ?",
        [key],
      )
    )["department"];

  const pages = [
    twin("tst-a", "نورة التجريبي", "قسم الاختبار", "80%", 4),
    twin("tst-b", "نوره التجريبي", "قسم الاختبار الثاني", "90%", 30),
  ];
  const blank = [pages[0]!, { ...pages[1]!, department: "" }];
  const ruling: SamePersonRuling = { externalId: "tst-b", sameAs: "tst-a", name: "نورة التجريبي" };
  const ahmad = [
    twin("tst-a", "أحمد التجريبي", "قسم الاختبار", "80%", 4),
    twin("tst-b", "احمد التجريبي", "قسم الاختبار", "60%", 6),
  ];

  it("keeps one instructor and both of that person's ratings", async () => {
    const result = await importUnirate(db, ruled(ahmad));
    expect(result).toMatchObject({ instructors: 1, merged: 1, queued: 0 });
    expect(await count(db, "SELECT 1 FROM instructor_rating WHERE external_id IN ('tst-a', 'tst-b')")).toBe(2);
  });

  it("shows both profiles as current, which the old view hid", async () => {
    // Migration 014. Keyed only on (instructor, source), one of these two
    // disappeared, and which one was whichever the scan reached first.
    await importUnirate(db, ruled(ahmad));
    const current = await rows(db, "SELECT external_id FROM instructor_rating_current ORDER BY external_id");
    expect(current.map((row) => row["external_id"])).toEqual(["tst-a", "tst-b"]);
  });

  it("files a person under the department their pages hold the most reviews in", async () => {
    await importUnirate(db, ruled(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار الثاني");
  });

  it("lets a ruling merge a page with no department, which then never decides the department", async () => {
    await importUnirate(db, ruled(blank, [ruling]));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار");
  });

  // The path the real database took: a page queued by an earlier rule, then
  // re-imported once a rule or a ruling says it is the same person.
  it("confirms a page an earlier import queued, gives it its rating, and moves the department", async () => {
    await importUnirate(db, ruled(blank));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار");
    await importUnirate(db, ruled(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار الثاني");
    expect(await confirmedOf("tst-b")).toBe(1);
    expect(await count(db, "SELECT 1 FROM instructor_rating WHERE external_id = 'tst-b'")).toBe(1);
  });

  // Only a department one of this person's own unirate pages states is
  // unirate's to move. One that came from anywhere else stays.
  it("never replaces a department none of the person's pages states", async () => {
    await importUnirate(db, ruled(blank));
    await db.execute(`UPDATE instructor SET department = 'قسم الاختبار من مصدر آخر'
      WHERE id = (SELECT instructor_id FROM instructor_alias WHERE external_id = 'tst-a')`);
    await importUnirate(db, ruled(pages));
    expect(await departmentOf("tst-a")).toBe("قسم الاختبار من مصدر آخر");
  });

  it("confirms the merged aliases and leaves a page with no department unconfirmed", async () => {
    await importUnirate(
      db,
      ruled([
        twin("tst-a", "سارة التجريبي", "قسم الاختبار", "80%", 4),
        twin("tst-b", "ساره التجريبي", "قسم الاختبار الثاني", "60%", 6),
        twin("tst-c", "سارة التجريبي", "", "90%", 2),
      ]),
    );
    const aliases = await rows(db, "SELECT external_id, confirmed FROM instructor_alias ORDER BY external_id");
    expect(aliases.map((row) => [row["external_id"], row["confirmed"]])).toEqual([
      ["tst-a", 1],
      ["tst-b", 1],
      ["tst-c", 0],
    ]);
    // The unmerged one brings no rating, since it may be someone else.
    expect(await count(db, "SELECT 1 FROM instructor_rating WHERE external_id = 'tst-c'")).toBe(0);
  });
});

describe("searchInstructors", () => {
  beforeEach(async () => {
    await importUnirate(
      db,
      capture([
        doctor({ doctor_key: "tst-1", name: "محمد بن عبدالله العتيبي", reviews_count: 3 }),
        doctor({ doctor_key: "tst-2", name: "سعد العتيبي", department: "قسم آخر", reviews_count: 40 }),
        doctor({ doctor_key: "tst-3", name: "خالد الحربي", reviews_count: 0, overall_rating: "0%" }),
      ]),
    );
  });

  it("finds a person by a folded name typed with a title, nearest first", async () => {
    const found = await searchInstructors(db, { query: "د. محمد العتيبي" });
    expect(found.map((row) => row.nameAr)).toEqual(["محمد بن عبدالله العتيبي", "سعد العتيبي"]);
  });

  it("lists everyone by how much evidence there is when there is no query", async () => {
    const listed = await searchInstructors(db);
    expect(listed.map((row) => row.nameAr)).toEqual(["سعد العتيبي", "محمد بن عبدالله العتيبي", "خالد الحربي"]);
    expect(listed[0]).toMatchObject({ bestReviewCount: 40, department: "قسم آخر" });
  });

  it("narrows to one department", async () => {
    const found = await searchInstructors(db, { query: "العتيبي", department: "قسم آخر" });
    expect(found.map((row) => row.nameAr)).toEqual(["سعد العتيبي"]);
  });

  it("still finds a name from a query too short for the index", async () => {
    const found = await searchInstructors(db, { query: "سع" });
    expect(found.map((row) => row.nameAr)).toEqual(["سعد العتيبي"]);
  });

  it("gives each profile its own card, an unrated one with no score", async () => {
    const [found] = await searchInstructors(db, { query: "خالد الحربي" });
    expect(found?.ratings).toEqual([
      expect.objectContaining({ source: "unirate", externalId: "tst-3", scorePercent: null, rawScore: "0%" }),
    ]);
  });

  it("reads one instructor with ratings and the aliases nobody confirmed", async () => {
    const [found] = await searchInstructors(db, { query: "خالد" });
    const profile = await instructorById(db, found!.id);
    expect(profile).toMatchObject({ nameAr: "خالد الحربي", collegeCode: null, unconfirmedAliases: [] });
    expect(profile?.ratings).toHaveLength(1);
    expect(await instructorById(db, 999_999)).toBeNull();
  });
});
