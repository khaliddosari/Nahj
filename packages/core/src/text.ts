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
