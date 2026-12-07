/**
 * `nahj plan import <file.pdf> --year <year> [--department <code>] [--update]
 * [--captured <date>] [--dry-run]`
 *
 * The plan is dated when it is imported unless `--captured` says when the
 * report was taken, which a report exported earlier needs.
 *
 * The year is required on the command line **and** checked against what the
 * page states, and the import refuses to run if they disagree. Reading the
 * year off the page is not inferring it, but a capture is a file on a laptop
 * with a name somebody chose, and the one mistake worth making impossible is
 * filing the 1445 plan as the 1447 one. Each is a cheap check on the other.
 *
 * A report holds several programmes. Each one `DEPARTMENTS` names as a
 * department's own plan is imported into that department; any other, such as
 * a تجسير programme, is skipped and named. Which plan the report becomes,
 * current or history, is the importer's to decide from the year (see
 * `importPlan`), and a same-year report that adds or drops a course stops
 * there unless `--update` says to replace the list.
 *
 * Nothing is written unless every block in the capture reconciles against
 * the totals the report states about itself. A capture that does not
 * reconcile has either changed shape or been exported wrong, and the place
 * to find that out is here rather than in a student's eligibility result.
 */
import {
  type CatalogDraft,
  departmentByShortCode,
  departmentOfProgramme,
  missingDepartmentCodes,
  normalisePlan,
  parsePlanPage,
  type PlanBlock,
  type PlanHeader,
  readPlanHeader,
} from "@nahj/core";
import {
  connect,
  finishRun,
  importPlan,
  type PlanDepartment,
  type PlanImportResult,
  putSnapshot,
  startRun,
  type SourceKindValue,
} from "@nahj/db";

import { readPositionedText } from "./pdf.js";

// The plan report is a Banner product (SWRCAPP), exported by hand.
const SOURCE: SourceKindValue = "banner_catalog";

interface Options {
  readonly file: string;
  readonly year: number;
  readonly department: string | null;
  readonly update: boolean;
  readonly captured: Date | null;
  readonly dryRun: boolean;
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1]) return argv[index + 1]!;
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : null;
}

function parseArgs(argv: readonly string[]): Options {
  const takesValue = new Set(["--year", "--department", "--captured"]);
  const file = argv.find((arg, i) => !arg.startsWith("--") && !takesValue.has(argv[i - 1] ?? ""));
  const year = flag(argv, "year");
  if (!file || !year) {
    throw new Error(
      "usage: nahj plan import <file.pdf> --year <year> [--department <code>] [--update] [--captured <date>] [--dry-run]",
    );
  }
  const stated = parseInt(year, 10);
  if (Number.isNaN(stated)) throw new Error(`--year ${year} is not a year`);
  const captured = flag(argv, "captured");
  const capturedAt = captured === null ? null : new Date(captured);
  if (capturedAt !== null && Number.isNaN(capturedAt.getTime())) {
    throw new Error(`--captured is not a date: ${JSON.stringify(captured)}`);
  }
  return {
    file,
    year: stated,
    department: flag(argv, "department"),
    update: argv.includes("--update"),
    captured: capturedAt,
    dryRun: argv.includes("--dry-run"),
  };
}

interface Programme {
  readonly header: PlanHeader;
  readonly blocks: PlanBlock[];
  readonly items: unknown[];
}

function describe(draft: CatalogDraft, department: PlanDepartment, result: PlanImportResult): string[] {
  const lines = [
    `  ${department.shortCode} (${draft.programCode}): ${result.outcome}` +
      (result.planId === null ? "" : `, plan ${result.planId}`) +
      (result.supersededPlanId === null ? "" : `, superseding plan ${result.supersededPlanId}`),
    `    ${result.courses} courses, ${result.requirements} required, ` +
      `${result.pools} pools over ${result.poolCourses} options`,
  ];
  if (result.added.length > 0) lines.push(`    adds ${result.added.join(", ")}`);
  if (result.dropped.length > 0) lines.push(`    drops ${result.dropped.join(", ")}`);
  if (result.fullTitlesKept.length > 0) {
    lines.push(
      `    ${result.fullTitlesKept.length} titles the report cuts short keep Banner's in full: ${result.fullTitlesKept.join(", ")}`,
    );
  }
  for (const skip of result.skipped) lines.push(`    ! ${skip}`);
  if (result.outcome === "created" || result.outcome === "superseded") {
    lines.push("    the new current plan has no prerequisites yet: run nahj banner prereqs");
  }
  return lines;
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

  if (options.department !== null && !departmentByShortCode(options.department)) {
    throw new Error(`--department ${options.department} is not a department Nahj shows`);
  }

  const wanted: { department: PlanDepartment; programme: Programme }[] = [];
  const unassigned: string[] = [];
  for (const [code, programme] of programmes) {
    const department = departmentOfProgramme(code);
    if (!department) {
      unassigned.push(code);
      continue;
    }
    if (options.department !== null && department.shortCode !== options.department.toUpperCase()) continue;
    const missing = missingDepartmentCodes(department);
    if (missing.length > 0) {
      throw new Error(
        `${department.shortCode} has no Banner ${missing.join(" or ")} recorded yet, so its plan has nowhere ` +
          `to go. They are Khalid's to give, in packages/core/src/departments.ts.`,
      );
    }
    wanted.push({
      department: { code: department.code!, collegeCode: department.collegeCode!, shortCode: department.shortCode },
      programme,
    });
  }
  if (unassigned.length > 0) {
    console.log(`skipped, as no department's own plan: ${unassigned.join(", ")}`);
  }
  if (wanted.length === 0) {
    throw new Error(`nothing to import: no programme in this capture is ${options.department ?? "a department's"} plan`);
  }

  // The year is stated twice and both have to agree.
  for (const { programme } of wanted) {
    if (programme.header.statedYear !== options.year) {
      throw new Error(
        `${programme.header.programCode}: the report states ${programme.header.statedYear}, the command says ${options.year}`,
      );
    }
  }

  const drafts = wanted.map(({ department, programme }) => ({
    department,
    programme,
    draft: normalisePlan(programme.header, programme.blocks),
  }));
  for (const { draft } of drafts) {
    for (const warning of draft.warnings) console.error(`${draft.programCode}: ${warning}`);
  }

  const { db, close } = connect();
  const capturedAt = options.captured ?? new Date();
  try {
    if (options.dryRun) {
      console.log(`\n--dry-run: ${drafts.length} plans parsed, nothing written.`);
      for (const { draft, department } of drafts) {
        const result = await importPlan(db, draft, { department, sourceUrl: null, capturedAt, update: options.update, dryRun: true });
        for (const line of describe(draft, department, result)) console.log(line);
        if (result.reason) console.log(`    would stop: ${result.reason}`);
      }
      return;
    }

    const runId = await startRun(db, SOURCE, "manual");
    const refusals: string[] = [];
    try {
      let snapshotsWritten = 0;
      const lines: string[] = [];

      for (const { draft, programme, department } of drafts) {
        // Raw first: the positioned text, which is what the parser consumes, so
        // a parser fix can be replayed without the PDF.
        const snapshot = await putSnapshot(db, {
          runId,
          source: SOURCE,
          key: `banner:plan:${draft.programCode}:${draft.statedYear}`,
          url: null,
          payload: { file: options.file, pages: programme.items },
          fetchedAt: capturedAt,
        });
        if (snapshot.inserted) snapshotsWritten++;

        const result = await importPlan(db, draft, { department, sourceUrl: null, capturedAt, update: options.update });
        lines.push(...describe(draft, department, result));
        if (result.reason) refusals.push(`${department.shortCode}: ${result.reason}`);
      }

      await finishRun(db, runId, refusals.length > 0 ? "partial" : "ok", {
        file: options.file,
        plans: drafts.length,
        refused: refusals.length,
        snapshots_written: snapshotsWritten,
      });

      const from = options.captured === null ? "now" : "--captured";
      console.log(`\nthe ${options.year} report, ${drafts.length} plans, captured ${capturedAt.toISOString()} (${from})`);
      for (const line of lines) console.log(line);
      console.log(`  ${snapshotsWritten} of ${drafts.length} snapshots were new content`);
    } catch (error) {
      await finishRun(db, runId, "failed", { file: options.file }, String(error));
      throw error;
    }
    if (refusals.length > 0) {
      for (const refusal of refusals) console.error(`  stopped, ${refusal}`);
      throw new Error("a plan was left as it was: see above. --update replaces a same-year plan's course list");
    }
  } finally {
    await close();
  }
}
