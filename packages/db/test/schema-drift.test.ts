/**
 * Applies the migrations to a real Postgres and checks that every table in
 * schema.ts has exactly the columns and CHECK constraints the SQL actually
 * created. The SQL is authoritative; this exists to catch the day someone
 * adds a column or a constraint in one place and not the other.
 *
 * Columns alone were not enough: seven CHECK constraints lived in the SQL
 * with no counterpart in schema.ts, and a name-only comparison called that
 * agreement.
 *
 * Needs DATABASE_URL. Not part of `pnpm test` (that stays DB-free, per
 * CLAUDE.md). CI runs this as its own step against a Postgres service
 * container. Locally: DATABASE_URL=... pnpm vitest run packages/db/test/schema-drift.test.ts
 */
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { getTableConfig, PgTable, type TableConfig } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate.js";
import * as schema from "../src/schema.js";

const databaseUrl = process.env["DATABASE_URL"];

const tables = Object.values(schema).filter((v) => is(v, PgTable)) as PgTable<TableConfig>[];

describe.skipIf(!databaseUrl)("schema drift", () => {
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    return async () => {
      await sql.end({ timeout: 5 });
    };
  });

  it.each(tables.map((t) => [getTableName(t), t] as const))(
    "%s matches its migration",
    async (tableName, table) => {
      const expected = new Set(Object.values(getTableColumns(table)).map((c) => c.name));

      const rows = await sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${tableName}
      `;
      expect(rows.length, `${tableName} does not exist in the database`).toBeGreaterThan(0);

      const actual = new Set(rows.map((r) => r.column_name));
      expect(actual).toEqual(expected);
    },
  );

  it.each(tables.map((t) => [getTableName(t), t] as const))(
    "%s matches its migration CHECK constraints",
    async (tableName, table) => {
      const expected = new Set(getTableConfig(table).checks.map((c) => c.name));

      // pg_constraint rather than information_schema.check_constraints,
      // which also reports a synthetic row per NOT NULL column.
      const rows = await sql<{ conname: string }[]>`
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = rel.relnamespace
        WHERE ns.nspname = 'public' AND rel.relname = ${tableName} AND con.contype = 'c'
      `;

      expect(new Set(rows.map((r) => r.conname))).toEqual(expected);
    },
  );
});
