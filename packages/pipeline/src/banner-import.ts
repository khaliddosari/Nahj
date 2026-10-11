/**
 * `nahj banner courses <courses.json> --term <code> [--captured <date>] [--dry-run]`
 * `nahj banner sections <sections.json> --term <code> [--captured <date>] [--dry-run]`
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
  bannerTerm,
  normaliseBannerCatalog,
  normaliseBannerSections,
  stripStaffIdentifiers,
  type BannerRejection,
} from "@nahj/core";
import {
  connect,
  finishRun,
  importBannerCatalog,
  importBannerSections,
  putSnapshot,
  startRun,
  type SourceKindValue,
} from "@nahj/db";
import { readFile, stat } from "node:fs/promises";

const COURSES_URL = "https://bstureg.imamu.edu.sa/StudentRegistrationSsb/ssb/courseSearchResults/courseSearchResults";
const SECTIONS_URL = "https://bstureg.imamu.edu.sa/StudentRegistrationSsb/ssb/searchResults/searchResults";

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
  db: Parameters<typeof putSnapshot>[0],
  runId: number,
  source: SourceKindValue,
  prefix: string,
  url: string,
  rows: readonly unknown[],
  field: string,
  fetchedAt: Date,
): Promise<{ written: number; unchanged: number }> {
  let written = 0;
  let unchanged = 0;
  for (const [subject, group] of bySubject(rows, field)) {
    const result = await putSnapshot(db, { runId, source, key: `${prefix}:${subject}`, url, payload: group, fetchedAt });
    if (result.inserted) written++;
    else unchanged++;
  }
  return { written, unchanged };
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
      snapshots_written: snapshots.written,
    });

    console.log(`\nwrote ${result.inserted} new courses and updated ${result.updated}`);
    if (result.keptNewer > 0) console.log(`  ${result.keptNewer} courses already carry facts from a newer listing and were left as they were`);
    console.log(`  ${snapshots.written} subject snapshots written, ${snapshots.unchanged} unchanged`);
    if (result.creditDisagreements.length > 0) {
      console.log(`  ${result.creditDisagreements.length} courses where a plan and Banner state different credits (the plan's stand):`);
      for (const item of result.creditDisagreements.slice(0, 15)) console.log(`    ${item.code}  plan ${item.plan}, Banner ${item.banner}`);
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
