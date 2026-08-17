-- 007_views.sql
-- Read models the app actually queries. Keeping these as views means the
-- Next.js side never has to reimplement the joins, and the shape stays in
-- one place when the schema moves.

-- Every elective in a given catalog, with its curated profile, live review
-- aggregates, and whether it is being offered right now.
CREATE VIEW elective_overview AS
SELECT
    c.id                       AS course_id,
    c.code,
    c.title_ar,
    c.title_en,
    c.credits,
    cat.id                     AS catalog_id,
    p.code                     AS program_code,
    cat.admission_year,
    cp.summary_ar,
    cp.topics,
    cp.assessment,
    cp.math_intensity,
    cp.programming_intensity,
    cp.theory_intensity,
    cp.estimated_weekly_hours,
    cp.has_project,
    crs.review_count,
    crs.avg_difficulty,
    crs.avg_workload,
    crs.avg_usefulness,
    crs.avg_weekly_hours,
    EXISTS (
        SELECT 1 FROM section s
        JOIN term t ON t.code = s.term_code AND t.is_current
        WHERE s.course_id = c.id
    )                          AS offered_this_term
FROM catalog_requirement cr
JOIN catalog cat ON cat.id = cr.catalog_id
JOIN program p   ON p.id  = cat.program_id
JOIN course  c   ON c.id  = cr.course_id
LEFT JOIN course_profile        cp  ON cp.course_id  = c.id
LEFT JOIN course_review_summary crs ON crs.course_id = c.id
WHERE cr.kind = 'program_elective';

-- Flattened prerequisite rules, readable enough to render directly.
CREATE VIEW prerequisite_readable AS
SELECT
    pg.catalog_id,
    pg.course_id,
    c.code                                  AS course_code,
    pg.id                                   AS group_id,
    pg.kind,
    pg.min_completed_credits,
    pg.min_level,
    pg.needs_review,
    pg.confidence,
    array_agg(rc.code ORDER BY rc.code)
        FILTER (WHERE rc.code IS NOT NULL)  AS any_of,
    pg.note_ar
FROM prerequisite_group pg
JOIN course c ON c.id = pg.course_id
LEFT JOIN prerequisite_option po ON po.group_id = pg.id
LEFT JOIN course rc              ON rc.id = po.requires_course_id
GROUP BY pg.id, pg.catalog_id, pg.course_id, c.code, pg.kind,
         pg.min_completed_credits, pg.min_level, pg.needs_review,
         pg.confidence, pg.note_ar;

-- Current-term sections joined to instructor ratings, which is the
-- "who is teaching this and are they any good" query.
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
            'source',       r.source,
            'score',        r.score,
            'review_count', r.review_count,
            'url',          r.url,
            'observed_at',  r.observed_at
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

-- Operational health, and the source of the P6 staleness banner.
--
-- This answers "is the pipeline still alive", which is a different question
-- from raw_snapshot.fetched_at. The dedupe index means an unchanged page is
-- never re-inserted, so fetched_at moves only when the content moves; driving
-- the banner off it would flag a plan page that is correct and simply has not
-- changed all semester. This view reads scrape_run, so it records when we last
-- looked rather than when the content last changed.
CREATE VIEW source_freshness AS
SELECT
    source,
    max(finished_at) FILTER (WHERE status = 'ok') AS last_success,
    max(started_at)                               AS last_attempt,
    (SELECT status FROM scrape_run r2
     WHERE r2.source = r.source
     ORDER BY started_at DESC LIMIT 1)            AS last_status,
    now() - max(finished_at) FILTER (WHERE status = 'ok') AS staleness
FROM scrape_run r
GROUP BY source;
