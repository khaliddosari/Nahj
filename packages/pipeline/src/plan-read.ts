/**
 * `nahj plan read <file.pdf>`: parse a plan capture and report what it says,
 * without touching the database.
 *
 * This is the step that goes before an import rather than a substitute for
 * one. The plan document states, for every block, how many courses and
 * credits that block requires, and the parser checks itself against those
 * numbers. A capture that reconciles everywhere is one worth importing; a
 * capture that does not has either changed shape or been exported wrong, and
 * either way a human should look before any of it reaches a student.
 */
import { parsePlanPage, type PlanBlock } from "@nahj/core";

import { readPositionedText } from "./pdf.js";

interface Options {
  readonly file: string;
  readonly verbose: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const positional = argv.filter((arg) => !arg.startsWith("--"));
  const file = positional[0];
  if (!file) throw new Error("usage: nahj plan read <file.pdf> [--verbose]");
  return { file, verbose: argv.includes("--verbose") };
}

function describe(block: PlanBlock): string {
  const label = block.label || "(no label)";
  if (block.selection === "choose") {
    return `${label}: choose ${block.requiredCourses} of ${block.courses.length} (${block.requiredCredits} credits)`;
  }
  return `${label}: all ${block.courses.length} (${block.requiredCredits ?? "?"} credits)`;
}

export async function planRead(argv: readonly string[]): Promise<void> {
  const { file, verbose } = parseArgs(argv);
  const pages = await readPositionedText(file);

  let blocks = 0;
  let courses = 0;
  let unresolved = 0;
  const warnings: string[] = [];
  const pools: PlanBlock[] = [];
  const unchecked: string[] = [];

  for (const { page, items } of pages) {
    for (const block of parsePlanPage(items)) {
      blocks++;
      courses += block.courses.length;
      unresolved += block.courses.filter((course) => course.code === null).length;
      if (block.selection === "choose") pools.push(block);
      if (block.selection === "unknown") {
        unchecked.push(`page ${page}, ${block.label || "(no label)"}`);
      }
      for (const warning of block.warnings) {
        warnings.push(`page ${page}, ${block.label || "(no label)"}: ${warning}`);
      }
      if (verbose) console.log(`page ${page}  ${describe(block)}`);
    }
  }

  console.log(`\n${file}`);
  console.log(`  ${pages.length} pages, ${blocks} blocks, ${courses} course rows`);
  console.log(`  ${pools.length} of those blocks are a choice rather than a requirement`);
  // A subject the alias map does not know is kept with code null rather than
  // dropped, so this number is a queue length and not a loss.
  console.log(`  ${unresolved} rows whose subject is not in the alias map`);

  if (!verbose && pools.length > 0) {
    console.log("\n  choices:");
    for (const pool of pools) console.log(`    ${describe(pool)}`);
  }

  // A block that states no totals cannot be checked against anything, so
  // saying "everything reconciles" about it would be a guess dressed as a
  // result. It gets its own category rather than being counted as a pass.
  if (unchecked.length > 0) {
    console.log(`\n  ${unchecked.length} blocks state no totals, so nothing checks them:`);
    for (const block of unchecked) console.log(`    ${block}`);
  }

  if (warnings.length > 0) {
    console.log(`\n  ${warnings.length} blocks do not reconcile:`);
    for (const warning of warnings) console.log(`    ${warning}`);
    return;
  }
  console.log(
    `\n  ${blocks - unchecked.length} of ${blocks} blocks reconcile against the totals they state.`,
  );
}
