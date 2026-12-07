/**
 * Opening a connection. A `libsql://` address is Turso, reached over HTTP, so
 * every `execute` and every `batch` is one round trip to Frankfurt: write
 * paths batch for that reason. A `file:` address is a copy on this machine,
 * which is what a build without Turso uses, and `:memory:` is what the tests
 * use.
 */
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

import { createClient, type Client } from "@libsql/client";

import { loadEnv, REPO_ROOT } from "./env.js";

export type Database = Client;

export interface Connection {
  readonly db: Database;
  readonly close: () => Promise<void>;
}

export interface DatabaseConfig {
  readonly url: string;
  readonly authToken?: string;
}

export function databaseConfig(): DatabaseConfig {
  loadEnv();
  const url = process.env["TURSO_DATABASE_URL"];
  if (!url) throw new Error("TURSO_DATABASE_URL is not set. Copy .env.example to .env first.");
  const authToken = process.env["TURSO_AUTH_TOKEN"];
  return authToken ? { url: fromRepoRoot(url), authToken } : { url: fromRepoRoot(url) };
}

/**
 * A relative file: address names a file at the repo root. `pnpm dev` runs in
 * apps/web and `pnpm db:migrate` at the root, so read from where each runs,
 * one address would be two databases, and the site would open the empty one.
 */
export function fromRepoRoot(url: string): string {
  const match = /^file:([^?#]*)(.*)$/s.exec(url);
  if (!match) return url;
  const [, path = "", rest = ""] = match;
  if (path === "" || path.startsWith(":") || path.startsWith("/") || isAbsolute(path)) return url;
  return pathToFileURL(join(REPO_ROOT, path)).href + rest;
}

export function connect(config: DatabaseConfig = databaseConfig()): Connection {
  const db = createClient(config);
  return { db, close: async () => db.close() };
}
