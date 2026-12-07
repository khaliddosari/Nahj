// A fresh database per test, migrated the way Turso is: libSQL in memory, no
// server and no network, so these run in `pnpm test` with everything else.
import { createClient, type Client, type InArgs } from "@libsql/client";

import { migrate } from "../src/migrate.js";

export async function memoryDatabase(): Promise<Client> {
  const db = createClient({ url: ":memory:" });
  await migrate(db, { log: () => {} });
  return db;
}

export async function rows(db: Client, sql: string, args: InArgs = []): Promise<Record<string, unknown>[]> {
  return (await db.execute({ sql, args })).rows.map((row) => ({ ...row }));
}

export async function one(db: Client, sql: string, args: InArgs = []): Promise<Record<string, unknown>> {
  const [row] = await rows(db, sql, args);
  if (!row) throw new Error(`no row for: ${sql}`);
  return row;
}

export async function count(db: Client, sql: string, args: InArgs = []): Promise<number> {
  return Number((await one(db, `SELECT count(*) AS n FROM (${sql})`, args))["n"]);
}

/** Made-up codes: nothing in these tests asserts a fact about the university. */
export const DEPARTMENT = { code: "D-TEST", collegeCode: "C-TEST", shortCode: "CS" } as const;
