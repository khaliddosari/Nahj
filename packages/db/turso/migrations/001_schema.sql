-- Approved by Khalid, 2026-12-07, and the first migration of the SQLite series.
-- ../README.md says what it decides and what has been ruled on it.
--
-- SQLite as libSQL runs it on Turso (3.45.1). Every table is STRICT, so a value
-- of the wrong type is refused instead of stored. Times are INTEGER milliseconds
-- since the Unix epoch, UTC. Booleans are INTEGER 0 or 1. JSON is TEXT that
-- must parse.

-- Sources grow (migration 016 added one), so they are rows rather than a CHECK:
-- a new source is an INSERT, not a rebuild of every table that names one.
CREATE TABLE source_kind (
    name TEXT PRIMARY KEY
) STRICT, WITHOUT ROWID;

INSERT INTO source_kind (name) VALUES
    ('sharepoint_plan'),
    ('sharepoint_announcement'),
    ('unirate'),
    ('qeeem'),
    ('box'),
    ('banner_terms'),
    ('banner_sections'),
    ('banner_catalog'),
    ('banner_prerequisites'),
    ('manual');

-- Raw layer ------------------------------------------------------------------

CREATE TABLE scrape_run (
    id           INTEGER PRIMARY KEY,
    source       TEXT    NOT NULL REFERENCES source_kind (name),
    status       TEXT    NOT NULL DEFAULT 'running'
                         CHECK (status IN ('running', 'ok', 'failed', 'partial')),
    triggered_by TEXT    NOT NULL DEFAULT 'cron',
    started_at   INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    finished_at  INTEGER,
    error        TEXT,
    stats        TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(stats))
) STRICT;

CREATE INDEX scrape_run_source_started_idx ON scrape_run (source, started_at DESC);

CREATE TABLE raw_snapshot (
    id           INTEGER PRIMARY KEY,
    run_id       INTEGER NOT NULL REFERENCES scrape_run (id) ON DELETE CASCADE,
    source       TEXT    NOT NULL REFERENCES source_kind (name),
    key          TEXT    NOT NULL,
    url          TEXT,
    content_hash TEXT    NOT NULL,
    payload      TEXT    NOT NULL CHECK (json_valid(payload)),
    fetched_at   INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    UNIQUE (source, key, content_hash)
) STRICT;

CREATE INDEX raw_snapshot_lookup_idx ON raw_snapshot (source, key, fetched_at DESC);

-- P6 asks whether the pipeline is still alive, which scrape_run answers and
-- fetched_at does not: an unchanged page is never stored again.
CREATE VIEW source_freshness AS
SELECT
    r.source,
    max(r.finished_at) FILTER (WHERE r.status = 'ok') AS last_success,
    max(r.started_at)                                AS last_attempt,
    (SELECT r2.status FROM scrape_run r2
      WHERE r2.source = r.source
      ORDER BY r2.started_at DESC, r2.id DESC
      LIMIT 1)                                       AS last_status
FROM scrape_run r
GROUP BY r.source;

-- Colleges and departments ---------------------------------------------------
-- Keyed on the codes Banner's course listing prints for every college. CCIS is
-- one college row and CS, IS and IT three department rows, never a default.

CREATE TABLE college (
    code    TEXT PRIMARY KEY,
    name_ar TEXT,
    name_en TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE department (
    code         TEXT PRIMARY KEY,
    college_code TEXT NOT NULL REFERENCES college (code),
    name_ar      TEXT,
    name_en      TEXT,
    -- 'CS', 'IS', 'IT': what a URL and a CLI flag carry, set by hand.
    short_code   TEXT UNIQUE
) STRICT, WITHOUT ROWID;

-- Courses --------------------------------------------------------------------

CREATE TABLE course (
    id                   INTEGER PRIMARY KEY,
    code                 TEXT    NOT NULL UNIQUE,
    subject              TEXT    NOT NULL,
    number               TEXT    NOT NULL,
    title_ar             TEXT,
    title_en             TEXT,
    credits              REAL    CHECK (credits >= 0),
    description_ar       TEXT,
    description_en       TEXT,
    college_code         TEXT    REFERENCES college (code),
    department_code      TEXT    REFERENCES department (code),
    banner_credit_hours  REAL    CHECK (banner_credit_hours >= 0),
    banner_lecture_hours REAL    CHECK (banner_lecture_hours >= 0),
    banner_term          TEXT,
    banner_fetched_at    INTEGER,
    -- Code and titles folded by core's Arabic normaliser when the row is
    -- written, which SQL cannot do. course_search indexes it.
    search_text          TEXT,
    created_at           INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    updated_at           INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
) STRICT;

CREATE INDEX course_subject_idx ON course (subject, number);
CREATE INDEX course_college_idx ON course (college_code, department_code);

-- Plans ----------------------------------------------------------------------
-- A department has at most one current plan. A new plan is written as a draft
-- and made current in the transaction that supersedes the old one. A superseded
-- plan is history: it and everything under it is never edited or deleted again
-- (Khalid, 2026-12-06). An older plan imported for the record goes from draft
-- straight to superseded.

CREATE TABLE plan (
    -- AUTOINCREMENT, so a plan's id, which history and a student's saved ticks
    -- refer to, never comes back naming another plan.
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    department_code TEXT    NOT NULL REFERENCES department (code),
    status          TEXT    NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'current', 'superseded')),
    title_ar        TEXT,
    -- The Hijri year the report prints: which edition this is. Never a key,
    -- and never a student's admission year.
    stated_year     INTEGER,
    source          TEXT    NOT NULL REFERENCES source_kind (name),
    source_url      TEXT,
    captured_at     INTEGER NOT NULL,
    superseded_at   INTEGER,
    notes           TEXT,
    created_at      INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    CHECK ((status = 'superseded') = (superseded_at IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX plan_one_current_idx ON plan (department_code) WHERE status = 'current';

CREATE TRIGGER plan_history_is_final BEFORE UPDATE ON plan
WHEN OLD.status = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER plan_current_never_draft BEFORE UPDATE OF status ON plan
WHEN OLD.status = 'current' AND NEW.status = 'draft'
BEGIN
    SELECT RAISE(ABORT, 'a current plan is only ever superseded');
END;

CREATE TRIGGER plan_kept BEFORE DELETE ON plan
WHEN OLD.status <> 'draft'
BEGIN
    SELECT RAISE(ABORT, 'only a draft plan is ever deleted');
END;

-- Courses are never deleted from under a plan, so nothing below cascades from
-- course: a delete that would empty history is refused instead.
CREATE TABLE plan_course (
    plan_id   INTEGER NOT NULL REFERENCES plan (id) ON DELETE CASCADE,
    course_id INTEGER NOT NULL REFERENCES course (id),
    kind      TEXT    NOT NULL CHECK (kind IN (
                  'university_required', 'college_required', 'program_required',
                  'program_elective', 'free_elective')),
    level     INTEGER CHECK (level >= 1),
    -- As this plan prints them, so history still says what it said after a
    -- later plan or Banner changes the course's own row.
    title_ar  TEXT,
    credits   REAL    CHECK (credits >= 0),
    PRIMARY KEY (plan_id, course_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX plan_course_course_idx ON plan_course (course_id);

CREATE TABLE elective_pool (
    id           INTEGER PRIMARY KEY,
    plan_id      INTEGER NOT NULL REFERENCES plan (id) ON DELETE CASCADE,
    code         TEXT    NOT NULL,
    name_ar      TEXT    NOT NULL,
    name_en      TEXT,
    -- NULL when the source did not say: a state to review, never a default.
    kind         TEXT    CHECK (kind IN (
                     'university_required', 'college_required', 'program_required',
                     'program_elective', 'free_elective')),
    choose_count INTEGER CHECK (choose_count >= 0),
    min_credits  REAL    CHECK (min_credits >= 0),
    UNIQUE (plan_id, code)
) STRICT;

CREATE TABLE elective_pool_course (
    pool_id   INTEGER NOT NULL REFERENCES elective_pool (id) ON DELETE CASCADE,
    course_id INTEGER NOT NULL REFERENCES course (id),
    PRIMARY KEY (pool_id, course_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX elective_pool_course_course_idx ON elective_pool_course (course_id);

-- Prerequisites, per department through its plan. Groups are ANDed and a
-- group's options ORed. P1: a rule nobody could read is a group with no
-- options and no thresholds, needs_review = 1, which nothing satisfies. A
-- course with no group and no coverage row has had nothing said about it.
CREATE TABLE prerequisite_group (
    id                    INTEGER PRIMARY KEY,
    plan_id               INTEGER NOT NULL REFERENCES plan (id) ON DELETE CASCADE,
    course_id             INTEGER NOT NULL REFERENCES course (id),
    kind                  TEXT    NOT NULL DEFAULT 'prerequisite'
                                  CHECK (kind IN ('prerequisite', 'corequisite', 'concurrent')),
    min_completed_credits REAL    CHECK (min_completed_credits >= 0),
    min_level             INTEGER CHECK (min_level >= 1),
    note_ar               TEXT,
    -- No default: a rule says where it came from (P2).
    derived_from          TEXT    NOT NULL REFERENCES source_kind (name),
    confidence            REAL    NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
    needs_review          INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1))
) STRICT;

CREATE INDEX prerequisite_group_lookup_idx ON prerequisite_group (plan_id, course_id);

CREATE TABLE prerequisite_option (
    group_id           INTEGER NOT NULL REFERENCES prerequisite_group (id) ON DELETE CASCADE,
    requires_course_id INTEGER NOT NULL REFERENCES course (id),
    min_grade          TEXT,
    PRIMARY KEY (group_id, requires_course_id)
) STRICT, WITHOUT ROWID;

-- What passing a course unlocks, which every course page reads.
CREATE INDEX prerequisite_option_requires_idx ON prerequisite_option (requires_course_id);

-- Which courses a source stated the rules of in a plan, "none" included
-- (Khalid, 2026-10-29): a covered course with no groups has none.
CREATE TABLE prerequisite_coverage (
    plan_id      INTEGER NOT NULL REFERENCES plan (id) ON DELETE CASCADE,
    course_id    INTEGER NOT NULL REFERENCES course (id),
    derived_from TEXT    NOT NULL REFERENCES source_kind (name),
    observed_at  INTEGER NOT NULL,
    PRIMARY KEY (plan_id, course_id)
) STRICT, WITHOUT ROWID;

-- History, enforced on every table under a plan, whichever path writes to it.

CREATE TRIGGER plan_course_history_insert BEFORE INSERT ON plan_course
WHEN (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER plan_course_history_update BEFORE UPDATE ON plan_course
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
  OR (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER plan_course_history_delete BEFORE DELETE ON plan_course
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_history_insert BEFORE INSERT ON elective_pool
WHEN (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_history_update BEFORE UPDATE ON elective_pool
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
  OR (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_history_delete BEFORE DELETE ON elective_pool
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_course_history_insert BEFORE INSERT ON elective_pool_course
WHEN (SELECT p.status FROM elective_pool e JOIN plan p ON p.id = e.plan_id
       WHERE e.id = NEW.pool_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_course_history_update BEFORE UPDATE ON elective_pool_course
WHEN (SELECT p.status FROM elective_pool e JOIN plan p ON p.id = e.plan_id
       WHERE e.id = OLD.pool_id) = 'superseded'
  OR (SELECT p.status FROM elective_pool e JOIN plan p ON p.id = e.plan_id
       WHERE e.id = NEW.pool_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER elective_pool_course_history_delete BEFORE DELETE ON elective_pool_course
WHEN (SELECT p.status FROM elective_pool e JOIN plan p ON p.id = e.plan_id
       WHERE e.id = OLD.pool_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_group_history_insert BEFORE INSERT ON prerequisite_group
WHEN (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_group_history_update BEFORE UPDATE ON prerequisite_group
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
  OR (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_group_history_delete BEFORE DELETE ON prerequisite_group
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_option_history_insert BEFORE INSERT ON prerequisite_option
WHEN (SELECT p.status FROM prerequisite_group g JOIN plan p ON p.id = g.plan_id
       WHERE g.id = NEW.group_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_option_history_update BEFORE UPDATE ON prerequisite_option
WHEN (SELECT p.status FROM prerequisite_group g JOIN plan p ON p.id = g.plan_id
       WHERE g.id = OLD.group_id) = 'superseded'
  OR (SELECT p.status FROM prerequisite_group g JOIN plan p ON p.id = g.plan_id
       WHERE g.id = NEW.group_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_option_history_delete BEFORE DELETE ON prerequisite_option
WHEN (SELECT p.status FROM prerequisite_group g JOIN plan p ON p.id = g.plan_id
       WHERE g.id = OLD.group_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_coverage_history_insert BEFORE INSERT ON prerequisite_coverage
WHEN (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_coverage_history_update BEFORE UPDATE ON prerequisite_coverage
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
  OR (SELECT status FROM plan WHERE id = NEW.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

CREATE TRIGGER prerequisite_coverage_history_delete BEFORE DELETE ON prerequisite_coverage
WHEN (SELECT status FROM plan WHERE id = OLD.plan_id) = 'superseded'
BEGIN
    SELECT RAISE(ABORT, 'plan is superseded: history is never edited');
END;

-- Instructors ----------------------------------------------------------------

CREATE TABLE instructor (
    -- AUTOINCREMENT: the id is in the instructor's public URL, and a removed
    -- instructor's id must never come back naming someone else.
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_name_ar TEXT    NOT NULL,
    canonical_name_en TEXT,
    normalized_key    TEXT    NOT NULL UNIQUE,
    department        TEXT,
    -- No default (migration 012): the scraped sources give a department and
    -- never a college.
    college_code      TEXT    REFERENCES college (code),
    created_at        INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
) STRICT;

CREATE TABLE instructor_alias (
    id             INTEGER PRIMARY KEY,
    instructor_id  INTEGER NOT NULL REFERENCES instructor (id) ON DELETE CASCADE,
    source         TEXT    NOT NULL REFERENCES source_kind (name),
    external_id    TEXT,
    raw_name       TEXT    NOT NULL,
    normalized_key TEXT    NOT NULL,
    confidence     REAL    NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
    confirmed      INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
    created_at     INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    UNIQUE (source, external_id)
) STRICT;

CREATE INDEX instructor_alias_instructor_idx ON instructor_alias (instructor_id);
CREATE INDEX instructor_alias_unconfirmed_idx ON instructor_alias (confidence) WHERE confirmed = 0;

-- P3: one row per reading of one profile. No column could hold a figure merged
-- across sources or profiles, and none is ever to be added.
CREATE TABLE instructor_rating (
    id            INTEGER PRIMARY KEY,
    instructor_id INTEGER NOT NULL REFERENCES instructor (id) ON DELETE CASCADE,
    source        TEXT    NOT NULL REFERENCES source_kind (name),
    external_id   TEXT,
    -- NULL for a page nobody has rated, whatever it prints (P6).
    score_percent REAL    CHECK (score_percent BETWEEN 0 AND 100),
    raw_score     TEXT,
    raw_scale     TEXT,
    review_count  INTEGER CHECK (review_count >= 0),
    url           TEXT,
    observed_at   INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
) STRICT;

CREATE INDEX instructor_rating_lookup_idx
    ON instructor_rating (instructor_id, source, external_id, observed_at DESC);

-- The newest reading of each profile, keyed on external_id as well as source
-- (migration 014), so a person with two pages on one site keeps both cards.
CREATE VIEW instructor_rating_current AS
SELECT id, instructor_id, source, external_id, score_percent, raw_score, raw_scale,
       review_count, url, observed_at
FROM (
    SELECT r.*, row_number() OVER (
        PARTITION BY r.instructor_id, r.source, r.external_id
        ORDER BY r.observed_at DESC, r.id DESC
    ) AS position
    FROM instructor_rating r
)
WHERE position = 1;

-- Terms and sections ---------------------------------------------------------

CREATE TABLE term (
    code                TEXT    PRIMARY KEY,
    name_ar             TEXT,
    name_en             TEXT,
    hijri_year          INTEGER,
    season              TEXT    CHECK (season IN ('first', 'second', 'summer')),
    is_current          INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
    registration_opens  TEXT    CHECK (date(registration_opens) IS registration_opens),
    registration_closes TEXT    CHECK (date(registration_closes) IS registration_closes),
    sections_synced_at  INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE section (
    id              INTEGER PRIMARY KEY,
    term_code       TEXT    NOT NULL REFERENCES term (code) ON DELETE CASCADE,
    course_id       INTEGER NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    crn             TEXT    NOT NULL,
    section_number  TEXT,
    instructor_id   INTEGER REFERENCES instructor (id) ON DELETE SET NULL,
    -- As printed, kept whether or not it was matched to anyone.
    instructor_raw  TEXT,
    campus          TEXT,
    gender          TEXT    CHECK (gender IN ('male', 'female', 'mixed')),
    seats_capacity  INTEGER,
    seats_taken     INTEGER,
    seats_available INTEGER,
    status          TEXT,
    observed_at     INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    UNIQUE (term_code, crn)
) STRICT;

CREATE INDEX section_course_term_idx ON section (course_id, term_code);
CREATE INDEX section_instructor_idx ON section (instructor_id);

CREATE TABLE section_meeting (
    id           INTEGER PRIMARY KEY,
    section_id   INTEGER NOT NULL REFERENCES section (id) ON DELETE CASCADE,
    days         TEXT,
    begin_time   TEXT    CHECK (time(begin_time) IS begin_time),
    end_time     TEXT    CHECK (time(end_time) IS end_time),
    building     TEXT,
    room         TEXT,
    meeting_type TEXT
) STRICT;

CREATE INDEX section_meeting_section_idx ON section_meeting (section_id);

-- Course profiles: the product -----------------------------------------------
-- Written only by Khalid, and every write is versioned in a revision first.

CREATE TABLE course_profile (
    course_id              INTEGER PRIMARY KEY REFERENCES course (id) ON DELETE CASCADE,
    summary_ar             TEXT,
    summary_en             TEXT,
    topics                 TEXT    NOT NULL DEFAULT '[]'
                                   CHECK (json_valid(topics) AND json_type(topics) = 'array'),
    assessment             TEXT    NOT NULL DEFAULT '{}'
                                   CHECK (json_valid(assessment) AND json_type(assessment) = 'object'),
    has_project            INTEGER CHECK (has_project IN (0, 1)),
    project_weight         INTEGER CHECK (project_weight BETWEEN 0 AND 100),
    math_intensity         INTEGER CHECK (math_intensity BETWEEN 1 AND 5),
    programming_intensity  INTEGER CHECK (programming_intensity BETWEEN 1 AND 5),
    theory_intensity       INTEGER CHECK (theory_intensity BETWEEN 1 AND 5),
    estimated_weekly_hours REAL    CHECK (estimated_weekly_hours >= 0),
    -- Course ids. SQLite has no array type.
    pairs_well_with        TEXT    NOT NULL DEFAULT '[]'
                                   CHECK (json_valid(pairs_well_with) AND json_type(pairs_well_with) = 'array'),
    pairs_badly_with       TEXT    NOT NULL DEFAULT '[]'
                                   CHECK (json_valid(pairs_badly_with) AND json_type(pairs_badly_with) = 'array'),
    advice_ar              TEXT,
    curated_by             TEXT,
    curated_at             INTEGER,
    source_note            TEXT,
    -- Renders as fact only once human_reviewed, so the default is the cautious one.
    review_state           TEXT    NOT NULL DEFAULT 'llm_draft'
                                   CHECK (review_state IN ('llm_draft', 'human_reviewed', 'disputed'))
) STRICT;

CREATE TABLE course_profile_revision (
    id                INTEGER PRIMARY KEY,
    course_profile_id INTEGER NOT NULL REFERENCES course_profile (course_id) ON DELETE CASCADE,
    changed_by        TEXT    NOT NULL,
    changed_at        INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER)),
    diff              TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(diff)),
    reason            TEXT
) STRICT;

CREATE INDEX course_profile_revision_history_idx
    ON course_profile_revision (course_profile_id, changed_at DESC);

-- LLM spend ------------------------------------------------------------------
-- Summed against LLM_MONTHLY_BUDGET_USD before every request (P8).

CREATE TABLE llm_call (
    id                INTEGER PRIMARY KEY,
    surface           TEXT    NOT NULL
                              CHECK (surface IN ('explain', 'draft', 'transcript', 'prereq_extract')),
    model             TEXT    NOT NULL,
    prompt_tokens     INTEGER CHECK (prompt_tokens >= 0),
    completion_tokens INTEGER CHECK (completion_tokens >= 0),
    cost_usd          REAL    NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
    latency_ms        INTEGER,
    -- A cache hit is logged at cost 0, so the hit rate stays visible.
    cache_hit         INTEGER NOT NULL DEFAULT 0 CHECK (cache_hit IN (0, 1)),
    created_at        INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec') * 1000) AS INTEGER))
) STRICT;

CREATE INDEX llm_call_spend_idx ON llm_call (created_at DESC, surface);

CREATE VIEW llm_spend_by_day AS
SELECT
    date(created_at / 1000, 'unixepoch')  AS day,
    model,
    surface,
    count(*)                              AS calls,
    count(*) FILTER (WHERE cache_hit = 1) AS cache_hits,
    sum(prompt_tokens)                    AS prompt_tokens,
    sum(completion_tokens)                AS completion_tokens,
    round(sum(cost_usd), 4)               AS cost_usd
FROM llm_call
GROUP BY 1, 2, 3
ORDER BY 1 DESC;

-- Search ---------------------------------------------------------------------
-- Turso bills every row a query reads, and LIKE '%...%' reads the whole table.
-- A trigram index finds any substring of three or more characters by reading
-- its own entries only. The triggers keep each index in step with its table,
-- whichever path wrote the row.

CREATE VIRTUAL TABLE course_search USING fts5 (
    search_text, content = 'course', content_rowid = 'id', tokenize = 'trigram'
);

CREATE TRIGGER course_search_insert AFTER INSERT ON course
BEGIN
    INSERT INTO course_search (rowid, search_text) VALUES (NEW.id, NEW.search_text);
END;

CREATE TRIGGER course_search_update AFTER UPDATE OF search_text ON course
BEGIN
    INSERT INTO course_search (course_search, rowid, search_text)
        VALUES ('delete', OLD.id, OLD.search_text);
    INSERT INTO course_search (rowid, search_text) VALUES (NEW.id, NEW.search_text);
END;

CREATE TRIGGER course_search_delete AFTER DELETE ON course
BEGIN
    INSERT INTO course_search (course_search, rowid, search_text)
        VALUES ('delete', OLD.id, OLD.search_text);
END;

CREATE VIRTUAL TABLE instructor_search USING fts5 (
    normalized_key, content = 'instructor', content_rowid = 'id', tokenize = 'trigram'
);

CREATE TRIGGER instructor_search_insert AFTER INSERT ON instructor
BEGIN
    INSERT INTO instructor_search (rowid, normalized_key) VALUES (NEW.id, NEW.normalized_key);
END;

CREATE TRIGGER instructor_search_update AFTER UPDATE OF normalized_key ON instructor
BEGIN
    INSERT INTO instructor_search (instructor_search, rowid, normalized_key)
        VALUES ('delete', OLD.id, OLD.normalized_key);
    INSERT INTO instructor_search (rowid, normalized_key) VALUES (NEW.id, NEW.normalized_key);
END;

CREATE TRIGGER instructor_search_delete AFTER DELETE ON instructor
BEGIN
    INSERT INTO instructor_search (instructor_search, rowid, normalized_key)
        VALUES ('delete', OLD.id, OLD.normalized_key);
END;
