-- 009_course_profile_revision.sql
-- The audit history behind course_profile, and the review state that decides
-- whether a profile may render as fact.
--
-- The database is the source of truth for curated content. Khalid is the only
-- writer, whether by hand, through the intake form, or by approving a bot
-- submission, so routing edits through git would add a loader step and a
-- review ceremony without adding safety a single-writer model does not
-- already have. What git-based curation would have bought, a durable and
-- attributable history of every change, is bought here instead. PRD 7.4, R5.

-- Nothing renders to students as authoritative while it is 'llm_draft': it
-- renders with a visible "draft, unverified" badge. The default is the
-- cautious one on purpose, so a row written without an explicit state is
-- shown as a draft rather than silently promoted to fact. P6.
CREATE TYPE profile_review_state AS ENUM ('llm_draft', 'human_reviewed', 'disputed');

ALTER TABLE course_profile
    ADD COLUMN review_state profile_review_state NOT NULL DEFAULT 'llm_draft';

CREATE TABLE course_profile_revision (
    id                bigserial PRIMARY KEY,
    -- course_profile is keyed by course_id, so this is the FK target despite
    -- the column name. Named for the table it versions, per PRD 7.4.
    course_profile_id int  NOT NULL REFERENCES course_profile (course_id) ON DELETE CASCADE,
    changed_by        text NOT NULL,
    changed_at        timestamptz NOT NULL DEFAULT now(),
    -- The fields that moved and what they moved from, not a full copy.
    diff              jsonb NOT NULL DEFAULT '{}'::jsonb,
    reason            text
);

-- "What did this profile say last semester, and who changed it" is one query.
CREATE INDEX course_profile_revision_history_idx
    ON course_profile_revision (course_profile_id, changed_at DESC);

-- Every write to course_profile inserts a revision row first. Nothing is
-- overwritten silently.
CREATE VIEW course_profile_current AS
SELECT
    cp.*,
    (
        SELECT max(changed_at) FROM course_profile_revision r
        WHERE r.course_profile_id = cp.course_id
    ) AS last_changed_at,
    (
        SELECT count(*) FROM course_profile_revision r
        WHERE r.course_profile_id = cp.course_id
    ) AS revision_count
FROM course_profile cp;
