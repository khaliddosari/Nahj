/**
 * Numbered SQL migrations, applied in order, checksummed.
 *
 * The rule this file enforces: **an applied migration is immutable.** Editing
 * one is an error, not a convenience. If you change a file that has already
 * run, its checksum stops matching what is recorded, and this refuses to
 * proceed rather than leaving your local database and Neon quietly divergent.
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
import postgres from "postgres";
import { loadEnv } from "./env.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const FILE_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;

export interface Migration {
  version: string;
  filename: string;
  sql: string;
  checksum: string;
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
    version    text        PRIMARY KEY,
    filename   text        NOT NULL,
    checksum   text        NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
`;

export async function migrate(databaseUrl: string, opts: { dryRun?: boolean } = {}) {
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });

  try {
    await sql.unsafe(BOOTSTRAP);

    const applied = await sql<{ version: string; filename: string; checksum: string }[]>`
      SELECT version, filename, checksum FROM schema_migration
    `;
    const appliedByVersion = new Map(applied.map((r) => [r.version, r]));

    const migrations = loadMigrations();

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
      console.log(`Up to date. ${migrations.length} migration(s) applied.`);
      return { applied: [] as string[], alreadyApplied: migrations.length };
    }

    if (opts.dryRun) {
      console.log(`Would apply ${pending.length} migration(s):`);
      for (const m of pending) console.log(`  ${m.filename}`);
      return { applied: [] as string[], alreadyApplied: applied.length };
    }

    const done: string[] = [];
    for (const m of pending) {
      // DDL is transactional in Postgres, so a failure mid-file leaves nothing
      // half-applied and the bookkeeping row is written in the same transaction
      // as the schema change it describes.
      await sql.begin(async (tx) => {
        await tx.unsafe(m.sql);
        await tx`
          INSERT INTO schema_migration (version, filename, checksum)
          VALUES (${m.version}, ${m.filename}, ${m.checksum})
        `;
      });
      console.log(`applied  ${m.filename}`);
      done.push(m.filename);
    }

    console.log(`\n${done.length} migration(s) applied.`);
    return { applied: done, alreadyApplied: applied.length };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// Run directly: tsx packages/db/src/migrate.ts
//
// pathToFileURL rather than a string concatenation: import.meta.url is a
// percent-encoded URL with a drive letter on Windows, so comparing it to
// "file://" + argv[1] never matched there and this whole block was dead. The
// same mismatch hits any path containing a space, on any platform.
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  loadEnv();
  const url = process.env["DATABASE_URL"];
  if (!url) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env first.");
    process.exit(1);
  }
  migrate(url, { dryRun: process.argv.includes("--dry-run") }).catch((err: unknown) => {
    console.error(`\n${describeError(err)}`);
    process.exit(1);
  });
}

/**
 * postgres.js throws an AggregateError with an empty message when a
 * connection is refused, which printed as a blank line and told the reader
 * nothing at all. Fall back to the code.
 */
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  return err.message || (err as { code?: string }).code || err.name;
}
