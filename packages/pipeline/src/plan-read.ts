/**
 * `nahj plan read <file.pdf>`: parse a plan capture and report what it says,
 * without touching the database.
 *
 * This is the step before an import rather than a substitute for one. The
 * report states, for every block, how many courses and credits that block
 * requires, and for every programme how many courses and credits the whole
 * programme is. The parser checks itself against both. A capture that
 * reconciles everywhere is one worth importing; a capture that does not has
 * either changed shape or been exported wrong, and a human should look
 * before any of it reaches a student.
 *
 * Output is grouped by programme rather than by page, because a programme is
 * what becomes a department's plan and it spans more than one page.
 */
import {
  type CatalogDraft,
  departmentOfProgramme,
  normalisePlan,
  parsePlanPage,
  type PlanBlock,
  type PlanHeader,
  readPlanHeader,
} from "@nahj/core";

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

interface Programme {
  readonly header: PlanHeader;
  readonly blocks: PlanBlock[];
  readonly pages: number[];
}

export async function planRead(argv: readonly string[]): Promise<void> {
  const { file, verbose } = parseArgs(argv);
  const pages = await readPositionedText(file);

  const programmes = new Map<string, Programme>();
  const headerless: number[] = [];
  let blocks = 0;
  let unchecked = 0;
  const warnings: string[] = [];

  for (const { page, items } of pages) {
    const parsed = parsePlanPage(items);
    blocks += parsed.length;
    for (const block of parsed) {
      if (block.selection === "unknown") unchecked++;
      for (const warning of block.warnings) {
        warnings.push(`page ${page}, ${block.label || "(no label)"}: ${warning}`);
      }
    }

    const header = readPlanHeader(items);
    if (!header) {
      if (parsed.length > 0) headerless.push(page);
      continue;
    }
    const existing = programmes.get(header.programCode);
    if (existing) {
      existing.blocks.push(...parsed);
      existing.pages.push(page);
    } else {
      programmes.set(header.programCode, { header, blocks: [...parsed], pages: [page] });
    }
  }

  const drafts: CatalogDraft[] = [];
  for (const { header, blocks: programmeBlocks } of programmes.values()) {
    drafts.push(normalisePlan(header, programmeBlocks));
  }

  console.log(`\n${file}`);
  console.log(`  ${pages.length} pages, ${programmes.size} programmes, ${blocks} blocks`);

  for (const draft of drafts) {
    const pools = draft.pools.reduce((total, pool) => total + (pool.chooseCount ?? 0), 0);
    const department = departmentOfProgramme(draft.programCode);
    console.log(
      `\n  ${draft.programCode}  ${draft.programNameAr}  the ${draft.statedYear ?? "undated"} plan, ` +
        (department ? `${department.shortCode}'s own` : "no department's own, so an import skips it"),
    );
    console.log(
      `    ${draft.courses.length} distinct courses, ${draft.requirements.length} required outright, ` +
        `${pools} chosen from ${draft.pools.length} pools`,
    );
    for (const pool of draft.pools) {
      const kind = pool.kind ?? "UNCLASSIFIED";
      console.log(
        `    ${kind.padEnd(19)} choose ${String(pool.chooseCount).padStart(2)} of ` +
          `${String(pool.courseCodes.length).padStart(2)}  ${pool.nameAr}`,
      );
    }
    if (verbose) {
      for (const requirement of draft.requirements) {
        console.log(
          `      ${requirement.courseCode.padEnd(10)} ${String(requirement.kind).padEnd(19)} ` +
            `level ${requirement.level ?? "-"}`,
        );
      }
    }
    for (const warning of draft.warnings) console.log(`    ! ${warning}`);
  }

  if (headerless.length > 0) {
    console.log(`\n  pages with blocks but no programme header: ${headerless.join(", ")}`);
  }
  // A block that states no totals cannot be checked against anything, so
  // calling it a pass would be a guess dressed as a result.
  if (unchecked > 0) {
    console.log(`\n  ${unchecked} of ${blocks} blocks state no totals, so nothing checks them`);
  }
  if (warnings.length > 0) {
    console.log(`\n  ${warnings.length} blocks do not reconcile:`);
    for (const warning of warnings) console.log(`    ${warning}`);
    return;
  }
  console.log(`\n  ${blocks - unchecked} of ${blocks} blocks reconcile against the totals they state.`);
}
