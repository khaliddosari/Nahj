// The approved schema, run on libSQL itself in memory: no server, no network.
// The codes below are made up, so nothing here asserts a fact about the university.
import { readFileSync } from "node:fs";

import { createClient, type Client, type InArgs } from "@libsql/client";
import { beforeEach, describe, expect, it } from "vitest";

const SCHEMA = readFileSync(new URL("../migrations/001_schema.sql", import.meta.url), "utf8");
const HISTORY = /history is never edited/;

let db: Client;

const run = (sql: string, args: InArgs = []) => db.execute({ sql, args });
const one = async (sql: string, args: InArgs = []) => (await run(sql, args)).rows[0]!;
const count = async (table: string) => Number((await one(`SELECT count(*) AS n FROM ${table}`))["n"]);

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await db.executeMultiple(SCHEMA);
  await db.executeMultiple(`
    INSERT INTO college (code, name_ar) VALUES ('C1', 'كلية');
    INSERT INTO department (code, college_code, name_ar, short_code) VALUES ('D1', 'C1', 'قسم', 'CS');
    INSERT INTO course (id, code, subject, number, search_text) VALUES
      (1, 'CS1111', 'CS', '1111', 'cs1111 مقدمه في البرمجه'),
      (2, 'CS1474', 'CS', '1474', 'cs1474 هندسه البرمجيات'),
      (3, 'CS2000', 'CS', '2000', 'cs2000 مقرر');
  `);
});

async function plan(status: "draft" | "current" | "superseded"): Promise<number> {
  const row = await one(
    `INSERT INTO plan (department_code, status, source, captured_at, superseded_at)
     VALUES ('D1', ?, 'banner_catalog', 0, ?) RETURNING id`,
    [status, status === "superseded" ? 1 : null],
  );
  return Number(row["id"]);
}

/** A draft holding one row in every table under a plan. */
async function filledPlan(): Promise<{ plan: number; pool: number; group: number }> {
  const id = await plan("draft");
  await run("INSERT INTO plan_course (plan_id, course_id, kind, level) VALUES (?, 2, 'program_required', 4)", [id]);
  const pool = Number(
    (await one("INSERT INTO elective_pool (plan_id, code, name_ar) VALUES (?, 'E', 'اختياري') RETURNING id", [id]))["id"],
  );
  await run("INSERT INTO elective_pool_course (pool_id, course_id) VALUES (?, 1)", [pool]);
  const group = Number(
    (
      await one(
        "INSERT INTO prerequisite_group (plan_id, course_id, derived_from) VALUES (?, 2, 'banner_prerequisites') RETURNING id",
        [id],
      )
    )["id"],
  );
  await run("INSERT INTO prerequisite_option (group_id, requires_course_id) VALUES (?, 1)", [group]);
  await run(
    "INSERT INTO prerequisite_coverage (plan_id, course_id, derived_from, observed_at) VALUES (?, 2, 'banner_prerequisites', 0)",
    [id],
  );
  return { plan: id, pool, group };
}

const supersede = (id: number) => run("UPDATE plan SET status = 'superseded', superseded_at = 1 WHERE id = ?", [id]);

describe("the draft on libSQL", () => {
  it("loads with foreign keys on and every table strict", async () => {
    expect((await one("PRAGMA foreign_keys"))["foreign_keys"]).toBe(1);
    const loose = await run(
      "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND strict = 0 AND name NOT LIKE 'sqlite_%'",
    );
    expect(loose.rows).toEqual([]);
  });

  it("refuses a value of the wrong type instead of storing it", async () => {
    await expect(
      run("INSERT INTO plan (department_code, source, captured_at) VALUES ('D1', 'banner_catalog', 'yesterday')"),
    ).rejects.toThrow(/cannot store TEXT value in INTEGER column/);
  });

  it("refuses a source nobody declared", async () => {
    await expect(run("INSERT INTO scrape_run (source) VALUES ('telegram')")).rejects.toThrow(/FOREIGN KEY/);
  });

  it("stamps times as whole milliseconds", async () => {
    const before = Date.now();
    const stamped = (await one("INSERT INTO scrape_run (source) VALUES ('unirate') RETURNING started_at"))["started_at"];
    expect(Number.isInteger(stamped)).toBe(true);
    expect(Number(stamped)).toBeGreaterThanOrEqual(before - 1000);
    expect(Number(stamped)).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("holds JSON only where it parses, and a list only as an array", async () => {
    await expect(run("INSERT INTO scrape_run (source, stats) VALUES ('unirate', 'not json')")).rejects.toThrow(/CHECK/);
    await expect(run("INSERT INTO course_profile (course_id, topics) VALUES (1, '{}')")).rejects.toThrow(/CHECK/);
    await run(`INSERT INTO course_profile (course_id, topics) VALUES (1, '["testing"]')`);
  });
});

describe("plans and their history", () => {
  it("gives a department one current plan at most", async () => {
    await plan("current");
    await expect(plan("current")).rejects.toThrow(/UNIQUE/);
  });

  it("swaps a new plan in for the old one inside one transaction", async () => {
    const old = await plan("current");
    const next = await plan("draft");
    await db.batch(
      [
        { sql: "UPDATE plan SET status = 'superseded', superseded_at = 1 WHERE id = ?", args: [old] },
        { sql: "UPDATE plan SET status = 'current' WHERE id = ?", args: [next] },
      ],
      "write",
    );
    const rows = await run("SELECT id, status FROM plan ORDER BY id");
    expect(rows.rows.map((row) => [row["id"], row["status"]])).toEqual([
      [old, "superseded"],
      [next, "current"],
    ]);
  });

  it("never edits a superseded plan or anything under it", async () => {
    const { plan: id, pool, group } = await filledPlan();
    await supersede(id);
    const attempts: Array<[string, InArgs]> = [
      ["UPDATE plan SET notes = 'x' WHERE id = ?", [id]],
      ["INSERT INTO plan_course (plan_id, course_id, kind) VALUES (?, 1, 'program_required')", [id]],
      ["UPDATE plan_course SET level = 5 WHERE plan_id = ?", [id]],
      ["DELETE FROM plan_course WHERE plan_id = ?", [id]],
      ["INSERT INTO elective_pool (plan_id, code, name_ar) VALUES (?, 'F', 'حر')", [id]],
      ["UPDATE elective_pool SET choose_count = 3 WHERE id = ?", [pool]],
      ["DELETE FROM elective_pool WHERE id = ?", [pool]],
      ["INSERT INTO elective_pool_course (pool_id, course_id) VALUES (?, 2)", [pool]],
      ["UPDATE elective_pool_course SET course_id = 3 WHERE pool_id = ?", [pool]],
      ["DELETE FROM elective_pool_course WHERE pool_id = ?", [pool]],
      ["INSERT INTO prerequisite_group (plan_id, course_id, derived_from) VALUES (?, 1, 'manual')", [id]],
      ["UPDATE prerequisite_group SET needs_review = 1 WHERE id = ?", [group]],
      ["DELETE FROM prerequisite_group WHERE id = ?", [group]],
      ["INSERT INTO prerequisite_option (group_id, requires_course_id) VALUES (?, 3)", [group]],
      ["UPDATE prerequisite_option SET min_grade = 'D' WHERE group_id = ?", [group]],
      ["DELETE FROM prerequisite_option WHERE group_id = ?", [group]],
      ["INSERT INTO prerequisite_coverage (plan_id, course_id, derived_from, observed_at) VALUES (?, 1, 'manual', 0)", [id]],
      ["UPDATE prerequisite_coverage SET observed_at = 5 WHERE plan_id = ?", [id]],
      ["DELETE FROM prerequisite_coverage WHERE plan_id = ?", [id]],
    ];
    for (const [sql, args] of attempts) await expect(run(sql, args), sql).rejects.toThrow(HISTORY);
    for (const table of ["plan_course", "elective_pool_course", "prerequisite_option", "prerequisite_coverage"]) {
      expect(await count(table), table).toBe(1);
    }
  });

  it("records an older plan straight into history, leaving the current one alone", async () => {
    const current = await plan("current");
    const { plan: old } = await filledPlan();
    await supersede(old);
    expect((await one("SELECT status FROM plan WHERE id = ?", [current]))["status"]).toBe("current");
    expect((await one("SELECT status FROM plan WHERE id = ?", [old]))["status"]).toBe("superseded");
  });

  it("deletes only a draft, and a draft with everything under it", async () => {
    const draft = await filledPlan();
    await run("DELETE FROM plan WHERE id = ?", [draft.plan]);
    for (const table of ["plan_course", "elective_pool", "elective_pool_course", "prerequisite_group", "prerequisite_option", "prerequisite_coverage"]) {
      expect(await count(table), table).toBe(0);
    }
    const current = await plan("current");
    await expect(run("DELETE FROM plan WHERE id = ?", [current])).rejects.toThrow(/only a draft plan is ever deleted/);
    const old = await plan("superseded");
    await expect(run("DELETE FROM plan WHERE id = ?", [old])).rejects.toThrow(/only a draft plan is ever deleted/);
  });

  it("never puts a current plan back to draft", async () => {
    const id = await plan("current");
    await expect(run("UPDATE plan SET status = 'draft' WHERE id = ?", [id])).rejects.toThrow(/only ever superseded/);
  });

  it("dates a plan's supersession exactly when it is superseded", async () => {
    await expect(
      run("INSERT INTO plan (department_code, status, source, captured_at) VALUES ('D1', 'superseded', 'banner_catalog', 0)"),
    ).rejects.toThrow(/CHECK/);
    await expect(
      run(
        "INSERT INTO plan (department_code, status, source, captured_at, superseded_at) VALUES ('D1', 'current', 'banner_catalog', 0, 1)",
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it("refuses to delete a course a plan names", async () => {
    await filledPlan();
    await expect(run("DELETE FROM course WHERE id = 2")).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("prerequisites", () => {
  it("makes every rule say where it came from", async () => {
    const id = await plan("current");
    await expect(run("INSERT INTO prerequisite_group (plan_id, course_id) VALUES (?, 2)", [id])).rejects.toThrow(
      /NOT NULL/,
    );
  });

  it("keeps an unread rule, a stated none and nothing said apart (P1)", async () => {
    const id = await plan("current");
    await run(
      "INSERT INTO prerequisite_coverage (plan_id, course_id, derived_from, observed_at) VALUES (?, 1, 'banner_prerequisites', 0)",
      [id],
    );
    await run(
      "INSERT INTO prerequisite_group (plan_id, course_id, derived_from, needs_review) VALUES (?, 2, 'banner_prerequisites', 1)",
      [id],
    );
    const states = await run(
      `SELECT c.code,
         CASE
           WHEN EXISTS (SELECT 1 FROM prerequisite_group g WHERE g.plan_id = :plan AND g.course_id = c.id) THEN 'rules'
           WHEN EXISTS (SELECT 1 FROM prerequisite_coverage v WHERE v.plan_id = :plan AND v.course_id = c.id) THEN 'none'
           ELSE 'not recorded'
         END AS state
       FROM course c ORDER BY c.code`,
      { plan: id },
    );
    expect(states.rows.map((row) => [row["code"], row["state"]])).toEqual([
      ["CS1111", "none"],
      ["CS1474", "rules"],
      ["CS2000", "not recorded"],
    ]);
  });
});

describe("instructors and ratings", () => {
  beforeEach(async () => {
    await run("INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('محمد عبدالله العتيبي', 'محمد عبدالله العتيبي')");
  });

  it("shows each profile's newest reading, and has no column for a merged one (P3)", async () => {
    await db.executeMultiple(`
      INSERT INTO instructor_rating (instructor_id, source, external_id, score_percent, review_count, observed_at) VALUES
        (1, 'unirate', 'a', 90, 10, 1),
        (1, 'unirate', 'a', 95, 12, 2),
        (1, 'unirate', 'b', 70, 3, 1);
    `);
    const current = await run("SELECT external_id, score_percent FROM instructor_rating_current ORDER BY external_id");
    expect(current.rows.map((row) => [row["external_id"], row["score_percent"]])).toEqual([
      ["a", 95],
      ["b", 70],
    ]);
    const columns = (await run("SELECT name FROM pragma_table_info('instructor_rating')")).rows.map((row) => row["name"]);
    expect(columns).toEqual([
      "id",
      "instructor_id",
      "source",
      "external_id",
      "score_percent",
      "raw_score",
      "raw_scale",
      "review_count",
      "url",
      "observed_at",
    ]);
  });

  it("stores an unrated page with no score, and a percent only from 0 to 100", async () => {
    await run(
      "INSERT INTO instructor_rating (instructor_id, source, score_percent, raw_score, review_count) VALUES (1, 'unirate', NULL, '0%', 0)",
    );
    await run("INSERT INTO instructor_rating (instructor_id, source, score_percent) VALUES (1, 'unirate', 100)");
    await expect(
      run("INSERT INTO instructor_rating (instructor_id, source, score_percent) VALUES (1, 'unirate', 100.5)"),
    ).rejects.toThrow(/CHECK/);
  });

  it("never gives an instructor a college nobody stated", async () => {
    expect((await one("SELECT college_code FROM instructor WHERE id = 1"))["college_code"]).toBeNull();
  });

  it("never reuses a removed instructor's id", async () => {
    await run("INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('خالد الشمري', 'خالد الشمري')");
    await run("DELETE FROM instructor WHERE id = 2");
    const next = await one("INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('سعد', 'سعد') RETURNING id");
    expect(next["id"]).toBe(3);
  });
});

describe("search", () => {
  const find = async (index: string, term: string) =>
    (await run(`SELECT rowid FROM ${index} WHERE ${index} MATCH ? ORDER BY rowid`, [`"${term}"`])).rows.map((row) =>
      Number(row["rowid"]),
    );

  it("finds a course by any three characters of its folded text, through every write", async () => {
    expect(await find("course_search", "البرمج")).toEqual([1, 2]);
    expect(await find("course_search", "CS1474")).toEqual([2]);
    await run("UPDATE course SET search_text = 'cs1474 تصميم البرمجيات' WHERE id = 2");
    expect(await find("course_search", "هندسه")).toEqual([]);
    expect(await find("course_search", "تصميم")).toEqual([2]);
    await run("DELETE FROM course WHERE id = 1");
    expect(await find("course_search", "البرمج")).toEqual([2]);
  });

  it("finds an instructor by part of a folded name, through every write", async () => {
    await run("INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('محمد عبدالله العتيبي', 'محمد عبدالله العتيبي')");
    await run("INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('خالد الشمري', 'خالد الشمري')");
    expect(await find("instructor_search", "عبدالله")).toEqual([1]);
    await run("UPDATE instructor SET normalized_key = 'خالد سعد الشمري' WHERE id = 2");
    expect(await find("instructor_search", "سعد")).toEqual([2]);
    await run("DELETE FROM instructor WHERE id = 1");
    expect(await find("instructor_search", "عبدالله")).toEqual([]);
  });
});

describe("source freshness", () => {
  it("reports when each source last succeeded, and how its latest run went", async () => {
    await db.executeMultiple(`
      INSERT INTO scrape_run (source, status, started_at, finished_at) VALUES
        ('unirate', 'ok', 100, 110),
        ('unirate', 'failed', 200, 210),
        ('banner_sections', 'running', 300, NULL);
    `);
    const rows = await run("SELECT source, last_success, last_attempt, last_status FROM source_freshness ORDER BY source");
    expect(rows.rows.map((row) => [row["source"], row["last_success"], row["last_attempt"], row["last_status"]])).toEqual([
      ["banner_sections", null, 300, "running"],
      ["unirate", 110, 200, "failed"],
    ]);
  });
});
