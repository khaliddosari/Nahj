/**
 * The plan importer, on libSQL in memory.
 *
 * Two properties are worth the most. Idempotency, because the realistic use
 * is re-running after fixing a parser bug rather than importing once into an
 * empty database. And the lifecycle Khalid ruled on: which report becomes the
 * current plan, which becomes history, and that history, once written, is
 * never edited.
 */
import type { Client } from "@libsql/client";
import type { CatalogDraft } from "@nahj/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importPlan, type PlanImportOptions } from "../src/plan-import.js";
import { currentPlan, planCourseCodes } from "../src/plan-queries.js";
import { count, DEPARTMENT, memoryDatabase, one, rows } from "./memory.js";

const OPTIONS: PlanImportOptions = {
  department: DEPARTMENT,
  sourceUrl: null,
  capturedAt: new Date("2026-09-22T00:00:00Z"),
};

function draft(partial: Partial<CatalogDraft> = {}): CatalogDraft {
  return {
    programCode: "test-عال حاسب",
    programNameAr: "برنامج اختبار",
    collegeNameAr: "علوم الحاسب والمعلومات",
    statedYear: 1447,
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

let db: Client;

beforeEach(async () => {
  db = await memoryDatabase();
});

async function counts(planId: number) {
  return {
    requirements: await count(db, "SELECT 1 FROM plan_course WHERE plan_id = ?", [planId]),
    pools: await count(db, "SELECT 1 FROM elective_pool WHERE plan_id = ?", [planId]),
    members: await count(
      db,
      "SELECT 1 FROM elective_pool_course epc JOIN elective_pool e ON e.id = epc.pool_id WHERE e.plan_id = ?",
      [planId],
    ),
  };
}

async function status(planId: number): Promise<string> {
  return String((await one(db, "SELECT status FROM plan WHERE id = ?", [planId]))["status"]);
}

describe("importPlan, a department's first plan", () => {
  it("writes the plan, its requirements and its pools, and makes it current", async () => {
    const result = await importPlan(db, draft(), OPTIONS);
    expect(result.outcome).toBe("created");
    expect(result).toMatchObject({ courses: 3, requirements: 1, pools: 1, poolCourses: 2, skipped: [] });
    expect(await counts(result.planId!)).toEqual({ requirements: 1, pools: 1, members: 2 });
    expect(await status(result.planId!)).toBe("current");
    expect((await currentPlan(db, "cs"))?.planId).toBe(result.planId);
  });

  it("files the plan under the department it was given, creating it with its short code", async () => {
    await importPlan(db, draft(), OPTIONS);
    expect(await one(db, "SELECT code, college_code, short_code FROM department")).toEqual({
      code: "D-TEST",
      college_code: "C-TEST",
      short_code: "CS",
    });
  });

  it("refuses a report that states no year", async () => {
    await expect(importPlan(db, draft({ statedYear: null }), OPTIONS)).rejects.toThrow(/states no year/);
  });

  it("does not write a requirement whose kind was never established", async () => {
    const result = await importPlan(
      db,
      draft({ requirements: [{ courseCode: "TST1001", kind: null, level: 1 }] }),
      OPTIONS,
    );
    expect(result.requirements).toBe(0);
    expect(result.skipped.join(" ")).toMatch(/TST1001/);
    expect((await counts(result.planId!)).requirements).toBe(0);
  });

  it("counts a pool member among the courses the plan holds", async () => {
    const result = await importPlan(db, draft(), OPTIONS);
    // A helper reading only plan_course would call the two electives foreign,
    // and schedule-import would then report courses as missing from a plan
    // that lists them.
    expect([...(await planCourseCodes(db, result.planId!))].sort()).toEqual(["TST1001", "TST1002", "TST1003"]);
  });

  it("folds each course's code and title into the search index", async () => {
    await importPlan(db, draft(), OPTIONS);
    const found = await rows(
      db,
      "SELECT c.code FROM course_search s JOIN course c ON c.id = s.rowid WHERE course_search MATCH ?",
      ['"مقرر ثالث"'],
    );
    expect(found).toEqual([{ code: "TST1003" }]);
  });

  it("writes nothing on a dry run, and says what it would have done", async () => {
    const result = await importPlan(db, draft(), { ...OPTIONS, dryRun: true });
    expect(result.outcome).toBe("created");
    expect(result.planId).toBeNull();
    expect(await count(db, "SELECT 1 FROM plan")).toBe(0);
    expect(await count(db, "SELECT 1 FROM course")).toBe(0);
  });

  it("clears a draft a failed run left behind", async () => {
    await db.batch(
      [
        "INSERT INTO college (code) VALUES ('C-TEST')",
        "INSERT INTO department (code, college_code) VALUES ('D-TEST', 'C-TEST')",
        "INSERT INTO plan (department_code, stated_year, source, captured_at) VALUES ('D-TEST', 1447, 'banner_catalog', 0)",
      ],
      "write",
    );
    const result = await importPlan(db, draft(), OPTIONS);
    expect(await rows(db, "SELECT id, status FROM plan")).toEqual([{ id: result.planId, status: "current" }]);
  });
});

describe("importPlan, a report of the current plan's year", () => {
  it("updates the plan in place, so a second identical import changes nothing", async () => {
    const first = await importPlan(db, draft(), OPTIONS);
    const second = await importPlan(db, draft(), OPTIONS);
    expect(second.outcome).toBe("updated");
    expect(second.planId).toBe(first.planId);
    expect(await counts(first.planId!)).toEqual({ requirements: 1, pools: 1, members: 2 });
    expect(await count(db, "SELECT 1 FROM plan")).toBe(1);
  });

  it("stops and asks when the report drops a course, and names it", async () => {
    const before = await importPlan(db, draft(), OPTIONS);
    const shrunk = draft({ pools: [{ ...draft().pools[0]!, courseCodes: ["TST1002"] }] });
    const refused = await importPlan(db, shrunk, OPTIONS);
    expect(refused).toMatchObject({ outcome: "refused", added: [], dropped: ["TST1003"], planId: null });
    expect((await counts(before.planId!)).members).toBe(2);
  });

  it("stops and asks when the report adds a course", async () => {
    await importPlan(db, draft(), OPTIONS);
    const grown = draft({
      requirements: [
        { courseCode: "TST1001", kind: "program_required", level: 1 },
        { courseCode: "TST1003", kind: "program_required", level: 2 },
      ],
      pools: [{ ...draft().pools[0]!, courseCodes: ["TST1002"] }],
      courses: [
        ...draft().courses,
        { code: "TST1004", subject: "TST", number: "1004", titleAr: "مقرر رابع", credits: 3 },
      ],
    });
    const withNew = { ...grown, pools: [{ ...grown.pools[0]!, courseCodes: ["TST1002", "TST1004"] }] };
    const refused = await importPlan(db, withNew, OPTIONS);
    expect(refused).toMatchObject({ outcome: "refused", added: ["TST1004"], dropped: [] });
  });

  it("replaces the list when told to, and drops the rules of a course the plan no longer holds", async () => {
    const before = await importPlan(db, draft(), OPTIONS);
    await db.execute({
      sql: `INSERT INTO prerequisite_group (plan_id, course_id, derived_from)
            SELECT ?, id, 'banner_prerequisites' FROM course WHERE code = 'TST1003'`,
      args: [before.planId!],
    });
    const shrunk = draft({ pools: [{ ...draft().pools[0]!, courseCodes: ["TST1002"] }] });
    const after = await importPlan(db, shrunk, { ...OPTIONS, update: true });
    expect(after).toMatchObject({ outcome: "updated", planId: before.planId, dropped: ["TST1003"] });
    expect((await counts(before.planId!)).members).toBe(1);
    expect(await count(db, "SELECT 1 FROM prerequisite_group")).toBe(0);
  });

  it("drops a requirement the source stopped stating, when told to", async () => {
    const both = draft({
      requirements: [
        { courseCode: "TST1001", kind: "program_required", level: 1 },
        { courseCode: "TST1002", kind: "program_required", level: 2 },
      ],
      pools: [],
    });
    const before = await importPlan(db, both, OPTIONS);
    expect((await counts(before.planId!)).requirements).toBe(2);
    await importPlan(db, draft({ pools: [] }), { ...OPTIONS, update: true });
    expect((await counts(before.planId!)).requirements).toBe(1);
  });

  // Banner completes a title the report cut short. A re-import of the same
  // report must not cut it again, and the plan's own row keeps what it printed.
  it("keeps the full title of a course whose plan title is that one cut short", async () => {
    const result = await importPlan(db, draft(), OPTIONS);
    await db.execute("UPDATE course SET title_ar = 'مقرر أول كامل' WHERE code = 'TST1001'");
    const again = await importPlan(db, draft(), OPTIONS);
    expect((await one(db, "SELECT title_ar FROM course WHERE code = 'TST1001'"))["title_ar"]).toBe("مقرر أول كامل");
    expect(again.fullTitlesKept).toEqual(["TST1001"]);
    expect(
      (await one(db, "SELECT pc.title_ar FROM plan_course pc WHERE pc.plan_id = ?", [result.planId!]))["title_ar"],
    ).toBe("مقرر أول");
  });

  it("still writes its own title over one that is not that title in full", async () => {
    await importPlan(db, draft(), OPTIONS);
    await db.execute("UPDATE course SET title_ar = 'عنوان آخر' WHERE code = 'TST1001'");
    const again = await importPlan(db, draft(), OPTIONS);
    expect((await one(db, "SELECT title_ar FROM course WHERE code = 'TST1001'"))["title_ar"]).toBe("مقرر أول");
    expect(again.fullTitlesKept).toEqual([]);
  });
});

describe("importPlan, a report of another year", () => {
  it("makes a later year current and keeps the old plan whole as history", async () => {
    const old = await importPlan(db, draft(), OPTIONS);
    const later = await importPlan(db, draft({ statedYear: 1449 }), OPTIONS);
    expect(later).toMatchObject({ outcome: "superseded", supersededPlanId: old.planId });
    expect(await status(old.planId!)).toBe("superseded");
    expect(await status(later.planId!)).toBe("current");
    expect(await counts(old.planId!)).toEqual({ requirements: 1, pools: 1, members: 2 });
    expect((await currentPlan(db, "CS"))?.statedYear).toBe(1449);
  });

  it("never lets history be edited afterwards", async () => {
    const old = await importPlan(db, draft(), OPTIONS);
    await importPlan(db, draft({ statedYear: 1449 }), OPTIONS);
    await expect(db.execute({ sql: "DELETE FROM plan_course WHERE plan_id = ?", args: [old.planId!] })).rejects.toThrow(
      /history is never edited/,
    );
  });

  it("records an earlier year as history without making it current", async () => {
    const current = await importPlan(db, draft({ statedYear: 1449 }), OPTIONS);
    const older = await importPlan(db, draft(), OPTIONS);
    expect(older.outcome).toBe("history");
    expect(await status(older.planId!)).toBe("superseded");
    expect(await status(current.planId!)).toBe("current");
    expect(await counts(older.planId!)).toEqual({ requirements: 1, pools: 1, members: 2 });
  });

  it("refuses an earlier year already recorded, since history is never edited", async () => {
    await importPlan(db, draft({ statedYear: 1449 }), OPTIONS);
    await importPlan(db, draft(), OPTIONS);
    const again = await importPlan(db, draft(), OPTIONS);
    expect(again.outcome).toBe("refused");
    expect(again.reason).toMatch(/already recorded/);
    expect(await count(db, "SELECT 1 FROM plan")).toBe(2);
  });
});
