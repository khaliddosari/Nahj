-- 015_course_banner_facts.sql
-- What Banner's course listing says about a course, beside what a plan says.
--
-- Nahj covers every college, and until now a course row knew nothing of its
-- college or department. These columns are read off Banner's listing and are
-- nullable with no default: a course no listing has described stays unknown
-- rather than being filed under whichever college we happen to display today.
--
-- Banner's credit and lecture hours are kept in their own columns instead of
-- overwriting `credits`. A plan and Banner can disagree, and which one is
-- right is for a person to say. The import reports every disagreement, and
-- `credits` stays whatever a plan put there.
--
-- `banner_term` and `banner_fetched_at` say which term's listing the facts
-- came from and when it was captured. An older capture never overwrites a
-- newer one, so importing the terms out of order cannot make a course older.

ALTER TABLE course
    ADD COLUMN college_code         text,
    ADD COLUMN college_name_ar      text,
    ADD COLUMN department_code      text,
    ADD COLUMN department_name_ar   text,
    ADD COLUMN banner_credit_hours  numeric(4,1),
    ADD COLUMN banner_lecture_hours numeric(4,1),
    ADD COLUMN banner_term          text,
    ADD COLUMN banner_fetched_at    timestamptz;

CREATE INDEX course_college_idx ON course (college_code, department_code);
