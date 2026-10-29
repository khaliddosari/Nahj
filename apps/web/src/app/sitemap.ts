import { listProgrammes, searchCourses } from "@nahj/db";
import type { MetadataRoute } from "next";

import { covered, PLAN_YEAR } from "@/lib/cohort";
import { db } from "@/lib/db";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * Built from what is in the database rather than from a hardcoded list, so a
 * plan imported next semester appears without anyone remembering to add it.
 * Narrowed to the cohort the site covers, the way the pages are, because a
 * plan page outside it is a 404.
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

  let programmes: Awaited<ReturnType<typeof listProgrammes>> = [];
  let courses: Awaited<ReturnType<typeof searchCourses>> = [];
  try {
    [programmes, courses] = await Promise.all([
      listProgrammes(handle).then(covered),
      searchCourses(handle, { admissionYear: PLAN_YEAR, limit: 200 }),
    ]);
  } catch {
    // A sitemap is not worth failing a page render over, and a build or a
    // preview without a database is a normal state rather than an error.
    programmes = [];
    courses = [];
  }

  const captured = programmes.find((programme) => programme.capturedAt)?.capturedAt ?? undefined;

  return [
    { url: url("/"), changeFrequency: "monthly", priority: 1 },
    { url: url("/programmes"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/courses"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/prerequisites"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/plan"), changeFrequency: "monthly", priority: 0.8, lastModified: captured },
    { url: url("/policy"), changeFrequency: "yearly", priority: 0.3 },
    ...programmes.map((programme) => ({
      url: url(
        `/programmes/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`,
      ),
      lastModified: programme.capturedAt ?? undefined,
      changeFrequency: "yearly" as const,
      priority: 0.7,
    })),
    ...programmes.map((programme) => ({
      url: url(
        `/prerequisites/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`,
      ),
      lastModified: programme.capturedAt ?? undefined,
      changeFrequency: "yearly" as const,
      priority: 0.7,
    })),
    ...programmes.map((programme) => ({
      url: url(`/plan/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`),
      lastModified: programme.capturedAt ?? undefined,
      changeFrequency: "yearly" as const,
      priority: 0.7,
    })),
    ...courses.map((course) => ({
      url: url(`/courses/${encodeURIComponent(course.code)}`),
      lastModified: captured,
      changeFrequency: "yearly" as const,
      priority: 0.6,
    })),
  ];
}
