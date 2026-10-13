/**
 * The command table. Kept as data rather than a switch so `nahj help` and the
 * router cannot disagree about what exists: the help text is generated from
 * the same rows the router dispatches on.
 *
 * `run: null` means declared but not built. It exits 1 with the stage it is
 * waiting on, which is a different failure from a command that does not
 * exist at all, and the difference matters when a GitHub Actions step is
 * reading the exit code.
 */

import { bannerCourses, bannerPrereqs, bannerSections } from "./banner-import.js";
import { planImport } from "./plan-import.js";
import { planRead } from "./plan-read.js";
import { review } from "./review.js";
import { scheduleImport } from "./schedule-import.js";
import { scheduleRead } from "./schedule-read.js";
import { syllabusImport } from "./syllabus-import.js";
import { syllabusRead } from "./syllabus-read.js";
import { unirateImport } from "./unirate-import.js";

export interface Command {
  readonly name: string;
  readonly args: string;
  readonly summary: string;
  readonly stage: string;
  readonly run: ((argv: readonly string[]) => Promise<void>) | null;
}

export const COMMANDS: readonly Command[] = [
  {
    name: "plan read",
    args: "<file.pdf> [--verbose]",
    summary: "Parse a plan capture and check it against the totals it states. Touches no database.",
    stage: "S1",
    run: planRead,
  },
  {
    name: "plan import",
    args: "<file.pdf> --cohort <year> [--program <code>] [--dry-run]",
    summary: "Import a plan capture that reconciles. Cohort is given and checked against the page.",
    stage: "S1",
    run: planImport,
  },
  {
    name: "schedule read",
    args: "<file.xlsx> [--sheet <name>] [--verbose]",
    summary: "Parse a two-semester schedule sheet, the department's 1447 CS prerequisites.",
    stage: "S1",
    run: scheduleRead,
  },
  {
    name: "schedule import",
    args: "<file.xlsx> --program <code> --cohort <year> [--sheet <name>] [--dry-run]",
    summary: "Import a schedule sheet's prerequisites into a catalog that already exists.",
    stage: "S1",
    run: scheduleImport,
  },
  {
    name: "syllabus read",
    args: "<file.pdf> [--verbose]",
    summary: "Parse an ABET course-syllabus capture. Prerequisites for 1445 and transit.",
    stage: "S1",
    run: syllabusRead,
  },
  {
    name: "syllabus import",
    args: "<file.pdf> --program <code> --cohort <year> [--dry-run]",
    summary: "Import ABET syllabus prerequisites into a catalog that already exists.",
    stage: "S1",
    run: syllabusImport,
  },
  {
    name: "scrape",
    args: "all|plans|qeeem|box",
    summary: "Run a scraper. Writes a content-hashed snapshot before anything is normalised.",
    stage: "S1",
    run: null,
  },
  {
    name: "unirate import",
    args: "<file.json> [--captured <date>] [--dry-run]",
    summary: "Import a hand-run unirate capture, like Banner. Nothing here logs in.",
    stage: "S1",
    run: unirateImport,
  },
  {
    name: "normalize plans",
    args: "--cohort <year>",
    summary: "Turn plan snapshots into catalog rows for one cohort.",
    stage: "S1",
    run: null,
  },
  {
    name: "banner courses",
    args: "<courses.json> --term <code> [--captured <date>] [--dry-run]",
    summary: "Import a hand-captured Banner course listing, every college. Nothing logs in.",
    stage: "S1",
    run: bannerCourses,
  },
  {
    name: "banner sections",
    args: "<sections.json> --term <code> [--captured <date>] [--dry-run]",
    summary: "Import a hand-captured Banner section listing. Staff ids and emails are dropped first.",
    stage: "S1",
    run: bannerSections,
  },
  {
    name: "banner prereqs",
    args: "<prerequisites.json> --term <code> [--captured <date>] [--dry-run]",
    summary: "Import Banner's prerequisite table into every catalog holding the course. Nothing logs in.",
    stage: "S1",
    run: bannerPrereqs,
  },
  {
    name: "review",
    args: "instructors|prereqs",
    summary: "Print a human review queue with the context needed to decide. Read-only.",
    stage: "S1",
    run: review,
  },
  {
    name: "profile edit",
    args: "<course-code>",
    summary: "Edit a course profile. Every write is versioned in course_profile_revision.",
    stage: "S3",
    run: null,
  },
];

/**
 * Longest name first, so 'plan import' is not shadowed by a future 'plan'.
 * Returns the matched command and the argv left over after its name.
 */
export function resolve(argv: readonly string[]): { command: Command; rest: string[] } | null {
  const joined = argv.join(" ");
  const byLength = [...COMMANDS].sort((a, b) => b.name.length - a.name.length);
  for (const command of byLength) {
    if (joined === command.name || joined.startsWith(`${command.name} `)) {
      return { command, rest: argv.slice(command.name.split(" ").length) };
    }
  }
  return null;
}

export function helpText(): string {
  const width = Math.max(...COMMANDS.map((c) => `${c.name} ${c.args}`.length));
  const lines = COMMANDS.map((c) => {
    const usage = `${c.name} ${c.args}`.padEnd(width);
    const mark = c.run ? "   " : ` ${c.stage}`;
    return `  nahj ${usage}${mark}  ${c.summary}`;
  });
  return [
    "nahj - the Nahj pipeline CLI",
    "",
    "Usage: pnpm nahj <command> [options]",
    "",
    ...lines,
    "",
    "A stage tag marks a command that is declared but not built yet; it exits 1.",
  ].join("\n");
}
