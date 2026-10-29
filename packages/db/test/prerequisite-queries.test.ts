/**
 * The reads the prerequisite explorer is built on, against a real Postgres.
 *
 * Two properties. A course with no rules must come back absent, unless a
 * source covered it and said "none", and only then as an empty list: an empty
 * list is that claim, and zero rows alone never support it. And the capture
 * the provenance footer names must be the one the importer filed, which only
 * holds while both sides spell its key the same way.
 *
 * Needs DATABASE_URL. Not part of `pnpm test`, which stays DB-free.
 */
import type { CatalogDraft, PrerequisiteGroupDraft } from "@nahj/core";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { importCatalog } from "../src/catalog-import.js";
import { connect, type Connection } from "../src/client.js";
import { catalogPrerequisites, coursePrerequisites, prerequisiteCapture } from "../src/course-queries.js";
import { migrate } from "../src/migrate.js";
import {
  importPrerequisites,
  scheduleSnapshotKey,
  syllabusSnapshotKey,
} from "../src/prerequisite-import.js";
import { finishRun, putSnapshot, startRun } from "../src/raw-layer.js";

const databaseUrl = process.env["DATABASE_URL"];

const PROGRAMME = "test-graph";
// Its own trigger name, so cleanup removes this test's runs and nothing else.
// A leftover 'manual' run would make that source look freshly refreshed.
const TRIGGER = "prerequisite-queries-test";
const OPTIONS = { sourceUrl: null, capturedAt: new Date("2026-10-01T00:00:00Z"), collegeCode: "CCIS" };

const catalogDraft: CatalogDraft = {
  programCode: PROGRAMME,
  programNameAr: "برنامج اختبار",
  collegeNameAr: "علوم الحاسب والمعلومات",
  admissionYear: 1447,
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

describe.skipIf(!databaseUrl)("prerequisite reads", () => {
  let connection: Connection;
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  const clean = async () => {
    await sql`DELETE FROM scrape_run WHERE triggered_by = ${TRIGGER}`;
    await sql`DELETE FROM program WHERE code = ${PROGRAMME}`;
    await sql`DELETE FROM course WHERE code LIKE 'TSG%'`;
  };

  beforeAll(async () => {
    await migrate(databaseUrl!);
    connection = connect(databaseUrl!);
  });

  afterAll(async () => {
    await clean();
    await connection.close();
    await sql.end();
  });

  beforeEach(clean);

  it("returns a course's rules and leaves a course with none absent, not empty", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, needs("TSG1002", "TSG1001"), "manual");

    const rules = await catalogPrerequisites(connection.db, catalogId);
    expect(rules.get("TSG1002")?.map((group) => group.options.map((option) => option.code))).toEqual([
      ["TSG1001"],
    ]);
    expect(rules.has("TSG1001")).toBe(false);
    expect(rules.has("TSG1003")).toBe(false);
  });

  it("keeps each group separate, so ANDed rules are not merged into one OR", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, needs("TSG1003", "TSG1001", "TSG1002"), "manual");

    const groups = (await catalogPrerequisites(connection.db, catalogId)).get("TSG1003")!;
    expect(groups).toHaveLength(2);
    expect(groups.every((group) => group.options.length === 1)).toBe(true);
  });

  it("finds the capture the importer filed for this programme and cohort", async () => {
    const runId = await startRun(connection.db, "manual", TRIGGER);
    await putSnapshot(connection.db, {
      runId,
      source: "manual",
      key: scheduleSnapshotKey(PROGRAMME, 1447),
      url: null,
      payload: { rows: [["TSG1002", "TSG1001"]] },
    });
    await finishRun(connection.db, runId, "ok", {});

    const capture = await prerequisiteCapture(connection.db, PROGRAMME, 1447);
    expect(capture?.source).toBe("manual");
    expect(capture?.document).toBe("schedule");
    expect(capture?.fetchedAt).toBeInstanceOf(Date);
    expect(await prerequisiteCapture(connection.db, PROGRAMME, 1445)).toBeNull();
  });

  // Either import replaces a catalog's rules, so the footer names whichever
  // document wrote them last, and says which kind it was.
  it("names the newer of a syllabus capture and a schedule capture", async () => {
    const runId = await startRun(connection.db, "manual", TRIGGER);
    await putSnapshot(connection.db, {
      runId,
      source: "manual",
      key: scheduleSnapshotKey(PROGRAMME, 1445),
      url: null,
      payload: { rows: [["older schedule"]] },
    });
    await sql`UPDATE raw_snapshot SET fetched_at = now() - interval '1 day'
      WHERE key = ${scheduleSnapshotKey(PROGRAMME, 1445)}`;
    await putSnapshot(connection.db, {
      runId,
      source: "manual",
      key: syllabusSnapshotKey(PROGRAMME, 1445),
      url: null,
      payload: { rows: [["newer syllabus"]] },
    });
    await finishRun(connection.db, runId, "ok", {});

    expect((await prerequisiteCapture(connection.db, PROGRAMME, 1445))?.document).toBe("syllabus");
  });

  // Banner writes no group for a course it says has none. Without `replaces`
  // the sheet's older rule for it would survive the import, and without the
  // coverage it records, "none" would read as "nobody has said".
  it("replaces an older source's rule with a newer import's 'none', and reads it as none", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, needs("TSG1002", "TSG1001"), "manual");
    await importPrerequisites(connection.db, catalogId, needs("TSG1003", "TSG1002"), "banner_prerequisites", [
      "TSG1002",
      "TSG1003",
    ]);

    const rules = await catalogPrerequisites(connection.db, catalogId);
    expect(rules.get("TSG1002")).toEqual([]);
    expect(rules.get("TSG1003")?.[0]?.derivedFrom).toBe("banner_prerequisites");
    expect(rules.has("TSG1001")).toBe(false);
  });

  it("records when the source that said 'none' was captured", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    const captured = new Date("2026-10-11T00:00:00Z");
    await importPrerequisites(connection.db, catalogId, [], "banner_prerequisites", ["TSG1001"], captured);

    const [row] = await sql`
      SELECT derived_from::text AS source, observed_at FROM prerequisite_coverage pc
      JOIN course c ON c.id = pc.course_id WHERE pc.catalog_id = ${catalogId} AND c.code = 'TSG1001'`;
    expect(row!["source"]).toBe("banner_prerequisites");
    expect(new Date(row!["observed_at"] as string).toISOString()).toBe(captured.toISOString());
  });

  // The course page reads a course's rules across catalogs, and a "none" must
  // reach it as a catalog with no groups and the source that said so.
  it("gives a course Banner said has none as its catalog with no groups, naming Banner", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, [], "banner_prerequisites", ["TSG1001"]);

    const [catalogue] = await coursePrerequisites(connection.db, "TSG1001");
    expect(catalogue).toMatchObject({ catalogId, groups: [], coveredBy: "banner_prerequisites" });
    expect(await coursePrerequisites(connection.db, "TSG1003")).toEqual([]);
  });

  // Khalid's ruling of 2026-10-13: where Banner and another source both give
  // a course's rules, Banner's stand, whichever import runs last.
  it("leaves a course's Banner rules alone when another source is imported after", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, needs("TSG1002", "TSG1001"), "banner_prerequisites");
    const result = await importPrerequisites(
      connection.db,
      catalogId,
      [...needs("TSG1002", "TSG1003"), ...needs("TSG1003", "TSG1001")],
      "manual",
    );

    expect(result.keptFromBanner).toEqual(["TSG1002"]);
    const rules = await catalogPrerequisites(connection.db, catalogId);
    expect(rules.get("TSG1002")?.map((group) => [group.derivedFrom, group.options[0]?.code])).toEqual([
      ["banner_prerequisites", "TSG1001"],
    ]);
    expect(rules.get("TSG1003")?.[0]?.derivedFrom).toBe("manual");
  });

  // The same ruling for a course Banner said has none, which has no group to
  // recognise it by: before coverage was recorded, a later sheet overwrote it.
  it("leaves a course Banner said has none alone when another source is imported after", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    await importPrerequisites(connection.db, catalogId, [], "banner_prerequisites", ["TSG1002"]);
    const result = await importPrerequisites(connection.db, catalogId, needs("TSG1002", "TSG1001"), "manual");

    expect(result.keptFromBanner).toEqual(["TSG1002"]);
    expect((await catalogPrerequisites(connection.db, catalogId)).get("TSG1002")).toEqual([]);
  });

  // Banner's capture is filed per term and subject, not per catalog, so the
  // footer finds it through the rules the catalog holds rather than by key.
  it("names Banner's capture for a catalog whose rules came from it, even beside a newer sheet", async () => {
    const { catalogId } = await importCatalog(connection.db, catalogDraft, OPTIONS);
    const runId = await startRun(connection.db, "banner_prerequisites", TRIGGER);
    await putSnapshot(connection.db, {
      runId,
      source: "banner_prerequisites",
      key: "banner:prereqs:999910:TSG",
      url: null,
      payload: { rows: [["TSG1002", "TSG1001"]] },
      fetchedAt: new Date("2026-01-01T00:00:00Z"),
    });
    await putSnapshot(connection.db, {
      runId,
      source: "manual",
      key: scheduleSnapshotKey(PROGRAMME, 1447),
      url: null,
      payload: { rows: [["a newer sheet"]] },
    });
    await finishRun(connection.db, runId, "ok", {});
    await importPrerequisites(connection.db, catalogId, needs("TSG1002", "TSG1001"), "banner_prerequisites");

    const capture = await prerequisiteCapture(connection.db, PROGRAMME, 1447);
    expect(capture?.document).toBe("banner");
    expect(capture?.source).toBe("banner_prerequisites");
  });
});
