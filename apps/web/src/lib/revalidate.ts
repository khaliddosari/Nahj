import { createHash, timingSafeEqual } from "node:crypto";

/** Every read held in Next's data cache carries this, so one call clears them all. */
export const DATA_TAG = "nahj-data";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Whether a request carries the site's revalidation secret. A site with no
 * secret refuses every caller rather than accepting any.
 */
export function authorised(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  // Hashing gives timingSafeEqual the equal lengths it requires, so the time
  // taken says nothing about how much of a guess was right.
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}
