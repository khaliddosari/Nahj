/**
 * The one cohort Nahj covers for now, and the plan it reads.
 *
 * 1448 has no plan of its own: the department applies the newest published
 * plan to the incoming cohort, which is 1447's (PLAN §1). So the two numbers
 * differ on purpose, and what is shown is the 1447 catalogs. Everyone admitted
 * earlier, 1447 included, is told their plan may differ and is not covered
 * yet (Khalid, 2026-10-29).
 *
 * A filter on what is shown, the way CCIS is, and never a fact about what is
 * stored: a catalog keeps the year its plan states, so adding a cohort later
 * is an import and a wider filter here.
 */
export const COHORT = 1448;
export const PLAN_YEAR = 1447;

export function covered<T extends { readonly admissionYear: number }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.admissionYear === PLAN_YEAR);
}
