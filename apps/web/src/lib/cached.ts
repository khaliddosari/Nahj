import {
  type CourseSearchOptions,
  instructorDepartments,
  listProgrammes,
  type ProgrammeSummary,
  searchCourses,
  searchInstructors,
  type InstructorListRow,
  sourceFreshness,
  type SourceFreshness,
} from "@nahj/db";
import { unstable_cache } from "next/cache";

import { db } from "./db";
import { DATA_TAG } from "./revalidate";

/**
 * Reads for the two search pages. Reading the query string makes a page
 * render on every request, so the route cache that holds every other page
 * for an hour cannot hold these, and their reads are held for the same hour,
 * or until an import clears them through DATA_TAG.
 *
 * The data cache stores JSON, which turns a Date into a string. Each read
 * below turns it back, because a page handed the string throws the first
 * time it asks for a time.
 */
const HOUR = 3600;

const asDate = (value: Date | string | null): Date | null => (value === null ? null : new Date(value));

const HELD = { revalidate: HOUR, tags: [DATA_TAG] };

const freshness = unstable_cache(() => sourceFreshness(db()), ["source-freshness"], HELD);
const programmes = unstable_cache(() => listProgrammes(db()), ["programmes"], HELD);
const departments = unstable_cache(() => instructorDepartments(db()), ["instructor-departments"], HELD);
const courses = unstable_cache(
  (options: CourseSearchOptions) => searchCourses(db(), options),
  ["course-search"],
  HELD,
);
const instructors = unstable_cache(
  (options: { query?: string; department?: string; limit?: number }) => searchInstructors(db(), options),
  ["instructor-search"],
  HELD,
);

export async function cachedSourceFreshness(): Promise<SourceFreshness[]> {
  return (await freshness()).map((row) => ({ ...row, lastSuccess: asDate(row.lastSuccess) }));
}

export async function cachedProgrammes(): Promise<ProgrammeSummary[]> {
  return (await programmes()).map((row) => ({ ...row, capturedAt: asDate(row.capturedAt) }));
}

export const cachedDepartments = departments;

export const cachedCourses = courses;

export async function cachedInstructors(options: {
  query?: string;
  department?: string;
  limit?: number;
}): Promise<InstructorListRow[]> {
  return (await instructors(options)).map((row) => ({
    ...row,
    ratings: row.ratings.map((rating) => ({ ...rating, observedAt: asDate(rating.observedAt) })),
  }));
}
