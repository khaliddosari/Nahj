/**
 * Course codes arrive in Arabic on some plan pages and Latin on others.
 * 'عال 1110' and 'CS 1110' are the same course, and if that mapping is
 * wrong the whole prerequisite graph is nonsense. This is the single place
 * it lives.
 */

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
};

export function canonicalSubject(raw: string): string | null {
  const key = foldSourceText(raw).trim().toLowerCase();
  const alias = SUBJECT_ALIASES[key];
  if (alias) return alias;
  // Latin codes we have not seen before are still usable as-is.
  if (/^[a-z]{2,4}$/.test(key)) return key.toUpperCase();
  return null;
}

export function courseCode(subjectRaw: string, number: string): string | null {
  const subject = canonicalSubject(subjectRaw);
  if (!subject) return null;
  return `${subject}${number}`;
}
