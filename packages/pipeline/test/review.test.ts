// The review queues' reads, on libSQL in memory. Both are what Khalid decides
// from, so what they must not do is lose the evidence, or offer a rule no
// ruling could change.
import type { CatalogDraft, PrerequisiteGroupDraft } from "@nahj/core";
import {
  connect,
  type Database,
  importPlan,
  importPrerequisites,
  migrate,
  putSnapshot,
  startRun,
} from "@nahj/db";
import { beforeEach, describe, expect, it } from "vitest";

import { flaggedRules, unconfirmedProfiles } from "../src/review.js";

// Made-up codes: nothing here asserts a fact about the university.
const DEPARTMENT = { code: "D-TEST", collegeCode: "C-TEST", shortCode: "CS" } as const;

let db: Database;

beforeEach(async () => {
  db = connect({ url: ":memory:" }).db;
  await migrate(db, { log: () => {} });
});

describe("unconfirmedProfiles", () => {
  beforeEach(async () => {
    await db.batch(
      [
        "INSERT INTO instructor (id, canonical_name_ar, normalized_key, department) VALUES (1, 'محمد العتيبي', 'محمد العتيبي', 'علوم الحاسب')",
        "INSERT INTO instructor_rating (instructor_id, source, external_id, score_percent, review_count) VALUES (1, 'unirate', 'k1', 90, 12)",
        `INSERT INTO instructor_alias (instructor_id, source, external_id, raw_name, normalized_key, confirmed)
         VALUES (1, 'unirate', 'k1', 'محمد العتيبي', 'محمد العتيبي', 1),
                (1, 'unirate', 'k2', 'د. محمد العتيبي', 'محمد العتيبي', 0)`,
      ],
      "write",
    );
  });

  it("brings the queued page's department and link out of the original capture", async () => {
    const runId = await startRun(db, "unirate", "test");
    await putSnapshot(db, {
      runId,
      source: "unirate",
      key: "unirate:capture:test",
      url: null,
      payload: { doctors: [{ doctor_key: "k2", department: "", profile_url: "https://unirate.invalid/k2" }] },
    });
    expect(await unconfirmedProfiles(db)).toEqual([
      {
        instructorId: 1,
        keptName: "محمد العتيبي",
        keptDepartment: "علوم الحاسب",
        keptScore: 90,
        keptReviews: 12,
        rawName: "د. محمد العتيبي",
        externalId: "k2",
        source: "unirate",
        queuedDepartment: null,
        queuedUrl: "https://unirate.invalid/k2",
      },
    ]);
  });

  it("reads the newer scraper's bare array too, and the newest capture wins", async () => {
    const runId = await startRun(db, "unirate", "test");
    await putSnapshot(db, {
      runId,
      source: "unirate",
      key: "unirate:capture:test",
      url: null,
      payload: { doctors: [{ doctor_key: "k2", department: "قديم", profile_url: "https://unirate.invalid/old" }] },
      fetchedAt: new Date("2026-01-01T00:00:00Z"),
    });
    await putSnapshot(db, {
      runId,
      source: "unirate",
      key: "unirate:capture:test",
      url: null,
      payload: [{ key: " k2 ", department: "نظم المعلومات", url: "https://unirate.invalid/k2" }],
      fetchedAt: new Date("2026-06-01T00:00:00Z"),
    });
    const [queued] = await unconfirmedProfiles(db);
    expect(queued).toMatchObject({ queuedDepartment: "نظم المعلومات", queuedUrl: "https://unirate.invalid/k2" });
  });
});

describe("flaggedRules", () => {
  const draft: CatalogDraft = {
    programCode: "test-plan",
    programNameAr: "برنامج اختبار",
    collegeNameAr: "كلية الاختبار",
    statedYear: 1447,
    courses: [
      { code: "TST1001", subject: "TST", number: "1001", titleAr: "مقدمة", credits: 3 },
      { code: "TST1002", subject: "TST", number: "1002", titleAr: "تراكيب", credits: 3 },
      { code: "TST2001", subject: "TST", number: "2001", titleAr: "خوارزميات", credits: 3 },
    ],
    requirements: [
      { courseCode: "TST1001", kind: "program_required", level: 1 },
      { courseCode: "TST1002", kind: "program_required", level: 1 },
      { courseCode: "TST2001", kind: "program_required", level: 2 },
    ],
    pools: [],
    warnings: [],
  };
  const flagged: PrerequisiteGroupDraft = {
    courseCode: "TST2001",
    kind: "prerequisite",
    minCompletedCredits: null,
    minLevel: null,
    noteAr: "1002 أو 1001 و 401",
    needsReview: true,
    options: [
      { requiresCourseCode: "TST1002", minGrade: null },
      { requiresCourseCode: "TST1001", minGrade: null },
    ],
  };
  const options = { department: DEPARTMENT, sourceUrl: null, capturedAt: new Date("2026-10-01T00:00:00Z") };

  it("lists each flagged rule of a current plan with its department, year and options", async () => {
    const { planId } = await importPlan(db, draft, options);
    await importPrerequisites(db, planId!, [flagged, { ...flagged, courseCode: "TST1002", needsReview: false, options: [] }], "manual");
    expect(await flaggedRules(db)).toEqual([
      {
        code: "TST2001",
        titleAr: "خوارزميات",
        department: "CS",
        statedYear: 1447,
        noteAr: "1002 أو 1001 و 401",
        options: ["TST1001", "TST1002"],
      },
    ]);
  });

  it("leaves out a superseded plan's flags, which no ruling can change", async () => {
    const { planId } = await importPlan(db, draft, options);
    await importPrerequisites(db, planId!, [flagged], "manual");
    await importPlan(db, { ...draft, statedYear: 1449 }, options);
    expect(await flaggedRules(db)).toEqual([]);
  });
});
