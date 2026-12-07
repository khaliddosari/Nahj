import { currentPlans, searchCourses } from "@nahj/db";
import type { MetadataRoute } from "next";

import { db } from "@/lib/db";
import { planPath } from "@/lib/plan-path";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * Built from what is in the database rather than from a hardcoded list, so a
 * plan imported next semester appears without anyone remembering to add it.
 * Narrowed to the current plans the site shows, the way the pages are,
 * because a page for any other is a 404.
 *
 * Instructor pages are deliberately absent, matching robots.ts. Listing a
 * page in a sitemap while telling crawlers not to index it is a contradiction
 * that some crawlers resolve in the direction nobody intended.
 *
 * `lastModified` on a plan page is the capture date, which is when the
 * content could have changed, rather than now, which would tell a crawler the
 * page is fresh every time it looks.
 */
function url(path: string): string {
  return new URL(path, siteUrl()).toString();
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const handle = db();

  let plans: Awaited<ReturnType<typeof currentPlans>> = [];
  let courses: Awaited<ReturnType<typeof searchCourses>> = [];
  try {
    [plans, courses] = await Promise.all([currentPlans(handle), searchCourses(handle, { limit: 200 })]);
  } catch {
    // A sitemap is not worth failing a page render over, and a build or a
    // preview without a database is a normal state rather than an error.
    plans = [];
    courses = [];
  }

  const captured = plans[0]?.capturedAt;
  const perPlan = (section: "programmes" | "prerequisites" | "plan") =>
    plans.map((plan) => ({
      url: url(planPath(section, plan)),
      lastModified: plan.capturedAt,
      changeFrequency: "yearly" as const,
      priority: 0.7,
    }));

  return [
    { url: url("/"), changeFrequency: "monthly", priority: 1 },
    { url: url("/programmes"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/courses"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/prerequisites"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/plan"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/policy"), changeFrequency: "yearly", priority: 0.3 },
    ...perPlan("programmes"),
    ...perPlan("prerequisites"),
    ...perPlan("plan"),
    ...courses.map((course) => ({
      url: url(`/courses/${encodeURIComponent(course.code)}`),
      lastModified: captured,
      changeFrequency: "yearly" as const,
      priority: 0.6,
    })),
  ];
}
