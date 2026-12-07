# Nahj - Execution Plan, Issue Register, and Sanity Check

**Companion to** `PRD.md` v2.0
**Date** 2026-08-11
**Decision context** Rebuild from scratch. No hard deadline. Solo, volunteer, non-commercial.

---

## 0. How to read this

- **§1** is the prerequisite checklist. Nothing starts until it is ticked.
- **§2** is what carries over from v1 and what dies.
- **§3** is the stage-by-stage execution detail.
- **§4** is the issue register: **every problem I can find, with several solutions each and a
  recommendation.** This is the longest section and the most useful one.
- **§5** is caveats - things that will bite and have no clean fix.
- **§6** is the sanity check. Read it before §3. It argues against parts of this plan.
- **§7** is off-ramps and kill criteria.
- **§9** is the rework begun on 2026-12-06, step by step, with where each step stands.

---

## 1. Prerequisites

Nothing in §3 starts until every unchecked box here is ticked. Most take minutes.

### Accounts and access

- [x] **Neon** account, project created, `DATABASE_URL` copied. No card needed. 1 GB per project on the free plan, compute scales to zero after 5 min idle. Done 2026-10-29: project `nahj` in AWS Frankfurt on Postgres 18, linked with `neon init`, which wrote `DATABASE_URL` into `.env` and keeps its link in `.neon`. Not yet loaded. Replaced by Turso before it ever was (below, and §9).
- [x] **Turso** account, replacing Neon (§9). A group in `aws-eu-central-1`, Frankfurt, beside Vercel's functions, then the database and two tokens: read-only for Vercel and the keep-alive job, full access for imports, kept on your machine. Free plan: 5 GB, 500M rows read and 10M written a month, and a database idle for 10 days is archived until someone unarchives it.
- [x] **Vercel** Hobby account, linked to `khaliddosari/Nahj`. ⚠️ Vercel Hobby cannot connect to repos owned by a **GitHub organisation**. Keep the repo under your personal account. Linked on 2026-10-29. First deployed on 2026-12-07 (§9, step 10); every build before that had failed for want of the database.
- [ ] **GitHub secrets.** `TURSO_DATABASE_URL` and `TURSO_READ_TOKEN` (the read-only token), which the keep-alive job reads, were set on 2026-12-07. `OPENROUTER_API_KEY`, and the repo variable `USER_AGENT`, wait for the first workflow that uses them.
- [ ] **OpenRouter** key. You have ~$20. §4.6 shows that this is not the binding constraint.
- [ ] **A domain** (optional). `nahj-courses.vercel.app` is fine for launch. A `.com` is ~$12/yr and is the only thing here that costs money.
- [ ] **Email sending** for S5 magic links - Resend free tier (3k/month) or Postmark. Not needed until S5.
- [x] **A typeface the site may serve.** Thmanyah loads from a jsDelivr URL that carries the
  maker's GitHub handle, which the no-identity rule forbids, and the Thmanyah Font License
  embedded in the files forbids hosting them on any server or embedding them where a visitor
  can download them, so copying them into the site is not the fix. A substitute face is ruled
  out too: Khalid keeps Thmanyah as the house skill loads it (2026-10-29).

  **Settled 2026-10-29: Khalid accepts his handle in the font URL** for launch, and CLAUDE.md
  records it as the one exception to the no-identity rule. That does not settle the licence
  question above; written permission from Thmanyah would.

### Local environment

- [x] Node 22+, pnpm 9+
- [x] No database server, since 2026-12-07 (§9): a `file:` address is a SQLite file, the tests run libSQL in memory, and search is libSQL's own FTS5. Docker, Postgres and the `pg_trgm`, `unaccent` and `pgcrypto` extensions are no longer needed.
- [x] `jq` (the hooks use it)
- [x] Claude Code, with `.claude/settings.json` from this deliverable in place

### Information you must gather yourself

- [x] **The department codes and each department's programme**, in
  `packages/core/src/departments.ts` (2026-12-07). Banner's codes are 07 for CCIS, 0702 for CS,
  0703 for IS and 0708 for IT, as its course listing prints them, and the 1447 report prints
  بكا-عال حاسب, بكا-عال نظم and بكا-عال تقني for their plans.

- [x] **Full Banner plan reports for the cohorts choosing electives now**, exported from
  SWRCAPP the way the 1447 one was. The 1444 and 1445 PDFs in the Docs folder are excerpts:
  page 3 of 6, and pages 1-2 of 6. The 1445 excerpt's blocks add up to 49 courses and 161
  credits against the 52 and 167 its header states, so it would be refused as incomplete, and
  the missing pages are where the gap is. With a full 1445 report, `plan import` and then
  `syllabus import` give that cohort a catalog with its prerequisites. Which cohorts the
  transit plan governs is also needed before its syllabi can go anywhere.

  **Deferred, 2026-10-29.** Khalid has scoped the site to the 1448 cohort for now, and 1448
  reads the 1447 report already imported. These reports are what adding an older cohort needs.

  **Closed, 2026-12-06** (§9): there are no cohorts and the تجسير programmes are dropped, so no
  older cohort's report is needed.

- [x] **Confirm the elective list.** Read off the 1447 CCIS plan by the parser in
  `packages/core/src/plan.ts`, which reconciles all 85 blocks against the totals the document
  states about itself. For CS the answer is not one list of 16. A CS student makes **seven
  separate choices**, picking 14 courses out of 54:

  | Pool | Choose | Of | Credits |
  |---|---|---|---|
  | علوم حاسب متطلبات اختيارية (the departmental electives) | 3 | 19 | 9 |
  | مقررات حرة لكلية الحاسب (college free electives) | 3 | 13 | 6 |
  | المعارف والقيم الاسلامية | 1 | 4 | 2 |
  | قيم تاريخية ووطنية واجتماعية | 2 | 5 | 4 |
  | المهارات المهنية وسوق العمل | 2 | 5 | 4 |
  | المهارات التواصلية والشخصية | 1 | 4 | 2 |
  | متطلب جامعي ٥ | 2 | 4 | 4 |

  **Ruled 2026-12-07: every elective gets a profile**, in all seven pools, the university ones
  included. That is 54 courses for CS alone, and the equivalent sets for IS and IT are in the
  same document and parse the same way. How many profiles are enough to start S4, and to call
  v2.0 covered, were counted against 16 and are Khalid's to set again (PRD §11).
- [x] **Confirm which admission cohorts are live.** As of Aug 2026 (≈ Safar 1448) that is likely 1444–1447 enrolled with 1448 incoming - **verify, do not assume.** The cohort list determines how many catalogs you build.

  **Answered for 1448:** there is no separate 1448 plan. Khalid confirms the department applies
  the newest published plan to the incoming cohort, which today is 1447. So a 1448 student reads
  the 1447 catalog, and Nahj must not create an empty 1448 catalog and show them nothing. The
  older cohorts are still unconfirmed.

  **Scoped instead, 2026-10-29.** Khalid has set the site to cover 1448 alone for now, so one set
  of catalogs is shown, the 1447 one, and everyone admitted earlier, 1447 included, is told
  their plan may differ and is not covered yet. Which older cohorts are live comes back when one
  is added. The filter is `apps/web/src/lib/cohort.ts`; nothing stored changes.

  **Closed, 2026-12-06** (§9): nothing is keyed on an admission year, so there is no list of
  cohorts to confirm, and `cohort.ts` is gone.
- [ ] **Confirm the four CCIS department SharePoint page URLs still resolve.** v1 hardcoded paths like `/AcademicDepts/Pages/kesm Olom alhaseb.aspx`. SharePoint page paths are edited by hand and move.
- [ ] **Collect 3–5 real transcripts** (yours + friends', with permission) as parser fixtures. Redact names and IDs before they touch the repo. Needed for S6, useful earlier for understanding grade formats.
- [ ] **Recruit the curators.** You need ≥ 3 students per elective who have taken it. Start asking *now*, in parallel with S0. This is the long-lead item and §6 argues it is the real project.

### The one thing to do before writing any code

- [ ] **Read §6.** It proposes a one-week test that could save you three months.

---

## 2. What carries over from v1, and what dies

You chose a rebuild. A rebuild that discards a correct data model in the name of freshness is
malpractice, so here is the explicit ledger.

### Carries over - as design, re-implemented in TypeScript

| From v1 | Why it survives |
|---|---|
| Cohort-versioned catalog `(program, admission_year)` | The single most important modelling decision in the domain. A generic course catalog cannot express "1444 students have different prerequisites than 1445." Replaced 2026-12-06 (§9): a plan belongs to a department. What survives is that prerequisites hang off a plan and never off a course. |
| Prerequisites as AND-groups of OR-options, with credit and level thresholds as their own clause | This is what the plan cells actually say. `(CS140 or CS141) and MATH201 and 90 hours` is three groups. |
| `needs_review` instead of dropping unparseable rules | P1. A dropped prerequisite means telling a student they are eligible for a course they cannot register for. |
| Raw-snapshot-first ingestion with content-hash dedupe | Parser bugs are fixed by re-running normalisation, not by re-scraping the university. Also keeps the raw table survivable on a free tier. |
| Arabic subject alias map (`عال`→CS, `نال`→IS, `تال`→IT, `ريض`→MATH, `احص`→STAT, `فيز`→PHYS, `نجل`→ENG) | The *idea* is hard-won. The v1 table was not: it listed `نظم`/`تقن`/`درم`/`معل` and `حصء`, which are department words and a misspelling, not the prefixes any plan uses. Corrected against the 1447 CCIS plan by counting which prefix dominates each program's section. Verify a prefix against a real plan before adding it; a wrong entry resolves to a course that does not exist and nothing errors. |
| Instructor matching = trigram similarity **plus** a first/last-token guard | Token-set similarity alone happily matches `محمد العتيبي` to `محمد الشمري`. |
| Per-source ratings, never blended | P3. |
| Manual Banner capture, no automation | Given SAML + RSA 2FA on every login and no unauthenticated endpoint, capturing by hand is the correct answer. §4.2. |
| A ~60-line LLM client instead of a framework | See §4.6 on LangChain. |
| Hard monthly budget cap checked before every call | |
| The 81 unit tests, **ported** | Especially `test_prereq_parsing.py`. Those strings are real plan-cell shapes. Porting them is a day and it is the best day you will spend. |

### Dies

| From v1 | Why |
|---|---|
| Python as the runtime | Two runtimes, one unpaid maintainer. §4.1. |
| `nahj/transcript/` as an early feature | Highest cost, highest PII exposure, and it was built before anything a student could open. Replaced at launch by the client-side ticker. §4.3. |
| `deepseek-v4-flash` for vision | **That model does not accept image input.** Configuring it for scanned transcripts is a runtime failure waiting to happen. §4.3. |
| The `PRICE_PER_MTOK` table as written | Configured `0.10/0.20`; actual is `0.0679/0.168` for v4-flash and `0.435/0.87` for v4-pro. Prices drift - read them from the OpenRouter response rather than hardcoding an estimate. |
| "The Next.js app reads from the Postgres it fills" | Not an architecture. It is a hope. |
| `db/seed/electives.yaml` as a single-author file | Becomes the `course_profile` table, one row per course, written only by Khalid and versioned in `course_profile_revision`. |
| The LLM as the ranker | The LLM writes prose; the scorer ranks. PRD principle P5, stage S4. |
| The eight-agent framing | §4.6. |
| Playwright / Chromium browser automation | Banner became a manual export by hand; qeeem's JSON endpoint is found once with browser devtools and then fetched directly. No programmatic browser anywhere. §4.2, §4.8. |

---

## 3. Execution detail

Stages, entry conditions and definitions of done are in `PRD.md §8`. This section covers only
the things that are easy to get wrong.

### S0 - Foundation

Order matters here:

1. Schema **first**, before any scraper. Everything downstream is shaped by it.
2. `packages/core` **second**, with its tests, before any I/O exists. If `evaluate()` needs a
   database connection to be tested, the design is already wrong.
3. CI third. A green pipeline on a trivial PR before there is anything to break.
4. Hooks fourth - `.claude/settings.json` in place before Claude touches migrations.

Migration discipline, carried from v1 and worth restating: **numbered SQL files, applied in
order, checksummed in a `schema_migration` table. Editing an applied migration is an error,
not a convenience.** The `guard-migrations.sh` hook enforces this against Claude; your own
discipline enforces it against you.

### S1 - Ingest

Build in this order, easiest to hardest, so you learn the shape of the domain on the easy ones:

1. **unirate** - server-rendered HTML, `undici` + `cheerio`. No browser.
2. **Box index** - the shared-link API. Metadata only. Never download files.
3. **SharePoint plans** - HTML tables, inconsistent between departments, hand-edited. Store
   the raw HTML in the snapshot alongside the structured parse, because the parser *will* be
   wrong about some edge case and you want to re-parse rather than re-scrape.

   There is now a second plan path that does not go through SharePoint at all. Banner emits
   the whole college plan as one PDF report (SWRCAPP), Khalid exports it by hand, and
   `nahj plan read` parses it: `packages/core/src/plan.ts` rebuilds the table from the text
   geometry and checks every block against the totals the document states about itself. The
   1447 export covers **six programmes**, bachelor and تجسير for CS, IS and IT, in 85 blocks
   and 482 course rows, all reconciling. It carries codes, titles, credits, levels and the
   elective pools with their choose-counts. It does **not** carry prerequisites; see 4.9.
   Its titles are cut at the cell's edge, 18 of them mid-title, so where Banner's listing
   prints the same title in full, Banner's is kept (CLAUDE.md, "A term is two files").

   `nahj plan import` writes it. `normalisePlan` turns those blocks into a plan's course,
   requirement and pool rows, labelled with the year the page states, which is never a key. Each
   department's own programme becomes that department's plan, and the تجسير ones are skipped
   (§9). Every programme comes out the same shape: 46 courses, of which a bachelor requires 32
   outright and chooses 14 from pools, and a تجسير requires 40 and chooses 6. That 46 is the
   report's own figure for each programme, so the sum is a second independent check on top of
   the per-block one, and all six pass.
   Whether this replaces the SharePoint scrape or sits beside it is Khalid's call, and turns
   on whether the SharePoint pages carry anything this report does not.
4. **Course-spec PDFs** - links extracted from the programme page. These are the legitimate
   substitute for Blackboard.

   The ABET course syllabi are these, captured by hand, and `nahj syllabus read` parses them:
   `packages/core/src/syllabus.ts` reads the form by geometry. Besides the prerequisites in
   4.9 they carry credits, contact hours, level, the named instructor, a required/elective
   flag, the catalog description, the learning outcomes, the topics by week and the assessment
   split. That last set is most of what a `course_profile` wants, and S3 drafts from it.
5. **qeeem** - SPA. Its data comes from a JSON endpoint the page calls on load. Find that
   endpoint once, by hand, in browser devtools (watch the Network tab), and put its URL in
   config. From then on the scraper fetches the JSON directly. No browser automation.

**Storage discipline.** `raw_snapshot` is append-only and will be your biggest table. For the
plan pages (five of them, tricky parsing) keep the HTML. For instructor pages (hundreds of
them, trivial parsing, review count ticks up most weeks so the hash changes every run) keep
only the extracted fields. At ~60 KB of HTML per instructor, keeping it would have eaten Neon's
512 MB inside a year. Turso's free plan allows 5 GB (§9), and the practice still holds. §4.15.

### S2 - Site

Two things that are cheap now and expensive later:

- **RTL from the first component.** `dir="rtl"` on `<html>`, Tailwind logical properties
  (`ps-4` not `pl-4`) everywhere. Retrofitting bidi is miserable.
- **The provenance footer as a shared component**, used on every page from the first page. P2
  is trivial if it is a habit and impossible if it is a retrofit.

### S3 - Data

The only stage where the bottleneck is people. Run it as a campaign, not a task:

1. Draft every elective from the official course-spec PDFs with one cheap LLM pass. About $0.05
   for CS's 54. Mark everything `llm_draft`.
2. Publish the course pages with the draft badge visible and a prominent "this is a draft -
   correct it" CTA. A visibly wrong draft attracts corrections far better than a blank page
   attracts submissions.
3. Ask specific people directly. Broadcast requests to a group chat get ~2% response; a direct
   message to someone who took the course gets ~60%.
4. Do not gate the site on this stage completing. Ship with the profiles there are, and an
   honest empty state for every other elective.

### S4 - Scoring

Write the golden set **before** the scorer. Ten realistic student profiles, each with the
ranking you believe is correct, written by you, committed to the repo. Then implement until
they pass. Doing it the other way round produces a scorer that encodes whatever the first
implementation happened to do.

Every score must decompose. If a course ranks first, the UI must be able to say *"because
you scored A+ in both prerequisites, it has the lowest reported weekly hours of your eligible
set, and it pairs well with the other course you selected."* A score you cannot explain is a
score a student will not trust, and correctly so.

---

## 4. Issue register

Every issue, several solutions each, and a recommendation. Recommendations are marked ✅.

---

### 4.0 - Repo strategy for the rebuild

**Issue.** v1 is on `main` with real work in it. A "rebuild from scratch" needs somewhere to live.

| Option | Pros | Cons |
|---|---|---|
| **A. New repo `nahj`, archive the old one** | Cleanest history, no confusion | Loses issue history and stars; two places to look for the alias map |
| **B. `v2` branch, merge to `main` at S2** ✅ | v1 stays readable while you port the alias map and tests; one repo; you can `git checkout main -- <file>` any time | Long-lived branch; must resist merging back |
| **C. In-place on `main`, delete as you go** | Simplest | Broken `main` for weeks; nothing to diff against; Vercel deploys garbage |
| **D. Keep v1 as `legacy/` inside the new tree** | Alias map and tests stay one path away | Dead code in the repo forever; CI has to ignore it |

✅ **B.** Branch `v2`, delete `nahj/` and `db/` in the first commit on that branch, port the
alias map and prerequisite tests deliberately from `main`, merge at the end of S2 when there
is a deployed site. Tag `main` as `v1-archive` first so it is never lost.

---

### 4.1 - Language and runtime

**Issue.** v1 is Python with a hypothetical Next.js frontend and no contract between them.

| Option | Pros | Cons |
|---|---|---|
| **A. All TypeScript monorepo** ✅ | One language, one dep tree, one CI, one deploy. Types flow from Drizzle schema → query → React prop at compile time. Node's scraping story is first-class. | Weaker PDF and OCR tooling than Python. Must port ~81 tests. Arabic NLP libraries are thinner. |
| **B. Python pipeline + Next.js web, HTTP contract** | Keeps all v1 code. Python is genuinely better at data work and PDFs. | Two deploys, two CIs, two dependency trees, CORS, auth spanning two runtimes. **This is where solo projects die.** |
| **C. All Python: FastAPI + Jinja + HTMX + Tailwind** | One language, one deploy, keeps every line of v1, simplest possible operationally. Genuinely underrated. | You said Next.js. Weaker interactive story for the ticker in S4. Smaller talent pool if you ever recruit help. |
| **D. TypeScript web + Python **only** for the two jobs it wins at (PDF/OCR), as a GH Actions step writing to the same DB** | Best-of-both, and the Python surface is tiny and batch-only | Still two dep trees, but only one is on the critical path |

✅ **A**, with **D as the escape hatch** if transcript OCR in S6 turns out to be painful in
Node. Keeping the Python surface to a single scheduled batch job - never in the request path -
means it can be added later without becoming an architecture.

Note on **B**: it is the *technically* better answer and the *practically* worse one. The
question is not "which is better engineering" but "which one still has a maintainer in eight
months."

Drizzle went with Postgres on 2026-12-07: the row types are declared beside the SQL in
`packages/db` now, and they still reach the React props.

---

### 4.2 - Banner is behind SAML + RSA 2FA

**Issue.** `bstss.imamu.edu.sa` redirects every path to `auth.imamu.edu.sa`, and RSA two-step
runs on every login. `/StudentRegistrationSsb/` - the app whose class-search endpoints are
publicly documented for Banner 9 - returns 404 on this deployment. There is no unauthenticated
way in. This kills the "fully automated pipeline" idea for section data specifically.

**Decision: capture it by hand.** No programmatic browser, no stored session. Once a semester,
during the registration window, Khalid logs into Banner in his own everyday browser, does the
2FA as normal, and copies out the current section list. He saves it as a raw paste (TSV is
easiest - whatever the page yields with least fuss) into a dated file, and a
`nahj banner import <file> --term <code>` step reads it, stamps it with the capture date, and
normalises it into the `term` and `section` tables.

**Built 2026-10-12, as two JSON files per term and not a TSV.** Khalid's own scraper, which lives
outside this repo because it keeps a login state and P4 says nothing here does, produces a
course listing and a section listing for the term, covering every college. `nahj banner courses`
and `nahj banner sections`, each with `--term <code>`, import them as dated files. The same two
files come every term and the import is additive: a course keeps the facts of the newest listing
it has been in, a section belongs to its term, and an older capture never overwrites a newer one.
Courses go first, because a section needs its course.

Every row is written to `raw_snapshot`, one snapshot per subject, before anything is
interpreted, including the rows of a subject Nahj could not map. The sections file carries each
instructor's Banner id and email address, which Nahj has no use for, so both are stripped before
anything is stored and the normaliser never reads them. Instructor names are stored as printed
and never linked to a person: that is a ruling for a human, and a link made by one survives a
re-import. A capacity of 1000, 5000 or 9999 is a "no limit" marker, so no capacity is stored for
it. The first term, 144810, is 11,822 courses over 152 subjects and 30 colleges, and 15,674
sections with 29,545 meetings, and 118 of the 165 courses a plan names have a section.

| Option | Pros | Cons |
|---|---|---|
| **A. Manual capture in your own browser, once per semester** ✅ | Works today. No browser dependency to install, nothing automated logs in, no session or cookie ever stored. ~10 minutes of your time. | Requires you specifically. A copy-paste chore each semester. Bus factor of 1. |
| **B. Ask the deanship or the college for a data feed** ✅ (in parallel) | The *actual* fix. Official, free, unbreakable, and removes the bus factor. A volunteer student project that helps students is an easy ask. | Slow. May be refused. May come with conditions. |
| **C. Crowdsource via a bookmarklet or extension** | Any logged-in student contributes their own session's section list. Distributes load, no stored credentials. | You are now shipping a browser extension. Review burden, trust burden, and a plausible policy problem. |
| **D. Screenshot upload** - students paste the registration page, LLM extracts | Zero infrastructure, works from a phone | Ugly, lossy, and needs a vision model (§4.3) |
| **E. Do without it.** Show "offered in 3 of the last 4 terms" instead of "offered now" | Zero dependency. The elective *list* is far more stable than the section list. | Answers Q9 approximately rather than exactly |

✅ **A as the mechanism, B pursued in parallel from day one, E as the graceful degradation.**

Build S2 assuming E, so that a missed capture degrades a label rather than breaking a page.
Send the email for B this month - the worst case is a "no" and you have lost ten minutes.

**Non-negotiable - keep the provenance seam.** Even though a human gathers the raw data, it
must land as a dated file the importer reads, never typed straight into rows. `sections_synced_at`
is the capture date on that file, and the page shows it (P2, P6). A manual path that skips the
timestamp is exactly how "offered now" quietly starts lying.

---

### 4.3 - Transcript parsing needs vision, and the configured model has none

**Issue.** v1 sets `MODEL_TRANSCRIPT=deepseek/deepseek-v4-flash` and passes `images` for
scanned transcripts. **`deepseek/deepseek-v4-flash` is text-only** (1M context,
$0.0679/$0.168 per M tokens, no image input). `deepseek-v4-pro` does not advertise vision
either. The scanned-transcript path fails the first time it runs.

| Option | Pros | Cons |
|---|---|---|
| **A. Drop transcript upload from launch. Use a client-side course ticker instead** ✅ | Zero PII, zero LLM cost, zero OCR risk, works offline, ~30 seconds of student time. Removes an entire legal surface. | Slightly more effort for the student than uploading a file |
| **B. Text-layer-only path.** Extract with `pdfjs-dist`; if there is no text layer, tell the student to use the ticker | Cheap, no vision dependency, handles the common case | Scanned transcripts get nothing |
| **C. Add a vision model for the scan path** | Full coverage | Second model in the registry; needs a `supportsVision` flag so misconfiguration fails at boot, not at runtime |
| **D. Client-side OCR (Tesseract.js with Arabic traineddata)** | No server, no API cost, no PII leaves the device | Arabic OCR quality on transcript tables is poor. Large WASM payload. |
| **E. Manual entry with autocomplete over the known course list** | Trivially correct, no OCR at all | Tedious for a student with 40 completed courses |

✅ **A for launch. B + C in S6, behind a `supportsVision` capability flag.**

If you do C, current cheap vision options on OpenRouter are `openai/gpt-5.6-luna`
($0.10/$0.60 per M, currently discounted) and `xiaomi/mimo-v2.5` ($0.14/$0.28 per M, 1M
context, strong document handling). At roughly 4.5k image tokens for a 3-page render, a
transcript costs about **$0.0014**. Cost is not the objection; the objection is that OCR errors
on a grade silently corrupt every downstream recommendation, which is why nothing may be
written until the student confirms the extraction on screen.

**Design rule that prevents this class of bug:** the model registry is typed.

```ts
export const MODELS = {
  explain:   { id: 'deepseek/deepseek-v4-pro',   vision: false, in: 0.435,  out: 0.87  },
  draft:     { id: 'deepseek/deepseek-v4-flash', vision: false, in: 0.0679, out: 0.168 },
  transcript:{ id: 'openai/gpt-5.6-luna',        vision: true,  in: 0.10,   out: 0.60  },
} as const;
```

A call that passes images against a `vision: false` model is a **type error**, not a 400.

---

### 4.4 - The data that matters does not exist

**Issue.** `course_profile` is the moat and it is empty. Professor ratings already exist on
qeeem and unirate - scraping them adds convenience, not value. What nobody has written down
is *what these electives are actually like*. Without it Nahj is a nicer-looking mirror of
data students already have.

| Option | Pros | Cons |
|---|---|---|
| **A. Structured intake form, 3 respondents per course** ✅ | Real experiential data. Multiple respondents dilute one person's bias. | 162 responses, for CS alone, that do not exist yet. Slow. Depends on goodwill. |
| **B. LLM drafts from the official course-spec PDFs, human approves** ✅ | Instant coverage of the *factual* layer: topics, credit hours, assessment weights. ~$0.05 for CS's 54. Citable. | Gets you nothing on difficulty, workload, or "is this professor's version harder" |
| **C. Mine the Box materials** - slide counts, topic headings, project briefs | Reveals what is actually taught vs the official description | Student-maintained and out of date. Metadata only; do not host or redistribute. |
| **D. Publish visibly-wrong drafts to bait corrections** ✅ | People correct errors far more readily than they fill blank forms. Well-documented behaviour. | Requires the draft badge to be genuinely prominent or you have published misinformation |
| **E. Seed from your own experience, one author** | Fast, available today | One person's opinion presented as data. Fragile and unfalsifiable. |
| **F. Ship without it - official descriptions and honest empty states only** | Zero data risk, still useful for Q6/Q7/Q9 | Does not answer Q2, Q3 or Q12, which are the interesting ones |

✅ **B for the factual layer, A for the experiential layer, D as the acquisition tactic, F as
the honest default for anything not yet covered.**

Concretely: draft every elective from spec PDFs (B), publish with the draft badge (D),
direct-message three specific people per course (A), and never render a fabricated difficulty
number (F).

---

### 4.5 - "Live database or normal database?"

**Issue.** Your brief asks whether a live/realtime database is needed, possibly alongside a
normal one.

**Short answer: no, and adding one would be a mistake.** Nothing in Nahj is realtime. Plans
change per catalog year. Sections change once a semester. Ratings tick up weekly. Reviews
arrive a few per day at peak. There is no collaborative editing, no presence, no live feed.

| Option | Pros | Cons |
|---|---|---|
| **A. One Postgres, server-rendered, ISR revalidation** ✅ | Simplest thing that works. Fresh data without redeploying - which is what "live" actually means here. | None at this scale |
| **B. Postgres + Supabase Realtime / Firebase for a "live" layer** | Genuine push updates | Solves a problem you do not have. Second system, second bill, second failure mode. |
| **C. Postgres + Redis cache** | Faster reads | Neon at CCIS scale is already fast enough. Premature. |
| **D. Postgres OLTP + a separate analytics DB** | Clean separation | You have maybe 50k rows. One database. |

✅ **A.** One Postgres. If a page feels stale, the fix is a shorter `revalidate` value, not a
new database, and since 2026-12-06 an import tells the site itself (below).

**Since 2026-12-07 the one database is Turso**, SQLite over HTTP, on Khalid's ruling of
2026-12-06 (§9). The reasoning against a second, realtime database holds unchanged; the Neon
paragraph at the end of this section is history.

**Built 2026-10-29**, because the site is expected to draw heavy traffic. Every page but the two
searches carries `revalidate = 3600`: the home page and the lists at `/programmes`,
`/prerequisites` and `/plan` are prerendered at build, the course, instructor, plan, explorer
and what-can-I-take pages on their first visit, and
each is rebuilt in the background at most hourly. The searches read their query string, so
they render per request and hold their reads in Next's data cache for the same hour. A visit
therefore costs the database nothing while its page is held, an import shows within the hour,
and a rebuild that fails leaves the last good page in place. The cost is that the build now
needs the database, which CI migrates for it.

**Since 2026-12-06 an import shows at once**, because Khalid requires it (§9). Every command that
writes posts a shared secret to `/api/revalidate`, which marks every held page and read stale, so
each is rebuilt on its next visit. The hour stays, as the backstop for an import that could not
reach the site and for the staleness banner, which reads the clock when a page is rebuilt.

**On Neon vs Supabase specifically:** Neon's free tier scales *compute* to zero after 5 minutes
idle. Supabase's free tier **pauses the whole project** after a week of inactivity - and a
weekly cron sits exactly on that boundary. If you want Supabase for Auth and RLS (a real
argument, see §4.8), keep a daily GH Actions ping to prevent the pause, and know you have
taken on that operational chore.

---

### 4.6 - LLM budget, model choice, and LangChain

**Issue.** $20 of credit, no income, and a stated worry that this constrains the design.

**It does not.** Here are the actual numbers with the v2 design:

| Surface | Model | Tokens/call | Cost/call | $20 buys |
|---|---|---|---|---|
| Explanation prose over an already-ranked set | `deepseek-v4-pro` | ~3k in / 500 out | **$0.0017** | ~11,700 uncached |
| Course profile drafting from spec PDF | `deepseek-v4-flash` | ~10k in / 1.5k out | **$0.0009** | one-off, ~$0.05 for CS's 54 |
| Transcript OCR (S6, optional) | `gpt-5.6-luna` | ~4.5k in / 1.5k out | **$0.0014** | ~14,000 transcripts |

With the context-hash cache, a student refreshing the page costs nothing. **Your time is the
binding constraint on this project, not $20.** Design for your attention, not for tokens.

| Option | Pros | Cons |
|---|---|---|
| **A. Thin ~60-line OpenRouter client, no framework** ✅ | Three call sites. Model swap is a `.env` edit. Nothing in the codebase knows the provider. Zero dependency risk. | You write your own retry and structured-output handling - about 40 lines |
| **B. LangChain / LangGraph** | Ecosystem, agent primitives | A large, fast-moving dependency for three HTTP POSTs. Its abstractions cost more to learn than they save here, and its churn is a real maintenance tax on an unpaid project. **Recommend against.** |
| **C. Vercel AI SDK** | Good streaming and React integration, small surface | Worth it *only* if you add a streaming chat UI in S6. Not for batch calls. |
| **D. Direct provider SDKs** | Cleanest per provider | Defeats the "easy to change models" requirement |

✅ **A now, C later if and only if S6's Q&A surface ships.**

**Budget enforcement, non-negotiable:** check month-to-date spend against a hard cap *before*
every call, from actual logged cost. A bug in a loop must cost cents, not the balance. Log
every call with model, tokens, cost and latency.

**On the eight-agent framing.** Running an LLM over structured HTML is slower, more expensive,
and *less* reliable than a parser - because a parser cannot invent a course code that looks
plausible. An agent earns its keep exactly where the input is genuinely unstructured:
transcripts, messy announcement PDFs, and free-form reasoning. That is three surfaces, not
eight, and the difference is whether $20 lasts a year or a fortnight.

---

### 4.7 - Authentication

**Issue.** v1 has an `app_user` table and no auth. Students need persistence and a way to be
held accountable for reviews.

| Option | Pros | Cons |
|---|---|---|
| **A. No auth at launch; ticker state in localStorage/URL** ✅ (S1–S4) | Zero PII, zero cost, zero attack surface. The core product genuinely does not need an account. | No cross-device sync, no accountable reviews |
| **B. Auth.js v5, email magic link, university-domain gated** ✅ (S5) | No passwords to leak. The `@sm.imamu.edu.sa` domain is a natural student gate. Self-hosted, no vendor. | Needs an email sender. Alumni lose access when their email dies - decide policy (§11 in PRD). |
| **C. Supabase Auth + RLS** | Least code. RLS enforces privacy *in the database*, which is a genuinely strong property for student records. | Ties you to Supabase's free-tier pause behaviour (§4.5) |
| **D. Google / Apple OAuth** | Familiar, one tap | Does not prove the person is an Imam student. Third-party dependency for no gain. |

✅ **A for S1–S4, B at S5.** Deferring auth past the useful product is the single biggest
scope win available and it is why P7 exists.

The ticker keeps its state in localStorage alone and never in the URL: a link carries a
student's course record to wherever it is pasted (Khalid, 2026-10-29). There is one key per
department, so ticks carry over to the department's next plan (Khalid, 2026-12-07).

---

### 4.8 - Scraping ethics and fragility (qeeem, unirate)

**Issue.** Both are small volunteer projects, like yours. Hammering them is rude and gets you
blocked.

| Option | Pros | Cons |
|---|---|---|
| **A. Rate limit, cache aggressively, weekly cadence** ✅ | Correct behaviour. Content-hash dedupe means you store only what changed. | Slower |
| **B. Email both maintainers first, offer attribution and a link back** ✅ | Turns a scraper into a partnership. May get you a feed. | Costs an email |
| **C. Do not scrape; link out to them instead** | Zero burden on them, zero legal question | Students lose the "everything in one place" benefit - which is the point of Nahj |
| **D. Aggressive scraping** | - | Do not. |

✅ **A + B.** Send the emails before the first automated run. Attribution on every rating you
display, with a link to the source page. If either asks you to stop, stop that day.

**A no longer includes identifying the bot, and that is deliberate.** `USER_AGENT` is a bare
product token: no name, no handle, no repo link, no contact address. Khalid's decision, and it
applies to every outbound request, not just the polite ones. Reaching a maintainer is what B
is for, from him, on purpose. A request header is not a channel he wants to be reachable on.

---

### 4.9 - Two conflicting sources for prerequisites

**Issue.** Study plans live on the department SharePoint pages; per-cohort prerequisite
*changes* are published as admission announcements. They will disagree. The announcements are
messy PDFs and Word documents. (Written before 2026-12-06, when cohorts went, §9. Banner's
table, below, is the source now.)

| Option | Pros | Cons |
|---|---|---|
| **A. SharePoint plan is authoritative; announcements are advisory and shown as a note** ✅ | Deterministic and parseable. Never silently overridden by an LLM reading a PDF. | Misses a genuine mid-year change until the plan page updates |
| **B. Announcements override the plan when newer** | Most current | An LLM PDF parse silently overwriting a correct rule is exactly the P1 catastrophe |
| **C. Store both, show both, flag the conflict to the student** ✅ | Honest. "The plan says X; announcement dated Y says Z - check with the department." | More UI work; more cognitive load on the student |
| **D. Ignore announcements entirely** | Simple | You lose the per-cohort nuance that motivated the project |

✅ **A + C.** Plan is the base. Announcements are ingested with `derived_from` and
`confidence`, land in the human review queue, and any conflict is *shown to the student* rather
than resolved silently. `prerequisite_group.derived_from` exists precisely for this.

**Banner's own prerequisite table is the better source, found 2026-10-11.** A course's page
in Banner carries the rules registration itself checks, in two sections: "للدليل", which every
student registers under, and "حسب البرنامج", which a programme can add to. They are per course
rather than per cohort, and they already span plan versions: one rule reads CS 1492 or CS 1495,
each at a minimum grade of 60, so a student from either plan meets it, where the 1447 sheet
names only CS 1495. For anyone registering now that makes them more authoritative than any plan
document, and P1 is about exactly that question.

`parseBannerPrerequisites` in `packages/core` reads them. It rewrites the table into ANDed
requirements of ORed options exactly, and removes only what that rewrite repeats: an option
listed twice, a requirement that contains another. That is what lets CS 1322, printed as twelve
and-pairs, read as the two requirements it is instead of 4,096. It keeps every minimum grade as
printed, maps a subject only from a description seen in a real response (eight so far, each paired
with its code by Banner's own subject list and made canonical by the same alias map as every other
source), and refuses to choose an order for و and أو mixed without brackets. For those rules only,
a reading Khalid has given for one course lives in `banner-rulings.ts`, keyed on the course and on
the rule exactly as the parser prints it, so a rule Banner changes goes back to being refused. Two
exist, IT 1392 and IS 1497, both given 2026-10-12.

Run over the 166 courses the 1447 plan names (term 144810, captured 2026-10-11): 121 have rules,
45 state there are none, none is unreadable, all 410 option rows name a course, and every minimum
is 60. Before the subject names, the grade and the two rulings, 73 of the 118 courses with rules
held a row the parser could not name and three were unreadable.

**Ruled 2026-10-13: Banner's table is the source for every catalog, the schedule sheet's CS
rules included.** Laid side by side, the two disagreed on all 45 CS courses they share. Most of
that is Banner listing old plans' numbers as further options, but not all: the sheet requires
STAT 1011 for CS 1201 and Banner does not, and the sheet requires CS 1461 for CS 1465 where
Banner requires CS 1360. Asked which students should be told, Khalid chose Banner, since it is
what registration checks. `nahj banner prereqs` replaces what the sheet said: on Postgres that
was 356 requirements across the six 1447 catalogs, and since 2026-12-07 it writes into every
current plan holding the course (§9).

Banner still names old numbers where the plan has new ones: CS 1474 requires CS 1372, which
carries the title the 1447 plan gives CS 1472. Until 2026-12-07 a requirement no course of the
catalog met as written was flagged rather than rewritten: 7 in each CS catalog (CS 1372,
CS 1344, CS 1361, CS 1251), 5 in each IS one (IS 1250 four times, and IS 1390 or IS 401 for
IS 1497), none in IT.

**Ruled 2026-12-07: an old number under the same name is the new course.**
`normaliseBannerPrerequisites` renumbers it, within one subject and where a single course of the
plan carries the name, and the rule's note says what Banner printed. It never loosens a rule:
beside a number the plan holds an old one is only dropped as that course's twin, and none is
renumbered into the course itself or into one another requirement of the rule asks for, which is
what keeps IS 1497's seminar from being met by IS 1290, whose name IS 401 carries. On the 144810
capture, 5 of the CS plan's 7 are renumbered and so are IS 1250's four; CS 1446 and CS 1448 stay
flagged, since nothing in the plan is named as CS 1344 is, and so does IS 1497.

**Held for review, 2026-12-07.** The study plan files, laid against Banner, disagreed on IS 1486
(they ask for IS 1383, Banner for IS 1350) and, for IT, on CS 1242 (they also ask for CS 1100),
and Banner gives IT 1494, co-op training, no rule at all where the file says "See note 1" and
prints no such note. Until Khalid has vetted them they must not read as open, so
`review-holds.ts` names each with its department and `normaliseBannerPrerequisites` adds a
requirement nothing meets, beside Banner's own. IT 1494 reads as uncertain for everyone, and the
other two as not yet eligible until Banner's requirement is passed, then uncertain. PRD §11
items 16 to 18.

The importer holds the 2026-10-13 ruling in place: a later schedule or syllabus import leaves a
course's Banner rules alone and names it. Each group's provenance is `banner_prerequisites`, its
own source kind since Postgres migration 016, so its freshness is not the course listing's.

Two things that were open are answered:

- **How the pages arrive.** They need a login through the university's SSO, so nothing automated
  logs in for them (P4). A session is also more than one `JSESSIONID`: the browser sends two, plus
  several other cookies, and Banner answered a request carrying only one with its login page.
  Khalid captured these through a session he signed in to himself, partly through a browser pane
  and partly with a small tool he gave that session to, held in memory and never stored. The tool
  is not in the repo, because it uses a session and P4 says nothing automated does. **Ruled
  2026-12-07: it stays external**, and Nahj gets no `nahj banner capture` command, only the files.
- **What 60 means.** 60 is a D, which simply means passed (Khalid, 2026-10-12: his statement, not
  a university document). `evaluate()` already counts a course only if it was passed, and
  `gradePoints("60")` is null, so the parser carries `minGradeLetter: "D"` beside the printed 60.
  No other number is given a letter. A minimum with no letter is a requirement of unknown
  strength and must never be dropped.

**Resolved for 1447 CS, and it was a third document.** The Banner plan report carries no
prerequisite column anywhere in its 12 pages, checked across all six programmes, but the
**two-semester schedule sheet** does, and it is clean: 53 courses, 69 requirements, every one
naming a course the sheet itself lists, nothing needing review. `nahj schedule read` parses it.
It covers بكا-عال حاسب only, so the other five programmes were without until Banner's table,
ruled the source above, covered all six.

Imported and checked end to end: 69 groups over 69 options in catalog 3, nothing flagged. Run
against a student who has finished the first six semesters, `evaluate()` returns 15 of the 19
departmental electives eligible and names what blocks the other four: CS1465 wants CS1461, and
the three security electives all want CS1472. Both of those are level-7 courses the student
takes the same semester, which is the answer being right rather than lucky.

The original problem, restated. So "the plan" in option A
has to mean the SharePoint page rather than the official Banner export, and nobody has
verified that the SharePoint page carries prerequisites either. The only prerequisite source
in hand is the ABET course syllabi, which describe the 1445 and transit plans, not 1447.
Until that is settled there is no authoritative prerequisite source for the current cohort,
which is a larger problem than the conflict this section was written about.

Those syllabi are now parsed and normalised, by `nahj syllabus read`. 80 courses across the
two documents. The 1445 plan comes out complete: 38 prerequisites parsed, 4 declaring none,
nothing needing review and nothing unknown, which becomes 54 `prerequisite_group` rows over 54
options. The transit plan gives 50 groups with 7 flagged, those 7 being the three
contradictions below. Neither document produces a single corequisite group, which confirms
what the geometry said: every corequisite cell in both of them reads "none".

**Settled: a dash between two codes is an AND.** `CS 151 - CS 114`, `CS 114 - STA 111` and
three more like them. The worry was that a lone dash is already how a cell says *no*
prerequisite, so the two readings might collide. They cannot: the rewrite fires only on a cell
that is entirely course codes joined by dashes, and a dash without a code on both sides is left
untouched. An empty cell stays empty, and `CS 1140 - with departmental approval` still yields
one requirement rather than two.

**Settled: `STA` and `PHY` are `احص` and `فيز`.** The syllabi abbreviate in Latin what the plans
write in Arabic, and the course numbers are what settles it rather than the abbreviations
looking right: the 1447 plan lists احص١٠١١ and فيز١١٠٤, and the 1445 syllabi require STA 1011
and PHY 1104 for those same two courses. Without this one course arrives under two canonical
codes.

**Not settled, and deliberately not: the transit plan contradicts itself.** `CS 242`, `CS 364`
and `CS 393` are named as prerequisites and described nowhere in it. The nearest real courses
are CS 252, CS 361 and CS 392, one digit away each, and `CS 364` is required by five courses.
That closeness is the reason not to touch them: a prerequisite corrected to the course we
guessed it meant is the P1 catastrophe with extra steps, and it would be invisible afterwards.
`SyllabusCourse.danglingPrerequisites` carries them and `nahj syllabus read` prints them, kept
apart from references to another subject, which are service courses rather than typos.

---

### 4.10 - Arabic course codes are ambiguous

**Issue.** `عال 1110`, `حاسب 140`, `CS 1110` and `CS140` may all be the same course. Get this
wrong and the entire prerequisite graph is nonsense. Codes also appear with Arabic-Indic
digits (`١١١٠`).

| Option | Pros | Cons |
|---|---|---|
| **A. Explicit alias table, one place, unit-tested** ✅ | Auditable. Adding a new subject is a one-line change with a test. | Manual for genuinely new subjects |
| **B. Fuzzy match on course titles** | Catches renames | Silently wrong is worse than loudly missing |
| **C. LLM resolves ambiguous codes** | Handles novelty | Non-deterministic on the most correctness-critical join in the system |
| **D. Reject unknown Arabic subjects, accept unknown Latin ones** ✅ | An unknown Latin code (`PHYS201`) is still usable as-is; an unknown Arabic prefix is a guess | Requires reviewing the reject log |

✅ **A + D**, with normalisation at the boundary. Every rejected prefix goes to a log you read.
This is the highest-leverage 30 lines in the project.

D still holds, but the map is no longer CCIS-only. The 1447 report prints 25 non-CCIS subject
prefixes, and until they were added 173 of its 482 rows resolved to no code at all, including
every one of the free electives a CS student picks 3 of 13 from. They map to **themselves**
rather than to an invented Latin code: no Latin rendering of ترخ or جمع appears in any document
we hold, unlike STA and PHY where two documents agreed on the numbers, so inventing HIST or SOC
would key a course on a string no other source will ever print. It is an explicit list rather
than a blanket fallback, so an Arabic prefix nobody has seen in a real plan is still rejected,
which is what D asks for.

**Decided 2026-10-12: D applies to free text, and Banner's own list is trusted in a code
column.** Nahj covers every college, and Banner lists 152 subjects, of which a plan had printed
32. A subject read from a structured Banner field, the subject column of its course and section
listings or of its prerequisite table, is accepted if Banner's own list prints it
(`bannerSubject`, from `banner-subjects.ts`, an explicit list and not a fallback) and maps to
itself. Free text is not given the same trust, and that is not caution for its own sake: Banner
has a subject `نظم` that is الأنظمة, and `تقن`, a computer diploma, while a CCIS plan note writes
"نظم 2210" for نظم معلومات and the department word is exactly what the old map got wrong. So
`canonicalSubject` is unchanged and still refuses both, and a prerequisite cell that says
"نظم 2210" stays unparsed rather than becoming a law course. A subject a later term adds is
rejected by the importers, and named in their reject log, until it is added to the list.

"Normalisation" turned out to be two layers, not one. Arabic-Indic digits (`١١١٠`) are the
layer this section was written about. Underneath it sits the encoding the source actually
arrives in: a PDF stores the glyph it painted, so `pdftotext` returns `عال` as presentation
forms outside the Arabic block, with bidi embedding controls between the subject and the
number. Neither `\s` nor NFKC clears those controls. `foldSourceText` handles that layer and
runs before the digit conversion; see `packages/core/src/text.ts`. Skipping it does not
produce wrong codes, it produces no codes at all, which is safe and equally unusable.

---

### 4.11 - The same professor has three different names

**Issue.** `د. محمد بن عبد الله العتيبي` on unirate is `محمد عبدالله العتيبي` on qeeem and
something else again in Banner. A wrong professor on a course page is worse than no professor.

| Option | Pros | Cons |
|---|---|---|
| **A. Normalise (titles, alef/ya/ta-marbuta, tashkeel, tatweel, `بن`, `عبدالله`), then trigram similarity **with a first/last-token guard**, human queue below threshold** ✅ | Catches the easy 90% automatically, escalates the rest. The guard is what stops `محمد العتيبي` matching `محمد الشمري`. | A review queue you must actually work |
| **B. Trigram similarity alone** | Less code | Produces confidently wrong matches. Do not. |
| **C. Manual mapping only** | Perfectly correct | Hundreds of instructors. Unsustainable. |
| **D. LLM adjudicates ambiguous pairs** | Handles genuinely hard cases | Non-deterministic on an identity join. Acceptable only as a *suggester* into the human queue. |

✅ **A**, with **D as an optional suggester** that never auto-confirms. Confirmed matches are
sticky: a human decision must survive the next scrape.

The cross-source half is not built yet, because only one source writes instructors so far. The
within-source half is, and Khalid has ruled on it: **two profiles whose folded names and stated
departments both match are one person**, merged automatically, each keeping its own rating.
Anything less than that stays queued with no rating. (Since widened: see 2026-10-13 below.)

A rule rather than a judgement per row, so the next capture does not have to be read by eye
again. Over the current one it merges 4 and leaves 5, the ones it cannot settle: محمد أحمد ولد
سيداتي in نظم المعلومات and in الرياضيات, and مريم النملة whose two English-department profiles
differ from a third in إدارة الأعمال, among them. A department neither profile states is not
evidence and does not merge.

**Ruled 2026-10-11: all five are one person.** Each ruling is a line in `UNIRATE_SAME_PERSON`,
keyed on unirate's doctor keys and applied by the parser on every import. That is how "a human
decision must survive the next scrape" is met: a flag in one database would not reach a fresh
import into another, and a ruling tied to capture order would break the first time unirate
listed profiles differently. Rulings and the department rule join profiles transitively, so one
ruling on مريم النملة's English profile carries the other English profile with it.

**Also ruled: a person with several pages is filed under the department those pages hold the
most reviews in**, summed per department, a tie staying on the first page's. That moved two of
them: محمد أحمد ولد سيداتي to الرياضيات, where 85 of his 99 reviews are, and مريم النملة to اللغة
الانجليزية, where 67 of her 72 are. Only a department one of the person's own unirate pages
states may move, so a department another source sets later is never overwritten by this.

**Ruled 2026-10-13: a name in two departments is one person.** The full run left 64 pages in the
queue, each sharing a name with someone in another department, and Khalid ruled the general
case rather than each page: profiles that fold to one key and each state a department are one
person whatever the departments, filed under the department with the most reviews. All 161
duplicate pages of the full run now merge and 30 people moved department. A page that states no
department still waits, since it carries no evidence at all. He also named the department with
the latest reviews, and ruled on 2026-12-07 that the count wins where the two disagree. The
trade is deliberate: two different people who share a name now share a page, each card still
showing only its own figure (P3).

---

### 4.12 - Courses get renamed, renumbered and discontinued

**Issue.** Stated explicitly in your brief. A code that disappears must not silently vanish
from a student's plan.

| Option | Pros | Cons |
|---|---|---|
| **A. `course_alias` table (old code → new code, effective term), never delete a course** ✅ | Historical transcripts keep resolving. "This was CS431, now CS4310" is renderable. | Aliases must be spotted, which is manual |
| **B. Soft-delete with `discontinued_at`** ✅ | Old data stays queryable; the course page can say "no longer offered" | Complements A rather than replacing it |
| **C. Hard delete** | Clean | Breaks every historical record. No. |
| **D. Diff consecutive snapshots and alert on disappearance** ✅ | The raw layer makes this a SQL query, not a job | Needs somewhere to send the alert - a GitHub issue is enough |

✅ **A + B + D.** The append-only raw layer is what makes D nearly free; use it.

---

### 4.13 - Hosting and scheduling constraints

**Issue.** Free tiers have edges that will surprise you mid-build.

Vercel's and GitHub's lines were verified on 2026-08-11:

- **Vercel Hobby:** runtime logs retained **1 hour** - a production error from last night is
  gone. 100 deployments/day. Function duration is capped (10s default / 60s max on the legacy
  non-Fluid limits; Fluid compute changes the numbers but not the conclusion - a full scrape
  does not belong in a serverless function). **Hobby projects cannot connect to Git repos owned
  by a GitHub organisation** - keep `Nahj` under your personal account. Verify the current
  function limits at `vercel.com/docs/limits` before relying on any specific number.
- **Turso free**, which replaced Neon (§9): 5 GB storage, 500M rows read and 10M written a
  month. A database with no query for 10 days is archived until someone unarchives it, so
  `keep-alive.yml` reads one row every three days.
- **GitHub Actions:** free for public repos, generous for private. No duration cap that matters here.

| Option for the scheduler | Pros | Cons |
|---|---|---|
| **A. GitHub Actions cron** ✅ | Free, any frequency, has secrets, can open an issue on failure | Not "in the app" |
| **B. Vercel Cron** | Same platform | Function duration cap (60s on Hobby) will kill a full scrape |
| **C. External scheduler (cron-job.org) hitting an API route** | Simple | Same duration cap, plus a third party in the loop |
| **D. Your laptop** | Free | Only runs when the laptop does |

✅ **A** for the weekly scrape. Banner is not scheduled at all - it is a manual local import
you run once a semester (§4.2).

Make the workflow open a GitHub issue on failure. **A scraper that quietly stops working is
worse than one that fails loudly**, because you will keep serving stale data believing it is
fresh - and P6 is then violated invisibly.

---

### 4.14 - Review cold start and abuse

**Issue.** Zero reviews at launch. Then, eventually, someone writes something defamatory about
a professor, or a professor's friends brigade the ratings.

| Option | Pros | Cons |
|---|---|---|
| **A. Pre-moderation: nothing visible until approved** ✅ | No defamation ever goes live | You are the bottleneck; latency between submission and publication |
| **B. Post-moderation with report button** | Faster publication | Something bad is live for some window |
| **C. Structured ratings only, no free text** | Nearly abuse-proof | Loses the most useful part - the sentence that explains the number |
| **D. Free text allowed but only about the *course*, never the person** ✅ | Sharply narrows the defamation surface. Numeric teaching-quality ratings still carry instructor signal. | Needs enforcement in the form UI and in moderation |
| **E. Require an account + one review per course per term + minimum account age** ✅ | Kills casual brigading | Adds friction; needs S5 |

✅ **A + D + E.** Pre-moderate, restrict free text to the course rather than the person,
enforce one review per student per course per term with a database constraint. Show review
counts prominently - "3 reviews" reads very differently from "47 reviews," and honesty about
sample size is itself a feature.

---

### 4.15 - 512 MB is smaller than it sounds

**Issue.** `raw_snapshot` is append-only. Instructor pages change content hash most weeks
(review counts tick up), so a naive implementation writes a fresh ~60 KB HTML row per
instructor per week. A few hundred instructors × 52 weeks fills the free tier inside a year.
(The tier was Neon's. Turso's 5 GB (§9) loosens this without removing it.)

| Option | Pros | Cons |
|---|---|---|
| **A. Store extracted fields only for high-churn, high-count sources; keep raw HTML only for the five plan pages** ✅ | Kills the growth curve at the source. Plan pages are where re-parsing actually matters. | Cannot re-parse an instructor page from history |
| **B. Retention policy: keep the latest snapshot plus N historical versions per key** ✅ | Bounded growth by construction | Loses deep history |
| **C. Compress payloads before insert** | Cheap win | Complicates queries; jsonb loses its indexability |
| **D. Upgrade to a paid tier** | Simple | Costs money on a no-income project |
| **E. Archive old snapshots to a cheap object store** | Unbounded history | Another system, another credential |

✅ **A + B.** Also: `pnpm db:status` reports database size, the five tables with the most rows,
and snapshot versions per key. **A rising versions-per-key number means some source is
changing its hash every run** - that is the metric to watch.

---

### 4.16 - Hijri and Gregorian, terms and cohorts

**Issue.** Admission years are Hijri (1444, 1445…). Banner term codes are Gregorian-ish
(`202510`). Registration windows are announced in Hijri. Getting a cohort boundary wrong
assigns a student the wrong prerequisite set - a P1 failure.

| Option | Pros | Cons |
|---|---|---|
| **A. Store both; never convert implicitly. `admission_year` is Hijri and explicitly labelled; `term_code` is Banner's string, opaque** ✅ | No silent conversion bugs | Two representations to reason about |
| **B. Convert everything to Gregorian on ingest** | One representation | Hijri years do not map cleanly to Gregorian years; a lossy conversion at the boundary is exactly the wrong place |
| **C. Ask the student their admission year, never infer it** ✅ | The student knows. It is one dropdown. | One more field |
| **D. Infer the cohort from the transcript** | Fewer questions | Inference on the single most consequential field. No. |

✅ **A + C.** `normalize plans --cohort 1447` takes the year explicitly and never guesses,
because the SharePoint page shows the plan currently in force without saying which cohorts it
applies to. That judgement stays with a human.

While the site covers 1448 alone (2026-10-29) there is nothing for C to choose between, so
every page of plan data states the cohort it covers instead of asking. The dropdown arrives
with the second cohort.

**Superseded 2026-12-06** (§9): nothing is keyed on an admission year any more. A plan belongs
to a department, its stated year labels the edition and is never a key, and `nahj plan import`
takes `--year` and checks it against the page, for the reason C gave. A student picks a
department, not a cohort.

---

### 4.17 - Bus factor is 1

**Issue.** You are the only person who can run the Banner capture, work the review queues,
approve profiles, and fix a broken scraper. **This is the most likely cause of death for the
project**, more likely than any technical problem in this document.

| Option | Pros | Cons |
|---|---|---|
| **A. Design so that stale data degrades honestly rather than breaking** ✅ | The site stays useful and truthful for months of neglect | Requires the freshness banner and "offered in 3 of last 4 terms" fallback everywhere |
| **B. Recruit one co-maintainer before launch** ✅ | Halves the burden; someone to hand it to when you graduate | Finding someone who will actually show up |
| **C. Open-source everything with a real CONTRIBUTING.md** ✅ | The project can outlive you, and a future maintainer can read the code even if they never get write access to `course_profile` | Documentation effort |
| **D. Accept it and plan an explicit sunset** | Honest | Sad, but better than a site quietly serving 2026 prerequisites in 2029 |

✅ **A + C**, with **B as the highest-value non-code task in the whole plan.**

Note this drops the git-pull-request contribution path considered in earlier drafts. Since
Khalid remains the sole writer to `course_profile` regardless of mechanism (form, bot, or
direct edit), routing corrections through git would add ceremony without adding safety - see
PRD §7.4. It does mean the bus-factor problem for *that* table is real and unsolved by
anything other than B: a co-maintainer with database access.

Add a hard rule: **if the pipeline has not run successfully in 60 days, the site shows a
site-wide banner saying so.** Better a visibly stale Nahj than a confidently wrong one.

---

### 4.18 - A student registers wrong and blames Nahj

**Issue.** Reputational and, in a soft sense, ethical. You are not the registrar.

| Option | Pros | Cons |
|---|---|---|
| **A. Persistent, non-dismissable "unofficial - verify with your academic advisor" line on every eligibility result** ✅ | Honest, and sets expectations at the moment of decision | Slight friction |
| **B. Show the source and date for every prerequisite rule, with a link to the university page** ✅ | Lets the student verify in one click. This is P2 doing real work. | - |
| **C. Surface `uncertain` rules loudly rather than assuming they pass** ✅ | The single most important UI decision in the product | Some results look less clean |
| **D. Terms of service with a liability disclaimer** | Standard | Nobody reads it; A and B do the actual work |

✅ **A + B + C**, and D as boilerplate. C is the one that matters: when the parser could not
read a rule, say *"we could not read this rule: 'موافقة القسم' - check with the department"*
rather than quietly treating it as satisfied.

---

### 4.19 - A professor asks to be removed

**Issue.** Will happen eventually. Decide the policy before it does, not during.

| Option | Pros | Cons |
|---|---|---|
| **A. Remove on request, no argument** ✅ | Zero conflict. Costs one data point out of hundreds. | Sets a precedent; a bad professor can erase signal |
| **B. Refuse, cite that the data is public on qeeem/unirate** | Consistent | You are now in a dispute with a faculty member, as an unofficial student project |
| **C. Remove Nahj's own reviews, keep the linked-out third-party ratings with attribution** ✅ | Honours the request for what you control; does not misrepresent what other sites publish | Requires explaining the distinction |
| **D. Publish a takedown policy up front** ✅ | Turns an incident into a procedure | Ten minutes of writing |

✅ **A/C + D.** Write the policy page during S2, before you need it. Remove what you host,
link to what you do not, and never argue.

Also decided, and part of the same concern: **instructor pages carry `noindex`.** A page
removed from Nahj can sit in a search cache for weeks, so keeping those pages out of the index
in the first place is what makes the removal promise worth anything. Crawling is left open
deliberately, because a `Disallow` stops a crawler ever reading the `noindex`, which is how a
URL ends up indexed with no content and no route to removal. The plan and course pages are
indexable; only the pages naming a person are not. One line to reverse.

Written: `/policy`, and the instructor pages point at it. It states the A/C policy outright,
that a request needs no reason and no proof and is never referred to the university. The one
gap left deliberately blank is **how to reach you**, because inventing a contact address
publishes a channel Khalid has not agreed to. Fill that in before the site goes to students.

---

### 4.20 - Scraper breakage is silent by default

**Issue.** A SharePoint page moves, qeeem changes its API shape, and the pipeline keeps
"succeeding" with zero rows.

| Option | Pros | Cons |
|---|---|---|
| **A. Assert expected minimums per source; fail the run if a scrape returns implausibly few rows** ✅ | Catches the common failure directly | Thresholds need occasional tuning |
| **B. Open a GitHub issue on failure, labelled, deduplicated** ✅ | Free alerting with history | Only as good as your notification settings |
| **C. Freshness banner on the site when a source is > 30 days stale** ✅ | The student sees the truth even if you missed the alert | - |
| **D. Snapshot-diff alerting on large deltas** | Catches subtle breakage, not just total failure | More tuning |

✅ **A + B + C.** "0 courses parsed" must be a red build, not a green one.

---

## 5. Caveats

Things that will bite. Most have no clean fix; they need awareness.

1. **SharePoint page paths are hand-edited and will move.** The v1 paths
   (`kesm Olom alhaseb.aspx`, `kesm Nozom almalomaT-22-10-1435-2.aspx`) contain transliterated
   Arabic and a 1435 date. Treat every URL as a fixture that expires. Verify all five before S1.

2. **The prerequisite parser will be wrong about something you did not anticipate.** Plan cells
   are free text written by different people over years. The mitigation is not a better parser;
   it is that unparseable input is *visible* rather than dropped.

3. **"16 electives" did not survive contact with reality.** Verified against the 1447 plan: CS
   has 19 departmental electives choose-3, not 16, and that is one of seven separate choices a
   student makes. See the checklist in §1. The underlying warning stands for everything else
   in this document: different tracks, different years, and courses that are elective for one
   programme and required for another. Verify before hardcoding anything.

4. **Banner term codes are opaque.** `202510` - is that the Gregorian year plus a season digit,
   or Hijri-derived? Do not decode it. Store it as a string, display the human name Banner
   gives you, and let it be a foreign key.

5. **Neon's cold start is real.** ~0.5s on the first query after idle. On a page a student
   opens once a week, that is the *typical* experience, not the exception. Use ISR so most
   page loads never touch the database. (Neon was replaced by Turso, §9, whose free-plan risk
   is the 10-day archive instead, which the keep-alive job guards. The ISR advice stands.)

6. **Vercel Hobby runtime logs live for one hour.** If you need to debug a production error
   from last night, it is gone. Log anything you care about to the database.

7. **OpenRouter model IDs and prices change.** `deepseek-v4-pro` was released 2026-04-24 and
   `deepseek-v4-flash` is dated 0423. Read cost from the API response; treat any hardcoded
   price as an estimate for the pre-flight budget check only.

8. **Structured output support is not guaranteed.** Neither DeepSeek page confirms
   `json_schema` response-format support. **Verify with a one-call test in S0** and keep a
   fallback that parses fenced JSON out of a plain text response. Validate against the schema
   either way - the schema guarantees shape, not that the course codes are real, so also
   filter model output against the eligible set.

9. **Arabic text handling has sharp edges throughout.** Alef variants (ا/أ/إ/آ), ya vs alef
   maqsura (ي/ى), ta marbuta (ة/ه), tatweel, tashkeel, Arabic-Indic digits, and RTL/LTR mixing
   in course codes. Normalise once, at the boundary, in one function, with tests.

10. **The `course_profile` table is the product.** Back up the database somewhere other than
    the host's own durability guarantees would suggest is necessary - the rows represent dozens
    of hours of human interviews and are irreplaceable. A daily dump to a second location costs
    nothing and is the cheapest insurance in this whole plan. None is set up yet.

11. **You will be tempted to build the chatbot early.** It is the most fun part and the least
    valuable. It is in S6 for a reason.

12. **A registration window is about one week long, twice a year.** Almost all traffic and all
    real feedback arrives in those two weeks. Plan releases around them, and instrument before
    them, or you wait six months for the next signal.

---

## 6. Sanity check

This section argues against parts of the plan above. Read it before committing three months.
It was written before cohorts went (§9): read its "cohort" as a department's plan.

### 6.1 The honest value assessment

Nahj has three layers. They are not equally valuable.

| Layer | Exists elsewhere? | Real value |
|---|---|---|
| **Cohort-versioned prerequisites + eligibility** | No. Genuinely scattered and genuinely hard. | **High.** This is the project. |
| **What is actually taught / how hard is it** | No, only in people's heads | **High**, and entirely dependent on §4.4 succeeding |
| **Professor ratings** | Yes - qeeem and unirate already do this | **Low.** Convenience only. |
| **LLM recommendation** | No | **Medium at best**, and the flashiest part. With a few dozen courses and known eligibility, a scored list is 90% of the value and the prose is polish. |

**Implication:** the ranking of stages in the PRD is deliberately the inverse of how exciting
the parts are. If you find yourself building S6 during S1, that is the signal to stop.

### 6.2 The cheapest possible test of the core assumption

The assumption underneath everything is: *students want this enough to use it, and enough to
contribute to it.* That assumption has not been tested and it costs three months to test the
expensive way.

**The one-week test.** Before S0:

1. Hand-write a single static page - one HTML file, no database, no pipeline - covering the
   19 departmental CS electives. For each: the official description, what it is actually like
   (your own knowledge plus three friends'), typical instructors, prerequisites for the current
   cohort.
2. Deploy it anywhere. GitHub Pages is free.
3. Share it in the student group chats during or just before a registration window.
4. Watch: do people open it? Share it onward? Correct it? Ask for more?

If the answer is yes, you have validated the thesis *and* you have already collected the
S3 data by hand - the hardest stage - before writing a line of pipeline code.

If the answer is no, you have learned that for one week instead of three months, and the
useful conclusion may be that the problem is real but a website is not the answer (a pinned
message might be).

**I would do this before S0.** It is not a detour; the static page becomes the seed data.

### 6.3 Where this plan is probably wrong

- **Fifty-four courses is still a small number.** A well-maintained spreadsheet serves most of the
  need. The parts that genuinely justify software are (a) per-cohort prerequisite logic and
  (b) per-student eligibility. If you built *only* those two and hand-maintained everything
  else, you would capture most of the value for a fraction of the effort. That is a legitimate
  alternative plan and I am not confident it is worse than this one.
- **The rebuild costs you a working data layer.** v1's schema and 81 tests are real assets.
  The rebuild is justified by R1–R7 in the PRD, but if you find yourself three weeks in and
  slower than v1 was, porting v1's Python pipeline behind a thin API (§4.1 option B) is a
  respectable retreat, not a failure.
- **The estimates are guesses.** "One week" for S0 assumes uninterrupted focus that a student
  with coursework does not have. Multiply by two or three and plan accordingly.
- **S3 may simply not happen.** 162 form responses from volunteers, for CS alone, is a real
  ask. If it stalls, the honest move is to ship the factual layer alone (§4.4 option F) rather
  than to fabricate.

### 6.4 What would make this obviously worth building

- The college says yes to a data feed (§4.2 option B). Removes the bus factor and makes the
  automation promise real.
- Twenty students fill the intake form in the first week. Proves the contribution loop.
- One co-maintainer joins. Halves the burden and lets the project outlive your graduation.

Any one of those changes the risk profile substantially. **Pursue all three during S0–S2, in
parallel with the code.** They are worth more than any feature in this document.

### 6.5 What is genuinely good about this plan

To be even-handed: the parts I would defend strongly are the cohort-versioned catalog model,
never dropping an unparseable prerequisite, per-source ratings that are never blended, the
deterministic scorer with the LLM confined to prose, deferring auth past the useful product,
and replacing transcript upload with a client-side ticker. Those six decisions are the
difference between a product students trust and one they check against a group chat anyway.

---

## 7. Off-ramps and kill criteria

Decide these now, while you are not emotionally invested in sunk cost.

| Trigger | Response |
|---|---|
| One-week test (§6.2) gets no engagement | Stop. The problem may be real and a website may not be the answer. |
| S1 not done in 6 weeks of real effort | Drop to the static-plus-eligibility scope in §6.3. |
| Fewer than 8 courses reach `human_reviewed` by end of S3 | Ship the factual layer only. Do not fabricate. |
| The pipeline has not run in 60 days | Site-wide staleness banner, automatically. |
| You graduate or lose interest | Hand over, or publish a farewell notice and freeze the site read-only with a dated banner. Do not let it rot silently. |
| A scraper breaks and stays broken for 2 cycles | Remove that source from the UI rather than showing stale data as current. |

---

## 8. First five actions

Written before S0 and kept as history. Where the work stands now is §9.

1. Read §6.2 and decide whether to run the one-week test. *(Recommended: yes.)*
2. Tag current `main` as `v1-archive`, create branch `v2`.
3. Send two emails: the college/deanship about a data feed (§4.2 B), and the qeeem and unirate
   maintainers about attribution (§4.8 B).
4. Start asking students for elective write-ups. This is the long-lead item and it has nothing
   to do with code.
5. Install `.claude/settings.json` and `CLAUDE.md`, then begin S0.

---

## 9. The rework, in progress

Started 2026-12-06, from Khalid's rulings that day: no cohorts, three departments (CS, IS, IT)
each with its own plan, prerequisites and electives, a new plan superseding the old one and the
old one kept whole as history, Turso in place of Neon, and $0 a month on Vercel and Next.js.
CLAUDE.md records the rulings; this is the order they are built in, and where each step stands.
A step that waits on Khalid does not start until he says so.

1. **Record the rulings.** *Done 2026-12-06*, in CLAUDE.md, the README and this section.
2. **Turn link prefetching off everywhere.** *Done 2026-12-06*, so a registration week cannot
   spend the free plan's million CDN requests (CLAUDE.md, "Link prefetching"). It stays off for
   now, and Khalid will decide later whether some links get it back (2026-12-07).
3. **Run in Frankfurt.** *Done 2026-12-06*, Khalid's choice over Mumbai: Turso's database goes in
   `aws-eu-central-1`, and Vercel's functions run in `fra1`, set in `apps/web/vercel.json`.
   Neon's project is in Frankfurt too, so the setting helps before the move as well as after it.
4. **Draft the SQLite schema.** *Drafted 2026-12-06, approved by Khalid 2026-12-07.*
   `packages/db/turso/` holds it, tests that run it on libSQL in memory, and a README with what
   it decides and what he has ruled.
5. **Show an import on the site at once.** *Done 2026-12-06.* Every command that writes tells the
   deployed site through `/api/revalidate`, and `nahj site refresh` does it after a write no
   command made. Each held page is rebuilt on its next visit, and the hourly hold stays as the
   backstop that keeps the staleness banner honest.
6. **Keep the database from being archived.** *Done 2026-12-06.* Turso archives a free database
   after 10 days with no queries, and only a person can bring it back, so
   `.github/workflows/keep-alive.yml` reads one row every three days. Without its two secrets it
   reports that there is nothing to keep awake. GitHub turns off a schedule after 60 days without
   a commit only in a public repository, and this one is private.
7. **Create the Turso database.** *Done 2026-12-07*, in `aws-eu-central-1`, with two tokens: a
   read-only one for Vercel and the keep-alive, since the site never writes, and a full one that
   stays on Khalid's machine for imports. Turso refuses a write from the read-only one,
   `PRAGMA foreign_keys` answers 1 (`packages/db/turso/README.md`), and the keep-alive's first
   run passed.
8. **Port `packages/db` to libSQL.** *Done 2026-12-07.* `@libsql/client` replaces `postgres`
   and Drizzle, and every query is SQLite, `db:status` included. The migrator runs
   `packages/db/turso/migrations/`, whose first file is the approved schema, unchanged but for its
   header comment. Every database suite runs on libSQL in memory inside `pnpm test`, so `test:db`
   and CI's Postgres service are gone, and CI migrates an empty file on the runner to build
   against. A relative `file:` address names a file at the repo root, so one address is one
   database whichever package opens it. Nothing has been written to the Turso database.
9. **Replace cohorts with departments.** *Done 2026-12-07*, together with 8, since the approved
   schema has no cohort to port to. `--cohort` became `--year`, `--program` became
   `--department`, the routes are `/programmes/CS`, `/prerequisites/CS` and `/plan/CS` (a
   lower-case address redirects), `/courses` filters on `?department=`, and
   `apps/web/src/lib/cohort.ts` is gone. Every page reads each department's current plan, names
   its year, and tells a student on an older plan that theirs may differ. `nahj banner prereqs`
   writes into every current plan holding the course. The importer does what was ruled on
   2026-12-07: a later stated year supersedes the current plan, the same year updates it in place,
   and a same-year report that adds or drops courses stops unless `--update` says to replace the
   list, which deletes the dropped courses' rules with them. Which department a report's
   programme belongs to is `packages/core/src/departments.ts`, which holds Banner's codes and each
   department's programme in the 1447 report, so an import writes all three plans and skips the
   تجسير programmes. Ruled later that day: a student's ticks carry over to their department's
   next plan. They are kept per department in the browser, and a tick on a course the new plan
   does not list is set aside, neither counted nor thrown away.
10. **Load Turso and deploy.** *Done 2026-12-07*, as README "Deploying" describes. The 144810
    prerequisite capture is a file again, all 166 courses, rebuilt from the raw snapshots the old
    database holds: a query in Neon's SQL editor, saved as the importer reads it.

    The site is at `https://nahj-courses.vercel.app`, and was checked there the same day: pages
    open without a Vercel login, Arabic search finds what the local copy finds, `/api/revalidate`
    refuses a caller without the secret, and after `nahj site refresh` each page was rebuilt on its
    next visit. The addresses Vercel makes with the account name in them ask for a login.

    Term 144810's sections were linked to instructors on Turso the same day, read again from the
    names, since October's links had reached only a local Postgres. Of the 11,348 sections that
    name anyone, 10,995 are linked: 997 names matched an instructor exactly, 770 close ones were
    read as the same person, and 1,136 became instructors of their own. 101 names over 353
    sections wait for Khalid (PRD §11, 7).

    On Khalid's word, the load records the plan report, the two Banner listings and the full
    unirate run as captured on 2026-12-07, the day they were loaded. They were taken earlier: the
    report was generated on 2026-07-02, and the old database dates the course listing
    2026-10-11T22:24:02Z, the section listing 2026-10-11T22:44:17Z and the unirate run
    2026-10-12T03:12:08Z. The prerequisite capture and the August one kept their own dates.
11. **Archive the 17 Postgres migrations.** *Next, now that 10 is done.* Khalid's choice of 2026-12-07 over
    deleting them or keeping them beside the SQLite series. `docker-compose.yml`, the local
    Postgres nothing reads now, is his to retire at the same time.

**Outside the rework, not designed yet.** Khalid plans a vector or document database holding
course slides, which an agent reads to give an informed suggestion (2026-12-07), so slides are
not in the Turso schema. It sits under P5 and P8 and the $0 budget like every other model call.
Where the slides come from has to be settled first: they are usually the lecturer's own, which
is one reason Blackboard is never scraped.

---

*End of plan.*
