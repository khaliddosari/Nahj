/**
 * One client for the whole server process.
 *
 * Next re-evaluates modules on every request in dev, so a client opened per
 * module evaluation would be opened per request. The handle is cached on
 * globalThis, which survives hot reloads.
 */
import { connect, type Database } from "@nahj/db";

const globalForDb = globalThis as unknown as { nahjDb?: Database };

export function db(): Database {
  globalForDb.nahjDb ??= connect().db;
  return globalForDb.nahjDb;
}
