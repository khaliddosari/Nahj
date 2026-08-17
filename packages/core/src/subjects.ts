/**
 * Course codes arrive in Arabic on some plan pages and Latin on others.
 * 'عال 1110' and 'CS 1110' are the same course, and if that mapping is
 * wrong the whole prerequisite graph is nonsense. This is the single place
 * it lives.
 */

// Arabic subject prefixes to canonical Latin subject codes.
const SUBJECT_ALIASES: Record<string, string> = {
  عال: "CS",
  حال: "CS",
  حاسب: "CS",
  cs: "CS",
  csc: "CS",
  نظم: "IS",
  is: "IS",
  تقن: "IT",
  it: "IT",
  درم: "IST",
  معل: "IST",
  ist: "IST",
  ريض: "MATH",
  math: "MATH",
  حصء: "STAT",
  stat: "STAT",
  نجل: "ENG",
  eng: "ENG",
};

export function canonicalSubject(raw: string): string | null {
  const key = raw.trim().toLowerCase();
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
