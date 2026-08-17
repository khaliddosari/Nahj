-- 008_llm_call.sql
-- Every LLM call, not only the ones that produced a recommendation.
--
-- v1 stored cost on `recommendation`, which left profile drafting and
-- transcript parsing invisible to the budget check: the cap undercounted
-- every call that was not a recommendation. A dedicated table fixes that and
-- makes `surface` a first-class dimension, so "where is the money going" is
-- one GROUP BY. The pre-flight budget check reads from here. PRD 7.5.

CREATE TYPE llm_surface AS ENUM ('explain', 'draft', 'transcript', 'prereq_extract');

CREATE TABLE llm_call (
    id                bigserial PRIMARY KEY,
    surface           llm_surface NOT NULL,
    model             text NOT NULL,
    prompt_tokens     int,
    completion_tokens int,
    cost_usd          numeric(10,6) NOT NULL DEFAULT 0,
    latency_ms        int,
    -- A cache hit is logged with cost_usd = 0 so the hit rate stays visible
    -- rather than looking like a call that never happened.
    cache_hit         boolean NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL DEFAULT now()
);

-- The budget check sums a month of this before every request, so the date
-- leads the index.
CREATE INDEX llm_call_spend_idx ON llm_call (created_at DESC, surface);

-- Repointed off `recommendation`, which only ever saw one of the surfaces.
DROP VIEW IF EXISTS llm_spend_by_day;

CREATE VIEW llm_spend_by_day AS
SELECT
    date_trunc('day', created_at)::date AS day,
    model,
    surface,
    count(*)                          AS calls,
    count(*) FILTER (WHERE cache_hit) AS cache_hits,
    sum(prompt_tokens)                AS prompt_tokens,
    sum(completion_tokens)            AS completion_tokens,
    round(sum(cost_usd), 4)           AS cost_usd
FROM llm_call
GROUP BY 1, 2, 3
ORDER BY 1 DESC;
