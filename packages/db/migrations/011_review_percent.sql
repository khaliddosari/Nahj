-- 011_review_percent.sql
-- Finishes what 010 started: Nahj's own course reviews now use the same unit
-- as the scraped instructor ratings, so nothing in the database is a rating on
-- one scale sitting next to a rating on another.
--
-- The four Likert columns become 0..100 and are renamed to carry the unit,
-- exactly as score_percent was.
--
-- Type note: these stay smallint rather than becoming numeric(5,2) like
-- instructor_rating.score_percent, and the difference is deliberate.
-- score_percent holds a figure the SOURCE computed across many reviews and
-- publishes to one decimal (99.8 %). These four are single answers from one
-- student on a five-option form. Storing 80.00 would advertise a precision
-- the student was never offered. course_review_summary already rounds the
-- averages, which is where decimals legitimately appear.
--
-- Conversion is (v - 1) * 25, not v * 20. The form's floor is 1, not 0, so
-- the response range 1..5 maps onto the full 0..100: 1 -> 0, 3 -> 50, 5 -> 100.
-- Using v * 20 would put the least difficult course on record at 20% and
-- leave the bottom fifth of the scale permanently unreachable.

-- Two levels of views this time, dropped innermost-last. course_review_summary
-- averages all four columns; elective_overview then selects the avg_* columns
-- out of that summary, so renaming reaches it too. 010 had one level and this
-- has two, which is the argument for checking the transitive chain rather than
-- the direct dependants.
DROP VIEW elective_overview;
DROP VIEW course_review_summary;

-- Drop before the UPDATE: (5 - 1) * 25 = 100 violates BETWEEN 1 AND 5, and a
-- rename carries the old expression forward under the old name.
ALTER TABLE course_review DROP CONSTRAINT course_review_difficulty_check;
ALTER TABLE course_review DROP CONSTRAINT course_review_workload_check;
ALTER TABLE course_review DROP CONSTRAINT course_review_usefulness_check;
ALTER TABLE course_review DROP CONSTRAINT course_review_teaching_quality_check;

ALTER TABLE course_review RENAME COLUMN difficulty       TO difficulty_percent;
ALTER TABLE course_review RENAME COLUMN workload         TO workload_percent;
ALTER TABLE course_review RENAME COLUMN usefulness       TO usefulness_percent;
ALTER TABLE course_review RENAME COLUMN teaching_quality TO teaching_quality_percent;

-- Empty today, so this documents the mapping as much as it moves data.
UPDATE course_review SET
    difficulty_percent       = (difficulty_percent       - 1) * 25,
    workload_percent         = (workload_percent         - 1) * 25,
    usefulness_percent       = (usefulness_percent       - 1) * 25,
    teaching_quality_percent = (teaching_quality_percent - 1) * 25;

ALTER TABLE course_review
    ADD CONSTRAINT course_review_difficulty_percent_check
    CHECK (difficulty_percent BETWEEN 0 AND 100);
ALTER TABLE course_review
    ADD CONSTRAINT course_review_workload_percent_check
    CHECK (workload_percent BETWEEN 0 AND 100);
ALTER TABLE course_review
    ADD CONSTRAINT course_review_usefulness_percent_check
    CHECK (usefulness_percent BETWEEN 0 AND 100);
ALTER TABLE course_review
    ADD CONSTRAINT course_review_teaching_quality_percent_check
    CHECK (teaching_quality_percent BETWEEN 0 AND 100);

-- Unchanged from 005 apart from the renamed columns. The avg_* output names
-- keep the unit too, so a caller reading avg_difficulty_percent cannot read it
-- as a five-point mean.
CREATE VIEW course_review_summary AS
SELECT
    course_id,
    count(*)                                       AS review_count,
    round(avg(difficulty_percent)::numeric, 2)     AS avg_difficulty_percent,
    round(avg(workload_percent)::numeric, 2)       AS avg_workload_percent,
    round(avg(usefulness_percent)::numeric, 2)     AS avg_usefulness_percent,
    round(avg(weekly_hours)::numeric, 1)           AS avg_weekly_hours,
    count(*) FILTER (WHERE would_recommend)        AS recommend_count
FROM course_review
WHERE status = 'approved'
GROUP BY course_id;

-- Unchanged from 007 apart from the three renamed avg_* columns it reads out
-- of the summary above.
--
-- course_profile's math/programming/theory intensity stay 1..5 on purpose:
-- they are hand-curated by one person, not collected from a form, and a
-- curation scale is not a measurement. Converting them was not asked for and
-- would make writing a profile harder for no gain.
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
    crs.avg_difficulty_percent,
    crs.avg_workload_percent,
    crs.avg_usefulness_percent,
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
