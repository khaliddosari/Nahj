/**
 * Pipeline health: source freshness, database size, snapshot churn, and
 * month-to-date LLM spend against the budget cap.
 *
 * Deliberately plain SQL through the `postgres` driver rather than the
 * Drizzle query builder: these are one-shot reporting queries against views
 * and aggregates, not application reads, so there is nothing the typed
 * schema buys here.
 *
 *   pnpm db:status
 */
import postgres from "postgres";
import { loadEnv } from "./env.js";

interface SourceFreshness {
  source: string;
  last_success: Date | null;
  last_attempt: Date | null;
  last_status: string | null;
  staleness: string | null;
}

interface TableSize {
  table_name: string;
  size: string;
  row_estimate: number;
}

interface SnapshotChurn {
  source: string;
  keys: number;
  avg_versions: number;
  max_versions: number;
}

async function main(): Promise<void> {
  loadEnv();
  const url = process.env["DATABASE_URL"];
  if (!url) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env first.");
    process.exit(1);
  }

  const sql = postgres(url, { max: 1, onnotice: () => {} });

  try {
    console.log("Source freshness\n-----------------");
    const freshness = await sql<SourceFreshness[]>`SELECT * FROM source_freshness ORDER BY source`;
    if (freshness.length === 0) {
      console.log("  no scrape runs recorded yet");
    }
    for (const row of freshness) {
      const staleness = row.staleness ?? "never succeeded";
      console.log(`  ${row.source.padEnd(24)} ${row.last_status ?? "-"}  stale for ${staleness}`);
    }

    console.log("\nDatabase size\n-------------");
    const dbSize = await sql<{ size: string }[]>`SELECT pg_size_pretty(pg_database_size(current_database())) AS size`;
    console.log(`  total: ${dbSize[0]?.size ?? "unknown"}`);

    const tables = await sql<TableSize[]>`
      SELECT
        relname AS table_name,
        pg_size_pretty(pg_total_relation_size(relid)) AS size,
        n_live_tup AS row_estimate
      FROM pg_stat_user_tables
      ORDER BY pg_total_relation_size(relid) DESC
      LIMIT 5
    `;
    for (const t of tables) {
      console.log(`  ${t.table_name.padEnd(24)} ${t.size.padStart(10)}  (~${t.row_estimate} rows)`);
    }

    // raw_snapshot is append-only and will always be the largest table. If
    // versions-per-key climbs fast, some source is changing its content
    // hash every run and storing a fresh copy each time, which is what
    // matters on a 0.5 GB free-tier budget.
    console.log("\nSnapshot churn (versions per key)\n----------------------------------");
    const churn = await sql<SnapshotChurn[]>`
      SELECT
        source,
        count(DISTINCT key) AS keys,
        round(avg(versions), 1) AS avg_versions,
        max(versions) AS max_versions
      FROM (
        SELECT source, key, count(*) AS versions
        FROM raw_snapshot
        GROUP BY source, key
      ) per_key
      GROUP BY source
      ORDER BY max_versions DESC
    `;
    for (const c of churn) {
      console.log(`  ${c.source.padEnd(24)} ${c.keys} keys, avg ${c.avg_versions}, max ${c.max_versions}`);
    }

    console.log("\nLLM spend (month to date)\n--------------------------");
    const spend = await sql<
      { surface: string; model: string; calls: number; cache_hits: number; cost_usd: string }[]
    >`
      SELECT surface, model, sum(calls) AS calls, sum(cache_hits) AS cache_hits,
             sum(cost_usd) AS cost_usd
      FROM llm_spend_by_day
      WHERE day >= date_trunc('month', now())
      GROUP BY surface, model
      ORDER BY sum(cost_usd) DESC
    `;
    const budget = Number(process.env["LLM_MONTHLY_BUDGET_USD"] ?? 5.0);
    let total = 0;
    for (const s of spend) {
      total += Number(s.cost_usd);
      const label = `${s.surface}/${s.model}`;
      console.log(
        `  ${label.padEnd(38)} ${s.calls} calls (${s.cache_hits} cached)  ` +
          `$${Number(s.cost_usd).toFixed(4)}`,
      );
    }
    console.log(`  ${"total".padEnd(30)} ${"".padEnd(0)}     $${total.toFixed(4)} of $${budget.toFixed(2)} cap`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err: unknown) => {
  console.error(describeError(err));
  process.exit(1);
});

/**
 * postgres.js throws an AggregateError with an empty message when a
 * connection is refused, which printed as a blank line and told the reader
 * nothing at all. Fall back to the code.
 */
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  return err.message || (err as { code?: string }).code || err.name;
}
