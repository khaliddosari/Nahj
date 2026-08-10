-- 004_offerings.sql
-- What is actually offered this semester, and who teaches it.
-- Fed by the human-authenticated Banner capture, so every row carries the
-- timestamp of the session it came from. Pages must show that timestamp.

CREATE TABLE term (
    code                text PRIMARY KEY,       -- Banner term code, e.g. '202510'
    name_ar             text,
    name_en             text,
    hijri_year          int,
    season              text CHECK (season IN ('first', 'second', 'summer')),
    is_current          boolean NOT NULL DEFAULT false,
    registration_opens  date,
    registration_closes date,
    sections_synced_at  timestamptz
);

CREATE TABLE instructor (
    id                serial PRIMARY KEY,
    canonical_name_ar text NOT NULL,
    canonical_name_en text,
    -- Diacritics stripped, alef/ya/ta-marbuta folded, titles removed.
    -- This is what fuzzy matching runs against. See nahj/normalize/instructors.py
    normalized_key    text NOT NULL UNIQUE,
    department        text,
    college_code      text DEFAULT 'CCIS',
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX instructor_key_trgm_idx ON instructor USING gin (normalized_key gin_trgm_ops);

-- The same professor appears as three different strings across Banner,
-- qeeem and unirate. This table is how we reconcile them, and `confirmed`
-- is how a human overrides a bad fuzzy match permanently.
CREATE TABLE instructor_alias (
    id             bigserial PRIMARY KEY,
    instructor_id  int  NOT NULL REFERENCES instructor (id) ON DELETE CASCADE,
    source         source_kind NOT NULL,
    external_id    text,
    raw_name       text NOT NULL,
    normalized_key text NOT NULL,
    confidence     numeric(3,2) NOT NULL DEFAULT 1.0,
    confirmed      boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source, external_id)
);

CREATE INDEX instructor_alias_key_trgm_idx ON instructor_alias USING gin (normalized_key gin_trgm_ops);
CREATE INDEX instructor_alias_unconfirmed_idx ON instructor_alias (confirmed, confidence)
    WHERE confirmed = false;

CREATE TABLE section (
    id              bigserial PRIMARY KEY,
    term_code       text NOT NULL REFERENCES term (code) ON DELETE CASCADE,
    course_id       int  NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    crn             text NOT NULL,
    section_number  text,
    instructor_id   int REFERENCES instructor (id) ON DELETE SET NULL,
    instructor_raw  text,                        -- kept even when matching fails
    campus          text,
    gender          text CHECK (gender IN ('male', 'female', 'mixed')),
    seats_capacity  int,
    seats_taken     int,
    seats_available int,
    status          text,
    observed_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (term_code, crn)
);

CREATE INDEX section_course_term_idx ON section (course_id, term_code);

CREATE TABLE section_meeting (
    id           bigserial PRIMARY KEY,
    section_id   bigint NOT NULL REFERENCES section (id) ON DELETE CASCADE,
    days         text,                           -- 'UMW' style day string from Banner
    begin_time   time,
    end_time     time,
    building     text,
    room         text,
    meeting_type text
);

CREATE INDEX section_meeting_section_idx ON section_meeting (section_id);
