/**
 * Typed view of the schema. The SQL in packages/db/migrations/ is
 * authoritative for DDL; this file is checked against it by
 * test/schema-drift.test.ts, which applies the migrations to a real
 * Postgres and compares column names table by table. Add a column in one
 * place without the other and that test fails.
 */
import { relations, sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  serial,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// --- 002_raw_layer.sql ---------------------------------------------------

export const sourceKind = pgEnum("source_kind", [
  "sharepoint_plan",
  "sharepoint_announcement",
  "unirate",
  "qeeem",
  "box",
  "banner_terms",
  "banner_sections",
  "banner_catalog",
  "manual",
  // 016
  "banner_prerequisites",
]);

export const runStatus = pgEnum("run_status", ["running", "ok", "failed", "partial"]);

export const scrapeRun = pgTable("scrape_run", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  source: sourceKind("source").notNull(),
  status: runStatus("status").notNull().default("running"),
  triggeredBy: text("triggered_by").notNull().default("cron"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  error: text("error"),
  stats: jsonb("stats").notNull().default({}),
});

export const rawSnapshot = pgTable(
  "raw_snapshot",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => scrapeRun.id, { onDelete: "cascade" }),
    source: sourceKind("source").notNull(),
    // Stable identity of the thing being snapshotted, independent of run.
    // e.g. 'unirate:doctor:ZD9EQ6q6dI', 'sharepoint:plan:CS'
    key: text("key").notNull(),
    url: text("url"),
    contentHash: text("content_hash").notNull(),
    payload: jsonb("payload").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("raw_snapshot_dedupe_idx").on(t.source, t.key, t.contentHash)],
);

// --- 003_catalog.sql ------------------------------------------------------

export const requirementKind = pgEnum("requirement_kind", [
  "university_required",
  "college_required",
  "program_required",
  "program_elective",
  "free_elective",
]);

export const prereqKind = pgEnum("prereq_kind", ["prerequisite", "corequisite", "concurrent"]);

export const program = pgTable("program", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // 'CS', 'IS', 'IT', 'IST'
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en"),
  collegeCode: text("college_code").notNull().default("CCIS"),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const course = pgTable("course", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // normalised, e.g. 'CS340'
  subject: text("subject").notNull(), // 'CS'
  number: text("number").notNull(), // '340'
  titleAr: text("title_ar"),
  titleEn: text("title_en"),
  credits: numeric("credits", { precision: 3, scale: 1 }),
  descriptionAr: text("description_ar"),
  descriptionEn: text("description_en"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // 015_course_banner_facts.sql: read off Banner's listing, never defaulted.
  collegeCode: text("college_code"),
  collegeNameAr: text("college_name_ar"),
  departmentCode: text("department_code"),
  departmentNameAr: text("department_name_ar"),
  bannerCreditHours: numeric("banner_credit_hours", { precision: 4, scale: 1 }),
  bannerLectureHours: numeric("banner_lecture_hours", { precision: 4, scale: 1 }),
  bannerTerm: text("banner_term"),
  bannerFetchedAt: timestamp("banner_fetched_at", { withTimezone: true }),
});

export const catalog = pgTable(
  "catalog",
  {
    id: serial("id").primaryKey(),
    programId: integer("program_id")
      .notNull()
      .references(() => program.id, { onDelete: "cascade" }),
    admissionYear: integer("admission_year").notNull(), // Hijri, e.g. 1445
    sourceUrl: text("source_url"),
    scrapedAt: timestamp("scraped_at", { withTimezone: true }),
    notes: text("notes"),
  },
  (t) => [uniqueIndex("catalog_program_year_idx").on(t.programId, t.admissionYear)],
);

export const catalogRequirement = pgTable(
  "catalog_requirement",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    catalogId: integer("catalog_id")
      .notNull()
      .references(() => catalog.id, { onDelete: "cascade" }),
    courseId: integer("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "cascade" }),
    kind: requirementKind("kind").notNull(),
    level: integer("level"), // المستوى, 1..8, nullable for electives
  },
  (t) => [uniqueIndex("catalog_requirement_unique_idx").on(t.catalogId, t.courseId)],
);

// "Choose 5 of these 16" is a first-class concept, not a convention.
export const electivePool = pgTable(
  "elective_pool",
  {
    id: serial("id").primaryKey(),
    catalogId: integer("catalog_id")
      .notNull()
      .references(() => catalog.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // 'CCIS_ELECTIVE'
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    chooseCount: integer("choose_count"),
    minCredits: numeric("min_credits", { precision: 4, scale: 1 }),
    // 013. Null means the source did not say, which is reviewable rather than
    // a default: a pool's courses are candidates and have no
    // catalog_requirement row to infer it from.
    kind: requirementKind("kind"),
  },
  (t) => [uniqueIndex("elective_pool_unique_idx").on(t.catalogId, t.code)],
);

export const electivePoolCourse = pgTable("elective_pool_course", {
  poolId: integer("pool_id")
    .notNull()
    .references(() => electivePool.id, { onDelete: "cascade" }),
  courseId: integer("course_id")
    .notNull()
    .references(() => course.id, { onDelete: "cascade" }),
});

// Real prerequisite rules are boolean expressions: "(CS140 or CS141) and
// MATH201 and 90 completed credits". Groups are ANDed together, options
// within a group are ORed. A group with no options but a credit or level
// threshold expresses "must have completed N hours".
export const prerequisiteGroup = pgTable("prerequisite_group", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  catalogId: integer("catalog_id")
    .notNull()
    .references(() => catalog.id, { onDelete: "cascade" }),
  courseId: integer("course_id")
    .notNull()
    .references(() => course.id, { onDelete: "cascade" }),
  kind: prereqKind("kind").notNull().default("prerequisite"),
  minCompletedCredits: numeric("min_completed_credits", { precision: 4, scale: 1 }),
  minLevel: integer("min_level"),
  noteAr: text("note_ar"),
  // Provenance matters here. If an LLM parsed a messy announcement PDF to
  // produce this rule, we need to know, and we need to be able to show it.
  derivedFrom: sourceKind("derived_from").notNull().default("sharepoint_plan"),
  confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull().default("1.0"),
  needsReview: boolean("needs_review").notNull().default(false),
});

export const prerequisiteOption = pgTable("prerequisite_option", {
  groupId: bigint("group_id", { mode: "number" })
    .notNull()
    .references(() => prerequisiteGroup.id, { onDelete: "cascade" }),
  requiresCourseId: integer("requires_course_id")
    .notNull()
    .references(() => course.id, { onDelete: "cascade" }),
  minGrade: text("min_grade"),
});

// 017. A source's statement that it gave a course's prerequisites in this
// catalog, "none" included: a row with no groups means the course has none,
// and no row means nobody has said.
export const prerequisiteCoverage = pgTable(
  "prerequisite_coverage",
  {
    catalogId: integer("catalog_id")
      .notNull()
      .references(() => catalog.id, { onDelete: "cascade" }),
    courseId: integer("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "cascade" }),
    derivedFrom: sourceKind("derived_from").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.catalogId, t.courseId] })],
);

// --- 009_course_profile_revision.sql --------------------------------------

export const profileReviewState = pgEnum("profile_review_state", [
  "llm_draft",
  "human_reviewed",
  "disputed",
]);

// Hand-curated course content. This is the moat: qeeem and unirate rate
// professors, nobody describes what these 16 electives are actually like.
export const courseProfile = pgTable(
  "course_profile",
  {
    courseId: integer("course_id")
      .primaryKey()
      .references(() => course.id, { onDelete: "cascade" }),
    summaryAr: text("summary_ar"),
    summaryEn: text("summary_en"),
    topics: jsonb("topics").notNull().default([]),
    assessment: jsonb("assessment").notNull().default({}), // {"midterm":30,"project":30,"final":40}
    hasProject: boolean("has_project"),
    projectWeight: integer("project_weight"),
    mathIntensity: smallint("math_intensity"),
    programmingIntensity: smallint("programming_intensity"),
    theoryIntensity: smallint("theory_intensity"),
    estimatedWeeklyHours: numeric("estimated_weekly_hours", { precision: 4, scale: 1 }),
    pairsWellWith: integer("pairs_well_with").array().notNull().default([]),
    pairsBadlyWith: integer("pairs_badly_with").array().notNull().default([]),
    adviceAr: text("advice_ar"),
    curatedBy: text("curated_by"),
    curatedAt: timestamp("curated_at", { withTimezone: true }),
    sourceNote: text("source_note"),
    // 009. Nothing renders as authoritative while this is 'llm_draft'.
    reviewState: profileReviewState("review_state").notNull().default("llm_draft"),
  },
  (t) => [
    check("course_profile_math_intensity_check", sql`${t.mathIntensity} BETWEEN 1 AND 5`),
    check(
      "course_profile_programming_intensity_check",
      sql`${t.programmingIntensity} BETWEEN 1 AND 5`,
    ),
    check("course_profile_theory_intensity_check", sql`${t.theoryIntensity} BETWEEN 1 AND 5`),
  ],
);

// The audit history behind course_profile. Every write inserts a revision row
// first, so "what did this say last semester, and who changed it" is a query
// rather than an archaeology exercise. PRD 7.4.
export const courseProfileRevision = pgTable(
  "course_profile_revision",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    // course_profile is keyed by course_id, so that is the FK target.
    courseProfileId: integer("course_profile_id")
      .notNull()
      .references(() => courseProfile.courseId, { onDelete: "cascade" }),
    changedBy: text("changed_by").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
    diff: jsonb("diff").notNull().default({}),
    reason: text("reason"),
  },
  (t) => [index("course_profile_revision_history_idx").on(t.courseProfileId, t.changedAt)],
);

// --- 004_offerings.sql ------------------------------------------------------

export const term = pgTable(
  "term",
  {
    code: text("code").primaryKey(), // Banner term code, e.g. '202510'
    nameAr: text("name_ar"),
    nameEn: text("name_en"),
    hijriYear: integer("hijri_year"),
    season: text("season"), // 'first' | 'second' | 'summer'
    isCurrent: boolean("is_current").notNull().default(false),
    registrationOpens: date("registration_opens"),
    registrationCloses: date("registration_closes"),
    sectionsSyncedAt: timestamp("sections_synced_at", { withTimezone: true }),
  },
  (t) => [check("term_season_check", sql`${t.season} IN ('first', 'second', 'summer')`)],
);

export const instructor = pgTable("instructor", {
  id: serial("id").primaryKey(),
  canonicalNameAr: text("canonical_name_ar").notNull(),
  canonicalNameEn: text("canonical_name_en"),
  // Diacritics stripped, alef/ya/ta-marbuta folded, titles removed. This is
  // what fuzzy matching runs against. See packages/core/src/arabic.ts.
  normalizedKey: text("normalized_key").notNull().unique(),
  department: text("department"),
  // No default. The scraped sources give a department and never a college, so
  // an unset value means "not known yet", not "CCIS". See 012.
  collegeCode: text("college_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// The same professor appears as three different strings across Banner,
// qeeem and unirate. This table is how we reconcile them, and `confirmed`
// is how a human overrides a bad fuzzy match permanently.
export const instructorAlias = pgTable(
  "instructor_alias",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    instructorId: integer("instructor_id")
      .notNull()
      .references(() => instructor.id, { onDelete: "cascade" }),
    source: sourceKind("source").notNull(),
    externalId: text("external_id"),
    rawName: text("raw_name").notNull(),
    normalizedKey: text("normalized_key").notNull(),
    confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull().default("1.0"),
    confirmed: boolean("confirmed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("instructor_alias_source_external_idx").on(t.source, t.externalId)],
);

export const section = pgTable(
  "section",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    termCode: text("term_code")
      .notNull()
      .references(() => term.code, { onDelete: "cascade" }),
    courseId: integer("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "cascade" }),
    crn: text("crn").notNull(),
    sectionNumber: text("section_number"),
    instructorId: integer("instructor_id").references(() => instructor.id, {
      onDelete: "set null",
    }),
    instructorRaw: text("instructor_raw"), // kept even when matching fails
    campus: text("campus"),
    gender: text("gender"), // 'male' | 'female' | 'mixed'
    seatsCapacity: integer("seats_capacity"),
    seatsTaken: integer("seats_taken"),
    seatsAvailable: integer("seats_available"),
    status: text("status"),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("section_term_crn_idx").on(t.termCode, t.crn),
    check("section_gender_check", sql`${t.gender} IN ('male', 'female', 'mixed')`),
  ],
);

export const sectionMeeting = pgTable("section_meeting", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sectionId: bigint("section_id", { mode: "number" })
    .notNull()
    .references(() => section.id, { onDelete: "cascade" }),
  days: text("days"), // 'UMW' style day string from Banner
  beginTime: time("begin_time"),
  endTime: time("end_time"),
  building: text("building"),
  room: text("room"),
  meetingType: text("meeting_type"),
});

// --- 005_ratings_reviews.sql ------------------------------------------------

export const instructorRating = pgTable(
  "instructor_rating",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    instructorId: integer("instructor_id")
      .notNull()
      .references(() => instructor.id, { onDelete: "cascade" }),
    source: sourceKind("source").notNull(),
    externalId: text("external_id"),
    // Percent of the source's own maximum, 0..100. Named for its unit so no
    // caller can mistake it for a five-star average; see 010_rating_percent.
    scorePercent: numeric("score_percent", { precision: 5, scale: 2 }),
    rawScore: text("raw_score"), // exactly what the site showed
    rawScale: text("raw_scale"), // what the SOURCE used: 'percent', 'five', 'ten'
    reviewCount: integer("review_count"),
    url: text("url"),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("instructor_rating_score_percent_check", sql`${t.scorePercent} BETWEEN 0 AND 100`),
  ],
);

export const appUser = pgTable(
  "app_user",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    role: text("role").notNull().default("student"), // 'student' | 'moderator' | 'admin'
    displayName: text("display_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("app_user_role_check", sql`${t.role} IN ('student', 'moderator', 'admin')`)],
);

export const reviewStatus = pgEnum("review_status", ["pending", "approved", "rejected"]);

export const courseReview = pgTable(
  "course_review",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    courseId: integer("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => appUser.id, { onDelete: "set null" }),
    instructorId: integer("instructor_id").references(() => instructor.id, {
      onDelete: "set null",
    }),
    termCode: text("term_code").references(() => term.code, { onDelete: "set null" }),
    // 0..100, same unit as instructor_rating.score_percent. smallint rather
    // than numeric because each of these is one student's answer on a
    // five-option form; see 011_review_percent.
    difficultyPercent: smallint("difficulty_percent"),
    workloadPercent: smallint("workload_percent"),
    usefulnessPercent: smallint("usefulness_percent"),
    teachingQualityPercent: smallint("teaching_quality_percent"),
    wouldRecommend: boolean("would_recommend"),
    weeklyHours: numeric("weekly_hours", { precision: 4, scale: 1 }),
    gradeReceived: text("grade_received"),
    bodyAr: text("body_ar"),
    status: reviewStatus("status").notNull().default("pending"),
    moderatedBy: uuid("moderated_by").references(() => appUser.id, { onDelete: "set null" }),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One review per student per course per term.
    uniqueIndex("course_review_unique_idx").on(t.userId, t.courseId, t.termCode),
    check("course_review_difficulty_percent_check", sql`${t.difficultyPercent} BETWEEN 0 AND 100`),
    check("course_review_workload_percent_check", sql`${t.workloadPercent} BETWEEN 0 AND 100`),
    check("course_review_usefulness_percent_check", sql`${t.usefulnessPercent} BETWEEN 0 AND 100`),
    check(
      "course_review_teaching_quality_percent_check",
      sql`${t.teachingQualityPercent} BETWEEN 0 AND 100`,
    ),
  ],
);

// --- 006_students.sql --------------------------------------------------------

export const enrollmentStatus = pgEnum("enrollment_status", [
  "completed",
  "in_progress",
  "withdrawn",
  "failed",
  "transferred",
]);

// Privacy posture, enforced by the schema itself: no university credentials
// are stored anywhere, and student name / national ID are never stored.
// The transcript is parsed, the useful fields are kept, the file is
// discarded. See packages/llm/src/client.ts and CLAUDE.md P4.
export const student = pgTable("student", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => appUser.id, { onDelete: "cascade" }),
  programId: integer("program_id").references(() => program.id, { onDelete: "set null" }),
  admissionYear: integer("admission_year"), // Hijri
  catalogId: integer("catalog_id").references(() => catalog.id, { onDelete: "set null" }),
  gpa: numeric("gpa", { precision: 4, scale: 2 }),
  gpaScale: numeric("gpa_scale", { precision: 3, scale: 1 }).default("5.0"),
  completedCredits: numeric("completed_credits", { precision: 5, scale: 1 }),
  currentLevel: integer("current_level"),
  transcriptParsedAt: timestamp("transcript_parsed_at", { withTimezone: true }),
  transcriptConfirmed: boolean("transcript_confirmed").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studentCourse = pgTable(
  "student_course",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id, { onDelete: "cascade" }),
    courseId: integer("course_id").references(() => course.id, { onDelete: "set null" }),
    // Kept verbatim so an unmatched course code is visible rather than lost.
    rawCourseCode: text("raw_course_code").notNull(),
    rawTitle: text("raw_title"),
    termCode: text("term_code"),
    grade: text("grade"),
    gradePoints: numeric("grade_points", { precision: 4, scale: 2 }),
    credits: numeric("credits", { precision: 3, scale: 1 }),
    status: enrollmentStatus("status").notNull().default("completed"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("student_course_unique_idx").on(t.userId, t.rawCourseCode, t.termCode)],
);

// Every recommendation is logged with its input hash, model and token cost.
// The hash doubles as a cache key: a student refreshing the page must not
// cost money twice.
export const recommendation = pgTable("recommendation", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => appUser.id, { onDelete: "cascade" }),
  termCode: text("term_code").references(() => term.code, { onDelete: "set null" }),
  inputHash: text("input_hash").notNull(),
  model: text("model").notNull(),
  result: jsonb("result").notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }),
  latencyMs: integer("latency_ms"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// --- 008_llm_call.sql ------------------------------------------------------

export const llmSurface = pgEnum("llm_surface", [
  "explain",
  "draft",
  "transcript",
  "prereq_extract",
]);

// Every LLM call, not only the ones that produced a recommendation. Cost on
// `recommendation` alone left drafting and transcript parsing invisible to
// the budget cap.
export const llmCall = pgTable("llm_call", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  surface: llmSurface("surface").notNull(),
  model: text("model").notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  latencyMs: integer("latency_ms"),
  cacheHit: boolean("cache_hit").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// --- 007_views.sql ---------------------------------------------------------
//
// Read models the app actually queries, defined once in the SQL migration
// and mirrored here only so callers can select against them with the same
// typed query builder as everything else. The migration file is
// authoritative; if these drift apart, schema-drift.test.ts catches it.

export const rawSnapshotCurrent = pgView("raw_snapshot_current").as((qb) =>
  qb.selectDistinctOn([rawSnapshot.source, rawSnapshot.key]).from(rawSnapshot),
);

// 014. Keyed on external_id too, so "current" means the newest reading of
// each profile. unirate holds two profiles for four people, and the old key
// hid one of them arbitrarily.
export const instructorRatingCurrent = pgView("instructor_rating_current").as((qb) =>
  qb
    .selectDistinctOn([
      instructorRating.instructorId,
      instructorRating.source,
      instructorRating.externalId,
    ])
    .from(instructorRating),
);

// --- relations ---------------------------------------------------------

export const catalogRelations = relations(catalog, ({ one, many }) => ({
  program: one(program, { fields: [catalog.programId], references: [program.id] }),
  requirements: many(catalogRequirement),
}));

export const prerequisiteGroupRelations = relations(prerequisiteGroup, ({ many }) => ({
  options: many(prerequisiteOption),
}));

export const instructorRelations = relations(instructor, ({ many }) => ({
  aliases: many(instructorAlias),
  ratings: many(instructorRating),
}));
