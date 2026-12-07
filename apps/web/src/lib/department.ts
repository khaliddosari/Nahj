import { currentPlan, type PlanSummary } from "@nahj/db";
import { permanentRedirect } from "next/navigation";
import { cache } from "react";

import { db } from "./db";
import { planPath, type PlanSection } from "./plan-path";

/**
 * The current plan of the department a URL names, or null. A link carries the
 * short code as stored, 'CS', and one typed in another case is sent there, so
 * a plan has one address per page. Cached per request, because the page and
 * its metadata both ask, and Turso bills each read.
 */
export const planFor = cache(async (segment: string, section: PlanSection): Promise<PlanSummary | null> => {
  const plan = await currentPlan(db(), segment);
  if (plan && plan.department !== segment) permanentRedirect(planPath(section, plan));
  return plan;
});
