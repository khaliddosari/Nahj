# نهج · Nahj

Helps CCIS students at Imam Mohammad Ibn Saud Islamic University work out which elective
courses to take, and whether they can even take them.

Unofficial, non-commercial, volunteer. Not affiliated with the university.

**Stage: S1, partly, and most of S2.** The official plan report and both unirate captures are
parsed, checked and imported: six catalogs, 165 courses, 31 elective pools, 3,807 people with a
unirate page (3,738 from the full run, 69 only in the first capture), Banner's course and
section listings for term 144810, and
Banner's prerequisite table across all six catalogs: 356 rules, of which the 7 in each CS
catalog and the 5 in each IS one are flagged, because no course of that plan meets them as
written. `/programmes`, `/courses` and `/instructors` render the catalog, a course page shows
its prerequisites per programme, what taking it unlocks and who teaches it this term at each
campus, an instructor's page what they teach, and `/prerequisites` walks a
programme's whole graph: what each course needs, the longest chain of courses behind it, and
what waits on it. `/plan` is the first thing a student uses for themselves: they mark what they
have passed and what they are taking now, and every course of their plan reads as available,
not available or uncertain for next term, with each rule behind it, in the browser and logged
out. The site covers one cohort for now, students admitted in 1448, who read the
1447 plan. Every page has been checked at 360px. Nothing is deployed and the scrapers that
need live endpoints are not written, so this is not yet a thing to send a student.

**In progress since 2026-12-06** (PLAN §9): three departments with a plan each replace cohorts,
and Turso replaces Neon. Until that lands, what follows describes the cohort model the code
still runs.

---

## What problem this solves

Every registration period the same questions go round the same group chats. Which of the
electives should I take? Is this one hard? Can I take these two together? Who teaches it? What
are the prerequisites for *my* admission year? The answers exist, scattered across a Banner
portal, four department pages, two rating sites, a Box folder, and the memory of students who
already took the course.

The part that genuinely needs software is narrow: **prerequisites are versioned by admission
cohort**, and working out what one specific student is eligible for is fiddly enough to be
worth automating. Everything else is a data-collection problem wearing a software costume.

---

## Quick start

Requires Node 22+, pnpm 9+, and Postgres 14+ (local, or Docker).

```bash
pnpm install
cp .env.example .env            # then set DATABASE_URL; the CLIs read it directly
docker compose up -d --wait     # Postgres 16, the same image CI uses

pnpm db:migrate                 # apply schema
pnpm db:status                  # freshness, counts, storage, spend
pnpm test                       # 569 tests, no database server, no network
pnpm dev                        # http://localhost:3000
```

With a database up, an official plan capture goes in like this. The cohort is given and
checked against what the page says, and a capture whose blocks do not add up to the totals
the report states about itself is refused before anything is written:

```bash
pnpm nahj plan read   "1447 CCIS first sem plan.pdf"                 # look first
pnpm nahj plan import "1447 CCIS first sem plan.pdf" --cohort 1447   # then write
```

Importing the same file twice leaves the database as one import would.

The plan report carries no prerequisite column, so after that import no course has any
prerequisites recorded and the pages say exactly that. They come from Banner's own
prerequisite table, the rules registration checks, captured per course by a tool that stays
outside the repo and imported into every catalog that holds the course:

```bash
pnpm nahj banner prereqs banner-prerequisites-144810.json --term 144810 --dry-run   # look first
pnpm nahj banner prereqs banner-prerequisites-144810.json --term 144810             # then write
```

It replaces what an older source said about every course it covers, "none" included, so a
second run changes nothing. Banner still names old plans' numbers, and a requirement no course
of the plan meets as written is flagged for review rather than trusted or rewritten.

The two-semester schedule sheet, the department's CS document, was the source before that and
still reads with `pnpm nahj schedule read`. Where both give a course's rules, Banner's stand
(Khalid, 2026-10-13), and a later `schedule import` leaves those courses alone and names them.

The 1445 and transit plans take their prerequisites from the ABET syllabi instead, by
`pnpm nahj syllabus import <file.pdf> --program <code> --cohort <year>`, which works the same
way. It needs that cohort's plan imported first, and the 1444 and 1445 plan PDFs on disk are
excerpts of their reports, so none is yet. Either would also wait for the site to cover its
cohort, which today is 1448 alone.

Banner's own listings are the other source, and cover every college. Each term two files come
from a hand-run scraper, a course listing and a section listing, and are imported courses first
(`--dry-run` to look before writing). Importing a file twice leaves the database as one import
would, and nothing in a later capture deletes what an earlier one said:

```bash
pnpm nahj banner courses  courses_144810.json  --term 144810
pnpm nahj banner sections sections_144810.json --term 144810
```

Then `pnpm dev` and open `/programmes`. The pages read from the database, so they need
`DATABASE_URL`, and so does the production build: the home page and the lists at
`/programmes`, `/prerequisites` and `/plan` are built from it. In production every page is then
held for an hour and rebuilt in the background, apart from the two search pages, which render
per request and hold their reads for the hour instead. A visit costs the database nothing while
its page is held. An import still shows at once: every command that writes tells the site, which
rebuilds each page on its next visit, whenever `SITE_URL` and `REVALIDATE_SECRET` name the
deployed site, and the hour brings it round otherwise. After a write no command made, such as
the SQL files below, `pnpm nahj site refresh` tells the site the same way.

`docker-compose.yml` is only for local work. Skip it if you already have Postgres on
port 5432, and point `DATABASE_URL` at that instead.

`pg_trgm`, `unaccent` and `pgcrypto` must be available. They are enabled by the first
migration and all three are present on Neon's free tier. `pg_trgm` is not optional: Arabic
instructor matching uses its similarity operator.

### Deploying

Vercel serves the site and Neon holds the database. PLAN §1 lists the accounts, and the
unchecked items there come first.

1. **Neon.** Create the project and copy its pooled connection string, the one whose host
   contains `-pooler`. Keep `sslmode=require`, and drop `channel_binding=require` if the
   console added it: the driver passes unknown parameters to the server, which refuses them.
2. **Load it from your own machine**, where the capture files are, since none of them is in the
   repository. The URL goes inline, as everywhere else. This order, run against an empty
   database on 2026-10-29, rebuilt the local one exactly, down to which instructor each section
   names:

   ```bash
   DATABASE_URL='postgresql://...' pnpm db:migrate
   DATABASE_URL='postgresql://...' pnpm nahj plan import "1447 CCIS first sem plan.pdf" --cohort 1447
   DATABASE_URL='postgresql://...' pnpm nahj banner courses courses_144810.json --term 144810
   DATABASE_URL='postgresql://...' pnpm nahj banner sections sections_144810.json --term 144810
   DATABASE_URL='postgresql://...' pnpm nahj banner prereqs banner-prerequisites-144810-2026-10-11.json --term 144810
   DATABASE_URL='postgresql://...' pnpm nahj unirate import imamu_doctors_full.json
   DATABASE_URL='postgresql://...' pnpm nahj unirate import unirate_imamu_instructors.json
   ```

   The course listing goes before the prerequisites: Banner's rules name old plans' courses,
   and only the listing holds those, so without it their requirements arrive flagged. Both
   unirate captures go in, the August hand capture first: 69 people are only in it, and the
   sections that name them link to nobody without it.

   Then link term 144810's sections to instructors with the two SQL files kept with that term's
   Banner files, in this order and after both unirate imports. They are files rather than a
   command on purpose, because a term's names are reviewed once. Any `psql` will run them, the
   local container's included:

   ```bash
   docker exec -i nahj-postgres psql 'postgresql://...' -v ON_ERROR_STOP=1 < link-instructors-144810.sql
   docker exec -i nahj-postgres psql 'postgresql://...' -v ON_ERROR_STOP=1 < merge-reviewed-144810.sql
   ```

   Without them every name on the course and instructor pages shows as printed, linked to no one.

3. **Vercel.** Import the repository with Root Directory `apps/web`; Vercel finds the pnpm
   workspace above it and runs `next build`. Set `DATABASE_URL` to the same pooled string,
   `SITE_URL` to the production address and `REVALIDATE_SECRET` to a long random string, for
   Production and Preview alike, since every build reads the database. Functions run in
   Frankfurt (`fra1`), which `apps/web/vercel.json` sets: Neon's project is there, and Turso's
   database will be.
4. **Push.** Every push to `main` deploys.
5. **Check** that `/robots.txt` and `/sitemap.xml` name the production address rather than
   localhost, and that `/prerequisites` lists the programmes.

From then on an import names the site as well as the database, so the site shows it at once:

```bash
DATABASE_URL='postgresql://...' SITE_URL='https://...' REVALIDATE_SECRET='...' \
  pnpm nahj banner sections sections_144810.json --term 144810
```

Share only the production address. Vercel's per-deployment URLs carry the account name, and
preview deployments should stay behind its deployment protection, which is on by default.

---

## Layout

```
apps/web/              Next.js 15 App Router, RTL and Arabic-first, Tailwind v4
packages/core/         PURE: no DB, no network, no LLM. Where correctness lives.
packages/db/           Drizzle schema, numbered SQL migrations, migrator, importer;
                       turso/ is the approved SQLite schema, not yet applied
packages/pipeline/     Scrapers, normalisers and the nahj CLI             (S1)
packages/llm/          Thin OpenRouter client + typed model registry
data/course-profiles/  Field reference only; profiles live in the DB    (S3)
```

---

## The parts worth knowing about

### Prerequisites are versioned by cohort

They do **not** attach to courses. They attach to a `catalog`, and a catalog is the pair
`(program, admission_year)`. A student admitted in 1444 and one admitted in 1447 take the same
course under different rules, and a generic course catalog cannot express that.

The site covers one cohort for now: students admitted in 1448, who have no plan of their own
and read the 1447 one (Khalid, 2026-10-29). Everyone admitted earlier, 1447 included, is told
their plan may differ and is not covered yet. That is a filter on what is shown, in
`apps/web/src/lib/cohort.ts`, rather than a change to what is stored, so the model above stays
whole and adding a cohort later is an import and a wider filter.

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

`/plan/[code]/1447` sends the page its plan and rules once, and everything after that happens in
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
Ticks stay in `localStorage`, one key per catalog, and never reach a server or a URL.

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
blocks the edit. Schema changes mean a new numbered file.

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
every Arabic source passes through. The Turso schema's own tests load it into libSQL in memory and
check what it promises: plan history, one current plan per department, and ratings kept per
profile. CI additionally applies the migrations to a real Postgres
and asserts the Drizzle schema has not drifted from the SQL.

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
