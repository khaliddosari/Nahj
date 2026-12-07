/**
 * `nahj banner courses <courses.json> --term <code> [--captured <date>] [--dry-run]`
 * `nahj banner sections <sections.json> --term <code> [--captured <date>] [--dry-run]`
 * `nahj banner prereqs <prerequisites.json> --term <code> [--captured <date>] [--dry-run]`
 *
 * Banner is captured by hand and imported as a dated file, like unirate.
 * Nothing here logs in or fetches anything. The same two files come once per
 * term, and the import is additive across terms: a course keeps the facts of
 * the newest listing it has been in, and a section belongs to its term.
 *
 * Raw first, parse second: every row of the file is written to `raw_snapshot`,
 * one snapshot per subject, before anything is interpreted, so a normaliser
 * fix is applied by re-running the import and not by going back to the
 * university. That includes the rows of a subject Nahj could not map, which
 * are kept even though no course is made from them. The one thing taken out
 * first is each instructor's Banner id and email address in a sections file,
 * which Nahj has no use for and must never store.
 *
 * `fetched_at` on every row is the date the capture was taken. The file says
 * nothing about that, so it is the file's own date unless `--captured` says
 * otherwise, and the report says which.
 */
import {
  bannerSubject,
  bannerTerm,
  heldForReview,
  normaliseBannerCatalog,
  normaliseBannerPrerequisites,
  normaliseBannerSections,
  normaliseDigits,
  parseBannerPrerequisites,
  stripStaffIdentifiers,
  type BannerCourseRules,
  type BannerRejection,
} from "@nahj/core";
import {
  connect,
  courseTitles,
  currentPlans,
  type Database,
  finishRun,
  importBannerCatalog,
  importBannerSections,
  importPrerequisites,
  planCourseCodes,
  putSnapshots,
  startRun,
  type SourceKindValue,
} from "@nahj/db";
import { readFile, stat } from "node:fs/promises";

const COURSES_URL = "https://bstureg.imamu.edu.sa/StudentRegistrationSsb/ssb/courseSearchResults/courseSearchResults";
const SECTIONS_URL = "https://bstureg.imamu.edu.sa/StudentRegistrationSsb/ssb/searchResults/searchResults";
const PREREQUISITES_URL = "https://bstureg.imamu.edu.sa/StudentRegistrationSsb/ssb/courseSearchResults/getPrerequisites";

interface Options {
  readonly file: string;
  readonly term: string;
  readonly captured: string | null;
  readonly dryRun: boolean;
}

function parseArgs(argv: readonly string[], usage: string): Options {
  const flag = (name: string): string | null => {
    const at = argv.indexOf(name);
    return at < 0 ? null : (argv[at + 1] ?? null);
  };
  const values = new Set([flag("--term"), flag("--captured")]);
  const file = argv.find((arg) => !arg.startsWith("--") && !values.has(arg));
  const term = flag("--term");
  if (!file || !term) throw new Error(`usage: ${usage}`);
  if (!/^\d{6}$/.test(term)) throw new Error(`--term must be a six digit Banner term code, not ${JSON.stringify(term)}`);
  return { file, term, captured: flag("--captured"), dryRun: argv.includes("--dry-run") };
}

async function capturedAt(options: Options): Promise<{ date: Date; from: string }> {
  if (options.captured !== null) {
    const date = new Date(options.captured);
    if (Number.isNaN(date.getTime())) throw new Error(`--captured is not a date: ${JSON.stringify(options.captured)}`);
    return { date, from: "--captured" };
  }
  return { date: (await stat(options.file)).mtime, from: "the file's own date" };
}

function printRejections(rejected: readonly BannerRejection[], what: string): void {
  if (rejected.length === 0) return;
  const total = rejected.reduce((sum, entry) => sum + entry.count, 0);
  console.log(`  ${total} ${what} were not imported:`);
  for (const entry of rejected) {
    console.log(
      `    ${String(entry.count).padStart(5)}  ${entry.reason}${entry.subject ? `: ${entry.subject}` : ""}` +
        `${entry.example ? `  (e.g. ${entry.example})` : ""}`,
    );
  }
}

function bySubject(rows: readonly unknown[], field: string): Map<string, unknown[]> {
  const groups = new Map<string, unknown[]>();
  for (const row of rows) {
    const subject =
      typeof row === "object" && row !== null && typeof (row as Record<string, unknown>)[field] === "string"
        ? ((row as Record<string, unknown>)[field] as string)
        : "unknown";
    const group = groups.get(subject);
    if (group) group.push(row);
    else groups.set(subject, [row]);
  }
  return groups;
}

async function snapshotBySubject(
  db: Database,
  runId: number,
  source: SourceKindValue,
  prefix: string,
  url: string,
  rows: readonly unknown[],
  field: string,
  fetchedAt: Date,
): Promise<{ written: number; unchanged: number }> {
  const results = await putSnapshots(
    db,
    [...bySubject(rows, field)].map(([subject, group]) => ({
      runId,
      source,
      key: `${prefix}:${subject}`,
      url,
      payload: group,
      fetchedAt,
    })),
  );
  const written = results.filter((result) => result.inserted).length;
  return { written, unchanged: results.length - written };
}

export async function bannerCourses(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv, "nahj banner courses <courses.json> --term <code> [--captured <date>] [--dry-run]");
  const raw: unknown = JSON.parse(await readFile(options.file, "utf8"));
  const draft = normaliseBannerCatalog(raw);
  const captured = await capturedAt(options);

  console.log(`\n${options.file}`);
  console.log(`  term ${options.term}, captured ${captured.date.toISOString()} (from ${captured.from})`);
  console.log(`  ${(raw as unknown[]).length} rows, ${draft.courses.length} courses to import`);
  printRejections(draft.rejected, "rows");
  if (draft.creditRanges.length > 0) {
    console.log(`  ${draft.creditRanges.length} courses state a range of credit hours, so none is stored: ${draft.creditRanges.join(", ")}`);
  }
  for (const warning of draft.warnings) console.log(`  ! ${warning}`);

  if (options.dryRun) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  const { db, close } = connect();
  const runId = await startRun(db, "banner_catalog", "manual");
  try {
    const snapshots = await snapshotBySubject(db, runId, "banner_catalog", `banner:catalog:${options.term}`, COURSES_URL, raw as unknown[], "subjectCode", captured.date);
    const result = await importBannerCatalog(db, draft.courses, { term: options.term, capturedAt: captured.date });

    await finishRun(db, runId, "ok", {
      file: options.file,
      term: options.term,
      courses: draft.courses.length,
      inserted: result.inserted,
      updated: result.updated,
      kept_newer: result.keptNewer,
      rejected: draft.rejected.reduce((sum, entry) => sum + entry.count, 0),
      credit_disagreements: result.creditDisagreements.length,
      title_disagreements: result.titleDisagreements.length,
      title_completions: result.titleCompletions.length,
      snapshots_written: snapshots.written,
    });

    console.log(`\nwrote ${result.inserted} new courses and updated ${result.updated}`);
    if (result.keptNewer > 0) console.log(`  ${result.keptNewer} courses already carry facts from a newer listing and were left as they were`);
    console.log(`  ${snapshots.written} subject snapshots written, ${snapshots.unchanged} unchanged`);
    if (result.departmentsWithoutCollege.length > 0) {
      console.log(
        `  ${result.departmentsWithoutCollege.length} departments Banner lists without a college, so their courses are filed under none: ` +
          result.departmentsWithoutCollege.join(", "),
      );
    }
    if (result.creditDisagreements.length > 0) {
      console.log(`  ${result.creditDisagreements.length} courses where a plan and Banner state different credits (the plan's stand):`);
      for (const item of result.creditDisagreements.slice(0, 15)) console.log(`    ${item.code}  plan ${item.plan}, Banner ${item.banner}`);
    }
    if (result.titleCompletions.length > 0) {
      console.log(`  ${result.titleCompletions.length} plan titles the report cut short now carry Banner's in full`);
      for (const item of result.titleCompletions.slice(0, 5)) console.log(`    ${item.code}  plan ${JSON.stringify(item.plan)}, now ${JSON.stringify(item.banner)}`);
    }
    if (result.titleDisagreements.length > 0) {
      console.log(`  ${result.titleDisagreements.length} courses where a plan and Banner name the course differently (the plan's stands)`);
      for (const item of result.titleDisagreements.slice(0, 5)) console.log(`    ${item.code}  plan ${JSON.stringify(item.plan)}, Banner ${JSON.stringify(item.banner)}`);
    }
  } catch (error) {
    await finishRun(db, runId, "failed", { file: options.file }, String(error));
    throw error;
  } finally {
    await close();
  }
}

export async function bannerSections(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv, "nahj banner sections <sections.json> --term <code> [--captured <date>] [--dry-run]");
  const parsed: unknown = JSON.parse(await readFile(options.file, "utf8"));
  if (!Array.isArray(parsed)) throw new Error("a Banner section list is an array of sections");

  // Before anything is stored or even looked at: no instructor id or email address leaves this line.
  const rows = stripStaffIdentifiers(parsed);
  const draft = normaliseBannerSections(rows, options.term);
  const captured = await capturedAt(options);
  const description = rows.map((row) => (row as { termDesc?: unknown }).termDesc).find((value): value is string => typeof value === "string") ?? null;
  const info = bannerTerm(options.term, description);

  console.log(`\n${options.file}`);
  console.log(`  term ${info.code}${info.nameAr ? ` (${info.nameAr})` : ""}, captured ${captured.date.toISOString()} (from ${captured.from})`);
  console.log(`  ${rows.length} rows, ${draft.sections.length} sections to import`);
  console.log(`  instructor ids and email addresses were removed before anything else read the file`);
  printRejections(draft.rejected, "rows");
  if (draft.placeholderCapacities > 0) {
    console.log(`  ${draft.placeholderCapacities} sections state a capacity that is a "no limit" marker, so no capacity or seats available is stored`);
  }
  for (const warning of draft.warnings) console.log(`  ! ${warning}`);

  if (options.dryRun) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  const { db, close } = connect();
  const runId = await startRun(db, "banner_sections", "manual");
  try {
    const snapshots = await snapshotBySubject(db, runId, "banner_sections", `banner:sections:${options.term}`, SECTIONS_URL, rows, "subject", captured.date);
    const result = await importBannerSections(db, draft.sections, { term: info, capturedAt: captured.date });

    await finishRun(db, runId, "ok", {
      file: options.file,
      term: options.term,
      sections: draft.sections.length,
      inserted: result.inserted,
      updated: result.updated,
      kept_newer: result.keptNewer,
      meetings: result.meetings,
      missing_courses: result.missingCourses.length,
      absent_from_capture: result.absentFromCapture,
      rejected: draft.rejected.reduce((sum, entry) => sum + entry.count, 0),
      snapshots_written: snapshots.written,
    });

    console.log(`\nwrote ${result.inserted} new sections and updated ${result.updated}, with ${result.meetings} meetings`);
    if (result.keptNewer > 0) console.log(`  ${result.keptNewer} sections were already described by a newer capture and were left as they were`);
    console.log(`  ${snapshots.written} subject snapshots written, ${snapshots.unchanged} unchanged`);
    if (result.missingCourses.length > 0) {
      const lost = result.missingCourses.reduce((sum, entry) => sum + entry.sections, 0);
      console.log(`  ${lost} sections of ${result.missingCourses.length} courses were skipped because the course is not in the course table.`);
      console.log(`  Run \`nahj banner courses\` for this term first. The first few:`);
      for (const item of result.missingCourses.slice(0, 8)) console.log(`    ${item.code}  ${item.sections} sections`);
    }
    if (result.absentFromCapture > 0) {
      console.log(`  ${result.absentFromCapture} sections stored for this term are not in this capture. They were not deleted.`);
    }
    console.log("\n  no instructor was linked: names are stored as printed, and matching one to a person is a ruling for a human.");
  } catch (error) {
    await finishRun(db, runId, "failed", { file: options.file }, String(error));
    throw error;
  } finally {
    await close();
  }
}

interface PrerequisiteCapture {
  readonly capturedAt?: unknown;
  readonly term?: { readonly code?: unknown };
  readonly courses?: unknown;
  readonly failures?: unknown;
}

/**
 * Banner's prerequisite table, the rules registration checks. Khalid's ruling
 * of 2026-10-13: it is the source for every current plan that holds the
 * course, replacing a schedule sheet's rules where both exist. The table is
 * per course and the rules are stored per department (2026-12-06), so each
 * department's current plan gets its own copy, checked against that plan's
 * courses, and a dry run still reads the plans to show what would be flagged.
 * A plan that is history keeps the rules it had. The capture states its own
 * time, which `--captured` overrides.
 */
export async function bannerPrereqs(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv, "nahj banner prereqs <prerequisites.json> --term <code> [--captured <date>] [--dry-run]");
  const capture = JSON.parse(await readFile(options.file, "utf8")) as PrerequisiteCapture;
  if (!Array.isArray(capture.courses)) throw new Error("a Banner prerequisite capture has a courses array");
  if (capture.term?.code !== options.term) {
    throw new Error(`the capture is for term ${JSON.stringify(capture.term?.code)}, not ${options.term}`);
  }
  const rows = capture.courses as Record<string, unknown>[];
  const stated = typeof capture.capturedAt === "string" ? new Date(capture.capturedAt) : null;
  const captured =
    options.captured === null && stated !== null && !Number.isNaN(stated.getTime())
      ? { date: stated, from: "the capture's own time" }
      : await capturedAt(options);

  const courses: BannerCourseRules[] = [];
  const unnamed: string[] = [];
  const states = { rules: 0, none: 0, unreadable: 0 };
  const ruled: string[] = [];
  const warnings: string[] = [];
  for (const row of rows) {
    const subject = bannerSubject(String(row["subjectCode"] ?? ""));
    const number = normaliseDigits(String(row["number"] ?? "")).trim();
    if (subject === null || !/^\d+$/.test(number)) {
      unnamed.push(`${String(row["subjectCode"] ?? "?")} ${String(row["number"] ?? "?")}`);
      continue;
    }
    const courseCode = `${subject}${number}`;
    const rules = parseBannerPrerequisites(String(row["prerequisitesHtml"] ?? ""), courseCode);
    states[rules.catalog.state]++;
    if (rules.catalog.ruling) ruled.push(courseCode);
    else for (const warning of rules.catalog.warnings) warnings.push(`${courseCode}: ${warning}`);
    for (const warning of rules.programme.warnings) warnings.push(`${courseCode}: ${warning}`);
    courses.push({ courseCode, rules });
  }
  const failures = Array.isArray(capture.failures) ? capture.failures.length : 0;

  console.log(`\n${options.file}`);
  console.log(`  term ${options.term}, captured ${captured.date.toISOString()} (from ${captured.from})`);
  console.log(`  ${rows.length} courses: ${states.rules} with rules, ${states.none} stating none, ${states.unreadable} unreadable`);
  if (ruled.length > 0) console.log(`  read by a person's ruling: ${ruled.join(", ")}`);
  if (failures > 0) console.log(`  ${failures} courses the capture could not fetch, so nothing is said about them here`);
  if (unnamed.length > 0) console.log(`  ${unnamed.length} courses whose subject has no name here, not imported: ${unnamed.join(", ")}`);
  for (const warning of warnings) console.log(`  ! ${warning}`);

  const { db, close } = connect();
  const runId = options.dryRun ? null : await startRun(db, "banner_prerequisites", "manual");
  try {
    const snapshots =
      runId === null
        ? null
        : await snapshotBySubject(db, runId, "banner_prerequisites", `banner:prereqs:${options.term}`, PREREQUISITES_URL, rows, "subjectCode", captured.date);

    const asked = courses.flatMap(({ rules }) =>
      [...rules.catalog.conditions, ...rules.programme.conditions].flatMap((condition) => condition.code ?? []),
    );

    let written = 0;
    let flagged = 0;
    for (const plan of await currentPlans(db)) {
      const held = await planCourseCodes(db, plan.planId);
      const titles = await courseTitles(db, [...new Set([...held, ...asked])]);
      const draft = normaliseBannerPrerequisites(courses, held, titles, heldForReview(plan.department));
      if (draft.covered.length === 0) continue;

      const review = draft.groups.filter((group) => group.needsReview);
      const uncovered = [...held].filter((code) => !draft.covered.includes(code));
      console.log(
        `\n  ${plan.department}, the ${plan.statedYear} plan: ${draft.covered.length} courses, ` +
          `${draft.groups.length} requirements, ${review.length} flagged for review`,
      );
      for (const group of review) console.log(`    ${group.courseCode}  ${group.noteAr}`);
      for (const { courseCode, from, to } of draft.renumbered) {
        console.log(`    ${courseCode}  ${from} read as ${to}, which has the same name`);
      }
      if (uncovered.length > 0) {
        console.log(`    ${uncovered.length} of its courses are not in this capture and keep what they had: ${uncovered.join(", ")}`);
      }

      if (runId !== null) {
        const result = await importPrerequisites(
          db,
          plan.planId,
          draft.groups,
          "banner_prerequisites",
          draft.covered,
          captured.date,
        );
        written += result.groups;
        flagged += result.needsReview;
        if (result.unresolved.length > 0) console.log(`    not in the course table, so flagged: ${result.unresolved.join(", ")}`);
      }
    }

    if (runId === null) {
      console.log("\n--dry-run: nothing written.");
      return;
    }
    await finishRun(db, runId, "ok", {
      file: options.file,
      term: options.term,
      courses: courses.length,
      unnamed: unnamed.length,
      groups: written,
      needs_review: flagged,
      snapshots_written: snapshots!.written,
    });
    console.log(`\nwrote ${written} requirements, ${flagged} of them flagged for review`);
    console.log(`  ${snapshots!.written} subject snapshots written, ${snapshots!.unchanged} unchanged`);
  } catch (error) {
    if (runId !== null) await finishRun(db, runId, "failed", { file: options.file }, String(error));
    throw error;
  } finally {
    await close();
  }
}
