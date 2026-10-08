-- 014_rating_current_per_profile.sql
-- instructor_rating_current took the newest row per (instructor, source),
-- which is right while a source holds one profile per person and silently
-- wrong the moment it holds two.
--
-- unirate holds two for four people: the same name, the same department, one
-- site, two pages, each with its own score and its own review count. Those
-- are now merged onto one instructor, because they are one person, and both
-- of their ratings are that person's. Under the old view one of them simply
-- disappeared, and which one was arbitrary: both rows carry the same
-- observed_at, so DISTINCT ON picked whichever the scan reached first.
--
-- Keying on external_id as well makes "current" mean the newest reading of
-- each profile, which is what it should have meant. For a source with one
-- profile per person nothing changes.
--
-- This is not blending, and it is the opposite of it. P3 forbids merging two
-- published figures into one number; it requires showing each with its own
-- count and its own link, which is exactly what this restores. A person with
-- two unirate profiles gets two unirate cards.
--
-- Both views go, in dependency order: instructor_rating_current is SELECT *,
-- so Postgres pinned its column list into section_with_instructor, which
-- reads from it. Same dance as migration 010.
DROP VIEW section_with_instructor;
DROP VIEW instructor_rating_current;

CREATE VIEW instructor_rating_current AS
SELECT DISTINCT ON (instructor_id, source, external_id) *
FROM instructor_rating
ORDER BY instructor_id, source, external_id, observed_at DESC;

-- Unchanged from 010. The ratings aggregate below now yields one object per
-- profile rather than per source, which is the point.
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
