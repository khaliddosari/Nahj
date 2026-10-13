/**
 * `nahj schedule import <file.xlsx> --program <code> --cohort <year>`
 *
 * The schedule sheet is the only prerequisite source for the current cohort,
 * so this is the command that makes a 1447 course answerable at all. Before
 * it, every one of them was `null`: not "no prerequisites" but "nobody has
 * told us", which is why the pages said so rather than showing an empty list.
 *
 * The programme is required on the command line because the sheet does not
 * say which one it is. It is a CS sheet, and nothing in it would stop someone
 * importing it against the IS catalog; the plan import can check its argument
 * against the page, and this one cannot, so it asks instead of guessing.
 */
import { normaliseSchedule, parseScheduleSheet } from "@nahj/core";
import {
  catalogCourseCodes,
  connect,
  findCatalog,
  finishRun,
  importPrerequisites,
  putSnapshot,
  scheduleSnapshotKey,
  startRun,
  type SourceKindValue,
} from "@nahj/db";
import { readWorkbook } from "./workbook.js";

// Captured by hand from a file the department circulates, like Banner.
const SOURCE: SourceKindValue = "manual";

interface Options {
  readonly file: string;
  readonly program: string;
  readonly cohort: number;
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
  const file = argv.find((arg) => !arg.startsWith("--"));
  const program = flag(argv, "program");
  const cohort = flag(argv, "cohort");
  if (!file || !program || !cohort) {
    throw new Error(
      "usage: nahj schedule import <file.xlsx> --program <code> --cohort <year> [--sheet <name>] [--dry-run]",
    );
  }
  const year = parseInt(cohort, 10);
  if (Number.isNaN(year)) throw new Error(`--cohort ${cohort} is not a year`);
  return { file, program, cohort: year, sheet: flag(argv, "sheet"), dryRun: argv.includes("--dry-run") };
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
    const catalogId = await findCatalog(db, options.program, options.cohort);
    if (catalogId === null) {
      throw new Error(
        `no catalog for programme ${options.program} cohort ${options.cohort}. Import the plan first.`,
      );
    }

    // A course the sheet lists and the plan does not is reported here and
    // nowhere else. It is not necessarily a mistake in either document, and it
    // is never guessed at: the sheet's ENG 1040 and the plan's ENG 1050 carry
    // the same Arabic title and differ by one digit, which is precisely the
    // case a human has to settle rather than a parser.
    const held = await catalogCourseCodes(db, catalogId);
    const foreign = parsed.courses
      .map((entry) => entry.code)
      .filter((code): code is string => code !== null && !held.has(code));
    if (foreign.length > 0) {
      console.error(
        `  ! the sheet names ${foreign.length} ${foreign.length === 1 ? "course" : "courses"}` +
          ` this catalog does not list: ${foreign.join(", ")}`,
      );
      console.error("    Nothing was guessed at. Check those numbers against the plan.");
    }

    const snapshot = await putSnapshot(db, {
      runId,
      source: SOURCE,
      key: scheduleSnapshotKey(options.program, options.cohort),
      url: null,
      payload: { file: options.file, sheet: chosen[0]!.name, rows: chosen[0]!.rows },
    });

    const result = await importPrerequisites(db, catalogId, draft.groups, SOURCE);

    await finishRun(db, runId, result.unresolved.length > 0 ? "partial" : "ok", {
      file: options.file,
      catalog_id: catalogId,
      groups: result.groups,
      options: result.options,
      needs_review: result.needsReview,
      not_in_catalog: foreign,
      snapshot_written: snapshot.inserted,
    });

    console.log(
      `\nwrote ${result.groups} groups over ${result.options} options into catalog ${catalogId}`,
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
