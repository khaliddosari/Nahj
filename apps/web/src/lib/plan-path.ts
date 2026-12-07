/**
 * Where a department's plan lives on the site, and what it is called there.
 * Kept apart from the loader in `department.ts` because client components
 * link to plans too, and anything that imports the loader takes the database
 * client into the browser bundle with it.
 */
export type PlanSection = "programmes" | "prerequisites" | "plan";

export function planPath(section: PlanSection, plan: { readonly department: string }): string {
  return `/${section}/${encodeURIComponent(plan.department)}`;
}

/** The programme name the plan's report prints, or the department's code where it printed none. */
export function planName(plan: { readonly titleAr: string | null; readonly department: string }): string {
  return plan.titleAr ?? plan.department;
}
