// The migrator on libSQL in memory, against a folder of its own.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createClient } from "@libsql/client";
import { describe, expect, it } from "vitest";

import { loadMigrations, migrate } from "../src/migrate.js";

const quiet = { log: () => {} };

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "nahj-migrations-"));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

describe("migrate", () => {
  it("applies the schema once, and a second run finds nothing to do", async () => {
    const db = createClient({ url: ":memory:" });
    const first = await migrate(db, quiet);
    expect(first.applied).toEqual(loadMigrations().map((m) => m.filename));
    expect(await migrate(db, quiet)).toEqual({ applied: [], alreadyApplied: first.applied.length });
  });

  it("refuses to run once an applied file has changed, before applying anything", async () => {
    const db = createClient({ url: ":memory:" });
    const dir = folder({ "001_one.sql": "CREATE TABLE one (x INTEGER) STRICT;" });
    await migrate(db, { ...quiet, dir });
    writeFileSync(join(dir, "001_one.sql"), "CREATE TABLE one (x INTEGER, y INTEGER) STRICT;");
    writeFileSync(join(dir, "002_two.sql"), "CREATE TABLE two (x INTEGER) STRICT;");
    await expect(migrate(db, { ...quiet, dir })).rejects.toThrow(/changed after they were applied/);
    expect((await db.execute("SELECT name FROM sqlite_schema WHERE name = 'two'")).rows).toHaveLength(0);
  });

  it("leaves nothing of a file that fails part way", async () => {
    const db = createClient({ url: ":memory:" });
    const dir = folder({ "001_bad.sql": "CREATE TABLE half (x INTEGER) STRICT; INSERT INTO nowhere VALUES (1);" });
    await expect(migrate(db, { ...quiet, dir })).rejects.toThrow();
    expect((await db.execute("SELECT name FROM sqlite_schema WHERE name = 'half'")).rows).toHaveLength(0);
    expect((await db.execute("SELECT count(*) AS n FROM schema_migration")).rows[0]!["n"]).toBe(0);
  });

  it("touches nothing on a dry run", async () => {
    const db = createClient({ url: ":memory:" });
    const lines: string[] = [];
    await migrate(db, { dryRun: true, log: (line) => lines.push(line) });
    expect(lines[0]).toMatch(/Would apply/);
    expect((await db.execute("SELECT count(*) AS n FROM schema_migration")).rows[0]!["n"]).toBe(0);
  });

  it("refuses a file whose name breaks the numbering", () => {
    expect(() => loadMigrations(folder({ "1_short.sql": "" }))).toThrow(/NNN_lower_snake/);
  });
});
