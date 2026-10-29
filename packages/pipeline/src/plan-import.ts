/**
 * `nahj plan import <file.pdf> --cohort <year> [--program <code>]`
 *
 * The cohort is required on the command line **and** checked against what
 * the page says, and the import refuses to run if they disagree. Reading the
 * year off the page is not inferring it, but a capture is a file on a laptop
 * with a name somebody chose, and the one mistake worth making impossible is
 * writing the 1445 plan into the 1447 catalog. Each is a cheap check on the
 * other.
 *
 * Nothing is written unless every block in the capture reconciles against
 * the totals the report states about itself. A capture that does not
 * reconcile has either changed shape or been exported wrong, and the place
 * to find that out is here rather than in a student's eligibility result.
 */
import {
  type CatalogDraft,
  normalisePlan,
  parsePlanPage,
  type PlanBlock,
  type PlanHeader,
  readPlanHeader,
} from "@nahj/core";
import {
  connect,
  finishRun,
  importCatalog,
  putSnapshot,
  startRun,
  type SourceKindValue,
} from "@nahj/db";

import { readPositionedText } from "./pdf.js";

// The plan report is a Banner product (SWRCAPP), exported by hand.
const SOURCE: SourceKindValue = "banner_catalog";
const COLLEGE_CODE = "CCIS";

interface Options {
  readonly file: string;
  readonly cohort: number;
  readonly program: string | null;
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
  const cohort = flag(argv, "cohort");
  if (!file || !cohort) {
    throw new Error(
      "usage: nahj plan import <file.pdf> --cohort <year> [--program <code>] [--dry-run]",
    );
  }
  const year = parseInt(cohort, 10);
  if (Number.isNaN(year)) throw new Error(`--cohort ${cohort} is not a year`);
  return { file, cohort: year, program: flag(argv, "program"), dryRun: argv.includes("--dry-run") };
}

interface Programme {
  readonly header: PlanHeader;
  readonly blocks: PlanBlock[];
  readonly items: unknown[];
}

export async function planImport(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv);
  const pages = await readPositionedText(options.file);

  const programmes = new Map<string, Programme>();
  const unreconciled: string[] = [];

  for (const { page, items } of pages) {
    const header = readPlanHeader(items);
    if (!header) continue;
    const blocks = parsePlanPage(items);
    for (const block of blocks) {
      if (block.warnings.length > 0) {
        unreconciled.push(`page ${page}, ${block.label || "(no label)"}: ${block.warnings.join("; ")}`);
      }
      if (block.selection === "unknown") {
        unreconciled.push(`page ${page}, ${block.label || "(no label)"}: states no totals`);
      }
    }
    const existing = programmes.get(header.programCode);
    if (existing) {
      existing.blocks.push(...blocks);
      existing.items.push(...items);
    } else {
      programmes.set(header.programCode, { header, blocks: [...blocks], items: [...items] });
    }
  }

  if (programmes.size === 0) throw new Error(`${options.file}: no programme header on any page`);

  if (unreconciled.length > 0) {
    console.error(`${options.file}: ${unreconciled.length} blocks do not reconcile. Nothing written.`);
    for (const line of unreconciled) console.error(`  ${line}`);
    throw new Error("refusing to import a capture that does not reconcile");
  }

  const wanted = [...programmes.entries()].filter(
    ([code]) => options.program === null || code === options.program,
  );
  if (wanted.length === 0) {
    throw new Error(
      `--program ${options.program} is not in this capture. It has: ${[...programmes.keys()].join(", ")}`,
    );
  }

  // Cohort is stated twice and both have to agree.
  for (const [code, { header }] of wanted) {
    if (header.admissionYear !== options.cohort) {
      throw new Error(
        `${code}: capture states cohort ${header.admissionYear}, command says ${options.cohort}`,
      );
    }
  }

  const drafts: { draft: CatalogDraft; programme: Programme }[] = wanted.map(
    ([, programme]) => ({ draft: normalisePlan(programme.header, programme.blocks), programme }),
  );

  for (const { draft } of drafts) {
    for (const warning of draft.warnings) {
      console.error(`${draft.programCode}: ${warning}`);
    }
  }

  if (options.dryRun) {
    console.log(`\n--dry-run: ${drafts.length} programmes parsed, nothing written.`);
    for (const { draft } of drafts) {
      console.log(
        `  ${draft.programCode}  ${draft.courses.length} courses, ` +
          `${draft.requirements.length} requirements, ${draft.pools.length} pools`,
      );
    }
    return;
  }

  const { db, close } = connect();
  const capturedAt = new Date();
  const runId = await startRun(db, SOURCE, "manual");
  try {
    let snapshotsWritten = 0;
    const results: string[] = [];

    for (const { draft, programme } of drafts) {
      // Raw first: the positioned text, which is what the parser consumes, so
      // a parser fix can be replayed without the PDF.
      const snapshot = await putSnapshot(db, {
        runId,
        source: SOURCE,
        key: `banner:plan:${draft.programCode}:${draft.admissionYear}`,
        url: null,
        payload: { file: options.file, pages: programme.items },
      });
      if (snapshot.inserted) snapshotsWritten++;

      const result = await importCatalog(db, draft, {
        sourceUrl: null,
        capturedAt,
        collegeCode: COLLEGE_CODE,
      });
      results.push(
        `  ${draft.programCode.padEnd(14)} catalog ${result.catalogId}  ` +
          `${result.courses} courses, ${result.requirements} requirements, ` +
          `${result.pools} pools over ${result.poolCourses} options` +
          `${snapshot.inserted ? "" : "  (content unchanged)"}`,
      );
      if (result.fullTitlesKept.length > 0) {
        results.push(`    ${result.fullTitlesKept.length} titles the report cuts short keep Banner's in full: ${result.fullTitlesKept.join(", ")}`);
      }
      for (const skip of result.skipped) console.error(`  ! ${draft.programCode}: ${skip}`);
    }

    await finishRun(db, runId, "ok", {
      file: options.file,
      programmes: drafts.length,
      snapshots_written: snapshotsWritten,
    });

    console.log(`\nimported ${drafts.length} programmes for cohort ${options.cohort}`);
    for (const line of results) console.log(line);
    console.log(`  ${snapshotsWritten} of ${drafts.length} snapshots were new content`);
  } catch (error) {
    await finishRun(db, runId, "failed", { file: options.file }, String(error));
    throw error;
  } finally {
    await close();
  }
}
