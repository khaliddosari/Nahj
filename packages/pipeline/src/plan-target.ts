/**
 * The plan a rules document captured by hand is written into: the named
 * department's current plan, and only when its stated year is the one the
 * command gives. History is never edited, so a document for an older edition
 * has nowhere to go, and saying so beats writing it into the plan that
 * replaced it.
 */
import { currentPlan, type Database, type PlanSummary } from "@nahj/db";

export async function planTakingRules(db: Database, department: string, year: number): Promise<PlanSummary> {
  const plan = await currentPlan(db, department);
  if (!plan) throw new Error(`${department.toUpperCase()} has no current plan. Import its plan first.`);
  if (plan.statedYear !== year) {
    throw new Error(
      `${plan.department}'s current plan is the ${plan.statedYear} one, not ${year}. ` +
        "Rules go only into a current plan, and history is never edited.",
    );
  }
  return plan;
}
