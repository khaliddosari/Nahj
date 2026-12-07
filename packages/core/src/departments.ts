/**
 * The departments Nahj shows, and which of a plan report's programmes is each
 * one's own plan. Only on Khalid's word, like BANNER_RULINGS: a code guessed
 * here would file a whole plan under the wrong department, and a programme
 * left out is skipped and reported by the plan import, never assigned.
 *
 * A code still null is one he has not given yet. An import that needs it
 * refuses and names it.
 */
export interface Department {
  /** What a URL and a CLI flag carry, and `department.short_code`. */
  readonly shortCode: string;
  /** Banner's code for the department: the row's key. */
  readonly code: string | null;
  /** Banner's code for its college. */
  readonly collegeCode: string | null;
  /** The programme codes a plan report prints for this department's own plan. */
  readonly programmes: readonly string[];
}

/*
 * TOP PRIORITY, NEEDS REVIEW (Khalid, 2026-12-07). He is finding the six values
 * still missing below: CCIS's college code, the department codes of CS, IS and
 * IT, and the programme codes a plan report prints for the IS and IT plans.
 * `nahj plan read` prints the programme codes, and each row of Banner's course
 * listing carries `collegeCode` and `departmentCode`. No plan can be imported
 * until they are in.
 */
export const DEPARTMENTS: readonly Department[] = [
  { shortCode: "CS", code: null, collegeCode: null, programmes: ["بكا-عال حاسب"] },
  { shortCode: "IS", code: null, collegeCode: null, programmes: [] },
  { shortCode: "IT", code: null, collegeCode: null, programmes: [] },
];

export function departmentOfProgramme(
  programCode: string,
  departments: readonly Department[] = DEPARTMENTS,
): Department | null {
  return departments.find((d) => d.programmes.includes(programCode)) ?? null;
}

export function departmentByShortCode(
  shortCode: string,
  departments: readonly Department[] = DEPARTMENTS,
): Department | null {
  const wanted = shortCode.toUpperCase();
  return departments.find((d) => d.shortCode === wanted) ?? null;
}

export function missingDepartmentCodes(department: Department): ("code" | "collegeCode")[] {
  const missing: ("code" | "collegeCode")[] = [];
  if (department.code === null) missing.push("code");
  if (department.collegeCode === null) missing.push("collegeCode");
  return missing;
}
