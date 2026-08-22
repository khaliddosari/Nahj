-- 010_rating_percent.sql
-- instructor_rating.score held a 0..5 normalisation of whatever the source
-- published. unirate publishes a percentage (99.8 %), so every unirate row
-- would have been divided down into a scale the source never used, then read
-- back by anyone who reasonably assumed five-star semantics.
--
-- Three things change:
--
--   score -> score_percent. The unit is now impossible to misread at a call
--   site. Nothing consumes the column yet, S1 is not built, which makes this
--   the cheapest moment it will ever be renamed.
--
--   numeric(4,2) -> numeric(5,2). The old type tops out at 99.99 and cannot
--   store a perfect 100.00, which unirate does award. That would have failed
--   on a real row, not in a test.
--
--   A CHECK, because "percent" is only a unit if something enforces the range.
--
-- raw_score and raw_scale are deliberately untouched. raw_scale records what
-- the SOURCE used ('percent', 'five', 'ten'), which is a different question
-- from what we store, and P2 says the published figure stays recoverable.
--
-- This does not blend anything. P3 still holds: one row per source, shown
-- side by side with its own review_count, never merged.

-- Both views have to go first. instructor_rating_current is SELECT *, so
-- Postgres pinned the old column list into it; section_with_instructor then
-- reads r.score out of that view by name. Dropping in dependency order and
-- rebuilding both is the whole reason this migration is longer than an ALTER.
DROP VIEW section_with_instructor;
DROP VIEW instructor_rating_current;

-- x20 converts the old 0..5 values. The table is empty today, so this is
-- documentation of intent as much as data migration.
ALTER TABLE instructor_rating
    ALTER COLUMN score TYPE numeric(5,2) USING (score * 20);

ALTER TABLE instructor_rating
    RENAME COLUMN score TO score_percent;

ALTER TABLE instructor_rating
    ADD CONSTRAINT instructor_rating_score_percent_check
    CHECK (score_percent BETWEEN 0 AND 100);

CREATE VIEW instructor_rating_current AS
SELECT DISTINCT ON (instructor_id, source) *
FROM instructor_rating
ORDER BY instructor_id, source, observed_at DESC;

-- Unchanged from 007 except the ratings JSON, where the key is renamed with
-- the column. A payload key reading 'score' while carrying a percentage is
-- the same trap one layer further out, and this one reaches the UI.
CREATE VIEW section_with_instructor AS
SELECT
    s.id            AS section_id,
    s.term_code,
    s.crn,
    s.section_number,
    s.gender,
    s.seats_capacity,
    s.seats_available,
    s.observed_at,
    c.id            AS course_id,
    c.code          AS course_code,
    c.title_ar,
    i.id            AS instructor_id,
    COALESCE(i.canonical_name_ar, s.instructor_raw) AS instructor_name,
    (
        SELECT jsonb_agg(jsonb_build_object(
            'source',        r.source,
            'score_percent', r.score_percent,
            'review_count',  r.review_count,
            'url',           r.url,
            'observed_at',   r.observed_at
        ))
        FROM instructor_rating_current r
        WHERE r.instructor_id = i.id
    ) AS ratings,
    (
        SELECT jsonb_agg(jsonb_build_object(
            'days',  m.days,
            'begin', m.begin_time,
            'end',   m.end_time,
            'room',  m.room
        ))
        FROM section_meeting m
        WHERE m.section_id = s.id
    ) AS meetings
FROM section s
JOIN course c      ON c.id = s.course_id
LEFT JOIN instructor i ON i.id = s.instructor_id;
