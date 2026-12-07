# Nahj - Product Requirements Document

**Version** 2.0 (rebuild)
**Owner** Khalid (solo, volunteer, non-commercial)
**Date** 2026-08-11
**Status** Draft for approval
**Supersedes** the v1 data-layer implementation on `main`

---

## 0. How to read this document

Section 1–7 is *what we are building and why*. Section 8 is *the stages*, and it is the part
you will actually work from. Section 9 is the Claude Code integration, including the hook
configuration that ships in `.claude/`.

`PLAN.md` is the companion: prerequisites, every known risk with several solutions each, and
an honest sanity check. Read this first, then that.

---

## 1. Thesis

> Every registration period, CCIS students ask the same fifteen questions in the same group
> chats, and the answers already exist - scattered across a Banner portal, four SharePoint
> pages, two rating sites, a Box folder, and the memory of students who already took the
> course. Nahj is the place those answers live.

One sentence of scope discipline: **Nahj answers "which electives should I take, and can I
even take them" for CCIS undergraduates.** Everything else is out of scope until that works.

---

## 2. The problem, stated as the questions students actually ask

These are taken verbatim from the project brief. Every one maps to a feature, and every
feature must trace back to one of these. If a proposed feature does not appear in this table,
it does not get built.

| # | The question | What answers it | Deterministic? |
|---|---|---|---|
| Q1 | "Which electives should I register in?" | Ranked eligible list, scored | Yes, scored; LLM writes the explanation |
| Q2 | "Is this course hard?" | Difficulty / workload / weekly-hours from student reviews | Yes |
| Q3 | "Can I take these two together, or is that too much?" | Pair-load score from curated profiles + review workload | Yes |
| Q4 | "Who usually teaches this course?" | Instructor history per course per term | Yes |
| Q5 | "Who are the best professors regardless of course?" | Instructor pages with per-source ratings, never blended | Yes |
| Q6 | "What is *actually* taught in this course?" | Curated course profile + official course spec + Box materials index | Yes |
| Q7 | "What are the prerequisites in my department?" | Each department's own prerequisite graph | Yes - must never be wrong |
| Q8 | "Am I eligible right now?" | Eligibility evaluation against completed courses | Yes - must never be wrong |
| Q9 | "Which electives are actually offered this semester?" | Section data per term | Yes, when Banner capture is fresh |
| Q10 | "Was this course renamed / discontinued?" | Course code history and aliases | Yes |
| Q11 | "What order should I take things in?" | Recommended schedule + prerequisite-chain depth | Yes |
| Q12 | "Given my grades, what suits me?" | Scoring against per-subject grade averages | Yes, scored |
| Q13 | Free-form: "I want to do ML but I'm bad at math, what now?" | LLM over the retrieved, eligible set | No - this is the one genuine LLM job |

**The most important row in this table is that column 4 is almost entirely "Yes."** This is
the central design decision of v2 and the biggest departure from v1: see §6.

---

## 3. Users

**Primary - the deciding student.** CCIS undergraduate, level 6–8, Arabic-first, on a phone,
during a registration window that is open for about a week. Has 10 minutes and low patience.
Is going to cross-check whatever Nahj says against a group chat anyway, so Nahj must be
*more* trustworthy than the group chat or it is worse than useless.

Nahj shows each department's current plan, today the 1447 one, and nothing is keyed on an
admission year (Khalid, 2026-12-06). Whether a student admitted earlier is held to an older plan
is not known, so every page of plan data names the plan's year and tells a student on an older
plan that theirs may differ, rather than claiming either way.

**Secondary - the contributing student.** Has finished a course and is willing to spend three
minutes saying what it was like. This person is the entire product. Without them there is no
data that does not already exist elsewhere.

**Tertiary - the maintainer (you).** Runs the Banner capture once a semester, works the review
queues, approves curated profiles. Every design decision that adds recurring manual work for
this person is a decision to eventually kill the project.

**Non-user - the university.** Nahj is unofficial. It must never present itself as official,
never store university credentials, and never do anything that would embarrass the college if
a dean opened it. This is a hard constraint, not a preference.

---

## 4. Product principles

These are testable rules, not slogans. Each one has an enforcement mechanism.

| # | Principle | Enforced by |
|---|---|---|
| P1 | **A wrong prerequisite is the worst possible bug.** Telling a student they are eligible for a course they cannot register for destroys trust permanently. | Unparseable rules are stored `needs_review = true`, never dropped. Eligibility returns `uncertain[]` and the UI shows it. An unloaded rule set is `null` rather than `[]`, so "we never knew" cannot render as "no prerequisites". Unit tests. |
| P2 | **Never invent, always attribute.** Every fact on a page shows where it came from and when it was fetched. | `source_url` + `fetched_at` on every normalised row; UI renders a provenance line. |
| P3 | **No blended scores.** "4.1 on unirate over 63 reviews, 3.8 on qeeem over 22" - never a single made-up number. | No aggregate column exists in the schema. |
| P4 | **No university credentials, ever.** | There is no column for one. A `PreToolUse` hook blocks reading or writing `.env` and transcript files. |
| P5 | **The deterministic layer decides, the model explains.** The model never picks what you are eligible for and never sees a course you cannot take. | `packages/core` is pure and LLM-free. Recommendation output is validated against the eligible set. |
| P6 | **Degrade honestly.** No data is shown as "no data," never as a confident guess. Stale data shows its age. | `review_count = 0` renders an explicit empty state. Freshness banner when a source is > 30 days old. |
| P7 | **The site works logged out.** Login buys persistence and contribution, not access. | Auth is stage S5, not S1. |
| P8 | **Cheap by construction.** The product must be usable with the LLM budget at zero. | Hard budget cap in the client; every LLM surface has a non-LLM fallback path. |

---

## 5. Scope

### In scope for v2.0

- Public course pages for every elective of CS, IS and IT
  - Every pool counts, the university ones included, and each elective gets a profile (Khalid,
    2026-12-07). This first read "16 for CS", which did not survive the 1447 plan: a CS student
    makes seven separate choices out of 54 courses, see PLAN §1.
- Each department's prerequisite graph, browsable and explainable
  - From its current plan, today the 1447 one (§3).
- Client-side "what can I take" - student ticks completed courses, gets eligibility, no account
- Instructor pages with per-source ratings and teaching history
- Student-submitted course reviews with moderation
- Deterministic elective scoring with a written explanation
- Per-term offering data (which electives are actually running)
- Arabic-first, RTL, mobile-first
- Weekly automated refresh of everything that does not need a human

### Out of scope for v2.0 (revisit later)

- Transcript PDF upload (replaced at launch by the course ticker - see §8, S6)
- RAG chatbot
- Non-CCIS colleges
- A department's superseded plans, which are kept whole as history and not shown
- Non-elective (required) course planning
- Anything that writes to the university's systems
- Native mobile apps
- Course materials hosting (we index and link to Box; we do not host)

Planned and not yet designed (Khalid, 2026-12-07): a vector or document database of course
slides that an agent reads to give an informed suggestion (PLAN §9). Where the slides come from
is open, and Blackboard stays out (below).

### Explicitly never

- Scraping Blackboard (`lms.imamu.edu.sa`). Disallowed in `robots.txt`, behind SSO, and the
  material is lecturer-owned intellectual property. The official course specification PDFs
  the college publishes are the legitimate substitute and they are already linked from the
  programme page.
- Storing any student's university username or password.
- Automating login to Banner with stored credentials.
- Presenting Nahj as an official university service.

---

## 6. Why rebuild, and what v2 changes

You chose a rebuild. This section is the justification that makes it a good decision rather
than a wasteful one, plus an explicit list of what survives.

### What v1 got right and v2 keeps (as design, re-implemented)

1. **Prerequisites attach to a plan, not to a course.** v1 keyed them on
   `(program, admission_year)`. Since 2026-12-06 a plan belongs to a department, CS, IS and IT
   each have their own, and a new plan supersedes the old one, which is kept whole. The same
   course can carry different rules in two plans, so any schema that attaches prerequisites to a
   course is still wrong for this domain.
2. **Prerequisites as boolean expressions.** AND-groups of OR-options, with credit-hour and
   level thresholds as their own clause shape. `(CS140 or CS141) and MATH201 and 90 hours` is
   three groups.
3. **Raw-first ingestion.** Store the snapshot, then parse. A parser bug is fixed by
   re-running normalisation, not by re-scraping the university, and "what changed this week"
   becomes a SQL query.
4. **Content-hash dedupe on snapshots.** Keeps the append-only raw table survivable on a free
   tier.
5. **Manual Banner capture, no automation.** Given SAML + RSA 2FA and no unauthenticated
   endpoint, section data is pulled by hand in Khalid's own browser and imported as a dated
   file. See PLAN §4.2.
6. **Arabic instructor identity with a guard.** Trigram similarity alone matches
   `محمد العتيبي` to `محمد الشمري`. First and last token must also agree.
7. **Three LLM surfaces, not eight.** LLM calls over structured HTML are slower, costlier and
   *less* reliable than a parser, because a parser cannot hallucinate a plausible course code.
8. **One config string per model.** Provider swapping must be a `.env` edit.

### What v1 got wrong, and why that justifies the rebuild

| # | Problem in v1 | Consequence | v2 answer |
|---|---|---|---|
| R1 | **Two runtimes with no contract.** A Python pipeline and a hypothetical Next.js app sharing a Postgres by convention. | Schema drift, duplicated query logic, two dependency trees, two CIs, two deploy targets - for one unpaid maintainer. | Single TypeScript monorepo. The typed queries in `packages/db` carry their row types into React components at compile time. |
| R2 | **100% pipeline, 0% product.** The thing students use does not exist. | Ten thousand lines that produce nothing a student can open. | Product-first staging. A browsable site exists at S2, before any recommendation logic. |
| R3 | **The valuable data is empty.** `course_profile` is the moat and it is an empty table. Everything that *was* scraped (professor ratings) is already available on qeeem and unirate. | Nahj offers nothing that a student cannot already get. | S3 is a data-acquisition stage with a named human process, not a code stage. |
| R4 | **The recommendation is unevaluable.** One LLM call, no golden set, no regression test. | No way to know if it is helpful or actively harmful. | Deterministic scorer produces the *ranking*; LLM writes only the *prose*. The ranking is unit-tested against a golden set. |
| R5 | **No contributor path - but also no contributors with write access.** Curation, moderation, Banner capture, review approval all require Khalid, by design: he is the sole gatekeeper for what renders as fact. | The project dies the semester he gets busy, and every edit must go through him regardless of mechanism. | Curated data lives in a versioned `course_profile` table, editable only by Khalid (directly, via a form, or via bot-collected submissions he approves). Every write is logged in `course_profile_revision` so nothing is lost and every change is attributable. |
| R6 | **Transcript parsing is the riskiest, most expensive, most PII-heavy feature - and it was built first.** | Highest cost, highest legal exposure, and it gates the whole personalisation story. | Replaced at launch by a client-side course ticker. Zero PII, zero cost, thirty seconds of student time. Transcript upload becomes an optional convenience in S6. |
| R7 | **Model IDs and prices were assumed, not verified.** `deepseek/deepseek-v4-flash` is configured for transcript vision, but **that model does not accept image input.** Prices in `PRICE_PER_MTOK` are also wrong (`0.10/0.20` configured vs `0.0679/0.168` actual). | The transcript path fails at runtime the first time a scanned PDF arrives. | Model capability is a typed registry with a `supportsVision` flag, and vision calls fail fast at config time, not runtime. |

### The v2 architecture

```
                                   ┌──────────────────────────┐
   SOURCES                         │  packages/core           │
   ─────────                       │  PURE. No DB. No network.│
   SharePoint plans   ──┐          │  No LLM. 100% testable.  │
   unirate.xyz          │          │                          │
   qeeem.com            ├─► raw ──►│  · prereq parser         │
   Box index            │  snapshot│  · eligibility evaluator │
   Course spec PDFs   ──┘  (JSON,  │  · Arabic name folding   │
                           hashed) │  · elective scorer       │
   Banner ─► manual pull ──┘       │  · Hijri/Gregorian terms │
                                   └───────────┬──────────────┘
                                               │
        packages/db  ◄── SQL schema ───────────┤
             │           (one source of truth) │
             │                                 │
             ├──────────────► apps/web (Next.js, RTL, Arabic-first)
             │                     │
             └──► packages/pipeline│    packages/llm ──► OpenRouter
                  (tsx CLI, run by │    (explanation only,
                   GitHub Actions) │     budget-capped,
                                   │     always optional)
                                   ▼
                              students
```

**Stack**

| Layer | Choice | Why not the alternative |
|---|---|---|
| Language | TypeScript, Node 22 | One language for a solo maintainer beats the best-tool-per-job when the maintainer is unpaid. See PLAN §4.1 for the Python and hybrid options. |
| Web | Next.js 15 App Router, React 19 | You already know it. RSC means most pages are a SQL query rendered on the server, no client state. |
| Styling | Tailwind v4 | `dir="rtl"` plus logical properties handles Arabic correctly with no bidi hacks. |
| Database client | `@libsql/client`, with queries written in SQL | Migrations are readable `.sql` you review, not generated magic. Drizzle was the ORM on Postgres and went with it on 2026-12-07. |
| DB | Turso (libSQL, which is SQLite) on its free plan, in Frankfurt | Khalid, 2026-12-06, over Cloudflare D1, Supabase and staying on Neon (PLAN §9). It archives a database after 10 days without a query, so a scheduled job reads one row every three days. |
| Scheduler | GitHub Actions cron | Free, unlimited frequency, has secrets, opens an issue on failure. Vercel Hobby caps function duration at 60s, which a full scrape will exceed. |
| Scraping | `undici` + `cheerio`; no browser automation | Banner sections are exported by hand; qeeem's JSON endpoint is found once with browser devtools, then fetched directly. |
| Auth | Auth.js v5, email magic link | Stage S5. No passwords to leak, and the university email domain is a natural student gate. |
| Tests | Vitest; the database suites run on libSQL in memory | |
| Monorepo | pnpm workspaces | Turborepo/Nx is overhead at four packages. |
| Deploy | Vercel Hobby (web) + Turso (db) + GH Actions (pipeline) | Hobby forbids connecting to *organisation*-owned Git repos. `khaliddosari/Nahj` is a personal repo, so this is fine - but do not move it into an org. |

**Cost at launch: $0/month** plus whatever OpenRouter credit is consumed by explanation text,
which is capped in code and can be set to zero without breaking the product.

---

## 7. Data model - the load-bearing parts

Full DDL lives in `packages/db/turso/migrations/`. These four decisions are the ones that are
expensive to change later, so they are specified here.

### 7.1 A plan belongs to a department

```
department ──< plan ──< plan_course >── course
                │
                ├──< elective_pool ──< elective_pool_course >── course
                └──< prerequisite_group ──< prerequisite_option >── course
```

Until 2026-12-06 this was a catalog keyed on `(program, admission_year)`. Khalid ruled then that
CS, IS and IT each have their own plan and that nothing is keyed on an admission year (PLAN §9).
A department has one current plan; a new one supersedes it, and the old one is kept whole as
history, which the database refuses to edit. A plan's stated year labels the edition and is
never a key.

A `plan_course` row carries `kind` (`university_required`, `college_required`,
`program_required`, `program_elective`, `free_elective`) and `level`. Electives are the courses
of a plan's elective pools (`elective_pool`), whatever kind a pool is, so the list is derived
rather than hardcoded.

### 7.2 Prerequisites are boolean expressions with provenance

```
prerequisite_group   -- ANDed together
  ├── min_completed_credits   numeric   -- "90 hours" as its own clause
  ├── min_level               int
  ├── derived_from            source_kind
  ├── confidence              numeric(3,2)
  ├── needs_review            boolean       -- P1: never drop, always flag
  └── prerequisite_option[]   -- ORed within the group
        └── min_grade         text
```

`derived_from` and `confidence` exist because an LLM will eventually parse a messy admission
announcement PDF, and when a student asks "where did this rule come from" the answer must be
in the row, not in a log.

### 7.3 Ratings are per-source and never merged

```
instructor_rating (instructor_id, source, external_id, score_percent, raw_score, raw_scale, review_count, url, observed_at)
```

Append-only, one row per observation. The "current" view keeps the newest row per
`(instructor_id, source, external_id)`: a source can hold more than one profile for one person,
and keying on the source alone hid one of them arbitrarily. Postgres migration 014 made it so,
and the SQLite schema keeps it.
There is deliberately no `overall_score` column. P3.

### 7.4 `course_profile` is the moat

This is the table that does not exist anywhere else on the internet, and it is hand-curated:

```
course_profile
  summary_ar, topics[], assessment{midterm,project,final}
  math_intensity, programming_intensity, theory_intensity   (1..5)
  estimated_weekly_hours, has_project, project_weight
  pairs_well_with[], pairs_badly_with[]
  advice_ar
  curated_by, curated_at, source_note, review_state
```

`review_state` is `llm_draft | human_reviewed | disputed`. Nothing renders to students as
authoritative while it is `llm_draft` - it renders with a visible "draft, unverified" badge.

**The database is the source of truth for this table.** Khalid is the only person with write
access - there are no external contributors editing it directly, whether by form, by bot
collection, or by hand. Because he is the sole gatekeeper regardless of mechanism, there is no
benefit to routing edits through git and a pull request; that would only add a loader step and
a review ceremony between an intake form response and the live page, without adding any safety
that a database write doesn't already have under a single-writer model.

What git-based curation *would* have bought - a durable, attributable history of every change -
is instead bought directly with a companion table:

```
course_profile_revision (id, course_profile_id, changed_by, changed_at,
                          diff JSON, reason)
```

Every write to `course_profile` inserts a revision row first. Nothing is overwritten silently,
and "what did this course profile say last semester, and who changed it" is a query, not an
archaeology exercise through git log. This is the same guarantee R5 wanted from
pull-request review, achieved without requiring contributors to use git.

### 7.5 Every LLM call is logged, not just recommendations

```
llm_call (id, surface, model, prompt_tokens, completion_tokens, cost_usd,
          latency_ms, cache_hit, created_at)
```

v1 stored cost on the `recommendation` table, which meant profile drafting and transcript
parsing were invisible to the budget check - the cap undercounted every call that was not a
recommendation. A dedicated table fixes that and makes `surface` a first-class dimension, so
"where is the money going" is one `GROUP BY`. The pre-flight budget check reads from here.

Recommendation results are cached on a hash of their retrieved context, and a cache hit is
logged with `cost_usd = 0` so the hit rate is measurable. A student refreshing the page must
never cost money twice.

### 7.6 Instructor aliases are sticky

```
instructor_alias (id, instructor_id, source, external_id, raw_name,
                  similarity, confirmed, confirmed_by, confirmed_at)
```

`confirmed` is how a human override survives the next scrape. Below the auto-match threshold
the alias is created but left unconfirmed, and `pnpm nahj review instructors` is that queue.
A wrong professor on a course page is worse than no professor.

---

## 8. Stages

Each stage has an **entry condition**, a **definition of done** that is checkable, and a
**demo** - the thing you can show a person at the end. If you cannot demo it, it is not done.

Stages are sized for correctness, not speed (you chose no hard deadline). Time estimates are
calendar estimates for one person working part-time, and they are guesses.

---

### S0 - Foundation

**Entry** Nothing. Fresh repo (or `v2` branch of the existing one).
**Estimate** ~1 week

| Deliverable | Done when |
|---|---|
| pnpm workspace: `apps/web`, `packages/{core,db,pipeline,llm}` | `pnpm -r build` passes |
| Drizzle schema + first migration | `pnpm db:migrate` applies against local Postgres and Neon |
| `packages/core` skeleton with the pure modules stubbed and typed | `pnpm test` runs, 0 tests, 0 failures |
| CI: typecheck, lint, test, on every push, with a Postgres service | Green check on a trivial PR |
| `.claude/` hooks + `CLAUDE.md` installed | Editing an applied migration is blocked; see §9 |
| Neon project + `DATABASE_URL` in GH secrets and `.env` | `pnpm db:status` prints table counts |

**Demo** An empty but deployed Next.js page reading a row count from Neon.

**Note** The five migrations from v1 (`002_raw_layer` … `007_views`) are a good starting
point for the schema *design*. Translate them into `packages/db/schema.ts` deliberately, do
not copy them - this is the moment to fix `course_profile.review_state` and the model-registry
issue (R7) that v1 lacked.

**Since 2026-12-07** the database is Turso and the schema is numbered SQL migrations under
`packages/db/turso/migrations/`, without Drizzle. The rows above record S0 as it was done, on
Postgres.

---

### S1 - Ingest and normalise the factual layer

**Entry** S0 done.
**Estimate** ~2 weeks

| Deliverable | Done when |
|---|---|
| `Source` base class: throttle, retry, content-hash dedupe, run bookkeeping | A source that returns identical content twice writes one snapshot. Dedupe and run bookkeeping are in `packages/db/src/raw-layer.ts` and proven by the plan import: a second run of the same capture writes 0 of 6 snapshots. |
| SharePoint plan scraper (4 department pages + bachelor programme page) | Snapshots exist for CS, IS, IT, IST |
| Banner plan report parser (`nahj plan read`) | Every block in a capture reconciles against the totals it states. The 1447 export holds six programmes, bachelor and تجسير for CS, IS and IT, and no IST. |
| Plan normaliser (`normalisePlan`, pure) | Blocks become a plan's `course`, `plan_course` and `elective_pool` rows, for the programme the page states and labelled with the year it states, which is never a key. Each programme's 46-course total reconciles independently of the per-block check. |
| Schedule-sheet parser and importer (`nahj schedule read` / `import`) | The 1447 CS prerequisite source until Banner's table replaced it on 2026-10-13. 53 courses, 69 requirements, all resolving to courses the sheet lists, none needing review. Covers بكا-عال حاسب only. A later import leaves a course whose rules came from Banner alone. |
| Prerequisite normalisers (`normaliseSyllabus`, `normaliseSchedule`, pure) | Courses become `prerequisite_group` and `prerequisite_option` rows. A course whose prerequisites were never recorded gets a group that nothing can satisfy, flagged for review, rather than no rows at all. |
| Plan import → `course`, `plan`, `plan_course`, elective pools | Done for everything the plan carries. On Postgres, `--cohort 1447` wrote 6 programmes, 165 courses, 216 requirements and 31 pools over 266 options, idempotently. Since 2026-12-07 `pnpm nahj plan import <file> --year 1447` writes each department's own programme as that department's plan, skips the تجسير ones, and refuses a department whose Banner codes are not in `packages/core/src/departments.ts`. All three departments' codes are there since 2026-12-07. The plan carries no prerequisites, so the graph comes from Banner's prerequisite table instead, by `nahj banner prereqs`. |
| Prerequisite parser with the Arabic shapes | ≥ 40 unit tests, and **every** unparseable string lands in `needs_review`, none dropped |
| Arabic subject-code alias map (`عال` → `CS`, `نال` → `IS`, `تال` → `IT`, …) | Round-trips in tests, and every prefix is one seen in a real plan |
| unirate importer + normaliser (`nahj unirate import`) | Done. The first hand capture gave 714 instructors over 59 departments, 589 rated, 125 stored as no score rather than as zero, 9 non-people excluded; all 9 extra pages of 8 shared names were merged onto their person, 4 by the department rule and 5 on Khalid's ruling. The newer scraper's full run, 2026-10-12, reads through an adapter for its bare-array format: 3,911 profiles, 12 of them not people, 3,738 instructors after merging 161 duplicate pages, 97 in a matching department and 64 that share a name with someone in another department, on Khalid's ruling of 2026-10-13 that a name in two departments is one person filed under the department with the most reviews; 3,231 rated and 507 stored as no score, and nothing left for review. Zero-width characters the scraper copied into departments are removed first, because they would stop two pages of one person merging. No row asserts a college. |
| qeeem scraper (fetches the JSON endpoint found once by hand) | Same |
| Instructor identity matching with the first/last-token guard | Test: `محمد العتيبي` does **not** match `محمد الشمري` |
| Box shared-link index (metadata only, no file download) | Course → materials links |
| Course-specification PDF index from the programme page | Course → official spec PDF |
| Banner prerequisite parser (`parseBannerPrerequisites`, pure) | Reads the rules registration itself checks off a course's Banner page, both sections, into ANDed requirements of ORed options, exactly, and removes only what that rewrite repeats. Names the eight subjects seen, reads a minimum of 60 as D, and applies Khalid's per-course rulings to the two rules that mix و and أو without brackets. Run over the 166 courses the 1447 plan names, it reads all of them: 121 with rules, 45 stating none, none unreadable. `nahj banner prereqs` writes them into every current plan holding the course, on Khalid's ruling of 2026-10-13 that they replace the schedule sheet. Across the six 1447 catalogs on Postgres that was 356 requirements, 24 flagged because no course of that plan meets them as written. The captures are made by hand, PLAN 4.9. |
| ABET syllabus parser and importer (`nahj syllabus read` / `import`) | 80 courses across the 1445 and transit plans, with every line of a multi-line prerequisite kept. Anything unreadable is queued, never dropped. The importer is built and writes only into a department's current plan of the year it is given, so it has nowhere to write: the transit programmes are dropped (2026-12-06), and a 1445 plan would be history, which is never edited. |
| `pnpm db:status` - freshness, counts, storage, spend | Prints a readable table |
| Weekly GH Actions workflow; opens an issue on failure | Manual `workflow_dispatch` run goes green |

**Demo** `pnpm db:status` showing the three departments' plans, ~200 courses, a populated
prerequisite graph, and N instructors matched across two rating sites.

**Hard gate** Do not leave this stage while any prerequisite rule is silently dropped. Run
`pnpm nahj review prereqs` and read every flagged row yourself.

---

### S2 - The public site

**Entry** S1 done. This is the first stage that produces something a student can use.
**Estimate** ~3 weeks

| Deliverable | Done when |
|---|---|
| Arabic-first RTL layout, mobile-first, Tailwind v4 | Renders correctly at 360px. Navy glass theme, logical properties throughout, numbers kept LTR and tabular. Checked: no page scrolls sideways at 360px, measured in headless Chromium, and below `sm` the header puts its links on a row of their own. |
| `/` - what this is and the "unofficial" disclaimer | Done. Says what Nahj is, that it is unofficial and volunteer, that it shows each department's current plan, and what it does and does not promise. It deliberately does not say who made it: nothing Nahj publishes identifies its maker. |
| `/courses` - all electives per department, filterable | Done. Filters by department and by whether the course is an elective, which is the default because that is what a student is choosing. Lists only courses a current plan places, though the course table holds every college's. |
| `/courses/[code]` - the course page | Shows where the course sits in every plan that lists it with the pool's choose-count, its prerequisites per department's plan with a link to its row in that plan's explorer, what taking it unlocks, who teaches it in each term whose section listing is captured, and a provenance footer for each source. Teaching is grouped by campus, which is where Banner tells the male and female sections apart; a section's first-listed name links to its instructor page where it was ruled to be that person, every other name is shown as printed, and a term whose listing names none of the course's sections says so. Description and reviews stay honest empty states until their sources exist. |
| `/instructors/[id]` - per-source ratings side by side, courses taught | Done. Courses taught come from each captured term's sections whose first-listed name was ruled to be the person, with section counts and campuses; a section where they are a later name is not counted, the page says so, and a term with nothing linked is not read as teaching nothing. A person known only from Banner's sections credits no rating site. Never shows a blended number, says so on the page, and renders an unrated instructor as unrated rather than as zero. |
| `/prerequisites` - department list + prerequisite graph explorer | Done, as far as the data allows. The list shows each department's current plan with its rule count. The explorer gives each course its rules, the longest chain of courses that must come before it, what names it, and how many courses cannot be taken without it, with every code linking to that course's own row. A chain that runs into a course with no recorded rules says "at least". Every current plan takes Banner's rules from `nahj banner prereqs`. |
| `/plan` - what can I take next term, pulled forward from S4 | Done for eligibility, because a student registering for 144820 needs it before any scorer: the S4 ticker and `/plan` rows say what it does. Linked from the header, the home page, each plan page and each explorer, and listed in the sitemap for each current plan. |
| `/programmes` and `/programmes/[department]` | Done. Each department's current plan, at `/programmes/CS` and the like, where a lower-case address redirects and an unknown department is a 404. Their pools with choose-counts, their required courses by level, a provenance footer and a freshness banner. The prerequisite panel says outright that nothing is recorded rather than showing an empty list, and links to the explorer when something is. |
| Freshness banner when any source is > 30 days stale | Done, on the list, course, instructor, plan and prerequisite pages. It reads when each source was last looked at, not when its content last changed. |
| `/policy` - what Nahj is, and the removal policy | Done. Written before it is needed, per PLAN 4.19. The contact method is the one thing left blank. |
| `robots.txt`, `sitemap.xml`, OG tags in Arabic | Done. The sitemap is built from the database, so a plan imported next semester appears without anyone remembering, and lists only what the pages show: each department's current plan and the courses those plans place. Instructor pages carry `noindex` and are absent from the sitemap, while crawling stays open so the directive is actually read. |
| Deployed on Vercel with the Turso connection | Done 2026-12-07. The bar was a public URL that loads in under 2s on 3G, and that is not measured yet. |

**Demo** Send the URL to five students in a group chat and watch what they click.

**This is the earliest point the project has value.** Everything before it is scaffolding.

---

### S3 - Get the data that does not exist

**Entry** S2 deployed. **This stage is mostly not code.**
**Estimate** ~3 weeks, mostly waiting on humans, made when the electives were thought to be 16

| Deliverable | Done when |
|---|---|
| `course_profile` + `course_profile_revision` schema, admin write path, and validator | Writing a profile through the intake form or the admin view creates a revision row and rejects malformed input |
| LLM drafting pass: official course spec PDF → draft profile | Every elective has a draft, all `review_state: llm_draft`, cost < $0.50 total |
| A structured intake form (Google Form or a page on the site) | Live, linked, and shared |
| **≥ 3 human respondents per elective** | 3 responses for every elective: 162 for the CS plan's 54 alone |
| Every profile promoted to `human_reviewed` | `SELECT count(*) FROM course_profile WHERE review_state='llm_draft'` returns 0 |
| `pairs_well_with` / `pairs_badly_with` filled from respondent answers | |

**Demo** A course page that tells you something a group chat would have taken an hour to tell you.

**This is the stage most likely to kill the project**, and it is the one with the least code
in it. Budget more calendar time than feels reasonable. PLAN §4.4 has five options for
getting this data if the form does not fill up.

---

### S4 - Eligibility, scoring, and the ticker

**Entry** S3 has real profiles for enough of the electives. The bar was 10 of 16, and with 54
for CS it is Khalid's to set again (§11).
**Estimate** ~2 weeks

| Deliverable | Done when |
|---|---|
| `evaluate()` in `packages/core` - pure, no DB | ≥ 30 tests including every `uncertain` path |
| Client-side course ticker: student marks each course passed or taking now | Done, at `/plan/CS` and the like. Works logged out, no server write, no PII, ticks in localStorage per department and never in a URL, which would carry a student's record wherever the link went. They carry over to the department's next plan (Khalid, 2026-12-07), and a tick on a course that plan does not list is kept but not counted. "Taking now" counts as a pass for next term only, and a verdict resting on it says "if you pass". Grades are not asked: a tick is the weakest pass, a D, and every minimum Banner prints for the 1447 plans is 60, which is a D. They come back with the scorer, which reads them. Hours are summed from the ticks, and a level is asked only on a plan with a level rule, which none has yet (Khalid, 2026-10-29). |
| `/plan` - eligible / not-eligible / uncertain, with the *reason* for each | Done, as far as the data allows. Every course of the plan, each rule line marked met, met if you pass, unmet or unreadable, every verdict `verdict()` over `evaluate()`, and the unofficial line PLAN 4.18 asks for on the results. A flagged rule names its note. A course with no recorded rules reads uncertain. One Banner covered and found to need nothing reads available, which on the whole 144810 capture was 41 of the 86 CS courses, CS1111 among them (2026-10-29). |
| Deterministic elective scorer with **explainable weights** | Every score decomposes into named contributions the UI can render |
| Golden test set: 10 realistic student profiles with expected rankings | Ranking changes fail CI |
| Pair-load warning ("these two together is ~18 hrs/week") | |

**Demo** Tick eight courses, get a ranked list with a plain-Arabic reason for every position,
having never logged in and never uploaded anything.

**Design note on the scorer.** It ranks; the LLM does not. A scorer is auditable, instant,
free, testable, and works when OpenRouter is down or the budget is spent. Weights start
hand-set and are tuned against the golden set - this is not machine learning and should not
become machine learning.

---

### S5 - Accounts and contribution

**Entry** S4 done. Deferred this late deliberately (P7).
**Estimate** ~2 weeks

| Deliverable | Done when |
|---|---|
| Auth.js v5 email magic link, university-domain gated | Sign-in works; non-university emails are rejected with a clear message |
| Persist the ticker state to the account | Same result across devices |
| Review submission form (difficulty, workload, usefulness, teaching quality, weekly hours, grade received, free text) | One review per student per course per term, enforced by a unique constraint |
| Moderation queue for `role = 'moderator'` | Pending reviews are invisible to students |
| Abuse controls: rate limit, minimum account age, profanity/PII screen on free text | |
| Review aggregates feed the scorer and course pages | |

**Demo** A second person signs up, writes a review, you approve it, it appears on the course page.

---

### S6 - The optional conveniences

**Entry** S5 done and stable. Every item here is independently droppable.
**Estimate** open-ended

| Deliverable | Notes |
|---|---|
| Banner course and section import (`nahj banner courses` / `sections`, once per term) | Built, PLAN §4.2. Term 144810 went in on Postgres: 11,822 courses over 152 subjects and 30 colleges, 15,674 sections with 29,545 meetings, staff ids and emails never stored, instructor names kept as printed and not linked to people. "Offered this term" is answerable for the plan: 118 of the 165 courses a plan names have a section. Turso gets the term at PLAN §9 step 10. A term the capture does not cover degrades to "offered in the last 3 terms." |
| Transcript upload as an alternative to the ticker | **Requires a vision-capable model.** `deepseek-v4-flash` is text-only. See PLAN §4.3. Text-layer PDFs can use the cheap text path; scans need vision. |
| LLM explanation layer on the scorer output | The model receives only the already-ranked eligible set and writes prose. Cached on a context hash. Budget-capped. Fails to a static template. |
| Admission-announcement ingestion for prerequisite changes | The messiest source. LLM parse with `derived_from` + `confidence` + mandatory human review. |
| Free-form Q&A (Q13) | The only true chat surface. RAG over course profiles and reviews. Not before everything above works. |

---

### S7 - Expansion

Only after CCIS students are actually using it. Another college, or another university.
The plan model already holds any department of any college; the scrapers do not. Assume every
new institution is a fresh scraper and a fresh set of Arabic code aliases.

---

## 9. Claude Code integration

### 9.1 Which stages are agent-driven

| Stage | Claude's role | Your role |
|---|---|---|
| S0 Foundation | Scaffolding, config, CI - high leverage, low risk | Review, run once |
| S1 Ingest | Parsers and normalisers, driven by tests you specify | **Read every prerequisite parse yourself.** P1. |
| S2 Site | Components, routes, styling | Judge whether a student would actually use it |
| S3 Data | Drafting profiles from official PDFs; nothing else | **All of it.** This stage is human work |
| S4 Scoring | Implement the scorer; write the golden-set harness | **Set the weights and write the golden set.** These encode your judgement, not Claude's |
| S5 Auth | Auth wiring, forms, moderation UI | Threat-model the abuse surface |
| S6 Banner | Section-import parser and normaliser | Do the capture by hand; only you can pass the 2FA prompt |

Rule of thumb: **Claude writes the machinery, you own every number and every rule that a
student will act on.**

### 9.2 The hooks

`.claude/settings.json` ships in the repo. Six hooks, each guarding a specific failure mode
this project actually has. Every one of them is `PreToolUse`: a hook that runs afterwards
reports damage rather than preventing it.

| Hook | Event / matcher | What it prevents |
|---|---|---|
| `guard-env.sh` | `PreToolUse` on `Read\|Edit\|Write\|Bash` | Reading or writing the environment file or a transcript artifact. No Banner cookie jar exists to leak now that capture is manual, but neither may ever enter a commit. **P4.** |
| `guard-migrations.sh` | `PreToolUse` on `Edit\|Write` | Editing a committed migration. Its checksum is recorded in `schema_migration`, so the failure surfaces days later on another machine. |
| `guard-bash.sh` | `PreToolUse` on `Bash` | `rm -rf`, **every** `git push` rather than only the dangerous ones, and `db:reset`, `DROP TABLE` or `DELETE FROM` while `TURSO_DATABASE_URL` names Turso rather than a `file:` copy. |
| `guard-em-dash.sh` | `PreToolUse` on `Edit\|Write` | Em dashes anywhere, except the `NO_PREREQ` line in `packages/core/src/prereq.ts` where the dash is data rather than punctuation. |
| `guard-attribution.sh` | `PreToolUse` on `Bash\|Edit\|Write` | AI attribution, on both routes it takes: trailers and footers on git-writing commands, and attribution typed into file content. |
| `guard-doc-drift.sh` | `PreToolUse` on `Bash` | A `git commit` that would leave `CLAUDE.md` or `README.md` describing a repo that no longer exists. Mechanical checks for drift with an identifier behind it, and a standing review gate for the kind that has none. |

They match only the Bash, Read, Edit and Write tools. A command run through PowerShell reaches
none of them, so anything risky, a commit, a delete or anything near `.env`, goes through Bash
(Khalid, 2026-12-07).

All blocking hooks use **exit code 2 with a message on stderr**, which is the unambiguous
documented way for a `PreToolUse` hook to prevent a tool call. The JSON
`hookSpecificOutput.permissionDecision` route is also available but the string values differ
between documentation sections, so exit code 2 is the safer contract.

`CLAUDE.md` carries the invariants in prose; the hooks carry them in code. Both, because
prose is advisory and hooks are not.

---

## 10. Success metrics

Non-commercial, so no revenue metric. What matters:

| Metric | Target for v2.0 | How measured |
|---|---|---|
| Prerequisite correctness | **Zero** reported cases of "Nahj said I was eligible and registration rejected me" | Feedback link on every plan result |
| Coverage | Electives at `human_reviewed`. Was ≥ 14 of 16; with every elective profiled the number is Khalid's to set again (§11) | SQL |
| Contribution | ≥ 30 approved student reviews | SQL |
| Use during a registration window | ≥ 100 distinct `/plan` completions | Vercel Analytics (privacy-preserving, no cookies) |
| Maintainer burden | < 2 hours per semester of manual work | Honest self-report |
| Cost | $0 infrastructure, < $2/month LLM | Turso + Vercel dashboards, `pnpm db:status` |

The first row is the only one that is non-negotiable.

---

## 11. Decisions that need you, not Claude

These are listed with options in `PLAN.md §4`. They are recorded here so they do not get lost.

1. Settled: the rebuild lives on `main` (PLAN §4.0)
2. Whether to formally ask the college/deanship for data access (PLAN §4.2, option B)
3. Which university email domain gates sign-up, and whether alumni are allowed
4. Whether reviews are pseudonymous or fully anonymous, and whether the grade received is public
5. The elective scorer's weights (S4) - these encode a value judgement about what "good for
   this student" means, and they should be yours
6. Settled: what happens when a professor asks for their ratings page to be taken down is
   written at `/policy` (PLAN §4.19)

To do, left open when term 144810's sections were linked to instructors, on 2026-10-13 and
again on Turso on 2026-12-07:

7. **The names to check by hand.** `instructor-review-144810.csv`, kept outside the repo, lists
   three groups, with a last column for Khalid's answer:
   - 82 doubtful unirate pages (item 22)
   - the 101 names the review left unlinked, over 353 sections: 63 the reading could not settle
     and 38 that differ from an instructor only by ال or a space. Until answered those sections
     stay unlinked, their names shown as printed.
   - the 770 names linked as the same person by reading, over 2,676 sections, to spot-check.
     They stay linked unless he says otherwise.
8. **Three pairs of unirate pages whose names are close but do not fold together**, each
   probably one person: عبدالله التويم and عبدالله التويمي (العلاقات العامة), فاطة العريني and فاطمة
   العريني (اللغة الانجليزية), تركية حمود المطير and تركيه المطيري (اللغة العربية والعلوم الاسلامية).
   `UNIRATE_SAME_PERSON` refuses a ruling between names that do not fold together, so merging
   any of them needs that decided first, and a way to record it.
9. **Settled 2026-12-07: most reviews beats latest reviews.** A person listed in several
   departments is filed under the one with the most reviews, even where another department's
   reviews are later.

To do, left open when Banner's prerequisite table became the source on 2026-10-13:

10. **Settled 2026-12-07 where the names match: an old number under the same name is the plan's
    course** (PLAN §4.9). What no course of the plan meets even so reads as uncertain, and is on
    the list to vet below.
11. **IS1497's ruling may pair IS401 with the wrong course.** The ruling reads IS1290 as always
    required and lets IS401 stand in for IS1390. But Banner titles IS401 علاقات الأعمال, the
    same as IS1290, while IS1390 is ندوة, which suggests IS401 is IS1290's old number. The
    same-name ruling of 2026-12-07 leaves this rule as it is, since renumbering IS401 would let
    IS1290 meet both. The 1447 IS plan holds no IS1390, so IS1497 reads as uncertain.
12. **Settled 2026-10-29: which courses a source covered is recorded.** Khalid chose to keep
    Banner's coverage, in `prerequisite_coverage`, so the courses Banner states "none" for, 41
    of the 86 CS ones on the whole 144810 capture, read as having none on every page and as
    available in `/plan`. A schedule or syllabus "none" is not recorded yet and still reads as
    not recorded.

To do, left open when every elective was given a profile on 2026-12-07:

13. **How many profiles are enough.** Two bars were set against 16 electives: S4 starts at 10
    with real profiles, and v2.0 counts as covered at 14 `human_reviewed`. CS alone has 54.

To vet, flagged for later on 2026-12-07. All of 14 to 18 read as uncertain: 14 and 15 because
Banner's requirement names a course the plan does not hold, and 16 to 18 because Khalid asked
for them to (2026-12-07), so each is held in `packages/core/src/review-holds.ts` beside Banner's
rule until it is settled.

14. **CS1446 and CS1448**, two of the 19 electives CS students pick 3 from. Banner asks for
    CS1344 تطوير التطبيقات, and the 1447 CS plan holds no course by that number or name. CS1445
    asks for CS1352 and CS1351, and CS1447 for those and CS1360.
15. **IS1497, co-op training.** Its ruling wants IS1390 or IS401 and the 1447 IS plan holds
    neither (item 11). The IS study plan file asks only for IS1235, IS1321, IS1330 and IS1290.
16. **IT1494, co-op training.** Banner gives it no rule, while the IT study plan file says
    "See note 1" and carries no such note. The CS and IS co-op courses, CS1494 and IS1497,
    require specific courses.
17. **IS1486** asks for IS1350, which Banner prints as IS1250. The IS study plan file asks for
    IS1383, which itself needs IS1350.
18. **CS1242 for IT students** asks for CS1241. The IT study plan file also asks for CS1100; the
    IS one agrees with Banner.
19. **What the same-name ruling renumbered**, for a check: CS1361 to CS1461 (CS1466), CS1372 to
    CS1472 (CS1474, CS1475, CS1476), CS1251 to CS1351 (CS1475), and IS1250 to IS1350 (IS1383,
    IS1484, IS1486, IS1488).
20. **The IT study plan file against the 1447 report.** It prints ENG1040 where the report has
    ENG1050, makes ENG1001 compulsory, leaves out نحو1001, and has two free electives of 3 hours
    where the report has three of 2. Nahj follows the report.

To fix, found while linking on 2026-12-07:

21. **Settled 2026-12-07: الشيخ is not dropped as a title.** It is also a family name, آل الشيخ
    above all. The stored names of 24 instructors it had been cut from were rewritten on Turso,
    and no 144810 link had come out wrong.
22. **Some unirate pages are not people**: course titles, colleges, joke names and keyboard
    mashing, and each shows on the site as an instructor. They are flagged in the review file
    (item 7), beside real people with other words typed into the name and pages giving only one
    name. Nothing is removed yet. Removing a page means teaching the importer to skip it too, or
    the next import brings it back.

---

*End of PRD. Continue to `PLAN.md`.*
