/**
 * The one place source text is unpicked before any pattern is run over it.
 *
 * A PDF stores the contextual glyph that was painted, not the letter that
 * was typed, so `pdftotext` hands back 'عال' as U+FECB U+FE8E U+FEDD from
 * the Arabic Presentation Forms blocks. Those codepoints are outside the
 * Arabic block entirely, so [ء-ي] never matches them and a course code from
 * an official plan reads as unparseable. NFKC maps every one of them back.
 *
 * The same extraction interleaves bidi embedding controls: the 1447 CCIS
 * plan carries 1302 of them, and they land between the subject and the
 * number, exactly where a pattern expects whitespace. They are
 * General_Category=Cf, so \s does not match them and NFKC does not remove
 * them. They have to go explicitly.
 *
 * Arabic-Indic digits are deliberately left alone: NFKC does not touch them
 * either, and `normaliseDigits` in prereq.ts already owns that conversion.
 */

const BIDI_CONTROL_RE = /[‎‏‪-‮⁦-⁩]/g;

/** Fold source text into the characters it was typed as. Idempotent. */
export function foldSourceText(raw: string | null | undefined): string {
  if (!raw) return "";
  return String(raw).normalize("NFKC").replace(BIDI_CONTROL_RE, "");
}

/** The HTML entities Banner leaves in text it prints, such as the literal &nbsp; in a course title. */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** A printed name or title as one clean line, or null when nothing is left. */
export function tidyText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = foldSourceText(decodeHtmlEntities(raw)).replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}
