/**
 * The importer against a real Postgres.
 *
 * The property worth testing is idempotency, because the realistic use is
 * re-running after fixing a parser bug rather than importing once into an
 * empty database. An import that accumulates instead of replacing leaves a
 * catalog asserting requirements the source stopped stating, and nothing
 * about that is visible from the outside.
 *
 * Needs DATABASE_URL. Not part of `pnpm test`, which stays DB-free.
 */
import type { CatalogDraft } from "@nahj/core";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { catalogCourseCodes } from "../src/catalog-queries.js";
import { importCatalog } from "../src/catalog-import.js";
import { connect, type Connection } from "../src/client.js";
import { migrate } from "../src/migrate.js";

const databaseUrl = process.env["DATABASE_URL"];

const OPTIONS = { sourceUrl: null, capturedAt: new Date("2026-09-22T00:00:00Z"), collegeCode: "CCIS" };

function draft(partial: Partial<CatalogDraft> = {}): CatalogDraft {
  return {
    programCode: "test-عال حاسب",
    programNameAr: "برنامج اختبار",
    collegeNameAr: "علوم الحاسب والمعلومات",
    admissionYear: 1447,
    courses: [
      { code: "TST1001", subject: "TST", number: "1001", titleAr: "مقرر أول", credits: 3 },
      { code: "TST1002", subject: "TST", number: "1002", titleAr: "مقرر ثان", credits: 3 },
      { code: "TST1003", subject: "TST", number: "1003", titleAr: "مقرر ثالث", credits: 2 },
    ],
    requirements: [{ courseCode: "TST1001", kind: "program_required", level: 1 }],
    pools: [
      {
        code: "اختياري-اختبار",
        nameAr: "اختياري-اختبار",
        kind: "program_elective",
        chooseCount: 1,
        minCredits: 3,
        courseCodes: ["TST1002", "TST1003"],
      },
    ],
    warnings: [],
    ...partial,
  };
}

describe.skipIf(!databaseUrl)("importCatalog", () => {
  let connection: Connection;
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    connection = connect(databaseUrl!);
  });

  afterAll(async () => {
    await sql`DELETE FROM program WHERE code LIKE 'test-%'`;
    await sql`DELETE FROM course WHERE code LIKE 'TST%'`;
    await connection.close();
    await sql.end();
  });

  beforeEach(async () => {
    await sql`DELETE FROM program WHERE code LIKE 'test-%'`;
    await sql`DELETE FROM course WHERE code LIKE 'TST%'`;
  });

  async function counts(catalogId: number) {
    const [row] = await sql`
      SELECT
        (SELECT count(*) FROM catalog_requirement WHERE catalog_id = ${catalogId}) AS requirements,
        (SELECT count(*) FROM elective_pool WHERE catalog_id = ${catalogId}) AS pools,
        (SELECT count(*) FROM elective_pool_course epc
           JOIN elective_pool ep ON ep.id = epc.pool_id
          WHERE ep.catalog_id = ${catalogId}) AS members`;
    return { requirements: Number(row!["requirements"]), pools: Number(row!["pools"]), members: Number(row!["members"]) };
  }

  it("writes the catalog, its requirements and its pools", async () => {
    const result = await importCatalog(connection.db, draft(), OPTIONS);
    expect(result.courses).toBe(3);
    expect(result.requirements).toBe(1);
    expect(result.pools).toBe(1);
    expect(result.poolCourses).toBe(2);
    expect(result.skipped).toEqual([]);
    expect(await counts(result.catalogId)).toEqual({ requirements: 1, pools: 1, members: 2 });
  });

  it("is idempotent, so a second identical import changes no counts", async () => {
    const first = await importCatalog(connection.db, draft(), OPTIONS);
    const second = await importCatalog(connection.db, draft(), OPTIONS);
    expect(second.catalogId).toBe(first.catalogId);
    expect(await counts(first.catalogId)).toEqual({ requirements: 1, pools: 1, members: 2 });
  });

  // Banner completes a title the report cut short. A re-import of the same
  // report must not cut it again.
  it("keeps the full title of a course whose plan title is that one cut short", async () => {
    await importCatalog(connection.db, draft(), OPTIONS);
    await sql`UPDATE course SET title_ar = 'مقرر أول كامل' WHERE code = 'TST1001'`;
    const again = await importCatalog(connection.db, draft(), OPTIONS);
    const [row] = await sql`SELECT title_ar FROM course WHERE code = 'TST1001'`;
    expect(row!["title_ar"]).toBe("مقرر أول كامل");
    expect(again.fullTitlesKept).toEqual(["TST1001"]);
  });

  it("still writes its own title over one that is not that title in full", async () => {
    await importCatalog(connection.db, draft(), OPTIONS);
    await sql`UPDATE course SET title_ar = 'عنوان آخر' WHERE code = 'TST1001'`;
    const again = await importCatalog(connection.db, draft(), OPTIONS);
    const [row] = await sql`SELECT title_ar FROM course WHERE code = 'TST1001'`;
    expect(row!["title_ar"]).toBe("مقرر أول");
    expect(again.fullTitlesKept).toEqual([]);
  });

  it("states the college rather than letting the column default to it", async () => {
    await importCatalog(connection.db, draft(), { ...OPTIONS, collegeCode: "COLLEGE-X" });
    const [row] = await sql`SELECT college_code FROM program WHERE code = ${draft().programCode}`;
    expect(row!["college_code"]).toBe("COLLEGE-X");
  });

  it("drops a pool member the source stopped listing", async () => {
    const before = await importCatalog(connection.db, draft(), OPTIONS);
    expect((await counts(before.catalogId)).members).toBe(2);

    const shrunk = draft({
      pools: [{ ...draft().pools[0]!, courseCodes: ["TST1002"] }],
    });
    const after = await importCatalog(connection.db, shrunk, OPTIONS);
    expect((await counts(after.catalogId)).members).toBe(1);
  });

  it("drops a requirement the source stopped stating", async () => {
    const before = await importCatalog(
      connection.db,
      draft({
        requirements: [
          { courseCode: "TST1001", kind: "program_required", level: 1 },
          { courseCode: "TST1002", kind: "program_required", level: 2 },
        ],
        pools: [],
      }),
      OPTIONS,
    );
    expect((await counts(before.catalogId)).requirements).toBe(2);

    const after = await importCatalog(connection.db, draft({ pools: [] }), OPTIONS);
    expect((await counts(after.catalogId)).requirements).toBe(1);
  });

  it("drops a pool the source stopped listing", async () => {
    const before = await importCatalog(connection.db, draft(), OPTIONS);
    expect((await counts(before.catalogId)).pools).toBe(1);
    const after = await importCatalog(connection.db, draft({ pools: [] }), OPTIONS);
    expect((await counts(after.catalogId)).pools).toBe(0);
  });

  it("does not write a requirement whose kind was never established", async () => {
    const result = await importCatalog(
      connection.db,
      draft({ requirements: [{ courseCode: "TST1001", kind: null, level: 1 }] }),
      OPTIONS,
    );
    expect(result.requirements).toBe(0);
    expect(result.skipped.join(" ")).toMatch(/TST1001/);
    expect((await counts(result.catalogId)).requirements).toBe(0);
  });

  it("refuses a capture that states no admission year", async () => {
    await expect(
      importCatalog(connection.db, draft({ admissionYear: null }), OPTIONS),
    ).rejects.toThrow(/admission year/);
  });

  it("counts a pool member among the courses the catalog holds", async () => {
    const result = await importCatalog(connection.db, draft(), OPTIONS);
    // A helper reading only catalog_requirement would call the two electives
    // foreign, and schedule-import would then report courses as missing from
    // a plan that lists them.
    expect([...(await catalogCourseCodes(connection.db, result.catalogId))].sort()).toEqual([
      "TST1001",
      "TST1002",
      "TST1003",
    ]);
  });

  it("keeps two cohorts of one programme apart", async () => {
    const a = await importCatalog(connection.db, draft(), OPTIONS);
    const b = await importCatalog(connection.db, draft({ admissionYear: 1445 }), OPTIONS);
    expect(b.catalogId).not.toBe(a.catalogId);
    expect(b.programId).toBe(a.programId);
    expect((await counts(a.catalogId)).requirements).toBe(1);
    expect((await counts(b.catalogId)).requirements).toBe(1);
  });
});
