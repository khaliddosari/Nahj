/**
 * Folding text for search. A course row is indexed under `foldSearchText` of
 * its code and titles, and a query is matched through the same function, so
 * the two cannot drift apart: a student typing 'مقدمة' finds a title stored as
 * 'مقدّمه' only because both sides were folded alike.
 *
 * The index is a trigram one (migration 001), which finds any run of three
 * characters and nothing shorter. `searchTerms` is what keeps a query to what
 * that index can answer.
 */
import { normaliseDigits } from "./prereq.js";
import { foldSourceText } from "./text.js";

const TASHKEEL_RE = /[ً-ْٰـ]/g;
const NON_WORD_RE = /[^\p{L}\p{N}]+/gu;
const LETTER_FOLD: Record<string, string> = {
  أ: "ا",
  إ: "ا",
  آ: "ا",
  ٱ: "ا",
  ى: "ي",
  ة: "ه",
  ؤ: "و",
  ئ: "ي",
};

/** Fold one or more pieces of text into one searchable line. Idempotent. */
export function foldSearchText(...parts: readonly (string | null | undefined)[]): string {
  return parts
    .map((part) => {
      let text = normaliseDigits(foldSourceText(part)).replace(TASHKEEL_RE, "").toLowerCase();
      text = [...text].map((ch) => LETTER_FOLD[ch] ?? ch).join("");
      return text.replace(NON_WORD_RE, " ").trim();
    })
    .filter((part) => part !== "")
    .join(" ");
}

/** The distinct folded words of a query that a trigram index can find. */
export function searchTerms(query: string): string[] {
  const words = foldSearchText(query).split(" ").filter((word) => [...word].length >= 3);
  return [...new Set(words)];
}
