/**
 * `nahj syllabus import <file.pdf> --program <code> --cohort <year>`
 *
 * The ABET syllabi are the only prerequisite source the 1445 and transit
 * plans have, so this is what makes a course in those catalogs answerable,
 * the same way `schedule import` is for 1447.
 *
 * The programme and cohort are required on the command line because the
 * document names a plan ("New Plan", "Transit Plan") and not a catalog.
 * Which cohorts a plan governs is a fact about the university, so it is
 * stated by whoever runs this rather than guessed here.
 */
import { assembleSyllabus, type FormRow, normaliseSyllabus, readFormRows } from "@nahj/core";
import {
  catalogCourseCodes,
  connect,
  findCatalog,
  finishRun,
  importPrerequisites,
  putSnapshot,
  startRun,
  syllabusSnapshotKey,
  type SourceKindValue,
} from "@nahj/db";

import { readPositionedText } from "./pdf.js";

// Official course specifications, captured by hand as a dated file.
const SOURCE: SourceKindValue = "manual";

interface Options {
  readonly file: string;
  readonly program: string;
  readonly cohort: number;
  readonly dryRun: boolean;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : null;
}

function parseArgs(argv: readonly string[]): Options {
  const takesValue = new Set(["--program", "--cohort"]);
  const file = argv.find((arg, index) => !arg.startsWith("--") && !takesValue.has(argv[index - 1] ?? ""));
  const program = flag(argv, "program");
  const cohort = flag(argv, "cohort");
  if (!file || !program || !cohort) {
    throw new Error(
      "usage: nahj syllabus import <file.pdf> --program <code> --cohort <year> [--dry-run]",
    );
  }
  const year = parseInt(cohort, 10);
  if (Number.isNaN(year)) throw new Error(`--cohort ${cohort} is not a year`);
  return { file, program, cohort: year, dryRun: argv.includes("--dry-run") };
}

export async function syllabusImport(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv);
  const pages = await readPositionedText(options.file);
  const rows: FormRow[] = [];
  for (const page of pages) rows.push(...readFormRows(page.items));
  const courses = assembleSyllabus(rows);
  const draft = normaliseSyllabus(courses);

  console.log(`\n${options.file}`);
  console.log(`  ${courses.length} courses, ${draft.groups.length} prerequisite groups`);
  console.log(`  ${draft.groups.filter((group) => group.needsReview).length} groups need review`);
  for (const warning of draft.warnings) console.error(`  ! ${warning}`);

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

    const held = await catalogCourseCodes(db, catalogId);
    const foreign = courses
      .map((course) => course.code)
      .filter((code): code is string => code !== null && !held.has(code));
    if (foreign.length > 0) {
      console.error(
        `  ! the syllabi describe ${foreign.length} ${foreign.length === 1 ? "course" : "courses"}` +
          ` this catalog does not list: ${foreign.join(", ")}`,
      );
      console.error("    Nothing was guessed at. Check that this is the plan they belong to.");
    }

    const snapshot = await putSnapshot(db, {
      runId,
      source: SOURCE,
      key: syllabusSnapshotKey(options.program, options.cohort),
      url: null,
      payload: { file: options.file, rows },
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

    console.log(`\nwrote ${result.groups} groups over ${result.options} options into catalog ${catalogId}`);
    console.log(`  ${result.needsReview} groups need review`);
    if (result.keptFromBanner.length > 0) {
      console.log(
        `  ${result.keptFromBanner.length} courses keep Banner's rules, which stand over the syllabi's: ${result.keptFromBanner.join(", ")}`,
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
