/**
 * Run bookkeeping and the append-only snapshot table.
 *
 * Store raw first, parse second. A snapshot holds what the source gave us,
 * before anything interpreted it, so a parser bug is fixed by re-running
 * normalisation rather than by going back to the university. For a plan that
 * means the positioned text of the PDF, which is what the geometry parser
 * consumes: keeping only the parsed blocks would mean a fix to the block
 * reader could never be applied to a capture already taken.
 *
 * `raw_snapshot` is deduped on (source, key, content_hash), so re-importing
 * an unchanged file inserts nothing and `fetched_at` keeps pointing at when
 * the content last actually changed. That is what P6 relies on: `fetched_at`
 * answers "when was this content published", and `scrape_run` answers "is
 * the pipeline still alive". They are different questions.
 */
import { createHash } from "node:crypto";

import type { InStatement } from "@libsql/client";

import type { Database } from "./client.js";
import { NOW_MS } from "./sql.js";

export type SourceKindValue =
  | "sharepoint_plan"
  | "sharepoint_announcement"
  | "unirate"
  | "qeeem"
  | "box"
  | "banner_terms"
  | "banner_sections"
  | "banner_catalog"
  | "manual"
  | "banner_prerequisites";

export function contentHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

export async function startRun(
  db: Database,
  source: SourceKindValue,
  triggeredBy: string,
): Promise<number> {
  const result = await db.execute({
    sql: "INSERT INTO scrape_run (source, triggered_by) VALUES (?, ?) RETURNING id",
    args: [source, triggeredBy],
  });
  return Number(result.rows[0]!["id"]);
}

export async function finishRun(
  db: Database,
  runId: number,
  status: "ok" | "failed" | "partial",
  stats: Record<string, unknown>,
  error?: string,
): Promise<void> {
  await db.execute({
    sql: `UPDATE scrape_run SET status = ?, stats = ?, error = ?, finished_at = ${NOW_MS} WHERE id = ?`,
    args: [status, JSON.stringify(stats), error ?? null, runId],
  });
}

export interface SnapshotInput {
  readonly runId: number;
  readonly source: SourceKindValue;
  readonly key: string;
  readonly url: string | null;
  readonly payload: unknown;
  /**
   * When the content was captured, for a file taken earlier than it is
   * imported. Left out, it is now, which is right for a scraper.
   */
  readonly fetchedAt?: Date;
}

export interface SnapshotResult {
  /** False when the content hash already existed, so nothing was written. */
  readonly inserted: boolean;
}

function snapshotStatement(input: SnapshotInput): { statement: InStatement; bytes: number } {
  const payload = JSON.stringify(input.payload);
  const statement = {
    sql: `INSERT INTO raw_snapshot (run_id, source, key, url, content_hash, payload, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, coalesce(?, ${NOW_MS}))
          ON CONFLICT (source, key, content_hash) DO NOTHING`,
    args: [
      input.runId,
      input.source,
      input.key,
      input.url,
      contentHash(input.payload),
      payload,
      input.fetchedAt ?? null,
    ],
  };
  return { statement, bytes: Buffer.byteLength(payload, "utf8") };
}

/**
 * Append a snapshot unless this exact content is already stored. Returns
 * whether it was new, which is the honest answer to "did anything change".
 */
export async function putSnapshot(db: Database, input: SnapshotInput): Promise<SnapshotResult> {
  const result = await db.execute(snapshotStatement(input).statement);
  return { inserted: result.rowsAffected > 0 };
}

const SNAPSHOTS_PER_BATCH = 50;
const BYTES_PER_BATCH = 4_000_000;

/**
 * Many snapshots at once, a few round trips rather than one each: a term's
 * Banner capture is a snapshot per subject, some 150 of them. A batch is one
 * request to Turso, so it is bounded by size too, or a term's section listing
 * would go up as tens of megabytes at a time. A snapshot over the bound goes
 * alone.
 */
export async function putSnapshots(
  db: Database,
  inputs: readonly SnapshotInput[],
): Promise<SnapshotResult[]> {
  const results: SnapshotResult[] = [];
  let batch: InStatement[] = [];
  let size = 0;
  const send = async () => {
    if (batch.length === 0) return;
    const done = await db.batch(batch, "write");
    results.push(...done.map((r) => ({ inserted: r.rowsAffected > 0 })));
    batch = [];
    size = 0;
  };
  for (const input of inputs) {
    const { statement, bytes } = snapshotStatement(input);
    if (batch.length === SNAPSHOTS_PER_BATCH || size + bytes > BYTES_PER_BATCH) await send();
    batch.push(statement);
    size += bytes;
  }
  await send();
  return results;
}
