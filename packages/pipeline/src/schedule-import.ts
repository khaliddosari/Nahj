/**
 * `nahj schedule import <file.xlsx> --department <code> --year <year>`
 *
 * The department's two-semester schedule sheet, which gave the 1447 CS rules
 * until Banner's table replaced it wherever both speak (Khalid, 2026-10-13).
 * A course whose rules came from Banner keeps them, and is named.
 *
 * The department is required on the command line because the sheet does not
 * say which one it is. It is a CS sheet, and nothing in it would stop someone
 * importing it against the IS plan; the plan import can check its argument
 * against the page, and this one cannot, so it asks instead of guessing. The
 * year has to be the stated year of that department's current plan, so a
 * sheet is never written into the edition after the one it was made for, and
 * only a current plan takes rules at all: history is never edited.
 */
import { normaliseSchedule, parseScheduleSheet } from "@nahj/core";
import {
  connect,
  finishRun,
  importPrerequisites,
  planCourseCodes,
  putSnapshot,
  scheduleSnapshotKey,
  startRun,
  type SourceKindValue,
} from "@nahj/db";

import { planTakingRules } from "./plan-target.js";
import { readWorkbook } from "./workbook.js";

// Captured by hand from a file the department circulates, like Banner.
const SOURCE: SourceKindValue = "manual";

interface Options {
  readonly file: string;
  readonly department: string;
  readonly year: number;
  readonly sheet: string | null;
  readonly dryRun: boolean;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : null;
}

function parseArgs(argv: readonly string[]): Options {
  const takesValue = new Set(["--department", "--year", "--sheet"]);
  const file = argv.find((arg, index) => !arg.startsWith("--") && !takesValue.has(argv[index - 1] ?? ""));
  const department = flag(argv, "department");
  const year = flag(argv, "year");
  if (!file || !department || !year) {
    throw new Error(
      "usage: nahj schedule import <file.xlsx> --department <code> --year <year> [--sheet <name>] [--dry-run]",
    );
  }
  const stated = parseInt(year, 10);
  if (Number.isNaN(stated)) throw new Error(`--year ${year} is not a year`);
  return { file, department, year: stated, sheet: flag(argv, "sheet"), dryRun: argv.includes("--dry-run") };
}

export async function scheduleImport(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv);
  const sheets = await readWorkbook(options.file);
  const chosen = options.sheet
    ? sheets.filter((sheet) => sheet.name === options.sheet)
    : sheets.filter((sheet) => parseScheduleSheet(sheet.rows).courses.length > 0);

  if (chosen.length === 0) throw new Error(`${options.file}: no sheet with courses in it`);
  if (chosen.length > 1) {
    throw new Error(
      `${options.file} has more than one sheet with courses (${chosen.map((s) => s.name).join(", ")}). Name one with --sheet.`,
    );
  }

  const parsed = parseScheduleSheet(chosen[0]!.rows);
  const draft = normaliseSchedule(parsed.courses, parsed.dangling.map((entry) => entry.code));

  console.log(`\n${options.file}  sheet "${chosen[0]!.name}"`);
  console.log(`  ${parsed.courses.length} courses, ${draft.groups.length} prerequisite groups`);
  for (const warning of draft.warnings) console.error(`  ! ${warning}`);
  if (parsed.dangling.length > 0) {
    console.error(`  ! ${parsed.dangling.length} requirements name a course the sheet does not list`);
  }

  if (options.dryRun) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  const { db, close } = connect();
  const runId = await startRun(db, SOURCE, "manual");
  try {
    const plan = await planTakingRules(db, options.department, options.year);

    // A course the sheet lists and the plan does not is reported here and
    // nowhere else. It is not necessarily a mistake in either document, and it
    // is never guessed at: the sheet's ENG 1040 and the plan's ENG 1050 carry
    // the same Arabic title and differ by one digit, which is precisely the
    // case a human has to settle rather than a parser.
    const held = await planCourseCodes(db, plan.planId);
    const foreign = parsed.courses
      .map((entry) => entry.code)
      .filter((code): code is string => code !== null && !held.has(code));
    if (foreign.length > 0) {
      console.error(
        `  ! the sheet names ${foreign.length} ${foreign.length === 1 ? "course" : "courses"}` +
          ` this plan does not list: ${foreign.join(", ")}`,
      );
      console.error("    Nothing was guessed at. Check those numbers against the plan.");
    }

    const snapshot = await putSnapshot(db, {
      runId,
      source: SOURCE,
      key: scheduleSnapshotKey(plan.department, options.year),
      url: null,
      payload: { file: options.file, sheet: chosen[0]!.name, rows: chosen[0]!.rows },
    });

    const result = await importPrerequisites(db, plan.planId, draft.groups, SOURCE);

    await finishRun(db, runId, result.unresolved.length > 0 ? "partial" : "ok", {
      file: options.file,
      plan_id: plan.planId,
      groups: result.groups,
      options: result.options,
      needs_review: result.needsReview,
      not_in_plan: foreign,
      snapshot_written: snapshot.inserted,
    });

    console.log(
      `\nwrote ${result.groups} groups over ${result.options} options into ${plan.department}'s ${options.year} plan`,
    );
    console.log(`  ${result.needsReview} groups need review`);
    if (result.keptFromBanner.length > 0) {
      console.log(
        `  ${result.keptFromBanner.length} courses keep Banner's rules, which stand over this sheet's: ${result.keptFromBanner.join(", ")}`,
      );
    }
    if (result.skipped.length > 0) {
      console.error(
        `  ! ${result.skipped.length} courses have no course row at all: ${result.skipped.join(", ")}`,
      );
    }
    if (result.unresolved.length > 0) {
      console.error(
        `  ! requirements naming a course nahj does not hold: ${result.unresolved.join(", ")}`,
      );
      console.error("    Those groups were written flagged, not dropped.");
    }
    console.log(`  snapshot ${snapshot.inserted ? "written" : "unchanged"}`);
  } catch (error) {
    await finishRun(db, runId, "failed", { file: options.file }, String(error));
    throw error;
  } finally {
    await close();
  }
}
