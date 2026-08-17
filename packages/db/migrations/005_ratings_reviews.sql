-- 005_ratings_reviews.sql
-- Scraped professor ratings (append-only, per source) and Nahj's own
-- course reviews.
--
-- Ratings are deliberately NOT blended into a single score. We show
-- "4.1 on unirate across 63 reviews, 3.8 on qeeem across 22" because a
-- blended number is unauditable and both sources use different scales and
-- different populations.

CREATE TABLE instructor_rating (
    id            bigserial PRIMARY KEY,
    instructor_id int NOT NULL REFERENCES instructor (id) ON DELETE CASCADE,
    source        source_kind NOT NULL,
    external_id   text,
    score         numeric(4,2),                 -- normalised to a 0..5 scale
    raw_score     text,                         -- exactly what the site showed
    raw_scale     text,                         -- 'percent', 'five', 'ten'
    review_count  int,
    url           text,
    observed_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX instructor_rating_lookup_idx
    ON instructor_rating (instructor_id, source, observed_at DESC);

CREATE VIEW instructor_rating_current AS
SELECT DISTINCT ON (instructor_id, source) *
FROM instructor_rating
ORDER BY instructor_id, source, observed_at DESC;

CREATE TABLE app_user (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email             text UNIQUE NOT NULL,
    email_verified_at timestamptz,
    role              text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'moderator', 'admin')),
    display_name      text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE review_status AS ENUM ('pending', 'approved', 'rejected');

CREATE TABLE course_review (
    id               bigserial PRIMARY KEY,
    course_id        int  NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    user_id          uuid REFERENCES app_user (id) ON DELETE SET NULL,
    instructor_id    int  REFERENCES instructor (id) ON DELETE SET NULL,
    term_code        text REFERENCES term (code) ON DELETE SET NULL,
    difficulty       smallint CHECK (difficulty       BETWEEN 1 AND 5),
    workload         smallint CHECK (workload         BETWEEN 1 AND 5),
    usefulness       smallint CHECK (usefulness       BETWEEN 1 AND 5),
    teaching_quality smallint CHECK (teaching_quality BETWEEN 1 AND 5),
    would_recommend  boolean,
    weekly_hours     numeric(4,1),
    grade_received   text,
    body_ar          text,
    status           review_status NOT NULL DEFAULT 'pending',
    moderated_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
    moderated_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    -- One review per student per course per term.
    UNIQUE (user_id, course_id, term_code)
);

CREATE INDEX course_review_course_idx ON course_review (course_id, status);

-- Aggregates used all over the app. Kept as a view until it is slow enough
-- to be worth a materialised view, which at CCIS scale is a long way off.
CREATE VIEW course_review_summary AS
SELECT
    course_id,
    count(*)                              AS review_count,
    round(avg(difficulty)::numeric, 2)    AS avg_difficulty,
    round(avg(workload)::numeric, 2)      AS avg_workload,
    round(avg(usefulness)::numeric, 2)    AS avg_usefulness,
    round(avg(weekly_hours)::numeric, 1)  AS avg_weekly_hours,
    count(*) FILTER (WHERE would_recommend) AS recommend_count
FROM course_review
WHERE status = 'approved'
GROUP BY course_id;
