/**
 * Opening a connection.
 *
 * `max: 1` because everything that uses this is a CLI doing one thing in
 * order. A pool buys nothing here and makes a failed run harder to read.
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
  const client = postgres(url, { max: 1, onnotice: () => {} });
  return { db: drizzle(client), close: () => client.end() };
}
