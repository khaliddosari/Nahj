/**
 * The departments Nahj shows, and which of a plan report's programmes is each
 * one's own plan. Only on Khalid's word, like BANNER_RULINGS: a code guessed
 * here would file a whole plan under the wrong department, and a programme
 * left out is skipped and reported by the plan import, never assigned.
 *
 * A code is the one Banner's course listing prints. Any other would give the
 * plan a department row of its own, apart from the one its courses are on.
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

export const DEPARTMENTS: readonly Department[] = [
  { shortCode: "CS", code: "0702", collegeCode: "07", programmes: ["بكا-عال حاسب"] },
  { shortCode: "IS", code: "0703", collegeCode: "07", programmes: ["بكا-عال نظم"] },
  { shortCode: "IT", code: "0708", collegeCode: "07", programmes: ["بكا-عال تقني"] },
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
