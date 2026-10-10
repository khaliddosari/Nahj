/**
 * `nahj syllabus read <file.pdf>`: parse an ABET course-syllabus capture and
 * report what it says, without touching the database.
 *
 * The syllabi are the prerequisite source for 1445 and transit, and the only
 * one either has, so this reports the review queue rather than a pass mark.
 * A prerequisite the parser could not read is the number that matters: it is
 * work for a human, and until someone does it those courses cannot be shown
 * as eligible to anyone.
 */
import {
  assembleSyllabus,
  type FormRow,
  normaliseSyllabus,
  readFormRows,
  type SyllabusCourse,
} from "@nahj/core";

import { readPositionedText } from "./pdf.js";

interface Options {
  readonly file: string;
  readonly verbose: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const positional = argv.filter((arg) => !arg.startsWith("--"));
  const file = positional[0];
  if (!file) throw new Error("usage: nahj syllabus read <file.pdf> [--verbose]");
  return { file, verbose: argv.includes("--verbose") };
}

function prerequisiteSummary(course: SyllabusCourse): string {
  if (course.prerequisites === null) return "unknown";
  if (course.prerequisites.groups.length === 0 && course.prerequisites.unparsed === null) {
    return "none";
  }
  const codes = course.prerequisites.groups.flatMap((group) => group.options).join(" and ");
  const review = course.prerequisites.unparsed ? "  NEEDS REVIEW" : "";
  return `${codes || "(nothing readable)"}${review}`;
}

export async function syllabusRead(argv: readonly string[]): Promise<void> {
  const { file, verbose } = parseArgs(argv);
  const pages = await readPositionedText(file);

  const rows: FormRow[] = [];
  for (const page of pages) rows.push(...readFormRows(page.items));
  const courses = assembleSyllabus(rows);

  const unknown = courses.filter((course) => course.prerequisites === null);
  const review = courses.filter((course) => course.prerequisites?.unparsed != null);
  const none = courses.filter(
    (course) => course.prerequisites?.unparsed === null && course.prerequisites.groups.length === 0,
  );
  const unresolved = courses.filter((course) => course.code === null);
  const elective = courses.filter((course) => course.requirement === "elective");

  console.log(`\n${file}`);
  console.log(`  ${pages.length} pages, ${courses.length} courses`);
  console.log(`  ${elective.length} marked elective, ${courses.length - elective.length} required`);
  console.log(
    `  prerequisites: ${courses.length - unknown.length - review.length - none.length} parsed, ` +
      `${none.length} declared none, ${review.length} need review, ${unknown.length} unknown`,
  );
  if (unresolved.length > 0) {
    console.log(`  ${unresolved.length} course numbers did not resolve to a code`);
  }

  if (verbose) {
    for (const course of courses) {
      console.log(
        `  ${(course.code ?? course.rawCode).padEnd(9)} ${String(course.credits ?? "?").padStart(2)}cr  ` +
          `${course.requirement.padEnd(8)} ${course.titleEn.slice(0, 38).padEnd(38)} ${prerequisiteSummary(course)}`,
      );
    }
  }

  // Two different things look alike here, and only one is a problem. A
  // reference to another subject is a service course the department does not
  // write syllabi for. A reference in the document's own subject that it
  // never describes is a contradiction in the source.
  const described = new Set(courses.map((course) => course.code).filter(Boolean));
  const contradictions = new Map<string, string[]>();
  const services = new Set<string>();
  for (const course of courses) {
    const from = course.code ?? course.rawCode;
    for (const code of course.danglingPrerequisites) {
      contradictions.set(code, [...(contradictions.get(code) ?? []), from]);
    }
    for (const group of course.prerequisites?.groups ?? []) {
      for (const option of group.options) {
        if (!described.has(option) && !course.danglingPrerequisites.includes(option)) {
          services.add(option);
        }
      }
    }
  }
  // The rows an import would write. A course whose prerequisites were never
  // recorded still gets a group, carrying nothing that can be satisfied, so
  // that absence of data can never read as absence of prerequisites.
  const draft = normaliseSyllabus(courses);
  const needReview = draft.groups.filter((group) => group.needsReview);
  const options = draft.groups.reduce((total, group) => total + group.options.length, 0);
  console.log(
    `  would write ${draft.groups.length} prerequisite groups over ${options} options, ` +
      `${needReview.length} of them for review`,
  );

  if (services.size > 0) {
    console.log(`\n  service courses required from other subjects: ${[...services].sort().join(", ")}`);
  }
  if (contradictions.size > 0) {
    console.log(`\n  ${contradictions.size} prerequisites name a course in this document's own`);
    console.log("  subject that it never describes. The source contradicts itself:");
    for (const [code, from] of [...contradictions].sort()) {
      console.log(`    ${code.padEnd(9)} required by ${from.join(", ")}`);
    }
  }

  if (review.length > 0) {
    console.log("\n  needing review:");
    for (const course of review) {
      console.log(`    ${course.code ?? course.rawCode}: ${course.prerequisites!.unparsed}`);
    }
  }
  if (unknown.length > 0) {
    console.log("\n  no prerequisite row at all:");
    for (const course of unknown) console.log(`    ${course.code ?? course.rawCode}`);
  }
}
