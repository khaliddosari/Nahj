/**
 * Numbered SQL migrations, applied in order, checksummed.
 *
 * The rule this file enforces: **an applied migration is immutable.** Editing
 * one is an error, not a convenience. If you change a file that has already
 * run, its checksum stops matching what is recorded, and this refuses to
 * proceed rather than leaving a local copy and Turso quietly divergent.
 *
 * That failure mode is the single most confusing one in a schema-first project,
 * because it surfaces days later, on a different machine, as a query against a
 * column that does not exist. A PreToolUse editor hook blocks edits to an
 * applied migration; this check blocks everyone else, including you.
 *
 * Changing the schema means a NEW numbered file. Always.
 *
 *   pnpm db:migrate            apply everything pending
 *   pnpm db:migrate --dry-run  show what would be applied, touch nothing
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { connect, type Database } from "./client.js";
import { all } from "./sql.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "turso", "migrations");
const FILE_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;

export interface Migration {
  version: string;
  filename: string;
  sql: string;
  checksum: string;
}

export interface MigrateOptions {
  readonly dryRun?: boolean;
  readonly dir?: string;
  readonly log?: (line: string) => void;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

  const seen = new Set<string>();
  return files.map((filename) => {
    const match = FILE_RE.exec(filename);
    if (!match) {
      throw new Error(
        `Migration filename must be NNN_lower_snake.sql, got "${filename}". ` +
          `Ordering is lexical, so the zero padding is load-bearing.`,
      );
    }
    const version = match[1]!;
    if (seen.has(version)) {
      throw new Error(`Duplicate migration version ${version}. Versions must be unique.`);
    }
    seen.add(version);

    const sql = readFileSync(join(dir, filename), "utf8");
    return { version, filename, sql, checksum: sha256(sql) };
  });
}

const BOOTSTRAP = `
  CREATE TABLE IF NOT EXISTS schema_migration (
    version    TEXT    PRIMARY KEY,
    filename   TEXT    NOT NULL,
    checksum   TEXT    NOT NULL,
    applied_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
  ) STRICT, WITHOUT ROWID
`;

export async function migrate(db: Database, opts: MigrateOptions = {}) {
  const log = opts.log ?? ((line: string) => console.log(line));
  await db.execute(BOOTSTRAP);

  const applied = await all<{ version: string; checksum: string }>(
    db,
    "SELECT version, checksum FROM schema_migration",
  );
  const appliedByVersion = new Map(applied.map((r) => [r.version, r]));

  const migrations = loadMigrations(opts.dir);

  // Verify the whole history BEFORE applying anything. A tampered 002 must
  // stop the run even if the only pending file is 007.
  const tampered = migrations
    .filter((m) => appliedByVersion.has(m.version))
    .filter((m) => appliedByVersion.get(m.version)!.checksum !== m.checksum);

  if (tampered.length > 0) {
    const lines = tampered.map((m) => `  ${m.filename}`).join("\n");
    throw new Error(
      `Refusing to migrate. These files changed after they were applied:\n${lines}\n\n` +
        `An applied migration is immutable. Revert the edit and add a new\n` +
        `numbered migration with the change instead. If the schema genuinely\n` +
        `drifted, fix it forward; do not rewrite history.`,
    );
  }

  const pending = migrations.filter((m) => !appliedByVersion.has(m.version));

  if (pending.length === 0) {
    log(`Up to date. ${migrations.length} migration(s) applied.`);
    return { applied: [] as string[], alreadyApplied: migrations.length };
  }

  if (opts.dryRun) {
    log(`Would apply ${pending.length} migration(s):`);
    for (const m of pending) log(`  ${m.filename}`);
    return { applied: [] as string[], alreadyApplied: applied.length };
  }

  const done: string[] = [];
  for (const m of pending) {
    // DDL is transactional in SQLite, so a failure mid-file leaves nothing
    // half-applied and the bookkeeping row is written in the same transaction
    // as the schema change it describes.
    const tx = await db.transaction("write");
    try {
      await tx.executeMultiple(m.sql);
      await tx.execute({
        sql: "INSERT INTO schema_migration (version, filename, checksum) VALUES (?, ?, ?)",
        args: [m.version, m.filename, m.checksum],
      });
      await tx.commit();
    } finally {
      tx.close();
    }
    log(`applied  ${m.filename}`);
    done.push(m.filename);
  }

  log(`\n${done.length} migration(s) applied.`);
  return { applied: done, alreadyApplied: applied.length };
}

// Run directly: tsx packages/db/src/migrate.ts
//
// pathToFileURL rather than a string concatenation: import.meta.url is a
// percent-encoded URL with a drive letter on Windows, so comparing it to
// "file://" + argv[1] never matched there and this whole block was dead. The
// same mismatch hits any path containing a space, on any platform.
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const run = async () => {
    const { db, close } = connect();
    try {
      await migrate(db, { dryRun: process.argv.includes("--dry-run") });
    } finally {
      await close();
    }
  };
  run().catch((err: unknown) => {
    console.error(`\n${err instanceof Error ? err.message || err.name : String(err)}`);
    process.exit(1);
  });
}
