/**
 * The prerequisite importer and the reads the explorer is built on, on libSQL
 * in memory.
 *
 * Two properties. A course with no rules must come back absent, unless a
 * source covered it and said "none", and only then as an empty list: an empty
 * list is that claim, and zero rows alone never support it. And the capture
 * the provenance footer names must be the one the importer filed, which only
 * holds while both sides spell its key the same way.
 */
import type { Client } from "@libsql/client";
import type { CatalogDraft, PrerequisiteGroupDraft } from "@nahj/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { coursePrerequisites, planPrerequisites, prerequisiteCapture, unlockedBy } from "../src/course-queries.js";
import { importPlan } from "../src/plan-import.js";
import { importPrerequisites, prerequisiteCounts, scheduleSnapshotKey, syllabusSnapshotKey } from "../src/prerequisite-import.js";
import { finishRun, putSnapshot, putSnapshots, startRun } from "../src/raw-layer.js";
import { DEPARTMENT, memoryDatabase, one, rows } from "./memory.js";

const OPTIONS = { department: DEPARTMENT, sourceUrl: null, capturedAt: new Date("2026-10-01T00:00:00Z") };

const planDraft: CatalogDraft = {
  programCode: "test-graph",
  programNameAr: "برنامج اختبار",
  collegeNameAr: "علوم الحاسب والمعلومات",
  statedYear: 1447,
  courses: [
    { code: "TSG1001", subject: "TSG", number: "1001", titleAr: "أول", credits: 3 },
    { code: "TSG1002", subject: "TSG", number: "1002", titleAr: "ثان", credits: 3 },
    { code: "TSG1003", subject: "TSG", number: "1003", titleAr: "ثالث", credits: 3 },
  ],
  requirements: [
    { courseCode: "TSG1001", kind: "program_required", level: 1 },
    { courseCode: "TSG1002", kind: "program_required", level: 2 },
    { courseCode: "TSG1003", kind: "program_required", level: 3 },
  ],
  pools: [],
  warnings: [],
};

function needs(courseCode: string, ...codes: string[]): PrerequisiteGroupDraft[] {
  return codes.map((code) => ({
    courseCode,
    kind: "prerequisite",
    minCompletedCredits: null,
    minLevel: null,
    noteAr: null,
    needsReview: false,
    options: [{ requiresCourseCode: code, minGrade: null }],
  }));
}

let db: Client;
let planId: number;
const PLAN = { department: "CS", statedYear: 1447 };

beforeEach(async () => {
  db = await memoryDatabase();
  planId = (await importPlan(db, planDraft, OPTIONS)).planId!;
});

describe("importPrerequisites", () => {
  it("returns a course's rules and leaves a course with none absent, not empty", async () => {
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "manual");

    const rules = await planPrerequisites(db, planId);
    expect(rules.get("TSG1002")?.map((group) => group.options.map((option) => option.code))).toEqual([["TSG1001"]]);
    expect(rules.has("TSG1001")).toBe(false);
    expect(rules.has("TSG1003")).toBe(false);
  });

  it("keeps each group separate, so ANDed rules are not merged into one OR", async () => {
    await importPrerequisites(db, planId, needs("TSG1003", "TSG1001", "TSG1002"), "manual");

    const groups = (await planPrerequisites(db, planId)).get("TSG1003")!;
    expect(groups).toHaveLength(2);
    expect(groups.every((group) => group.options.length === 1)).toBe(true);
  });

  it("gives every option of a group to that group, and each its own minimum grade", async () => {
    const group: PrerequisiteGroupDraft = {
      ...needs("TSG1003", "TSG1001")[0]!,
      options: [
        { requiresCourseCode: "TSG1001", minGrade: "D" },
        { requiresCourseCode: "TSG9999", minGrade: "C" },
        { requiresCourseCode: "TSG1002", minGrade: null },
      ],
    };
    const result = await importPrerequisites(db, planId, [...needs("TSG1002", "TSG1001"), group], "manual");
    expect(result).toMatchObject({ groups: 2, options: 3, needsReview: 1, unresolved: ["TSG9999"] });

    const [written] = (await planPrerequisites(db, planId)).get("TSG1003")!;
    expect(written?.options).toEqual([
      { code: "TSG1001", titleAr: "أول", minGrade: "D" },
      { code: "TSG1002", titleAr: "ثان", minGrade: null },
    ]);
    expect(written).toMatchObject({ needsReview: true, noteAr: "TSG9999 is not a course in this catalog" });
    expect(await prerequisiteCounts(db, planId)).toEqual({ groups: 2, needsReview: 1 });
  });

  it("replaces rather than accumulates when the same rules are imported twice", async () => {
    await importPrerequisites(db, planId, needs("TSG1003", "TSG1001", "TSG1002"), "manual");
    await importPrerequisites(db, planId, needs("TSG1003", "TSG1001", "TSG1002"), "manual");
    expect(await prerequisiteCounts(db, planId)).toEqual({ groups: 2, needsReview: 0 });
  });

  it("skips a course nahj holds no row for, and says so", async () => {
    const result = await importPrerequisites(db, planId, needs("TSG8888", "TSG1001"), "manual");
    expect(result).toMatchObject({ groups: 0, skipped: ["TSG8888"] });
  });

  // Banner writes no group for a course it says has none. Without `replaces`
  // the sheet's older rule for it would survive the import, and without the
  // coverage it records, "none" would read as "nobody has said".
  it("replaces an older source's rule with a newer import's 'none', and reads it as none", async () => {
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "manual");
    await importPrerequisites(db, planId, needs("TSG1003", "TSG1002"), "banner_prerequisites", ["TSG1002", "TSG1003"]);

    const rules = await planPrerequisites(db, planId);
    expect(rules.get("TSG1002")).toEqual([]);
    expect(rules.get("TSG1003")?.[0]?.derivedFrom).toBe("banner_prerequisites");
    expect(rules.has("TSG1001")).toBe(false);
  });

  it("records when the source that said 'none' was captured", async () => {
    const captured = new Date("2026-10-11T00:00:00Z");
    await importPrerequisites(db, planId, [], "banner_prerequisites", ["TSG1001"], captured);

    expect(
      await one(
        db,
        `SELECT pc.derived_from, pc.observed_at FROM prerequisite_coverage pc
           JOIN course c ON c.id = pc.course_id WHERE pc.plan_id = ? AND c.code = 'TSG1001'`,
        [planId],
      ),
    ).toEqual({ derived_from: "banner_prerequisites", observed_at: captured.getTime() });
  });

  // Khalid's ruling of 2026-10-13: where Banner and another source both give
  // a course's rules, Banner's stand, whichever import runs last.
  it("leaves a course's Banner rules alone when another source is imported after", async () => {
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "banner_prerequisites");
    const result = await importPrerequisites(
      db,
      planId,
      [...needs("TSG1002", "TSG1003"), ...needs("TSG1003", "TSG1001")],
      "manual",
    );

    expect(result.keptFromBanner).toEqual(["TSG1002"]);
    const rules = await planPrerequisites(db, planId);
    expect(rules.get("TSG1002")?.map((group) => [group.derivedFrom, group.options[0]?.code])).toEqual([
      ["banner_prerequisites", "TSG1001"],
    ]);
    expect(rules.get("TSG1003")?.[0]?.derivedFrom).toBe("manual");
  });

  // The same ruling for a course Banner said has none, which has no group to
  // recognise it by: before coverage was recorded, a later sheet overwrote it.
  it("leaves a course Banner said has none alone when another source is imported after", async () => {
    await importPrerequisites(db, planId, [], "banner_prerequisites", ["TSG1002"]);
    const result = await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "manual");

    expect(result.keptFromBanner).toEqual(["TSG1002"]);
    expect((await planPrerequisites(db, planId)).get("TSG1002")).toEqual([]);
  });

  it("keeps each department's rules to its own plan", async () => {
    const other = { code: "D-OTHER", collegeCode: "C-TEST", shortCode: "IS" };
    const otherPlan = (await importPlan(db, planDraft, { ...OPTIONS, department: other })).planId!;
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "banner_prerequisites");

    expect((await planPrerequisites(db, otherPlan)).size).toBe(0);
    expect((await coursePrerequisites(db, "TSG1002")).map((plan) => plan.department)).toEqual(["CS"]);
  });
});

describe("coursePrerequisites and unlockedBy", () => {
  // The course page reads a course's rules across plans, and a "none" must
  // reach it as a plan with no groups and the source that said so.
  it("gives a course Banner said has none as its plan with no groups, naming Banner", async () => {
    await importPrerequisites(db, planId, [], "banner_prerequisites", ["TSG1001"]);

    const [plan] = await coursePrerequisites(db, "TSG1001");
    expect(plan).toMatchObject({ planId, department: "CS", statedYear: 1447, groups: [], coveredBy: "banner_prerequisites" });
    expect(await coursePrerequisites(db, "TSG1003")).toEqual([]);
  });

  it("gives a course's groups under the plan that holds them", async () => {
    await importPrerequisites(db, planId, needs("TSG1003", "TSG1001", "TSG1002"), "banner_prerequisites", ["TSG1003"]);
    const [plan] = await coursePrerequisites(db, "TSG1003");
    expect(plan?.groups.map((group) => group.options.map((option) => option.code))).toEqual([["TSG1001"], ["TSG1002"]]);
    expect(plan?.coveredBy).toBe("banner_prerequisites");
  });

  it("names what passing a course opens up", async () => {
    await importPrerequisites(db, planId, [...needs("TSG1002", "TSG1001"), ...needs("TSG1003", "TSG1001")], "manual");
    expect(await unlockedBy(db, "TSG1001")).toEqual([
      { code: "TSG1002", titleAr: "ثان", department: "CS" },
      { code: "TSG1003", titleAr: "ثالث", department: "CS" },
    ]);
  });

  it("reads only the current plan, never one a later report superseded", async () => {
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "manual");
    await importPlan(db, { ...planDraft, statedYear: 1449 }, OPTIONS);
    expect(await coursePrerequisites(db, "TSG1002")).toEqual([]);
    expect(await unlockedBy(db, "TSG1001")).toEqual([]);
  });
});

describe("prerequisiteCapture", () => {
  const snapshot = (key: string, payload: unknown, fetchedAt?: Date) => ({
    source: "manual" as const,
    key,
    url: null,
    payload,
    ...(fetchedAt ? { fetchedAt } : {}),
  });

  it("finds the capture the importer filed for this department and year", async () => {
    const runId = await startRun(db, "manual", "test");
    await putSnapshot(db, { runId, ...snapshot(scheduleSnapshotKey("CS", 1447), { rows: [["TSG1002", "TSG1001"]] }) });
    await finishRun(db, runId, "ok", {});

    const capture = await prerequisiteCapture(db, { planId, ...PLAN });
    expect(capture).toMatchObject({ source: "manual", document: "schedule" });
    expect(capture?.fetchedAt).toBeInstanceOf(Date);
    expect(await prerequisiteCapture(db, { planId, ...PLAN, statedYear: 1445 })).toBeNull();
  });

  // Either import replaces a plan's rules, so the footer names whichever
  // document wrote them last, and says which kind it was.
  it("names the newer of a syllabus capture and a schedule capture", async () => {
    const runId = await startRun(db, "manual", "test");
    await putSnapshots(db, [
      { runId, ...snapshot(scheduleSnapshotKey("CS", 1447), { rows: [["older schedule"]] }, new Date("2026-01-01T00:00:00Z")) },
      { runId, ...snapshot(syllabusSnapshotKey("CS", 1447), { rows: [["newer syllabus"]] }) },
    ]);
    expect((await prerequisiteCapture(db, { planId, ...PLAN }))?.document).toBe("syllabus");
  });

  // Banner's capture is filed per term and subject, not per plan, so the
  // footer finds it through the rules the plan holds rather than by key.
  it("names Banner's capture for a plan whose rules came from it, even beside a newer sheet", async () => {
    const runId = await startRun(db, "banner_prerequisites", "test");
    await putSnapshots(db, [
      {
        runId,
        source: "banner_prerequisites",
        key: "banner:prereqs:999910:TSG",
        url: null,
        payload: { rows: [["TSG1002", "TSG1001"]] },
        fetchedAt: new Date("2026-01-01T00:00:00Z"),
      },
      { runId, ...snapshot(scheduleSnapshotKey("CS", 1447), { rows: [["a newer sheet"]] }) },
    ]);
    await importPrerequisites(db, planId, needs("TSG1002", "TSG1001"), "banner_prerequisites");

    expect(await prerequisiteCapture(db, { planId, ...PLAN })).toMatchObject({
      document: "banner",
      source: "banner_prerequisites",
    });
  });
});

describe("the raw layer", () => {
  it("stores a capture once, however many times it is imported, and says whether it was new", async () => {
    const runId = await startRun(db, "manual", "test");
    const input = { runId, source: "manual" as const, key: "k", url: null, payload: { a: 1 } };
    expect(await putSnapshot(db, input)).toEqual({ inserted: true });
    expect(await putSnapshot(db, input)).toEqual({ inserted: false });
    expect(await putSnapshots(db, [input, { ...input, payload: { a: 2 } }])).toEqual([
      { inserted: false },
      { inserted: true },
    ]);
    await finishRun(db, runId, "partial", { snapshots: 2 }, "one thing");
    expect(await rows(db, "SELECT status, stats, error, finished_at IS NOT NULL AS finished FROM scrape_run")).toEqual([
      { status: "partial", stats: '{"snapshots":2}', error: "one thing", finished: 1 },
    ]);
  });

  // Each batch is one request to Turso, and a term's section listing is some
  // 45 MB of payload.
  it("bounds each request by size as well as by count, and answers in order", async () => {
    const runId = await startRun(db, "manual", "test");
    const input = (key: string, payload: unknown) => ({ runId, source: "manual" as const, key, url: null, payload });
    const batch = vi.spyOn(db, "batch");
    const sent = () => batch.mock.calls.map(([statements]) => statements.length);

    const large = "x".repeat(2_500_000);
    const results = await putSnapshots(db, [input("a", large), input("b", large), input("a", large)]);
    expect(sent()).toEqual([1, 1, 1]);
    expect(results.map((result) => result.inserted)).toEqual([true, true, false]);

    batch.mockClear();
    await putSnapshots(db, Array.from({ length: 60 }, (_, n) => input(`k${n}`, n)));
    expect(sent()).toEqual([50, 10]);
  });
});
