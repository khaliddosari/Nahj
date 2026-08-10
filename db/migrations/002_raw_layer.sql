-- 002_raw_layer.sql
-- The raw layer. Every scraper writes here first and normalisation reads
-- from here. Nothing is ever deleted or updated in place, which gives us
-- three things for free: replay after a parser bug, diffs between runs,
-- and an audit trail when a student asks "where did this number come from".

CREATE TYPE source_kind AS ENUM (
    'sharepoint_plan',
    'sharepoint_announcement',
    'unirate',
    'qeeem',
    'box',
    'banner_terms',
    'banner_sections',
    'banner_catalog',
    'manual'
);

CREATE TYPE run_status AS ENUM ('running', 'ok', 'failed', 'partial');

CREATE TABLE scrape_run (
    id            bigserial PRIMARY KEY,
    source        source_kind NOT NULL,
    status        run_status  NOT NULL DEFAULT 'running',
    triggered_by  text        NOT NULL DEFAULT 'cron',
    started_at    timestamptz NOT NULL DEFAULT now(),
    finished_at   timestamptz,
    error         text,
    stats         jsonb       NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX scrape_run_source_started_idx ON scrape_run (source, started_at DESC);

CREATE TABLE raw_snapshot (
    id            bigserial PRIMARY KEY,
    run_id        bigint      NOT NULL REFERENCES scrape_run (id) ON DELETE CASCADE,
    source        source_kind NOT NULL,
    -- Stable identity of the thing being snapshotted, independent of run.
    -- e.g. 'unirate:doctor:ZD9EQ6q6dI', 'sharepoint:plan:CS'
    key           text        NOT NULL,
    url           text,
    content_hash  text        NOT NULL,
    payload       jsonb       NOT NULL,
    fetched_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX raw_snapshot_lookup_idx ON raw_snapshot (source, key, fetched_at DESC);

-- We only store a snapshot when the content actually changed. This keeps the
-- table small on weekly crons and turns "what changed this week" into a
-- trivial query instead of a diffing job.
CREATE UNIQUE INDEX raw_snapshot_dedupe_idx ON raw_snapshot (source, key, content_hash);

-- Latest snapshot per key, which is what normalisers read.
CREATE VIEW raw_snapshot_current AS
SELECT DISTINCT ON (source, key) *
FROM raw_snapshot
ORDER BY source, key, fetched_at DESC;
