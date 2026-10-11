/**
 * Course codes arrive in Arabic on some plan pages and Latin on others.
 * 'عال 1110' and 'CS 1110' are the same course, and if that mapping is
 * wrong the whole prerequisite graph is nonsense. This is the single place
 * it lives.
 */

import { BANNER_SUBJECT_LIST } from "./banner-subjects.js";
import { foldSourceText } from "./text.js";

// Arabic subject prefixes to canonical Latin subject codes.
//
// The three program prefixes were read off the 1447 CCIS plan rather than
// guessed: splitting the document at each program header and counting
// prefixes gives تال=33 inside بكالوريوس تقنية المعلومات, نال=45 inside
// نظم معلومات and عال=42 inside علوم الحاسب. Khalid confirmed all three.
//
// The earlier map had نظم and تقن here, which are the department words and
// not the codes any plan uses, and حصء for statistics where every plan says
// احص. Those were plausible and wrong, which is the failure mode this file
// exists to prevent: a bad subject mapping does not error, it silently
// produces a prerequisite graph about courses that do not exist.
const SUBJECT_ALIASES: Record<string, string> = {
  عال: "CS",
  نال: "IS",
  تال: "IT",
  ريض: "MATH",
  احص: "STAT",
  فيز: "PHYS",
  نجل: "ENG",

  // Latin forms. Codes are written in Arabic almost everywhere, so these are
  // for the occasional Latin rendering rather than the common case.
  cs: "CS",
  is: "IS",
  it: "IT",
  math: "MATH",
  stat: "STAT",
  phys: "PHYS",
  eng: "ENG",

  // The ABET syllabi abbreviate the service subjects differently again, and
  // without these the same course arrives under two canonical codes: STA1011
  // from the syllabus and STAT1011 from the plan. The numbers are what
  // settles it rather than the abbreviation looking right. The 1447 plan
  // lists احص١٠١١ and فيز١١٠٤; the 1445 syllabi require STA 1011 and PHY 1104
  // for those same two courses. Two independent documents, same numbers.
  sta: "STAT",
  phy: "PHYS",

  // The 1447 two-semester schedule sheet writes every subject in Latin and
  // prints the Arabic course name beside it, so each of these was checked
  // rather than guessed: match that sheet to the plan report on the Arabic
  // title, and the course numbers either agree or they do not. Across its 53
  // courses they agree every time.
  //
  // MAT is the same subject the ABET syllabi spell MATH, confirmed on three
  // numbers (1112, 1113, 1227) against ريض. The three university-requirement
  // subjects matched on an identical Arabic title and an identical number:
  // QUR 1001 القرآن الكريم, COM 1001 مهارات الاتصال, ARB 1001 المهارات اللغوية.
  mat: "MATH",
  qur: "قرا",
  com: "ذاع",
  arb: "نحو",
};

// Every non-CCIS subject the 1447 report prints, with the number of codes
// each was observed at across its 12 pages. These are the university
// requirements and, more to the point, the free electives: a CS student
// picks 3 of 13 out of مقررات حرة لكلية الحاسب, drawn from ترخ, جغر, جمع,
// خدم, صحف, علق and نفس. Without these, 173 of the 482 rows in that report
// resolve to no code at all, and the electives Nahj exists to advise on are
// among them.
//
// They map to themselves on purpose. No Latin rendering of any of them
// appears in any document we hold, unlike STA and PHY above where two
// documents agreed on the course numbers. Inventing HIST for ترخ or SOC for
// جمع would be the plausible-and-wrong failure described at the top of this
// file, and it would key a course on a string no other source will ever
// print. The Arabic prefix is what the plan says, so it is what we store.
//
// This is a list rather than a blanket fallback, which keeps PLAN 4.10
// option D intact: an Arabic prefix nobody has seen in a real plan is still
// rejected rather than guessed at.
const OBSERVED_SUBJECTS = [
  "ترخ", "خدم", "صحف", "علق", "نفس", "جغر", "قرا", "عقد", "جمع", "ثقف",
  "ادت", "رحب", "ادب", "نهج", "نحو", "اصل", "سنه", "فقه", "دار", "مال",
  "حيا", "ذاع", "اصت", "بلغ", "حسب",
];
for (const subject of OBSERVED_SUBJECTS) SUBJECT_ALIASES[subject] ??= subject;

const BANNER_CODES: ReadonlySet<string> = new Set(BANNER_SUBJECT_LIST.map((subject) => subject.code));

export function canonicalSubject(raw: string): string | null {
  const key = foldSourceText(raw).trim().toLowerCase();
  const alias = SUBJECT_ALIASES[key];
  if (alias) return alias;
  // Latin codes we have not seen before are still usable as-is.
  if (/^[a-z]{2,4}$/.test(key)) return key.toUpperCase();
  return null;
}

/**
 * The canonical subject for a code read from a structured Banner field: the
 * subject column of its course or section listing, or of its prerequisite
 * table. Khalid, 2026-10-12: Nahj covers every college, so every subject
 * Banner's own list prints is accepted there, mapping to itself for the same
 * reason the subjects above do, and keeping the mapping above where there is
 * one: عال is still CS.
 *
 * This is deliberately not `canonicalSubject`. In free text a token is only a
 * subject if a plan has used it as one, because some Banner subjects are also
 * words plan prose uses for something else: نظم is الأنظمة in Banner and
 * "نظم معلومات" in a CCIS plan note, and تقن is a computer diploma there and
 * the information-technology department here. "نظم 2210" in a prerequisite
 * cell must stay unparsed rather than become a law course, which is the
 * plausible-and-wrong failure this file exists to prevent. In a code column
 * there is no such ambiguity, so the full list is safe. The list is explicit:
 * a subject a later term adds is rejected, and named in the importers' reject
 * log, until it is added to banner-subjects.ts.
 */
export function bannerSubject(raw: string): string | null {
  const known = canonicalSubject(raw);
  if (known !== null) return known;
  const key = foldSourceText(raw).trim();
  return BANNER_CODES.has(key) ? key : null;
}

export function courseCode(subjectRaw: string, number: string): string | null {
  const subject = canonicalSubject(subjectRaw);
  if (!subject) return null;
  return `${subject}${number}`;
}
