# The Turso schema

**Status: approved by Khalid, 2026-12-07.** Drafted 2026-12-06. Since the port of 2026-12-07
(PLAN §9) it is `migrations/001_schema.sql`, the first migration of the SQLite series, unchanged
but for its header comment: `pnpm db:migrate` applies it and every query in `packages/db` reads
it. A change to it is a new numbered migration beside it, and still Khalid's. The 17 Postgres
migrations are to be archived now that the site runs on Turso. `pnpm test` runs `test/schema.test.ts`,
which loads the schema into libSQL in memory and checks every promise below, and the suites in
`packages/db/test` migrate a database in memory the same way.

## What it changes

**Departments and plans replace programmes and cohorts.** `college` and `department` are keyed on
the codes Banner's course listing prints for every college, so a department of any college fits
without a default. CS, IS and IT are three department rows with a `short_code`. `plan` replaces
`catalog`: it belongs to one department, has a status of draft, current or superseded, and has no
admission year. `stated_year` keeps the year the report prints, as a label for the edition.

**Prerequisites are per department.** `plan_course`, `elective_pool` and its courses,
`prerequisite_group`, `prerequisite_option` and `prerequisite_coverage` all hang off a plan, so a
rule Banner states once is written into each department's plan that holds the course.

**History is enforced by the database, not by the importer.** Triggers refuse any insert, update
or delete under a superseded plan, the deletion of any plan but a draft, and a current plan going
back to draft. A partial unique index allows one current plan per department. A new plan is
written as a draft, then the old one is superseded and the new one made current in one
transaction. An older plan imported for the record goes from draft straight to superseded.
Nothing cascades from `course`, so a course a plan names cannot be deleted from under it.

**A plan keeps what it printed.** `plan_course.title_ar` and `credits` hold the plan's own
words, so a superseded plan still reads as it did after a later plan or Banner changes the
course's row.

## SQLite conventions

- Every table is STRICT, so a value of the wrong type is refused rather than stored.
- Times are INTEGER milliseconds since the epoch, UTC. A JavaScript `Date` maps straight onto
  them, they sort, and STRICT guarantees the type. ISO text would read better in a shell, but a
  STRICT table would accept it in any format.
- Booleans are INTEGER 0 or 1, JSON is TEXT that must parse, and Postgres arrays become JSON
  arrays.
- Sources are rows in `source_kind`, because they grow: a new one is an INSERT. Every other
  vocabulary is a CHECK, because changing one rebuilds a table and they rarely change.
- `instructor` and `plan` use AUTOINCREMENT, so a deleted id never comes back naming someone or
  something else. An instructor's id is in their public URL. The schema's comment on `plan` also
  names a student's saved ticks, which since 2026-12-07 are filed under the department instead;
  a committed migration is not edited to say so.
- New indexes cover the reverse lookups pages make (what a course unlocks, which plans hold it,
  an instructor's sections), because Turso bills every row a query reads.

## Search

`pg_trgm` goes. `course_search` and `instructor_search` are FTS5 trigram indexes over text that
core folds when the row is written, and triggers keep them in step with their tables. A
substring of three or more characters is found by reading the index alone, where `LIKE '%...%'`
would read, and bill, every row. Ranking by similarity moves into core, which already has the
Indel ratio, applied to the candidates the index returns. `foldSearchText` in
`packages/core/src/search.ts` folds a row when it is written and a query when it is asked, so
the two cannot drift apart. A word shorter than three characters, which a trigram index cannot
find, is left out of the match, and a course query made only of such words is read as the start
of a code, which the code's own index answers, rather than searched for row by row.

## Left out on purpose

- The S5 tables (`app_user`, `course_review`, `student`, `student_course`, `recommendation`).
  They are designed with accounts, against whichever sign-in is chosen then.
- The views nothing reads (`elective_overview`, `section_with_instructor`, `prerequisite_readable`,
  `course_review_summary`, `course_profile_current`, `raw_snapshot_current`). Each comes back
  with its first reader.
- `unaccent` and `pgcrypto`, which nothing used.
- Course slides and anything an agent reads to suggest courses. Khalid plans a separate vector
  or document database for them (2026-12-07), not designed yet (PLAN §9).

## Checked

Checked on libSQL 3.45.1, through `@libsql/client` 0.18.0: the schema loads, every table is
STRICT, the trigram index finds Arabic substrings, and libSQL opens a connection with foreign
keys on.

Checked on the real database, 2026-12-07: `PRAGMA foreign_keys` over HTTP answers 1, so the port
can lean on `ON DELETE CASCADE`. Turso's docs for its new engine say foreign keys are off by
default, but Turso Cloud runs libSQL. The client switches them off only inside its own
`migrate()`.

## Ruled, 2026-12-07

- **Department keys** are Banner's department codes, with CS, IS and IT as short codes.
- **A rule that changes while a plan is current is overwritten**, as today. The raw snapshot
  keeps the old capture, and there is no table of past rules.
- **What counts as a new plan.** A report with a later stated year supersedes the current plan.
  One with the same year updates it in place, except that a same-year report that adds or drops
  courses stops and asks. The importer makes that call from `plan.stated_year`, so the schema
  needs nothing more for it.
