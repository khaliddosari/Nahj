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

import { sql } from "drizzle-orm";

import type { Database } from "./client.js";
import { rawSnapshot, scrapeRun } from "./schema.js";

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
  const [row] = await db
    .insert(scrapeRun)
    .values({ source, triggeredBy, status: "running" })
    .returning({ id: scrapeRun.id });
  return row!.id;
}

export async function finishRun(
  db: Database,
  runId: number,
  status: "ok" | "failed" | "partial",
  stats: Record<string, unknown>,
  error?: string,
): Promise<void> {
  await db
    .update(scrapeRun)
    .set({ status, stats, error: error ?? null, finishedAt: sql`now()` })
    .where(sql`${scrapeRun.id} = ${runId}`);
}

export interface SnapshotResult {
  /** False when the content hash already existed, so nothing was written. */
  readonly inserted: boolean;
}

/**
 * Append a snapshot unless this exact content is already stored. Returns
 * whether it was new, which is the honest answer to "did anything change".
 */
export async function putSnapshot(
  db: Database,
  input: {
    runId: number;
    source: SourceKindValue;
    key: string;
    url: string | null;
    payload: unknown;
    /**
     * When the content was captured, for a file taken earlier than it is
     * imported. Left out, it is now, which is right for a scraper.
     */
    fetchedAt?: Date;
  },
): Promise<SnapshotResult> {
  const rows = await db
    .insert(rawSnapshot)
    .values({
      runId: input.runId,
      source: input.source,
      key: input.key,
      url: input.url,
      contentHash: contentHash(input.payload),
      payload: input.payload as never,
      ...(input.fetchedAt ? { fetchedAt: input.fetchedAt } : {}),
    })
    .onConflictDoNothing({
      target: [rawSnapshot.source, rawSnapshot.key, rawSnapshot.contentHash],
    })
    .returning({ id: rawSnapshot.id });
  return { inserted: rows.length > 0 };
}
