/**
 * What every query here shares. libSQL returns a row as an object whose column
 * properties are its only enumerable ones, so a spread is a plain object of
 * exactly the columns, safe to cache as JSON.
 */
import type { Client, InArgs, InStatement, Transaction } from "@libsql/client";

export type Executor = Client | Transaction;

/** Now, in the schema's unit, on the database's clock rather than this machine's. */
export const NOW_MS = "CAST(round(unixepoch('subsec') * 1000) AS INTEGER)";

export function stmt(sql: string, args: InArgs = []): InStatement {
  return { sql, args };
}

export async function all<T>(db: Executor, sql: string, args: InArgs = []): Promise<T[]> {
  const result = await db.execute({ sql, args });
  return result.rows.map((row) => ({ ...row }) as unknown as T);
}

export async function first<T>(db: Executor, sql: string, args: InArgs = []): Promise<T | undefined> {
  return (await all<T>(db, sql, args))[0];
}

/** `?, ?, ?` for an `IN` list or a VALUES row. */
export function marks(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * SQLite allows 32,766 parameters a statement, and Turso bounds a request's
 * size, so long lists go in slices.
 */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function asDate(ms: number | null): Date | null {
  return ms === null ? null : new Date(ms);
}

/** Codes look up a column in slices, so a whole university's list fits. */
export async function lookup<T>(
  db: Executor,
  sql: (marks: string) => string,
  keys: readonly string[],
  size = 500,
): Promise<T[]> {
  const out: T[] = [];
  for (const slice of chunks(keys, size)) out.push(...(await all<T>(db, sql(marks(slice.length)), slice)));
  return out;
}
