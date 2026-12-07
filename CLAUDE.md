# CLAUDE.md - working agreement for Nahj

Nahj (نهج) helps CCIS students at Imam Mohammad Ibn Saud Islamic University choose their
elective courses. It is an unofficial, non-commercial, volunteer project run by one person.

**CCIS is where it starts, not what it is.** The intent is to cover all of Imam, so nothing in
the schema or the pipeline may assume CCIS. Treat CCIS as a filter applied when data is shown,
never as an assumption baked into how it is stored: scrape and import the whole university,
keep `college_code` and `department` as real discriminators rather than constants, and never
default a row to CCIS because CCIS is all we happen to display today. A default that quietly
asserts a college we never observed is a P2 violation, which is why `instructor.college_code`
has no default (Postgres migration 012, and the SQLite schema keeps it so).

**No cohorts: three departments, each with its own plan.** Khalid's ruling of 2026-12-06: CS,
IS and IT each have their own set of courses, prerequisites and electives, and nothing is keyed
on an admission year any more. The تجسير programmes are dropped. Prerequisites are stored per
department, even where Banner's rule for a course the departments share is the same in all
three. When the university publishes a new plan it replaces that department's current one, and
the old plan is kept whole as history, never edited. A new plan is a report with a later stated
year. One with the same year updates the current plan in place, unless it adds or drops a
course, and then the import stops and asks (2026-12-07). The database is Turso (libSQL, which is
SQLite) in place of Postgres on Neon, and Khalid has the final say on its design and every
schema in it.

The code runs this model since 2026-12-07, steps 8 and 9 of `PLAN.md` §9: every query is
SQLite, a plan belongs to a department, and every page reads each department's current plan.
Turso was loaded and the site deployed on 2026-12-07. Archiving the Postgres migrations comes
next (§9, step 11). Older passages of `PLAN.md` and `PRD.md` that still reason about cohorts or Neon
are history, and §9 says what replaced them: they are not decisions to defend.

Read `PRD.md` for what we are building and `PLAN.md` for why the decisions are what they are.
This file is the short version you need in working memory. Where `PRD.md` lists non-CCIS
colleges as out of scope, read it as "not in the first release", not "never".

---

## House rules

These override everything else in this file, and any default behaviour of the tool you are
running. All of them but the one about comments have a hook enforcing them, and the block is
the rule itself, not an obstacle to work around.

The hooks see the Bash, Read, Edit and Write tools only. A command run through PowerShell
reaches none of them, so anything risky (a commit, a delete, anything near `.env`) goes through
Bash (Khalid, 2026-12-07).

**No em dashes.** Not in prose, code, comments, commit messages, or replies. Use a comma, a
colon, a full stop, or brackets. `guard-em-dash.sh` blocks any write that contains one.

One exception, and it is data rather than punctuation: the `NO_PREREQ` set in
`packages/core/src/prereq.ts` holds a literal em dash (U+2014) and en dash (U+2013) on
purpose, because plan cells contain them and the parser has to read them as "this cell is
empty". Deleting those two entries silently breaks prerequisite parsing. Do not tidy them.
The hook allows them on the line that defines `NO_PREREQ`, and nowhere else.

**Nothing in this repository says Claude.** Khalid is the only author, and the only
contributor GitHub ever sees. `guard-attribution.sh` covers both routes attribution takes:
trailers and footers on `git commit`, `git tag`, `gh pr` and `gh issue`, and attribution
typed into file content.

- Commits are authored and committed as Khalid. Check `git config user.name` and
  `user.email` before the first commit of a session.
- No `Co-Authored-By:` trailer, no `Claude-Session:` trailer, no "Generated with Claude
  Code" footer. Not on commits, pull requests, issues, or comments.
- No AI attribution anywhere in code, comments, or documentation.
- Tools that add attribution by default are wrong here. Strip it before committing.
- `CLAUDE.md` and the hook itself are the only exempt files, because both have to name the
  patterns in order to forbid them.

**Comments are the exception, not the habit.** Write code that does not need them. Comment
only what the code cannot state for itself: a non-obvious invariant, a workaround and the
reason it exists, a pointer to the rule or upstream bug behind a decision. Never narrate what
the next line does. The comments already in `.claude/hooks/` and `packages/core` are the
standard to match.

**Never push.** Khalid runs every `git push`, without exception. Commit locally, say what is
ready, and stop there. Do not push, do not create or delete remote branches, do not open pull
requests. `guard-bash.sh` blocks every push, not just the dangerous ones, because there is no
push this hook should let through.

**Docs ship with the change, not after it.** Khalid revises decisions mid-session, and the
commit tends to land before the prose catches up. `guard-doc-drift.sh` refuses a `git commit`
whose staged changes would leave `CLAUDE.md` or `README.md` describing a repo that no longer
exists. It is aimed at you: hooks only see tool calls, so Khalid's own commits never reach it.

It blocks two ways, and the second is the important one.

**Mechanical checks**, which catch drift with a literal identifier behind it: every
`package.json` script appears in Commands, every `.env.example` variable appears in
Environment, every new workspace package appears in Layout, no doc still names a column a
staged migration renames, and a hardcoded test count still matches the suite. These block until
you actually fix them.

**A review gate**, which fires once per distinct set of non-doc changes and is the standing
instruction, not a formality. Most drift has no identifier behind it: a decision gets revised,
the prose keeps describing the old one, and nothing can grep for that. Migration 010 is the
case in point, where CLAUDE.md called unirate a five-point scale when it publishes percentages
and not one identifier had changed. So when the gate fires, genuinely reread the parts of
`CLAUDE.md` and `README.md` your change touches, and `PRD.md` or `PLAN.md` if it alters a
decision either records. Update what no longer matches, stage it, and run the commit again. The
gate clears itself for that change, and staging a doc edit does not re-arm it.

Retrying without having read anything is the one way to defeat this, and it defeats the whole
point. Like the four rules above, the block is the rule and not an obstacle to route around:
do not edit the hook to get past it. If a check is genuinely wrong, say so and let Khalid
decide.

It errs toward firing. A hook runs before its command, so on the usual
`git add X && git commit` the index still holds the previous state, and the hook reads the
working tree instead: it can therefore name a file this particular commit will not include.
It also matches on the phrase `git commit`, so a `sed` or heredoc quoting it will trip the
gate. Both are the safe direction for a guard, and both clear on retry.

---

## The eight invariants

These are not style preferences. Each one has a hook or a test enforcing it, and a reason a
student gets hurt if it is broken.

**P1 - A wrong prerequisite is the worst possible bug.**
Telling a student they are eligible for a course registration will reject destroys trust
permanently and sends them to the registrar with a broken schedule. Anything the parser cannot
read is stored with `needs_review = true`. It is never dropped and never assumed satisfied.
`evaluate()` returns `uncertain[]` and the UI shows it.

**An absent rule set is not an empty one.** `evaluate([], ...)` means the source said this
course has no prerequisites, and renders as a confident "eligible". `evaluate(null, ...)` means
nobody has loaded prerequisites for this plan, and renders as "uncertain" however much the
student has completed. They are separate values rather than a flag so the type system makes a
caller choose. This is live rather than theoretical: the 1447 plan carries no prerequisite
column at all. Banner's own prerequisite table does, per course, and `nahj banner prereqs`
writes it into every current plan that holds the course; anything no capture covers stays
`null`. A new current plan starts with no rules at all, so the command is run again for it.

Zero group rows cannot hold that distinction, because both are no rows. So `normaliseSyllabus`,
`normaliseSchedule` and `normaliseBannerPrerequisites` all write an unknown as a
`prerequisite_group` carrying no options, no
credit threshold and no level threshold, with `needs_review = true`. Nothing about it can be
satisfied, which is the point: the course stays out of every eligible list and sits in the
queue until a human looks. Never write a course's prerequisites as zero rows unless the source
said there are none.

What zero rows cannot say, `prerequisite_coverage` does (Khalid's ruling of 2026-10-29, first
in Postgres migration 017). The Banner import records every course its capture covered, "none"
included, and a reader returns an empty rule list only for a covered course: `planPrerequisites`
maps it to `[]`, `coursePrerequisites` returns its plan with no groups and `coveredBy` naming the
source, and `/plan` reads it as available. A course nobody covered still has no rows and no coverage,
and every reader still takes it as `null`, "not recorded", the safe direction. In the 1447 CS
plan that opens the 41 courses Banner says need nothing, CS1111 and the other level-1 courses
among them, so a student with nothing ticked sees 41 available rather than none. Only Banner
records coverage so far: a schedule or syllabus "none" still reads as not recorded. And since a
course Banner said has none has no group to mark it, the importers find it by its coverage row
when they leave Banner's rules alone.

`walkPrerequisites` marks a chain "at least" where the quickest way through runs via a course
this plan does not hold, so the chain is a floor: CS1220's rule is "CS104 or CS1100", an old
number under another name beside the current one. Verdicts are unaffected, because
`evaluate()` is satisfied by whichever option a student passed.

**A rule can parse cleanly and still point nowhere.** The transit syllabi require CS 242,
CS 364 and CS 393, none of which that document describes, and each is one digit from a real
course. They are reported, on `SyllabusCourse.danglingPrerequisites`, and never corrected to
the course they probably meant. Correcting one would be a guessed prerequisite, which is this
invariant broken in the way that is hardest to see afterwards.

The same thing happens a level up, to the course a rule hangs off rather than the rule: the
schedule sheet lists ENG 1040 and the plan lists ENG 1050, same Arabic title, same credits, one
digit apart. `planCourseCodes` is how an importer finds out, and `nahj schedule import`
names every such course rather than skipping it quietly. A course with no prerequisites
produces no group at all, so nothing further down the chain can see it go missing.

Banner's table does it with old plans' numbers: CS1474 requires CS1372, under the name the 1447
plan gives CS1472. **An old number under the same name is the new course** (Khalid,
2026-12-07), so `normaliseBannerPrerequisites` reads CS1372 as CS1472, and the page says Banner
printed the other. The subject has to match, and one course of the plan alone may carry the
name. It never loosens a rule: beside a number the plan holds, an old one is only dropped where
it is that course's twin, and none is renumbered into the course itself, or into a course
another requirement of the same rule asks for. Without that IS1497 would lose its seminar,
since IS401 carries IS1290's name. A requirement still offering no course of the plan is
flagged, never rewritten to what it probably means: CS1446 and CS1448 ask for CS1344, and
nothing in the 1447 CS plan carries its name.

**A rule that mixes و and أو without brackets is refused, never read.** Which binds first is not
on Banner's page, and the two readings admit different students: IS 1497 ends "1290 و 1390 أو
401", and one reading lets an old-plan student in with 401 alone while the other turns them
away. `parseBannerPrerequisites` leaves such a rule unreadable and chooses no precedence, ever.
A reading Khalid has given for one course lives in `BANNER_RULINGS`
(`packages/core/src/banner-rulings.ts`), applied only when the caller passes the course code,
keyed on the course and on the rule exactly as the parser prints it, so a rule Banner changes
goes back to being refused. It must account for every row once. A ruling is his word for that
course, shown as a person's reading, and never a rule the parser applies to the next one. IT 1392
and IS 1497 are the two there are.

**A course not yet settled is held.** `REVIEW_HOLDS` (`packages/core/src/review-holds.ts`) names,
per department, the courses that read as uncertain until Khalid has vetted them, whatever Banner
says: IT1494, IS1486 and, for IT, CS1242 (2026-12-07). `normaliseBannerPrerequisites` keeps
Banner's requirements and adds one nothing meets, so a held course is never shown as open. A hold
goes in or out only on his word, and takes effect at the next `nahj banner prereqs`.

**A minimum grade has a letter only where one is known.** Banner prints 60, which Khalid has said
is a D, a bare pass. `BannerCondition.minGradeLetter` carries that beside the printed number, and
no other number is given a letter. `evaluate()` reads letters and `gradePoints("60")` is null, so
a number passed through unchanged would never be satisfied, and a minimum with no letter is a
requirement of unknown strength: it must not be dropped and must not be read as a pass.

**P2 - Never invent, always attribute.**
Every fact on a page carries `source_url` and `fetched_at`, and the UI renders them. If you
cannot say where a number came from, it does not go on the page.

**P3 - No blended scores.**
"99.8% on unirate across 31 reviews, 3.8 on qeeem across 22." Never one merged number. The two
sites use different scales over different populations. There is deliberately no aggregate
column in the schema - do not add one.

unirate's figure is a percentage, read off the live site. qeeem's scale has not been confirmed
against anything yet, so the second number is a placeholder until a scraper reads a real one.

The UI enforces this as much as the schema does: `RatingList` renders one card per **profile**,
each with its own figure, scale, review count, link and read date, and there is no component and
no query field that could hold a combined number. Add one and something will populate it.

Per profile rather than per source, because a source can hold several pages for one person.
unirate's full run does for 155 of them, five of them three or four times.
`instructor_rating_current` is keyed on `external_id` as well (since Postgres migration 014), so
all of them show; before that, one vanished and which one was arbitrary. A card per page is the honest render, and averaging them
would invent a figure no page publishes.

Everything is stored in percent: `instructor_rating.score_percent` is 0..100 with a CHECK, and
`raw_score` / `raw_scale` keep exactly what the source published. `course_review` held its four
scores in percent the same way on Postgres, and comes back with accounts at S5: the Turso schema
leaves the S5 tables out until then. Restating one source's own figure in a common unit is
not blending. Merging two sources into a single number is, and that is what stays forbidden.

**P4 - No university credentials, ever.**
There is no column for one and there never will be. Banner data is captured by Khalid, never by
Nahj: he signs in himself, does the 2FA himself, and the course and section listings reach this
repo as dated files, from a scraper he runs outside it. That scraper keeps its own login state,
which is why it does not live here. Nothing in this repo logs in, and no session, cookie, or
credential is ever stored in it, in a database, or in a file under it.

**P5 - Deterministic code decides; the model explains.**
`packages/core` decides what a student is eligible for and produces the ranking. The model
writes prose, never sees a course the student cannot take, and its output is filtered against
the eligible set before display.

**P6 - Degrade honestly.**
No data renders as "no data yet," never as a confident guess. Stale sources show their age.
A source that has not refreshed in 30 days gets a banner.

The unirate capture is what this looks like in practice: 125 of the first capture's 714
instructors, and 507 of the full run's 3,738, show "0%" on a page nobody has rated, and that
is not a score of zero. They are stored with a null
`score_percent`, a `review_count` of 0, and `raw_score` still holding the "0%" the site
printed, so the reading stays auditable and no professor gets a made-up zero on their page.

Two timestamps, two different questions, and they are not interchangeable. `fetched_at` on a
`raw_snapshot` row answers "when was the content we are showing published": the dedupe index
means an unchanged page is never re-inserted, so it moves only when the content itself moves.
The staleness banner asks the other question, "is the pipeline still alive", and reads
`source_freshness`, which is built on `scrape_run` and records when we last looked. Driving the
banner off `fetched_at` would flag a plan page that is correct and simply has not changed all
semester.

**P7 - The site works logged out.**
Login buys persistence and the ability to contribute, not access.

**P8 - Cheap by construction.**
Every LLM surface has a non-LLM fallback. The product must remain usable with the budget at
zero.

---

## Layout

```
apps/web/              Next.js 15 App Router. RTL, Arabic-first, mobile-first.
                       Tailwind v4 with the navy glass theme. Provenance and
                       freshness are shared components used on every page,
                       and every page of plan data says which department's
                       plan it shows and the year that plan states.
                       `/plan` is the one client component: a student's ticks
                       stay in the browser, so the page is held like any
                       other, and every verdict on it is core's.
                       `/api/revalidate` is the one route that is not a
                       page: an import's word that the database changed.
packages/core/         PURE. No DB, no network, no LLM. Source-text folding,
                       PDF geometry, plan-table, syllabus and schedule-sheet
                       reconstruction, plan and prerequisite normalisation,
                       which programme is which department's plan,
                       prerequisite parsing, reading Banner's prerequisite
                       table, its old numbers by name, the rulings on the
                       rules it refuses and the courses held for review,
                       eligibility, walking the prerequisite graph,
                       Arabic name folding, folding text for search,
                       telling a title a report cut short from a
                       different one, scoring.
                       This is where correctness lives, and it carries the
                       tests to match.
packages/db/           The libSQL client, the migrator, typed queries, and the
                       plan, instructor and Banner course, section and
                       prerequisite importers, all in SQLite's dialect.
                       `turso/migrations/` is the one source of truth: its
                       first file is the schema Khalid approved on
                       2026-12-07. `migrations/` keeps the 17 Postgres ones,
                       which no longer run, until they are archived.
packages/pipeline/     Scrapers and normalisers. CLI run by GitHub Actions.
packages/llm/          Thin OpenRouter client + typed model registry + output schemas.
course_profile table   Hand-curated, one row per course. THE PRODUCT. Written only by
                       Khalid (directly, via the intake form, or via approved bot submissions).
                       Every write is versioned in course_profile_revision, never overwritten.
.claude/hooks/         The enforcement mechanisms for the invariants above.
```

**`packages/core` must never import from `packages/db`, `packages/llm`, or anything that does
I/O.** If a function there needs a database connection to be tested, the design is wrong.
Pass data in, get a result out.

---

## Commands

```bash
pnpm dev                                 # Next.js dev server
pnpm test                                # every suite, no DB server, no network: the
                                         # database ones migrate libSQL in memory
pnpm typecheck                           # tsc --noEmit across the workspace
pnpm db:migrate                          # apply pending migrations to TURSO_DATABASE_URL
pnpm db:status                           # freshness, counts, storage, churn, LLM spend
pnpm lint
pnpm build                               # typecheck the packages, next build the web app;
                                         # needs TURSO_DATABASE_URL, since four pages prerender
pnpm nahj help                           # the command table, generated from it

# Declared in packages/pipeline/src/commands.ts. `nahj help` is generated from
# that table, so it cannot drift from what the router dispatches on. A command
# that is declared but not built yet exits 1 and names the stage it waits on;
# an unknown command exits 2. A CI step can tell those apart.
#   nahj plan read <file.pdf> [--verbose]   built: parses a plan capture,
#                                        normalises it per programme, and checks
#                                        it against the totals the report states
#                                        about itself. Touches no database.
#   nahj syllabus read <file.pdf> [--verbose]   built: parses an ABET syllabus
#                                        capture, which covers 1445 and transit
#   nahj syllabus import <file.pdf> --department <code> --year <year> [--dry-run]
#                                        built: writes those rules into the
#                                        department's current plan, if it states
#                                        that year. None does: the transit
#                                        programmes are dropped, and a 1445 plan
#                                        would be history, which is never edited
#   nahj schedule read <file.xlsx> [--sheet <name>] [--verbose]
#                                        built: the two-semester schedule sheet,
#                                        the department's 1447 CS rules, which
#                                        Banner's table replaced on 2026-10-13
#   nahj schedule import <file.xlsx> --department <code> --year <year>
#                       [--sheet <name>] [--dry-run]
#                                        built: writes that graph into the
#                                        department's current plan, if it states
#                                        that year, replacing rather
#                                        than appending, and says which courses
#                                        the sheet names that the plan does not.
#                                        A course whose rules came from Banner
#                                        keeps them, and is named
#   nahj plan import <file.pdf> --year 1447 [--department <code>] [--update]
#                    [--captured <date>] [--dry-run]
#                                        built: the year is given AND checked
#                                        against the page, a capture whose blocks
#                                        do not reconcile is refused before
#                                        anything is written, and each
#                                        department's own programme becomes its
#                                        plan: a later year supersedes the
#                                        current one, the same year updates it,
#                                        and a same-year list that adds or drops
#                                        a course stops unless --update. Refuses
#                                        a department whose Banner codes are not
#                                        in packages/core/src/departments.ts. The
#                                        plan is dated now unless --captured
#                                        says when the report was taken
#   nahj scrape all|plans|qeeem|box
#   nahj unirate import <file.json> [--captured <date>] [--dry-run]
#                                        built: unirate is captured by hand, like
#                                        Banner, and imported as a dated file.
#                                        Reads the original capture, and the
#                                        newer scraper's bare array, whose
#                                        capture time is the file's own date
#                                        unless --captured says otherwise.
#                                        Nothing here logs in
#   nahj normalize plans --year 1447
#   nahj review instructors|prereqs      built: prints a queue with the
#                                        context to decide, read-only; the
#                                        prerequisite queue holds the current
#                                        plans' flagged rules. An
#                                        instructor ruling is applied by adding
#                                        it to UNIRATE_SAME_PERSON and
#                                        re-importing. A reading of an
#                                        unbracketed Banner rule goes in
#                                        BANNER_RULINGS; applying any other
#                                        prerequisite decision is not built
#   nahj banner courses <file.json> --term 144810 [--captured <date>] [--dry-run]
#   nahj banner sections <file.json> --term 144810 [--captured <date>] [--dry-run]
#                                        built: Banner is captured by hand,
#                                        a course listing and a section
#                                        listing per term, and imported as
#                                        dated files. Courses first. Every
#                                        college, never only CCIS. Nothing
#                                        here logs in
#   nahj banner prereqs <file.json> --term 144810 [--captured <date>] [--dry-run]
#                                        built: Banner's prerequisite table, the
#                                        rules registration checks, into every
#                                        current plan holding the course.
#                                        Replaces what older sources said, "none"
#                                        included, records which courses it
#                                        covered so that "none" reads as none,
#                                        reads an old number under the same name
#                                        as the plan's course, so run it after
#                                        banner courses, flags a requirement the
#                                        plan's own courses cannot meet, and
#                                        holds the courses in REVIEW_HOLDS. The
#                                        dry run reads the plans to show these
#   nahj profile edit CS3320             versioned in course_profile_revision
#   nahj site refresh                    built: tells the deployed site the
#                                        database changed, as every command
#                                        that writes already does when it is
#                                        not a dry run. For a write no command
#                                        made, such as a term's instructor links
```

Workspace package names are `@nahj/core`, `@nahj/db`, `@nahj/pipeline`, `@nahj/llm`, and
`@nahj/web`. The hooks match on command patterns and file paths rather than package names,
so renaming a package does not mean editing `.claude/hooks/`.

---

## Environment

`.env` is never read by you - it is hook-blocked, and `.env.example` is the documentation.
These are the variables that change behaviour:

| Variable | Notes |
|---|---|
| `TURSO_DATABASE_URL` | `libsql://` is the Turso database, and the hooks treat anything but a `file:` or `:memory:` address as production and block destructive commands while it is set. A relative `file:` address names a file at the repo root, whichever package opens it. A variable already set wins over `.env`, so a `file:` address in front of a command keeps it off Turso. README, Deploying. |
| `TURSO_AUTH_TOKEN` | Empty for a `file:` address. The full-access token lives only in `.env` on Khalid's machine, because the imports write; Vercel and the keep-alive job hold a read-only one, because neither writes. |
| `OPENROUTER_API_KEY` | |
| `LLM_MONTHLY_BUDGET_USD` | Hard cap, checked against `llm_call` before every request. A bug in a loop must cost cents, not the balance. |
| `MODEL_EXPLAIN` / `MODEL_DRAFT` / `MODEL_TRANSCRIPT` | One string each. Nothing else in the codebase knows which provider is in use. |
| `USER_AGENT` | Sent on every scraper request. A bare product token: no name, no handle, no repo link, no contact address. Nothing Nahj sends another site identifies Khalid or routes back to him, and that holds for every header on every outbound request. PLAN §4.8. |
| `REQUEST_DELAY_SECONDS` | ≥ 1.5. qeeem and unirate are volunteer projects too. |
| `SITE_URL` | Where the site is served from, used by `robots.txt`, the sitemap and canonical URLs. Not `NEXT_PUBLIC_`: Next inlines those at build time, and a runtime-only address would publish a sitemap link to localhost. |
| `REVALIDATE_SECRET` | Held by the site and passed to the CLI, long and random. Every command that writes, and `nahj site refresh`, posts it to `SITE_URL`'s `/api/revalidate`. A site without one refuses every caller; a CLI without one tells no one, says so, and leaves the pages to the hour. A failed refresh never fails the import before it. |

Operational tables you will see in queries: `scrape_run` (one row per pipeline run, with
status and stats), `raw_snapshot` (append-only, content-hash deduped), `llm_call` (cost
tracking), `instructor_alias` (the human review queue for name matching).

---

## How to work here

**Migrations are immutable once committed.** Changing the schema means a new numbered file.
Editing an applied migration breaks the checksum and the next `db:migrate` refuses to run,
days later, somewhere else. Hook-blocked.

**Two series, and only one runs.** The migrator applies `packages/db/turso/migrations/`, whose
`001_schema.sql` is the schema Khalid approved on 2026-12-07. The 17 Postgres migrations in
`packages/db/migrations/` predate the move and no longer run anywhere. They are to be archived
now that the site runs on Turso (Khalid, 2026-12-07), and until that is done leave them where
they are and untouched: the rule above still holds for both series, and the hook guards both.

**Write the test first for anything in `packages/core`.** Not dogma - those functions have
exactly one correct answer and the tests are cheaper than the bug. For the scorer specifically,
the golden set of ten student profiles is written before the implementation.

**Parsers beat models on structured input.** A parser cannot invent a course code that looks
plausible. An LLM can, and will, and it will look right. Use a model only where the input is
genuinely unstructured: transcripts, messy announcement PDFs, and free-form reasoning.

**Store raw first, parse second.** Every scraper writes a content-hashed snapshot before
anything is normalised, so a parser bug is fixed by re-running normalisation rather than
re-scraping the university.

**Pages are held for an hour, or until an import says otherwise.** Every page but the two
searches is cached with `revalidate = 3600`, and the searches hold their reads through
`apps/web/src/lib/cached.ts` under one tag. Every command that writes then tells the site, by
posting `REVALIDATE_SECRET` to `/api/revalidate`, which marks every page and read stale, so an
import shows on each page's next visit. The hour stays as the backstop: it is what still
rebuilds the staleness banner when nothing is imported for a month, and what brings the site
round when an import could not reach it. Never catch a failed read into a fallback on a
cached page: a rebuild that throws leaves the last good page in place, while one that catches
caches the fallback for the hour. The data cache stores JSON, so a Date read through it comes
back a string and has to be turned back into one.

**Link prefetching is off everywhere.** Next prefetches every link
that scrolls into view, one CDN request each, and Vercel's free plan allows 1,000,000 of those a
month, after which the site is locked for 30 days. By a rough estimate, with the course and
instructor lists and the prerequisite graph prefetching, 5,000 students would spend that in a
registration week. So every link goes through `apps/web/src/components/link.tsx`, which sets
`prefetch={false}` and takes no `prefetch` of its own, and importing `next/link` anywhere else is
a lint error (Khalid, 2026-12-06). A page is fetched when its link is tapped instead. It stays
off for now, and he will decide later whether some links get it back (2026-12-07).

**Arabic needs care.** Normalise alef variants (ا أ إ آ), ya/alef-maqsura (ي ى), ta marbuta
(ة ه), tatweel, tashkeel, and Arabic-Indic digits (٠-٩) - once, at the boundary, in one tested
function. Course codes arrive as `عال 1110`, `عال١١١٠`, `حاسب 140` and `CS1110` and are the
same thing. The alias map is the single place that knowledge lives.

**A canonical code is not always Latin.** The map sends the CCIS subjects and the service
subjects to Latin (عال to CS, احص and STA both to STAT, فيز and PHY both to PHYS), because two
documents agree on those. The 25 non-CCIS prefixes the 1447 report prints map to **themselves**,
because no Latin rendering of ترخ or جمع exists in anything we hold and inventing one would key
a course on a string no other source will ever print. Seven of those subjects are where the CS
free electives come from, so this is not a corner. It is an explicit list, not a fallback: an
Arabic prefix nobody has seen in a real plan is still rejected rather than guessed.

That holds for free text, which is where a token is only a subject if a plan has used it as one.
A subject read from a structured Banner field, the subject column of its course and section
listings or of its prerequisite table, goes through `bannerSubject` instead, which also accepts
every subject Banner's own list prints (`banner-subjects.ts`, 152 of them) and maps it to itself,
because Nahj covers every college. Free text is deliberately not given that trust: Banner's `نظم`
is الأنظمة and its `تقن` a computer diploma, while a CCIS plan note writes "نظم 2210" for نظم
معلومات, so `canonicalSubject` still refuses both and "نظم 2210" in a cell stays unparsed instead
of becoming a law course. A subject a later term adds is rejected by the importers, and named in
their reject log, until it is added to the list.

A source rarely hands over the characters a plan was typed in, and that damage comes before
any of the folding above. A PDF stores the glyph it painted, so `pdftotext` returns `عال` as
presentation forms outside the Arabic block, with bidi embedding controls sitting between the
subject and the number where a pattern expects whitespace. `foldSourceText` in
`packages/core/src/text.ts` is that boundary, and `canonicalSubject` and `parsePrerequisites`
both run it first. Its tests use codepoints captured from the real 1447 plan rather than
hand-written ones. Without it every course code in every Arabic source reads as unparseable,
which fails safe and is still useless.

**A term is two files, and the import is additive.** Each term Khalid brings a course listing
and a section listing from his own scraper, which stays outside this repo because it keeps a
login state. `nahj banner courses` runs first, then `nahj banner sections`, both with `--term`.
Importing a file twice leaves what one import would, and every row is written raw, one snapshot
per subject, before anything reads it. A course keeps the facts of the newest listing it has been
in, an older capture never overwrites a newer one, nothing is deleted when a later capture omits
it, and `is_current` is never set by a file. `course.title_ar` and `credits` stay what a plan
set, with Banner's own hours beside them in `banner_credit_hours`, and every disagreement is
reported for a person to settle. A section's instructor is a name as printed in `instructor_raw`;
the importer never writes `instructor_id`.

One kind of title is not a disagreement. The 1447 report cuts long titles at its cell's edge,
mid-word as often as not (جغر1104 is "مدخل إلى النظم المعلومات الجغر"), and the PDF holds only
what was painted, so the cut is the report's, not the parser's. Where a plan's title is the
beginning of Banner's for the same code, `isClippedTitle` says so, Banner's full title is kept,
and the import reports it as a completion; a later plan import leaves it whole rather than cutting
it again. That is 18 courses in the 1447 report. A title that differs in any other way, as
MATH1112's "التفاضل والتكامل التطبيقي ١" does from Banner's "حساب التفاضل والتكامل التطبيقي 1", is
still the plan's and still reported.

Banner's prerequisite table is a third file, made by a capture tool that also stays outside
the repo, and `nahj banner prereqs` reads it. Its rules are per course, so the same rules reach
every current plan holding the course, each checked against that plan's own courses, and each
department's plan keeps its own copy (2026-12-06).

**Ask before assuming a fact about the university.** Which plan a student is held to, whether
a course is still offered, which page holds the current plan - these change and are not
guessable. When in doubt, flag it for Khalid rather than picking a plausible value. The Banner
codes in `packages/core/src/departments.ts` are the same kind of fact: a code left null there
is one he has not given, and the plan import refuses rather than guess it.

Two of those are now answered. **A year that publishes no plan gets none:** the department
applies the newest published plan to the incoming cohort, which today is 1447's, so 1448
students are on the 1447 plan and nothing should create an empty one for 1448. And **the 1447 prerequisites come
from Banner's own table**, not the plan report, which has no prerequisite column at all. The
two-semester schedule sheet was the source for CS until Khalid ruled on 2026-10-13 that
Banner's table, the one registration checks, replaces it wherever both exist. The importer
holds that line: a later schedule or syllabus import leaves a course's Banner rules alone.

---

## Things that are settled, please do not relitigate

| Decision | Why |
|---|---|
| TypeScript everywhere, not Python + TS | One unpaid maintainer. See PLAN §4.1. |
| No LangChain | Three LLM call sites. A framework is a maintenance tax here. PLAN §4.6. |
| $0 a month, on Vercel and Next.js | Khalid, 2026-12-06. The site must take heavy traffic through caching and Vercel's scaling, and an import must show on the site as soon as it lands. Vercel and Next.js are fixed; anything else, the database included, is chosen to meet that for free. An import shows at once: it tells the site, which rebuilds each page on its next visit (2026-12-06). |
| Turso for the database, on its free plan, replacing Neon | Khalid, 2026-12-06, after weighing Cloudflare D1, Supabase and staying on Neon. It is SQLite (libSQL), reached over HTTP from Vercel's functions and from the CLI, and it lives in Frankfurt (`aws-eu-central-1`), where Vercel's functions run too (`fra1`, set in `apps/web/vercel.json`; Khalid, 2026-12-06). A free database is archived after 10 days with no activity and stays so until someone unarchives it, so `.github/workflows/keep-alive.yml` reads one row every three days with a read-only token (running since 2026-12-07). The code speaks libSQL since 2026-12-07 (PLAN §9, step 8), and Turso was loaded and the site deployed that day. PLAN §4.5 records the Neon reasoning this replaces. |
| GitHub Actions, not Vercel Cron | Vercel Hobby caps function duration at 60s; a full scrape exceeds it. PLAN §4.13. |
| No realtime database | Nothing here is realtime. Plans change yearly, sections per semester. PLAN §4.5. |
| Banner is captured by Khalid, never by Nahj | SAML + RSA two-step on every login, no unauthenticated endpoint. Khalid signs in and the listings arrive as dated files from a scraper he runs outside this repo, so no login state ever enters it. The capture tools are external, and Nahj gets no capture command (Khalid, 2026-12-07). PLAN §4.2. |
| Blackboard is never scraped | robots.txt, SSO, lecturer-owned material. Official course spec PDFs are the substitute. |
| Auth ships at S5, not S1 | The core product does not need an account. PRD P7. |
| `deepseek-v4-flash` and `-v4-pro` are text-only | Vision needs a separate model with `vision: true` in the registry. PLAN §4.3. |
| Instructors' Banner ids and email addresses are never stored | The sections file carries both for every instructor, and Nahj has no use for either. `stripStaffIdentifiers` removes them before anything is written, raw snapshots included, and the normaliser never reads them. A name is all that is kept. |
| The site never says who made it | The rule behind `USER_AGENT`, applied to everything Nahj publishes: no name, handle, repo link or contact address on any page, in any header, or in any URL a page makes the browser fetch. One exception, Khalid's of 2026-10-29: the Thmanyah fonts load from the jsDelivr URLs the house skill uses, which carry his GitHub handle, because the house face is not negotiable and its licence rules out serving it from the site. Nothing else may. |
| `/plan` decides nothing and keeps nothing on a server | Every verdict on it is `verdict()` over `evaluate()`, and `apps/web/src/lib/plan.ts` only maps rule rows and ticks into them. A tick is "passed", the weakest pass (a D, which meets every 1447 minimum), or "taking now", a pass for next term only and marked so. Hours are the ticked courses' credits, a level is asked only where a rule reads one (none does yet), and ticks stay in localStorage per department, never in a URL. Khalid, 2026-10-29. They carry over to the department's next plan (2026-12-07): a tick on a course that plan does not list is kept but never counted. |
| Every elective gets a course profile | Khalid, 2026-12-07. Departmental, college free and university electives alike, so 54 courses in the CS plan alone, not the 16 the early documents counted. |

---

## What to hand back to Khalid rather than decide

- The database design and every schema in it (2026-12-06): draft and propose, never decide.
  `packages/db/turso/migrations/001_schema.sql` is the schema he approved on 2026-12-07, a
  change to it is a new migration and still his, and `packages/db/turso/README.md` records what
  he has ruled on it
- The Banner codes in `packages/core/src/departments.ts`, and which programme a report prints
  is which department's plan: a guessed code files a whole plan under the wrong department
- Elective scorer weights - they encode a judgement about what "good for this student" means
- Whether a flagged prerequisite rule is correct - read it, do not guess it. The readings he
  has given for rules Banner prints without brackets live in `BANNER_RULINGS`, one course at a
  time, and a ruling goes in only on his word. So does a course held in `REVIEW_HOLDS`, and so
  does lifting one
- Whether an instructor alias match is the same person, **except** where Khalid has already
  ruled: two profiles from one source whose names fold to one key are one person whenever each
  states a department, whether or not the departments match (2026-10-13; until then only a
  matching department merged). A page that states no department still waits. His rulings on the
  rest live in `UNIRATE_SAME_PERSON` (`packages/core/src/unirate-rulings.ts`), keyed on unirate's
  doctor keys and applied on every import. A ruling goes in that list only on his word. He has
  also ruled where such a person is filed: under the department their pages hold the most
  reviews in, a tie staying on the first page's. He named the department with the latest reviews
  as well, and ruled on 2026-12-07 that the count wins where the two disagree. And on
  2026-10-13, for Banner's sections: a
  section's first-listed name that folds to exactly the name of an instructor Nahj holds is that
  instructor, and a name like no one's becomes an instructor of its own, with no department or
  college asserted. A name only similar to someone's (a score of 82 or more), or one whose parts
  all sit inside someone's name or contain it, is read case by case by a model on his
  instruction, because no matcher can tell a dropped family or middle name from a different
  person. A "same" given with high confidence is merged, and its alias carries confidence 0.90
  where a folded-name match carries 1.0; a "different" becomes an instructor of its own;
  anything else waits for him. Term 144810's sections were linked this way on Turso on
  2026-12-07, by a script kept outside the repo, not by a command; a later term's sections stay
  unlinked until it is done again. A name that differs from someone's only by ال or a space can
  score under 82, so the rule would read it as new: the 38 found that day wait for him beside the
  63 the reading could not settle. The course page links only the first-listed name, the one the
  ruling covers, and shows every other name as printed, even one that matches a linked person; an
  instructor's page likewise lists only the sections linked to them.
- Promoting a course profile from `llm_draft` to `human_reviewed`
- Anything involving contacting the university, a professor, or another site's maintainer
- Anything that changes what a student is told they are eligible for
