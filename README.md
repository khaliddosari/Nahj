# نهج · Nahj

Helps CCIS students at Imam Mohammad Ibn Saud Islamic University work out which elective
courses to take, and whether they can even take them.

Unofficial, non-commercial, volunteer. Not affiliated with the university.

**Stage: S1, partly, and most of S2.** The official plan report, both unirate captures, Banner's
course and section listings for term 144810 and Banner's prerequisite table are parsed, checked
and imported, which on Postgres came to 165 courses, 3,807 people with a unirate page and 356
prerequisite rules. `/programmes`, `/courses` and `/instructors` render the plans, a course page
shows its prerequisites in each department's plan, what taking it unlocks and who teaches it
this term at each campus, an instructor's page what they teach, and `/prerequisites` walks a
plan's whole graph: what each course needs, the longest chain of courses behind it, and what
waits on it. `/plan` is the first thing a student uses for themselves: they mark what they have
passed and what they are taking now, and every course of their plan reads as available, not
available or uncertain for next term, with each rule behind it, in the browser and logged out.
Every page has been checked at 360px. The site is live at https://nahj-courses.vercel.app. The
scrapers that need live endpoints are not written.

**Moved to Turso and to departments, 2026-12-07** (PLAN §9). CS, IS and IT each have their own
plan, the site shows each department's current one, and the code speaks libSQL. The Turso
database was loaded that day with the three 1447 plans, term 144810's courses, sections and
prerequisites, and both unirate captures, and the site was deployed on Vercel from it.

---

## What problem this solves

Every registration period the same questions go round the same group chats. Which of the
electives should I take? Is this one hard? Can I take these two together? Who teaches it? What
are the prerequisites in *my* department? The answers exist, scattered across a Banner portal,
four department pages, two rating sites, a Box folder, and the memory of students who already
took the course.

The part that genuinely needs software is narrow: **each department has its own plan, with its
own prerequisites, and a new plan replaces the old one**, and working out what one specific
student is eligible for is fiddly enough to be worth automating. Everything else is a
data-collection problem wearing a software costume.

---

## Quick start

Requires Node 22+ and pnpm 9+. No database server: the address in `.env.example` is a SQLite
file at the repo root, and the tests run on libSQL in memory.

```bash
pnpm install
cp .env.example .env            # a file: address, so nothing here reaches Turso
pnpm db:migrate                 # creates nahj.db and applies the schema
pnpm db:status                  # freshness, counts, storage, spend
pnpm test                       # 710 tests, no database server, no network
pnpm dev                        # http://localhost:3000
```

An official plan capture goes in like this. The year is given and checked against what the
page says, a capture whose blocks do not add up to the totals the report states about itself is
refused before anything is written, and each department's own programme becomes that
department's plan:

```bash
pnpm nahj plan read   "1447 CCIS first sem plan.pdf"               # look first
pnpm nahj plan import "1447 CCIS first sem plan.pdf" --year 1447   # then write
```

Importing the same file twice leaves the database as one import would. A report with a later
year supersedes the department's current plan, which is kept whole as history. One with the
same year updates it in place, unless it adds or drops a course: then the import stops, and
`--update` is how to say the new list is right, which deletes the dropped courses' rules with
them. Which programme is which department's plan, and each department's Banner codes, live in
`packages/core/src/departments.ts`, on Khalid's word only, and the import refuses a department
whose codes are not there yet.

The plan report carries no prerequisite column, so after that import no course has any
prerequisites recorded and the pages say exactly that. They come from Banner's own
prerequisite table, the rules registration checks, captured per course by a tool that stays
outside the repo and imported into every current plan that holds the course, so a new current
plan needs it run again:

```bash
pnpm nahj banner prereqs banner-prerequisites-144810.json --term 144810 --dry-run   # look first
pnpm nahj banner prereqs banner-prerequisites-144810.json --term 144810             # then write
```

It replaces what an older source said about every course it covers, "none" included, so a
second run changes nothing. Banner still names old plans' numbers. One under the same name as a
course of the plan is read as that course (Khalid, 2026-12-07), never where that would loosen a
rule, and a requirement no course of the plan meets even so is flagged for review. A few courses
are held while another source disagrees with Banner or the rule is in doubt: they are listed per
department in `packages/core/src/review-holds.ts`, and read as uncertain whatever Banner says,
until Khalid lifts the hold and the import is run again.

The two-semester schedule sheet, the department's CS document, was the source before that and
still reads with `pnpm nahj schedule read`. Where both give a course's rules, Banner's stand
(Khalid, 2026-10-13), and a later `schedule import` leaves those courses alone and names them.

The ABET syllabi give the 1445 and transit programmes' rules, and `pnpm nahj syllabus read`
still reads them. `pnpm nahj syllabus import <file.pdf> --department <code> --year <year>`
writes only into a department's current plan of that year, so today it has nowhere to write:
the transit programmes are dropped, and a 1445 plan would be history, which is never edited.

Banner's own listings are the other source, and cover every college. Each term two files come
from a hand-run scraper, a course listing and a section listing, and are imported courses first
(`--dry-run` to look before writing). Importing a file twice leaves the database as one import
would, and nothing in a later capture deletes what an earlier one said:

```bash
pnpm nahj banner courses  courses_144810.json  --term 144810
pnpm nahj banner sections sections_144810.json --term 144810
```

Then `pnpm dev` and open `/programmes`. The pages read from the database, so they need
`TURSO_DATABASE_URL`, and so does the production build: the home page and the lists at
`/programmes`, `/prerequisites` and `/plan` are built from it. In production every page is then
held for an hour and rebuilt in the background, apart from the two search pages, which render
per request and hold their reads for the hour instead. A visit costs the database nothing while
its page is held. An import still shows at once: every command that writes tells the site, which
rebuilds each page on its next visit, whenever `SITE_URL` and `REVALIDATE_SECRET` name the
deployed site, and the hour brings it round otherwise. After a write no command made, such as
the instructor links below, `pnpm nahj site refresh` tells the site the same way.

Search needs nothing installed: libSQL builds in FTS5, whose trigram index finds Arabic
substrings. `docker-compose.yml` is the Postgres the code ran on before the move, and nothing
reads it now; it is Khalid's to retire with the Postgres migrations (PLAN §9).

### Deploying

Vercel serves the site and Turso holds the database, both in Frankfurt: Turso's database is in
`aws-eu-central-1`, and `apps/web/vercel.json` runs the functions in `fra1`. PLAN §1 lists the
accounts. These steps were done on 2026-12-07, and are what a fresh setup would repeat.

1. **Turso.** The database exists (2026-12-07), with two tokens. The full-access one goes only
   in `.env` on Khalid's machine, as `TURSO_AUTH_TOKEN` beside the `libsql://` address in
   `TURSO_DATABASE_URL`, because the imports write. The read-only one is for Vercel and the
   keep-alive job, neither of which ever writes.
2. **Load it from your own machine**, where the capture files are, since none of them is in the
   repository. With `.env` naming Turso, each of these writes to it:

   ```bash
   pnpm db:migrate
   pnpm nahj plan import "1447 CCIS first sem plan.pdf" --year 1447
   pnpm nahj banner courses courses_144810.json --term 144810
   pnpm nahj banner sections sections_144810.json --term 144810
   pnpm nahj banner prereqs banner-prereq-144810-2026-10-11.json --term 144810
   pnpm nahj unirate import imamu_doctors_full.json
   pnpm nahj unirate import unirate_imamu_instructors.json
   ```

   The plan import writes the CS, IS and IT plans and skips the report's three تجسير ones. The
   course listing goes before the prerequisites: Banner's rules name old plans' courses, and
   only the listing holds those and their names, so without it their requirements arrive
   flagged. The prerequisite file is the whole capture, 166 courses, which covers every course
   of the three plans. Both unirate
   captures go in, the August hand capture first: 69 people are only in it, and the sections
   that name them link to nobody without it.

   The two Banner listings and the full unirate run state no capture time, so each is dated from
   the file's own date unless `--captured <date>` gives it, and the plan report is dated the day
   it is imported unless `--captured` does. A copy or a download can carry the day it was made,
   so pass the real date the first time: importing again with an earlier date does not replace
   what is written. A PDF report records when it was generated, in its properties.

   To try the run on a copy first, set the address in front of each command. A variable
   already set wins over `.env`, so these write to `nahj.db` at the repo root and Turso is not
   touched:

   ```bash
   TURSO_DATABASE_URL=file:nahj.db pnpm db:migrate
   TURSO_DATABASE_URL=file:nahj.db pnpm nahj plan import "1447 CCIS first sem plan.pdf" --year 1447
   ```

   Last, after both unirate imports, link the term's sections to instructors with the script kept
   with that term's Banner files. It is a script rather than a command on purpose, because a
   term's names are reviewed once. Turso has term 144810's links since 2026-12-07. A name the
   review could not settle stays unlinked, shown as printed.

3. **Vercel.** Import the repository with Root Directory `apps/web`; Vercel finds the pnpm
   workspace above it and runs `next build`. Set `TURSO_DATABASE_URL` to the `libsql://`
   address and `TURSO_AUTH_TOKEN` to the read-only token, `SITE_URL` to the production address
   and `REVALIDATE_SECRET` to a long random string, for Production and Preview alike, since
   every build reads the database. Save the token and the secret as Secret and the two addresses
   as Config. Vercel flags the database address as if it held a password, which a Turso address
   does not.
4. **Deploy.** Every push to `main` deploys. A changed variable takes effect only at the next
   deploy, so redeploy after editing one.
5. **Check** that `/robots.txt` and `/sitemap.xml` name the production address rather than
   localhost, and that `/prerequisites` lists the departments. Then put the same `SITE_URL` and
   `REVALIDATE_SECRET` in `.env` beside the database and run `pnpm nahj site refresh`, which
   says whether the site was told.

From then on an import tells the site as well as writing the database, so the site shows it at
once.

Share only the production address. Vercel's per-deployment URLs carry the account name, and
preview deployments should stay behind its deployment protection, which is on by default.

---

## Layout

```
apps/web/              Next.js 15 App Router, RTL and Arabic-first, Tailwind v4
packages/core/         PURE: no DB, no network, no LLM. Where correctness lives.
packages/db/           libSQL client, migrator, typed queries and the importers;
                       turso/migrations/ is the SQLite series, the approved
                       schema first, and migrations/ the 17 Postgres ones,
                       kept until they are archived
packages/pipeline/     Scrapers, normalisers and the nahj CLI             (S1)
packages/llm/          Thin OpenRouter client + typed model registry
data/course-profiles/  Field reference only; profiles live in the DB    (S3)
```

---

## The parts worth knowing about

### Prerequisites belong to a department's plan

They do **not** attach to courses. They attach to a `plan`, and a plan belongs to one
department: CS, IS and IT each have their own courses, prerequisites and electives (Khalid,
2026-12-06), so a rule Banner states once for a course two departments share is stored in each
department's plan. Nothing is keyed on an admission year. A plan's stated year says which
edition of the report it is, and nothing more.

A department has one current plan. When the university publishes a new one, the import makes
it current and keeps the old one whole as history, and the database itself refuses any write
under a superseded plan, so history cannot be edited by accident. The site shows each
department's current plan, at `/programmes/CS` and the like, and every page of plan data names
the year and tells a student on an older plan that theirs may differ.

Rules are stored as boolean expressions, because that is what they are:

```
prerequisite_group        <- ANDed together
  └── prerequisite_option <- ORed within a group
```

`(CS140 or CS141) and MATH201 and 90 credit hours` is three groups.

### Nothing unreadable is ever dropped

A plan cell that the parser cannot understand is stored with `needs_review = true`, with its
original text, rather than discarded. Dropping it would mean telling a student they are
eligible for a course registration will reject, which is the worst failure this system can
have.

`evaluate()` therefore reports `uncertain[]` alongside its verdict, and `verdict()` collapses
the two into the three states the UI renders:

```
eligible | not_eligible | uncertain
```

`uncertain` is rendered to the student, naming the rule we could not read, so they can go and
check it. A plain boolean would force every unreadable rule into a lie in one direction or the
other, which is why `if (result.eligible)` is never the right read on its own.

The same care applies one level down, to a course nobody has recorded prerequisites for at
all. "No prerequisites" and "we have not been told" are the same empty table, and only the
first of them means every student is eligible. So when a source lists a course but its rule
cannot be read, the course is stored as a rule that carries nothing anyone can satisfy,
flagged for review, rather than as no rule.

A course no source mentions has no rows at all, and every page reads it as "not told", never as
"none". Zero rows alone cannot say "none", so the Banner import also records which courses its
capture covered, in `prerequisite_coverage`, and only a covered course with no rules reads as
having none. CS1111 is one: Banner says it needs nothing, so its page says so and `/plan` shows
it as available with nothing ticked. A schedule or syllabus "none" is not recorded yet, and still
reads as not told.

### What a student may take is read in their browser

`/plan/CS` sends the page its plan and rules once, and everything after that happens in
the browser. The page is held for the hour like the others, since nothing on it depends on who
is looking: the ticks are restored from the browser after it loads. A student marks each course
passed or taking now, and every other course is read again by `evaluate()` and `verdict()`, once
for today and once for next term, with a course being taken now counted as passed for next term
only. A verdict that rests on it says "if you pass". Each rule line is read on its own too, so
the page shows which one is met, which is not and which nobody could read.

The web app decides none of it. `apps/web/src/lib/plan.ts` maps the rule rows into groups and
the ticks into completed courses, and it is tested on its own, since the right function given
the wrong input is still a wrong verdict. A tick is the weakest pass, a D, which meets every
minimum Banner prints for the 1447 plans; hours are the ticked courses' credits, which can only
undercount; and a level is asked for only on a plan with a level rule, which none has yet.

Ticks stay in `localStorage` and never reach a server or a URL. There is one key per department,
not per plan, so they carry over when the department's next plan replaces this one (Khalid,
2026-12-07). A tick on a course the new plan does not list is set aside, neither counted nor
thrown away, and counts again if a later plan lists the course.

### The same professor has three different names

`د. محمد بن عبد الله العتيبي` on unirate is `محمد عبدالله العتيبي` on qeeem. Normalisation
folds titles, alef and ya forms, tashkeel, tatweel, `بن`, and `عبد الله` / `عبدالله`.

Matching then scores normalised keys **with a guard**: the first and last name tokens must
also agree. (The trigram indexes in the schema narrow the candidate set; the score itself is an
Indel ratio in `packages/core`, which stays pure.) Similarity alone happily matches `محمد العتيبي` to `محمد الشمري`, and a wrong
professor on a course page is worse than no professor. Below the threshold the alias is
created but flagged for human review, and a confirmed match survives the next scrape.

Identical keys are Khalid's ruling. Profiles whose names fold to one key are one person whenever
each states a department, whether the departments match or not: the alias is confirmed and each
profile keeps its own rating, shown side by side. At first only a matching department merged,
and every page that left he ruled the same person, so on 2026-10-13 he made it the rule. A page
that states no department is still queued with no rating at all, because it says nothing about
whose page it is. In the full run 155 people carry more than one unirate card, five of them
three or four, and nothing is queued.

A human's answer is data, not a database flag. Each ruling that two profiles are one person
goes in `UNIRATE_SAME_PERSON`, keyed on unirate's own doctor keys, and the parser applies it on
every import, so it survives a re-import and a fresh database alike and does not depend on the
order the capture lists profiles in.

Someone with several pages is filed under the department those pages hold the most reviews in,
which is where students actually rate them. Each page keeps the department it states, and a
department another source set is never moved by a unirate import. Khalid also named the
department with the latest reviews, and has ruled that the count wins where the two disagree.

### Ratings are never blended

"99.8% on unirate across 31 reviews, 3.8 on qeeem across 22." There is deliberately no
aggregate column in the schema. The two sites use different scales over different populations,
so a single merged number would be a fabrication.

unirate publishes a percentage, not a five-point score. Ratings are stored in percent, with
`raw_score` and `raw_scale` keeping exactly what the site showed. Restating one source's own
figure in a common unit is not blending; merging two sources into one number is.

The UI holds the same line. `RatingList` renders one card per profile, each with its own
figure, scale, review count, link and read date, and there is no component or query field that
could carry a combined number. Per profile rather than per source, because one source can hold
several pages for one person: unirate does for 155 names, 97 of them extra pages merged onto
their person, and each page is its own card. An instructor nobody has rated is rendered as
unrated, never as a zero, which is 507 of the 3,738 in the current capture.

### Migrations are immutable

Numbered SQL, applied in order, checksummed in `schema_migration`. Editing an applied
migration is an error, not a convenience: the migrator refuses to run, and an editor hook
blocks the edit. Schema changes mean a new numbered file. The series that runs is
`packages/db/turso/migrations/`, whose first file is the schema Khalid approved on 2026-12-07.
The 17 Postgres migrations no longer run, and stay untouched until they are archived.

### Model capability is typed

`packages/llm/src/registry.ts` records which models accept images. Passing images to a
text-only surface is a **compile error**, and pointing a vision surface at a text-only model
fails at **boot**, not on the first scanned document in production. v1 shipped
`deepseek-v4-flash` configured for transcript vision; that model is text-only.

---

## Testing

```bash
pnpm test         # unit tests: no database server, no network
pnpm typecheck    # also enforces the vision-capability guard
pnpm lint
```

Tests concentrate on the parts that must never be wrong: prerequisite parsing, eligibility
evaluation and the plan page's mapping into it, Arabic name folding, and the source-text fold
every Arabic source passes through. The database code is tested on libSQL in memory, inside the
same run: the schema's promises (plan history, one current plan per department, ratings kept
per profile), the migrator, every importer and the queries the pages make. CI then migrates an
empty file and builds the site against it.

---

## What this project will not do

- Scrape Blackboard. Disallowed in `robots.txt`, behind SSO, lecturer-owned material. The
  official course specification PDFs are the legitimate substitute.
- Store any student's university username or password. There is no column for one.
- Automate login to Banner with stored credentials.
- Present itself as an official university service.

Scrapers rate limit. qeeem and unirate are small volunteer projects too.

Instructor pages are kept out of search results with `noindex`, and crawling is deliberately
left open so that directive is actually read: a `Disallow` would stop a crawler ever seeing it,
which is how a URL ends up indexed with no content and no way to ask for its removal.

A professor who asks to be removed is removed, without argument and without being asked why.
Nahj deletes what it hosts and stops linking to what it does not; the ratings themselves belong
to the sites that published them and stay there. The policy is written at `/policy`, which
exists before anyone needs it rather than after.

---

## Contributing

The most valuable contribution is not code. It is what these electives are actually like week
to week, from people who took them. qeeem and unirate rate professors; nobody describes the
courses. That gap is the whole product, and it is the part with no data in it yet.

If you took one of these electives, that is the thing to send. The intake form arrives in S3.

Profiles are not files and are not edited by pull request. They live in the `course_profile`
table, and Khalid is the only writer, whether an edit arrives by hand, through the intake form,
or as a bot-collected submission he approves. Every write inserts a `course_profile_revision`
row first, so nothing is overwritten silently and every change stays attributable. That is the
audit trail pull-request review would have bought, without requiring a contributor to use git.

`data/course-profiles/electives.example.yaml` is a field reference: it shows what a profile
needs to say and the tone to say it in. It is not an input format.

A profile is shown to students as fact only once its `review_state` is `human_reviewed`. While
it is `llm_draft` it renders with a visible "draft, unverified" badge.
