/**
 * Turning parsed plan blocks into the rows migration 003 wants.
 *
 * The shape of that migration is the thing to hold on to: prerequisites and
 * requirements hang off a **catalog**, and a catalog is the pair (programme,
 * admission year). The 1447 report carries six programmes in one file, so
 * every row produced here is stamped with the programme it came from, and
 * the admission year is read off the page rather than taken from a clock.
 *
 * "Choose 3 of 19" is a first-class thing rather than a convention, which is
 * why `elective_pool` exists. A block that requires everything it lists
 * becomes `catalog_requirement` rows; a block that lists more than it
 * requires becomes a pool with its choose-count, and its courses are
 * candidates rather than requirements. Flattening the second into the first
 * would tell a student they must take all nineteen.
 *
 * Nothing here talks to a database. It produces the rows and an importer
 * writes them, which is what keeps it testable and keeps this package pure.
 */

import { type PlanBlock, type PlanHeader } from "./plan.js";

/** Mirrors the `requirement_kind` enum in migration 003. */
export type RequirementKind =
  | "university_required"
  | "college_required"
  | "program_required"
  | "program_elective"
  | "free_elective";

export interface CatalogCourse {
  readonly code: string;
  readonly subject: string;
  readonly number: string;
  readonly titleAr: string;
  readonly credits: number | null;
}

export interface CatalogRequirement {
  readonly courseCode: string;
  readonly kind: RequirementKind | null;
  readonly level: number | null;
}

export interface CatalogPool {
  /**
   * Unique within a catalog. The block label verbatim, because the report
   * prints no code for a pool and an invented one would not survive the next
   * export being read by anything else.
   */
  readonly code: string;
  readonly nameAr: string;
  readonly kind: RequirementKind | null;
  readonly chooseCount: number | null;
  readonly minCredits: number | null;
  readonly courseCodes: readonly string[];
}

export interface CatalogDraft {
  readonly programCode: string;
  readonly programNameAr: string;
  readonly collegeNameAr: string;
  readonly admissionYear: number | null;
  readonly courses: readonly CatalogCourse[];
  readonly requirements: readonly CatalogRequirement[];
  readonly pools: readonly CatalogPool[];
  readonly warnings: readonly string[];
}

// Codes are subject letters followed by digits, in either script.
const CODE_PARTS_RE = /^([A-Za-z]+|[ء-ي]+)(\d+)$/;
const ALEF_FORMS_RE = /[أإآٱ]/g;

// Four pools whose names say nothing about what kind of requirement they
// are. The document says it elsewhere, so this is read rather than inferred:
// the older export of the same report heads these four
// 'المستوى : متطلب ١' through 'متطلب ٤', and heads the next one 'متطلب ٥',
// whose name is 'متطلب جامعي ٥'. One numbered series, and its fifth member
// says outright that the series is the university requirements.
//
// A list rather than a rule, because there is no rule: nothing in
// 'قيم تاريخية ووطنية واجتماعية' marks it as anything. A fifth name appearing
// later falls through to null and is reported, which is the right outcome
// for a label nobody has checked.
const UNIVERSITY_REQUIREMENT_POOLS = new Set([
  "المعارف والقيم الاسلامية",
  "قيم تاريخية ووطنية واجتماعية",
  "المهارات المهنية وسوق العمل",
  "المهارات التواصلية والشخصية",
]);

/**
 * Classify a block by what its label says. Anything unrecognised returns
 * null and is reported: a block filed under the wrong requirement kind tells
 * a student a course is compulsory when it is one of four options, or the
 * reverse, and neither is recoverable from the data afterwards.
 */
function classify(label: string, level: number | null): RequirementKind | null {
  if (level != null) return "program_required";
  // الإختيارية and الاختيارية are the same word, and the report uses both.
  const folded = label.replace(ALEF_FORMS_RE, "ا");
  if (UNIVERSITY_REQUIREMENT_POOLS.has(folded)) return "university_required";
  if (folded.includes("مقررات حرة")) return "free_elective";
  if (folded.includes("متطلب جامعي")) return "university_required";
  if (folded.includes("اختيار")) return "program_elective";
  return null;
}

function splitCode(code: string): { subject: string; number: string } | null {
  const match = CODE_PARTS_RE.exec(code);
  return match ? { subject: match[1]!, number: match[2]! } : null;
}

export function normalisePlan(
  header: PlanHeader,
  blocks: readonly PlanBlock[],
): CatalogDraft {
  const warnings: string[] = [];
  const courses = new Map<string, CatalogCourse>();
  const requirements: CatalogRequirement[] = [];
  const pools: CatalogPool[] = [];
  const unresolved = new Set<string>();

  for (const block of blocks) {
    const kind = classify(block.label, block.level);
    if (kind === null) {
      warnings.push(`block '${block.label}' does not say which kind of requirement it is`);
    }

    const codes: string[] = [];
    for (const course of block.courses) {
      if (course.code === null) {
        unresolved.add(course.rawCode);
        continue;
      }
      const parts = splitCode(course.code);
      if (!parts) {
        unresolved.add(course.rawCode);
        continue;
      }
      codes.push(course.code);
      // First sighting wins. A course listed in two blocks is the same
      // course, and the title and credits come from the same report either
      // way.
      if (!courses.has(course.code)) {
        courses.set(course.code, {
          code: course.code,
          subject: parts.subject,
          number: parts.number,
          titleAr: course.titleAr,
          credits: course.credits,
        });
      }
    }

    if (block.selection === "unknown") {
      warnings.push(
        `block '${block.label}' states no totals, so it is neither a requirement nor a pool`,
      );
      continue;
    }

    if (block.selection === "choose") {
      if (pools.some((pool) => pool.code === block.label)) {
        warnings.push(`two pools share the label '${block.label}'`);
        continue;
      }
      pools.push({
        code: block.label,
        nameAr: block.label,
        kind,
        chooseCount: block.requiredCourses,
        minCredits: block.requiredCredits,
        courseCodes: codes,
      });
      continue;
    }

    for (const code of codes) requirements.push({ courseCode: code, kind, level: block.level });
  }

  if (unresolved.size > 0) {
    warnings.push(`dropped ${unresolved.size} rows with no resolvable code: ${[...unresolved].join(", ")}`);
  }

  // The programme header states its own totals, and they are the only check
  // on whether a page was read whole. Pool candidates are not requirements,
  // so the count compares against required courses plus one choice per pool.
  if (header.totalCourses != null) {
    const counted =
      requirements.length + pools.reduce((total, pool) => total + (pool.chooseCount ?? 0), 0);
    if (counted !== header.totalCourses) {
      warnings.push(
        `programme states ${header.totalCourses} courses, this catalog accounts for ${counted}`,
      );
    }
  }

  return {
    programCode: header.programCode,
    programNameAr: header.programNameAr,
    collegeNameAr: header.collegeNameAr,
    admissionYear: header.admissionYear,
    courses: [...courses.values()],
    requirements,
    pools,
    warnings,
  };
}
