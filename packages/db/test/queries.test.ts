/**
 * The plan and course reads the site is built on, on libSQL in memory.
 *
 * What matters most is what they leave out: a superseded plan, a department
 * the site does not show, and a course no shown plan places.
 */
import type { Client } from "@libsql/client";
import type { CatalogDraft } from "@nahj/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importBannerCatalog } from "../src/banner-catalog-import.js";
import { courseByCode, searchCourses } from "../src/course-queries.js";
import { importPlan } from "../src/plan-import.js";
import { currentPlan, currentPlans, electivePools, requiredCourses, sourceFreshness } from "../src/plan-queries.js";
import { finishRun, startRun } from "../src/raw-layer.js";
import { DEPARTMENT, memoryDatabase } from "./memory.js";

const OPTIONS = { department: DEPARTMENT, sourceUrl: "https://example.invalid/plan", capturedAt: new Date("2026-10-01T00:00:00Z") };

const planDraft: CatalogDraft = {
  programCode: "test-plan",
  programNameAr: "برنامج اختبار",
  collegeNameAr: "كلية الاختبار",
  statedYear: 1447,
  courses: [
    { code: "TST1001", subject: "TST", number: "1001", titleAr: "مقدمة في البرمجة", credits: 3 },
    { code: "TST2002", subject: "TST", number: "2002", titleAr: "تعلم الآلة", credits: 3 },
    { code: "TST2003", subject: "TST", number: "2003", titleAr: "أمن الشبكات", credits: 3 },
    { code: "TST3004", subject: "TST", number: "3004", titleAr: "مشروع التخرج", credits: 4 },
  ],
  requirements: [
    { courseCode: "TST3004", kind: "program_required", level: null },
    { courseCode: "TST1001", kind: "program_required", level: 1 },
  ],
  pools: [
    {
      code: "اختياري",
      nameAr: "اختياري",
      kind: "program_elective",
      chooseCount: 1,
      minCredits: 3,
      courseCodes: ["TST2003", "TST2002"],
    },
  ],
  warnings: [],
};

let db: Client;
let planId: number;

beforeEach(async () => {
  db = await memoryDatabase();
  planId = (await importPlan(db, planDraft, OPTIONS)).planId!;
});

describe("currentPlans", () => {
  it("lists each shown department's current plan with what it holds and where it came from", async () => {
    expect(await currentPlans(db)).toEqual([
      {
        planId,
        department: "CS",
        departmentNameAr: null,
        titleAr: "برنامج اختبار",
        statedYear: 1447,
        courseCount: 3,
        poolCount: 1,
        capturedAt: OPTIONS.capturedAt,
        sourceUrl: "https://example.invalid/plan",
      },
    ]);
    expect(await currentPlan(db, "IS")).toBeNull();
  });

  it("shows the newer plan once a later report supersedes the old one", async () => {
    await importPlan(db, { ...planDraft, statedYear: 1449 }, OPTIONS);
    expect((await currentPlans(db)).map((plan) => plan.statedYear)).toEqual([1449]);
  });

  it("leaves out a department the site does not show", async () => {
    await db.execute("UPDATE department SET short_code = NULL");
    expect(await currentPlans(db)).toEqual([]);
  });
});

describe("requiredCourses and electivePools", () => {
  it("orders required courses by level, a course with none last", async () => {
    expect((await requiredCourses(db, planId)).map((row) => [row.code, row.level, row.credits])).toEqual([
      ["TST1001", 1, 3],
      ["TST3004", null, 4],
    ]);
  });

  it("gives each pool its courses in code order", async () => {
    const [pool] = await electivePools(db, planId);
    expect(pool).toMatchObject({ nameAr: "اختياري", kind: "program_elective", chooseCount: 1, minCredits: 3 });
    expect(pool?.courses.map((course) => course.code)).toEqual(["TST2002", "TST2003"]);
  });
});

describe("searchCourses", () => {
  const codes = async (options: Parameters<typeof searchCourses>[1]) =>
    (await searchCourses(db, options)).map((row) => row.code);

  it("lists what the shown plans place, and nothing Banner lists beyond them", async () => {
    await importBannerCatalog(
      db,
      [
        {
          code: "OTH1001",
          subject: "OTH",
          number: "1001",
          bannerSubject: "اخر",
          titleAr: "مقدمة في التاريخ",
          credits: 2,
          lectureHours: 2,
          collegeCode: "C-OTHER",
          collegeNameAr: null,
          departmentCode: "D-OTHER",
          departmentNameAr: null,
        },
      ],
      { term: "999910", capturedAt: new Date("2026-10-02T00:00:00Z") },
    );
    expect(await codes({})).toEqual(["TST1001", "TST2002", "TST2003", "TST3004"]);
    expect(await codes({ query: "مقدمة" })).toEqual(["TST1001"]);
  });

  it("finds a title however its letters were typed", async () => {
    expect(await codes({ query: "تعلم الالة" })).toEqual(["TST2002"]);
    expect(await codes({ query: "امن" })).toEqual(["TST2003"]);
    expect(await codes({ query: "tst2003" })).toEqual(["TST2003"]);
  });

  it("matches the start of a code for a query too short for the index", async () => {
    expect(await codes({ query: "ts" })).toEqual(["TST1001", "TST2002", "TST2003", "TST3004"]);
    expect(await codes({ query: "x" })).toEqual([]);
  });

  it("narrows to the electives, and to one plan", async () => {
    expect(await codes({ onlyElective: true })).toEqual(["TST2002", "TST2003"]);
    expect(await codes({ planId: planId + 1 })).toEqual([]);
    expect(await codes({ planId, query: "مشروع" })).toEqual(["TST3004"]);
  });
});

describe("courseByCode", () => {
  it("places a course in each shown plan, required or in a pool, and counts its rules", async () => {
    const course = await courseByCode(db, "TST2002");
    expect(course).toMatchObject({ code: "TST2002", titleAr: "تعلم الآلة", credits: 3, prerequisiteGroupCount: 0 });
    expect(course?.placements).toEqual([
      {
        planId,
        department: "CS",
        planTitleAr: "برنامج اختبار",
        statedYear: 1447,
        kind: null,
        level: null,
        poolNameAr: "اختياري",
        poolKind: "program_elective",
        poolChooseCount: 1,
        poolSize: 2,
      },
    ]);
    expect(await courseByCode(db, "NOPE1")).toBeNull();
  });
});

describe("sourceFreshness", () => {
  it("says when each source last succeeded", async () => {
    const runId = await startRun(db, "unirate", "test");
    await finishRun(db, runId, "ok", {});
    const [unirate] = await sourceFreshness(db);
    expect(unirate).toMatchObject({ source: "unirate", status: "ok" });
    expect(unirate?.lastSuccess).toBeInstanceOf(Date);
  });
});
