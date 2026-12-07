/**
 * `nahj syllabus import <file.pdf> --department <code> --year <year>`
 *
 * The ABET syllabi, which describe the 1445 and transit plans. The transit
 * programmes are dropped (Khalid, 2026-12-06), and a 1445 plan would be
 * history, which is never edited, so the syllabi on disk have no plan to go
 * into today. The command writes into a department's current plan when its
 * stated year is the one given, as `schedule import` does.
 *
 * The department and year are required on the command line because the
 * document names a plan ("New Plan", "Transit Plan") and not an edition of a
 * department's plan. Which edition it describes is a fact about the
 * university, so it is stated by whoever runs this rather than guessed here.
 */
import { assembleSyllabus, type FormRow, normaliseSyllabus, readFormRows } from "@nahj/core";
import {
  connect,
  finishRun,
  importPrerequisites,
  planCourseCodes,
  putSnapshot,
  startRun,
  syllabusSnapshotKey,
  type SourceKindValue,
} from "@nahj/db";

import { readPositionedText } from "./pdf.js";
import { planTakingRules } from "./plan-target.js";

// Official course specifications, captured by hand as a dated file.
const SOURCE: SourceKindValue = "manual";

interface Options {
  readonly file: string;
  readonly department: string;
  readonly year: number;
  readonly dryRun: boolean;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : null;
}

function parseArgs(argv: readonly string[]): Options {
  const takesValue = new Set(["--department", "--year"]);
  const file = argv.find((arg, index) => !arg.startsWith("--") && !takesValue.has(argv[index - 1] ?? ""));
  const department = flag(argv, "department");
  const year = flag(argv, "year");
  if (!file || !department || !year) {
    throw new Error(
      "usage: nahj syllabus import <file.pdf> --department <code> --year <year> [--dry-run]",
    );
  }
  const stated = parseInt(year, 10);
  if (Number.isNaN(stated)) throw new Error(`--year ${year} is not a year`);
  return { file, department, year: stated, dryRun: argv.includes("--dry-run") };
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
    const plan = await planTakingRules(db, options.department, options.year);

    const held = await planCourseCodes(db, plan.planId);
    const foreign = courses
      .map((course) => course.code)
      .filter((code): code is string => code !== null && !held.has(code));
    if (foreign.length > 0) {
      console.error(
        `  ! the syllabi describe ${foreign.length} ${foreign.length === 1 ? "course" : "courses"}` +
          ` this plan does not list: ${foreign.join(", ")}`,
      );
      console.error("    Nothing was guessed at. Check that this is the plan they belong to.");
    }

    const snapshot = await putSnapshot(db, {
      runId,
      source: SOURCE,
      key: syllabusSnapshotKey(plan.department, options.year),
      url: null,
      payload: { file: options.file, rows },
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
