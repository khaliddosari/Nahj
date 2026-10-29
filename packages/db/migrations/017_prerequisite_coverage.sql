-- 017_prerequisite_coverage.sql
-- Which courses a source stated the prerequisites of, in each catalog, "none"
-- included.
--
-- Zero prerequisite_group rows cannot tell "the source says this course has
-- no prerequisites" from "no source has said anything about it", so every
-- reader took zero rows as the second, the reading that cannot overstate. It
-- also told a first-year that nothing in their plan was certainly open to
-- them, because the courses they can take first are the ones Banner says need
-- nothing. A row here is that statement: with no groups, the course has none;
-- without a row, nobody has said (Khalid, 2026-10-29).
--
-- One row per course and catalog, naming the source whose statement the
-- course's groups now are and when that source was captured.

CREATE TABLE prerequisite_coverage (
    catalog_id   int         NOT NULL REFERENCES catalog (id) ON DELETE CASCADE,
    course_id    int         NOT NULL REFERENCES course (id) ON DELETE CASCADE,
    derived_from source_kind NOT NULL,
    observed_at  timestamptz NOT NULL,
    PRIMARY KEY (catalog_id, course_id)
);
