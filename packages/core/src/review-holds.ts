/**
 * Courses to read as uncertain until the person whose call it is has settled
 * them: PRD §11 says what is in doubt about each. Only on Khalid's word, in or
 * out.
 *
 * A hold is per department, since a course can be in doubt under one plan and
 * not under another. Banner's requirements stay on the page, and the importer
 * adds one that nothing meets, so the course is never shown as open.
 */
export interface ReviewHold {
  readonly department: string;
  readonly courseCode: string;
}

// Given on 2026-12-07.
export const REVIEW_HOLDS: readonly ReviewHold[] = [
  { department: "IT", courseCode: "IT1494" },
  { department: "IS", courseCode: "IS1486" },
  { department: "IT", courseCode: "CS1242" },
];

export function heldForReview(department: string): ReadonlySet<string> {
  return new Set(REVIEW_HOLDS.filter((hold) => hold.department === department).map((hold) => hold.courseCode));
}
