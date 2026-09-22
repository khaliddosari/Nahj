/**
 * Prerequisite cell parsing.
 *
 * Prerequisite cells are free text: 'عال 1110', 'عال 1110 + عال 1120',
 * 'عال 1110 أو عال 1130', 'اجتياز 90 ساعة'. The common shapes are parsed
 * deterministically; the rest is flagged for review rather than guessed. An
 * LLM pass can pick up the flagged remainder later, cheaply, because there
 * will only be a handful.
 *
 * JavaScript's \b is defined over [A-Za-z0-9_] and silently never matches
 * around Arabic tokens, so the AND/OR splitters below anchor on
 * (?<!\S) / (?!\S) instead of \b wherever they need a standalone Arabic word.
 */

import { courseCode } from "./subjects.js";
import { foldSourceText } from "./text.js";

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

export function normaliseDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => ARABIC_DIGITS[d]!);
}

const AND_SPLIT_RE = /\s*(?:\+|،|,|&|(?<!\S)و(?!\S)(?!\s*أو))\s*/;
const OR_SPLIT_RE = /\s*(?:(?<!\S)أو(?!\S)|(?<!\S)او(?!\S)|\bor\b|\/)\s*/;
const CODE_RE = /([A-Za-z]{2,4}|[ء-ي]{2,6})\s*[-\s]?\s*(\d{3,4})/;
// Same pattern, global, so a fragment can be checked for a second code
// rather than only its first. matchAll clones the regex, so sharing it here
// carries no lastIndex hazard.
const CODE_ALL_RE = new RegExp(CODE_RE.source, "g");
// A minimum grade has nowhere to go in PrereqGroup, so a cell carrying one
// must reach review instead of parsing to a bare course code.
const GRADE_QUALIFIER_RE = /بتقدير|تقدير لا يقل|بدرجة|minimum grade|grade of/;
const CREDIT_RULE_RE = /(?:اجتياز|إتمام|انهاء|إنهاء|completion of)?\s*(\d{2,3})\s*(?:ساعة|ساعات|hours?|credit)/;
// Sources spell the final letter as alef-maqsura or ya interchangeably, and
// the definite article is not always present.
const LEVEL_RULE_RE = /(?:ال)?مستو[ىي]\s*(\d{1,2})/;

// A dash between two course codes is an AND, and a dash on its own is how a
// cell says there is no prerequisite. Both are in the sources: the transit
// syllabi write 'CS 151 - CS 114' and 'CS 114 - STA 111', three of them with
// a hyphen and two with an en dash, while plan cells use a bare hyphen, an
// en dash or an em dash to mean an empty cell.
//
// The two readings cannot collide, so the dash is rewritten to the AND
// separator only for a cell that is entirely course codes joined by dashes.
// A dash without a code on both sides is left exactly as it was, which keeps
// an empty cell empty and sends 'CS 1140 - with departmental approval' to
// review rather than inventing a requirement out of the prose after it.
//
// The three dash characters are written as escapes rather than literals,
// because U+2014 is otherwise banned in this repository and because the
// escapes name which characters are meant.
const SUBJECT_PATTERN = "(?:[A-Za-z]{2,4}|[ء-ي]{2,6})";
const DASH = "[-\\u2013\\u2014]";
const DASH_JOINED_CODES_RE = new RegExp(
  `^\\s*${SUBJECT_PATTERN}\\s*\\d{3,4}(?:\\s*${DASH}\\s*${SUBJECT_PATTERN}\\s*\\d{3,4})+\\s*$`,
);
const DASH_SEPARATOR_RE = new RegExp(`\\s*${DASH}\\s*`, "g");

function rewriteDashAnds(text: string): string {
  return DASH_JOINED_CODES_RE.test(text) ? text.replace(DASH_SEPARATOR_RE, " + ") : text;
}

// "This cell is empty." Plan cells use an ordinary hyphen, a real em dash
// (U+2014) and an en dash (U+2013) interchangeably to mean "no
// prerequisite" depending on which page they were pasted from. Do not tidy
// these out: deleting either dash silently breaks prerequisite parsing on
// the pages that use it.
const NO_PREREQ = new Set(["", "-", "--", "—", "–", "لا يوجد", "لايوجد", "none", "n/a", "لا شيء"]);

// The ABET syllabi write it out in English instead, and inconsistently: the
// two documents between them contain 'No pre-requisites', 'No co-requisites',
// 'No Co-requisites', 'No co-requisite' and 'Noco-requisites'. A pattern
// rather than five more literals, because the next export will invent a sixth
// spacing of the same sentence.
const NO_PREREQ_RE = /^no\s*-?\s*(?:pre|co)\s*-?\s*requisites?$/;

/** One ANDed clause. `options` are ORed within it. */
export interface PrereqGroup {
  options: string[];
  minCredits: number | null;
  minLevel: number | null;
}

function emptyGroup(): PrereqGroup {
  return { options: [], minCredits: null, minLevel: null };
}

export interface PrereqParse {
  groups: PrereqGroup[];
  unparsed: string | null;
}

/**
 * True when every part of the cell was understood, which includes a cell
 * saying there is no prerequisite at all.
 *
 * `unparsed` is the entire question: it is non-null exactly when something was
 * left unread. Requiring `groups.length > 0` as well looks like a stricter
 * check and is really a different one, because an unrestricted course and an
 * unreadable cell both parse to zero groups. That made them indistinguishable
 * here, so `needs_review = !isOk(...)` would have flagged every course that
 * has no prerequisite.
 *
 * This is not the guard for "does the student meet it": that is `evaluate`,
 * and a course with no prerequisite is trivially met.
 */
export function isOk(parsed: PrereqParse): boolean {
  return parsed.unparsed === null;
}

function isNoPrereq(text: string): boolean {
  const normalised = text.replace(/\s+/g, " ").trim().toLowerCase();
  return NO_PREREQ.has(normalised) || NO_PREREQ_RE.test(normalised);
}

/**
 * Parse a prerequisite cell into AND-groups of OR-options.
 *
 * Returns an empty parse for "no prerequisite". Sets `unparsed` when any part
 * of the text could not be understood, which flags the row for human review
 * instead of silently dropping a rule.
 *
 * "Any part" is the load-bearing word. A fragment we cannot read is reported
 * even when the rest of its clause parsed cleanly, because a dropped
 * alternative is still a dropped rule. Returning that clause as fully parsed
 * is the P1 failure this parser exists to prevent.
 */
export function parsePrerequisites(raw: string | null | undefined): PrereqParse {
  if (raw == null) return { groups: [], unparsed: null };

  // foldSourceText first: a cell out of a PDF is presentation forms wrapped
  // in bidi controls, and none of the patterns below can see through either.
  const folded = normaliseDigits(foldSourceText(raw)).trim();
  // isNoPrereq first, so a cell that is only a dash stays an empty cell.
  if (isNoPrereq(folded)) return { groups: [], unparsed: null };
  const text = rewriteDashAnds(folded);

  const groups: PrereqGroup[] = [];
  const leftovers: string[] = [];

  for (const rawClause of text.split(AND_SPLIT_RE)) {
    const clause = rawClause.trim();
    if (!clause || isNoPrereq(clause)) continue;

    const group = emptyGroup();
    let unreadable = false;

    for (const rawOption of clause.split(OR_SPLIT_RE)) {
      const option = rawOption.trim();
      if (!option) continue;

      const codeMatches = [...option.matchAll(CODE_ALL_RE)];
      const first = codeMatches[0];
      const code = first ? courseCode(first[1]!, first[2]!) : null;
      const levelMatch = LEVEL_RULE_RE.exec(option);
      const creditMatch = CREDIT_RULE_RE.exec(option);

      // Three shapes we refuse to guess at, because each hides a requirement
      // that would otherwise vanish from the result:
      //   - two codes in one alternative, joined by a connector we do not
      //     know (plan cells use 'مع' among others)
      //   - a grade qualifier, which PrereqGroup cannot express at all
      //   - a code beside a threshold, ambiguous between AND and OR
      if (
        codeMatches.length > 1 ||
        GRADE_QUALIFIER_RE.test(option) ||
        (code && (levelMatch || creditMatch))
      ) {
        unreadable = true;
        continue;
      }

      if (code) {
        group.options.push(code);
      } else if (levelMatch) {
        group.minLevel = parseInt(levelMatch[1]!, 10);
      } else if (creditMatch) {
        group.minCredits = parseFloat(creditMatch[1]!);
      } else {
        // Free text, or a subject prefix that is not in the alias map.
        unreadable = true;
      }
    }

    const parsedSomething =
      group.options.length > 0 || group.minCredits != null || group.minLevel != null;
    if (parsedSomething) groups.push(group);
    if (unreadable || !parsedSomething) leftovers.push(clause);
  }

  return { groups, unparsed: leftovers.length > 0 ? leftovers.join(" | ") : null };
}

export function parseCredits(raw: string): number | null {
  const match = /\d+(?:\.\d+)?/.exec(normaliseDigits(raw || ""));
  return match ? parseFloat(match[0]) : null;
}
