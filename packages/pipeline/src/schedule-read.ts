/**
 * `nahj schedule read <file.xlsx> [--sheet <name>] [--verbose]`
 *
 * The two-semester schedule sheet carried the 1447 CS prerequisites until
 * Banner's table replaced it (Khalid, 2026-10-13), so this reports the
 * prerequisite graph and, more to the point, whether it holds together: a prerequisite
 * naming a course the sheet never lists is an edge to nothing, and a cell
 * the parser cannot read is a rule nobody can act on.
 *
 * Touches no database.
 */
import { parseScheduleSheet, type ScheduleCourse } from "@nahj/core";

import { readWorkbook } from "./workbook.js";

interface Options {
  readonly file: string;
  readonly sheet: string | null;
  readonly verbose: boolean;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : null;
}

function parseArgs(argv: readonly string[]): Options {
  const file = argv.find((arg) => !arg.startsWith("--"));
  if (!file) throw new Error("usage: nahj schedule read <file.xlsx> [--sheet <name>] [--verbose]");
  return { file, sheet: flag(argv, "sheet"), verbose: argv.includes("--verbose") };
}

function describePrerequisites(course: ScheduleCourse): string {
  if (course.prerequisites === null) return "unknown";
  const { groups, unparsed } = course.prerequisites;
  if (groups.length === 0 && unparsed === null) return "none";
  const codes = groups.flatMap((group) => group.options).join(" and ");
  return `${codes || "(nothing readable)"}${unparsed ? `  NEEDS REVIEW: ${unparsed}` : ""}`;
}

export async function scheduleRead(argv: readonly string[]): Promise<void> {
  const { file, sheet: wanted, verbose } = parseArgs(argv);
  const sheets = await readWorkbook(file);

  console.log(`\n${file}`);
  console.log(`  sheets: ${sheets.map((sheet) => sheet.name).join(", ")}`);

  for (const sheet of sheets) {
    if (wanted !== null && sheet.name !== wanted) continue;
    const parsed = parseScheduleSheet(sheet.rows);
    if (parsed.courses.length === 0) continue;

    const withPrereqs = parsed.courses.filter(
      (course) => (course.prerequisites?.groups.length ?? 0) > 0,
    );
    const declaredNone = parsed.courses.filter(
      (course) => course.prerequisites?.unparsed === null && course.prerequisites.groups.length === 0,
    );
    const review = parsed.courses.filter((course) => course.prerequisites?.unparsed != null);
    const unknown = parsed.courses.filter((course) => course.prerequisites === null);
    const unresolved = parsed.courses.filter((course) => course.code === null);
    const edges = parsed.courses.reduce(
      (total, course) => total + (course.prerequisites?.groups.length ?? 0),
      0,
    );

    console.log(`\n  ${sheet.name}`);
    console.log(`    ${parsed.courses.length} courses, ${parsed.placeholders} placeholder rows`);
    console.log(
      `    prerequisites: ${withPrereqs.length} with rules over ${edges} requirements, ` +
        `${declaredNone.length} declaring none, ${review.length} needing review, ${unknown.length} unknown`,
    );
    if (unresolved.length > 0) {
      console.log(`    ${unresolved.length} codes did not resolve: ${unresolved.map((c) => c.rawCode).join(", ")}`);
    }

    if (verbose) {
      for (const course of parsed.courses) {
        console.log(
          `      ${(course.code ?? course.rawCode).padEnd(10)} ${String(course.credits ?? "?").padStart(2)}cr  ` +
            `${course.titleEn.slice(0, 40).padEnd(40)} ${describePrerequisites(course)}`,
        );
      }
    }

    if (parsed.dangling.length === 0) {
      console.log("    every prerequisite names a course this sheet also lists.");
    } else {
      console.log(`    ${parsed.dangling.length} prerequisites name a course this sheet does not list:`);
      for (const entry of parsed.dangling) {
        console.log(`      ${entry.code.padEnd(10)} required by ${entry.requiredBy.join(", ")}`);
      }
    }
  }
}
