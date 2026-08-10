-- 003_catalog.sql
-- The academic catalog.
--
-- The single most important modelling decision in Nahj lives here:
-- prerequisites are NOT attached to courses. They are attached to a
-- *catalog*, and a catalog is the pair (program, admission_year). A student
-- who joined in 1444 and a student who joined in 1446 are studying the same
-- course under different rules, and the whole point of this project is
-- getting that right.

CREATE TABLE program (
    id           serial PRIMARY KEY,
    code         text UNIQUE NOT NULL,          -- 'CS', 'IS', 'IT', 'IST'
    name_ar      text NOT NULL,
    name_en      text,
    college_code text NOT NULL DEFAULT 'CCIS',
    source_url   text,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE course (
    id             serial PRIMARY KEY,
    code           text UNIQUE NOT NULL,        -- normalised, e.g. 'CS340'
    subject        text NOT NULL,               -- 'CS'
    number         text NOT NULL,               -- '340'
    title_ar       text,
    title_en       text,
    credits        numeric(3,1),
    description_ar text,
    description_en text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX course_subject_idx ON course (subject, number);

CREATE TABLE catalog (
    id             serial PRIMARY KEY,
    program_id     int  NOT NULL REFERENCES program (id) ON DELETE CASCADE,
    admission_year int  NOT NULL,               -- Hijri, e.g. 1445
    source_url     text,
    scraped_at     timestamptz,
    notes          text,
    UNIQUE (program_id, admission_year)
);

CREATE TYPE requirement_kind AS ENUM (
    'university_required',
    'college_required',
    'program_required',
    'program_elective',
    'free_elective'
);

CREATE TABLE catalog_requirement (
    id         bigserial PRIMARY KEY,
    catalog_id int NOT NULL REFERENCES catalog (id) ON DELETE CASCADE,
    course_id  int NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    kind       requirement_kind NOT NULL,
    level      int,                             -- المستوى, 1..8, nullable for electives
    UNIQUE (catalog_id, course_id)
);

-- "Choose 5 of these 16" is a first-class concept, not a convention.
CREATE TABLE elective_pool (
    id           serial PRIMARY KEY,
    catalog_id   int  NOT NULL REFERENCES catalog (id) ON DELETE CASCADE,
    code         text NOT NULL,                 -- 'CCIS_ELECTIVE'
    name_ar      text NOT NULL,
    name_en      text,
    choose_count int,
    min_credits  numeric(4,1),
    UNIQUE (catalog_id, code)
);

CREATE TABLE elective_pool_course (
    pool_id   int NOT NULL REFERENCES elective_pool (id) ON DELETE CASCADE,
    course_id int NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    PRIMARY KEY (pool_id, course_id)
);

-- Prerequisites.
--
-- Real prerequisite rules are boolean expressions: "(CS140 or CS141) and
-- MATH201 and 90 completed credits". We model that as groups ANDed together,
-- with options inside a group ORed. A group with no options but a credit or
-- level threshold expresses "must have completed N hours".
CREATE TYPE prereq_kind AS ENUM ('prerequisite', 'corequisite', 'concurrent');

CREATE TABLE prerequisite_group (
    id                     bigserial PRIMARY KEY,
    catalog_id             int  NOT NULL REFERENCES catalog (id) ON DELETE CASCADE,
    course_id              int  NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    kind                   prereq_kind NOT NULL DEFAULT 'prerequisite',
    min_completed_credits  numeric(4,1),
    min_level              int,
    note_ar                text,
    -- Provenance matters here. If an LLM parsed a messy announcement PDF to
    -- produce this rule, we need to know, and we need to be able to show it.
    derived_from           source_kind NOT NULL DEFAULT 'sharepoint_plan',
    confidence             numeric(3,2) NOT NULL DEFAULT 1.0,
    needs_review           boolean NOT NULL DEFAULT false
);

CREATE INDEX prereq_group_lookup_idx ON prerequisite_group (catalog_id, course_id);

CREATE TABLE prerequisite_option (
    group_id           bigint NOT NULL REFERENCES prerequisite_group (id) ON DELETE CASCADE,
    requires_course_id int    NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    min_grade          text,
    PRIMARY KEY (group_id, requires_course_id)
);

-- Hand-curated course content. This is the moat: qeeem and unirate rate
-- professors, nobody describes what these 16 electives are actually like.
CREATE TABLE course_profile (
    course_id              int PRIMARY KEY REFERENCES course (id) ON DELETE CASCADE,
    summary_ar             text,
    summary_en             text,
    topics                 jsonb NOT NULL DEFAULT '[]'::jsonb,
    assessment             jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {"midterm":30,"project":30,"final":40}
    has_project            boolean,
    project_weight         int,
    math_intensity         smallint CHECK (math_intensity BETWEEN 1 AND 5),
    programming_intensity  smallint CHECK (programming_intensity BETWEEN 1 AND 5),
    theory_intensity       smallint CHECK (theory_intensity BETWEEN 1 AND 5),
    estimated_weekly_hours numeric(4,1),
    pairs_well_with        int[] NOT NULL DEFAULT '{}',
    pairs_badly_with       int[] NOT NULL DEFAULT '{}',
    advice_ar              text,
    curated_by             text,
    curated_at             timestamptz,
    source_note            text
);
