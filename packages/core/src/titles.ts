/**
 * A course title as two sources print it.
 *
 * The 1447 plan report prints each title in a fixed-width cell and cuts it at
 * the cell's edge, mid-word as often as not: جغر1104 is "مدخل إلى النظم
 * المعلومات الجغر" there and "... الجغرافية" in Banner's listing. The PDF holds
 * only what was painted, so the cut is in the report itself, and nothing marks
 * it. The one evidence is another source printing the same title in full, for
 * the same course code. 18 of the report's titles are cut this way.
 */
import { normaliseDigits } from "./prereq.js";
import { foldSourceText } from "./text.js";

/** A plan prints ١ where Banner prints 1. That is one title, not two. */
export function comparableTitle(title: string): string {
  return normaliseDigits(foldSourceText(title)).replace(/\s+/g, " ").trim();
}

/** True when `clipped` is `full` cut short: the same beginning, and less of it. */
export function isClippedTitle(clipped: string, full: string): boolean {
  const start = comparableTitle(clipped);
  const whole = comparableTitle(full);
  return start !== "" && whole.length > start.length && whole.startsWith(start);
}
