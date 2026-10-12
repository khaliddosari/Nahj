/**
 * Reading the newer unirate scraper's output.
 *
 * It writes a bare array of profiles, `{key, name, department, overall_score,
 * ratings_count, url, ...}`, where `parseUnirateCapture` reads an object with a
 * `doctors` array of `{doctor_key, overall_rating, reviews_count, ...}`. This
 * turns the one into the other and does nothing else, so the importer, its
 * rulings and its merging rule stay exactly as they were.
 *
 * Only what the importer uses is carried across. The scraper also writes a
 * rank, view counts, sub-scores and the profile's tags, which nothing here
 * reads, and which are left out of the record rather than half-used.
 *
 * What the scraper copied off the page is cleaned first. A department that ends
 * in a zero-width space does not equal the same department without one, and the
 * importer merges two pages of one person only on equal departments, so the
 * hidden character would silently keep them apart.
 */
import { tidyText } from "./text.js";

export interface UnirateScrapeMeta {
  readonly university: string;
  /** When the scrape was taken. The file does not say, so the caller does. */
  readonly scrapedAt: Date | null;
}

// No pattern treats these as whitespace, so \s and trim() leave them in place.
const ZERO_WIDTH_RE = /[\u200B-\u200D\u2060\uFEFF]/g;

const clean = (value: unknown): string => tidyText(typeof value === "string" ? value.replace(ZERO_WIDTH_RE, "") : null) ?? "";

const stamp = (date: Date): string => date.toISOString().slice(0, 19).replace("T", " ");

export function unirateScrapeToCapture(rows: unknown, meta: UnirateScrapeMeta): Record<string, unknown> {
  if (!Array.isArray(rows)) throw new Error("a unirate scrape is an array of instructor profiles");
  return {
    university: meta.university,
    ...(meta.scrapedAt ? { scraped_at: stamp(meta.scrapedAt) } : {}),
    doctors: rows.map((row) => {
      const profile = (typeof row === "object" && row !== null ? row : {}) as Record<string, unknown>;
      return {
        doctor_key: typeof profile["key"] === "string" ? profile["key"].trim() : "",
        name: clean(profile["name"]),
        department: clean(profile["department"]),
        overall_rating: typeof profile["overall_score"] === "string" ? profile["overall_score"].trim() : "",
        reviews_count: profile["ratings_count"],
        profile_url: typeof profile["url"] === "string" ? profile["url"].trim() : "",
      };
    }),
  };
}
