-- 006_students.sql
-- Student records, transcripts, and recommendation audit.
--
-- Privacy posture, enforced by the schema itself:
--   * No university credentials are stored anywhere. There is no column for
--     them and there never will be.
--   * We do not store the student's name or national/university ID. The
--     transcript is parsed, the useful fields are kept, the file is discarded.
--   * The transcript file itself is never stored. It is parsed, the useful
--     fields land in student and student_course, and the upload is discarded.

CREATE TABLE student (
    user_id              uuid PRIMARY KEY REFERENCES app_user (id) ON DELETE CASCADE,
    program_id           int  REFERENCES program (id) ON DELETE SET NULL,
    admission_year       int,                     -- Hijri
    catalog_id           int  REFERENCES catalog (id) ON DELETE SET NULL,
    gpa                  numeric(4,2),
    gpa_scale            numeric(3,1) DEFAULT 5.0,
    completed_credits    numeric(5,1),
    current_level        int,
    transcript_parsed_at timestamptz,
    transcript_confirmed boolean NOT NULL DEFAULT false,
    updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE enrollment_status AS ENUM ('completed', 'in_progress', 'withdrawn', 'failed', 'transferred');

CREATE TABLE student_course (
    id              bigserial PRIMARY KEY,
    user_id         uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    course_id       int  REFERENCES course (id) ON DELETE SET NULL,
    -- Kept verbatim so an unmatched course code is visible rather than lost.
    raw_course_code text NOT NULL,
    raw_title       text,
    term_code       text,
    grade           text,
    grade_points    numeric(4,2),
    credits         numeric(3,1),
    status          enrollment_status NOT NULL DEFAULT 'completed',
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, raw_course_code, term_code)
);

CREATE INDEX student_course_user_idx ON student_course (user_id, status);

-- Every recommendation is logged with its input hash, model and token cost.
-- The hash doubles as a cache key, which is the single biggest lever on the
-- OpenRouter bill: a student refreshing the page must not cost money twice.
CREATE TABLE recommendation (
    id                bigserial PRIMARY KEY,
    user_id           uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    term_code         text REFERENCES term (code) ON DELETE SET NULL,
    input_hash        text NOT NULL,
    model             text NOT NULL,
    result            jsonb NOT NULL,
    prompt_tokens     int,
    completion_tokens int,
    cost_usd          numeric(10,6),
    latency_ms        int,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX recommendation_cache_idx ON recommendation (user_id, input_hash, created_at DESC);
CREATE INDEX recommendation_cost_idx  ON recommendation (created_at DESC);

-- Rolling spend, so the budget cap can be enforced in code rather than hoped for.
CREATE VIEW llm_spend_by_day AS
SELECT
    date_trunc('day', created_at)::date AS day,
    model,
    count(*)              AS calls,
    sum(prompt_tokens)    AS prompt_tokens,
    sum(completion_tokens) AS completion_tokens,
    round(sum(cost_usd), 4) AS cost_usd
FROM recommendation
GROUP BY 1, 2
ORDER BY 1 DESC;
