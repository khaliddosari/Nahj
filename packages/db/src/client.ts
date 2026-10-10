/**
 * Opening a connection.
 *
 * `max: 1` because everything that uses this is a CLI doing one thing in
 * order, or one serverless instance serving one request at a time. A pool
 * buys nothing here and makes a failed run harder to read.
 *
 * `prepare: false` because Neon's pooled endpoint is PgBouncer in transaction
 * mode, where a statement prepared on one server connection is not there on
 * the next. Costs nothing measurable on a direct connection.
 */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { loadEnv } from "./env.js";

export type Database = PostgresJsDatabase<Record<string, never>>;

export interface Connection {
  readonly db: Database;
  readonly close: () => Promise<void>;
}

export function databaseUrl(): string {
  loadEnv();
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
  return url;
}

export function connect(url: string = databaseUrl()): Connection {
  const client = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  return { db: drizzle(client), close: () => client.end() };
}
