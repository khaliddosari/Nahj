/**
 * Pipeline health: source freshness, row counts, database size, snapshot
 * churn, and month-to-date LLM spend against the budget cap.
 *
 * The counts read every row of every table, which Turso bills, so this is a
 * command a person runs now and then, never something a page or a schedule
 * calls.
 *
 *   pnpm db:status
 */
import { connect } from "./client.js";
import { all, first } from "./sql.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function age(ms: number): string {
  const days = Math.floor(ms / DAY_MS);
  if (days >= 1) return `${days} day(s)`;
  return `${Math.floor(ms / (60 * 60 * 1000))} hour(s)`;
}

async function main(): Promise<void> {
  const { db, close } = connect();

  try {
    console.log("Source freshness\n-----------------");
    const freshness = await all<{
      source: string;
      last_success: number | null;
      last_status: string | null;
    }>(db, "SELECT source, last_success, last_status FROM source_freshness ORDER BY source");
    if (freshness.length === 0) console.log("  no scrape runs recorded yet");
    for (const row of freshness) {
      const staleness =
        row.last_success === null ? "never succeeded" : `stale for ${age(Date.now() - row.last_success)}`;
      console.log(`  ${row.source.padEnd(24)} ${row.last_status ?? "-"}  ${staleness}`);
    }

    console.log("\nRows\n----");
    const tables = await all<{ name: string }>(
      db,
      `SELECT name FROM sqlite_schema
        WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
          AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'
          AND name NOT LIKE 'course\\_search\\_%' ESCAPE '\\'
          AND name NOT LIKE 'instructor\\_search\\_%' ESCAPE '\\'
        ORDER BY name`,
    );
    const counts: { name: string; rows: number }[] = [];
    for (const { name } of tables) {
      const row = await first<{ n: number }>(db, `SELECT count(*) AS n FROM "${name}"`);
      counts.push({ name, rows: row?.n ?? 0 });
    }
    counts.sort((a, b) => b.rows - a.rows);
    for (const t of counts.slice(0, 5)) console.log(`  ${t.name.padEnd(24)} ${t.rows} rows`);

    console.log("\nDatabase size\n-------------");
    try {
      const pages = await first<{ page_count: number }>(db, "PRAGMA page_count");
      const size = await first<{ page_size: number }>(db, "PRAGMA page_size");
      const bytes = (pages?.page_count ?? 0) * (size?.page_size ?? 0);
      console.log(`  total: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
    } catch (err) {
      console.log(`  unknown: ${err instanceof Error ? err.message : String(err)}`);
    }

    // raw_snapshot is append-only and will always be the largest table. If
    // versions-per-key climbs fast, some source is changing its content
    // hash every run and storing a fresh copy each time.
    console.log("\nSnapshot churn (versions per key)\n----------------------------------");
    const churn = await all<{ source: string; keys: number; avg_versions: number; max_versions: number }>(
      db,
      `SELECT source, count(*) AS keys, round(avg(versions), 1) AS avg_versions,
              max(versions) AS max_versions
         FROM (SELECT source, key, count(*) AS versions FROM raw_snapshot GROUP BY source, key)
        GROUP BY source
        ORDER BY max_versions DESC`,
    );
    for (const c of churn) {
      console.log(`  ${c.source.padEnd(24)} ${c.keys} keys, avg ${c.avg_versions}, max ${c.max_versions}`);
    }

    console.log("\nLLM spend (month to date)\n--------------------------");
    const spend = await all<{ surface: string; model: string; calls: number; cache_hits: number; cost_usd: number }>(
      db,
      `SELECT surface, model, sum(calls) AS calls, sum(cache_hits) AS cache_hits, sum(cost_usd) AS cost_usd
         FROM llm_spend_by_day
        WHERE day >= strftime('%Y-%m-01', 'now')
        GROUP BY surface, model
        ORDER BY sum(cost_usd) DESC`,
    );
    const budget = Number(process.env["LLM_MONTHLY_BUDGET_USD"] ?? 5.0);
    let total = 0;
    for (const s of spend) {
      total += s.cost_usd;
      const label = `${s.surface}/${s.model}`;
      console.log(`  ${label.padEnd(38)} ${s.calls} calls (${s.cache_hits} cached)  $${s.cost_usd.toFixed(4)}`);
    }
    console.log(`  ${"total".padEnd(30)}      $${total.toFixed(4)} of $${budget.toFixed(2)} cap`);
  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message || err.name : String(err));
  process.exit(1);
});
