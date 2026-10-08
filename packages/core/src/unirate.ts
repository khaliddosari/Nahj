/**
 * Reading a hand-run unirate capture.
 *
 * unirate publishes a percentage, and this module keeps it a percentage:
 * `scorePercent` beside the `rawScore` string the site actually showed, so
 * the published figure stays recoverable and nothing is merged with any
 * other source. P3.
 *
 * Three things in the real file need deciding, and each one is a way of not
 * inventing something:
 *
 * **A 0% beside 0 reviews is not a score.** 133 of the 732 profiles look
 * like that, and writing 0 would put a confident wrong number on a
 * professor's page. It becomes a null score with a review count of 0, which
 * says "unirate has this person and nobody has rated them". A 0% beside real
 * reviews is a real zero and is kept.
 *
 * **Nine entries are courses, not people.** They are excluded by rules that
 * cannot misfire on a personal name rather than by a list of strings, so the
 * next capture's junk is caught too: a name containing a digit, a name whose
 * every word also appears in its own department name, and a name beginning
 * with قسم. Over the 732 records those match 7, 1 and 1, and nothing else.
 *
 * **Eight names fold to a key another profile already has.** That is §4.11
 * in miniature, and merging two professors is the failure it warns about, so
 * a collision is queued for a human with its rating deliberately left
 * behind. A rating that might belong to someone else is worse than no
 * rating.
 *
 * The capture carries no college, only a department, so nothing here
 * produces a college. Migration 012 removed the CCIS default from
 * `instructor.college_code` for exactly this import.
 */

import { normalizeName } from "./arabic.js";

export interface UnirateInstructor {
  readonly externalId: string;
  readonly nameAr: string;
  readonly normalizedKey: string;
  readonly department: string | null;
  readonly profileUrl: string | null;
  /** Null when nobody has rated them. Not the same as a score of zero. */
  readonly scorePercent: number | null;
  /** Exactly what the site showed, kept so the reading stays auditable. */
  readonly rawScore: string;
  readonly reviewCount: number;
}

export interface UnirateRejection {
  readonly name: string;
  readonly externalId: string;
  readonly reason: string;
}

export interface UnirateDuplicate {
  readonly externalId: string;
  readonly nameAr: string;
  readonly department: string | null;
}

/**
 * Profiles whose folded name another profile already holds, split by whether
 * they are the same person.
 *
 * The rule is the department, and it is a rule rather than a judgement per
 * row so the next capture does not have to be read by eye again. Two
 * profiles with one folded name in the same stated department are one person
 * the site holds twice, and `merged` carries each with its own rating,
 * because that rating is that person's. Everything else stays in `queued`
 * with no rating at all: two people who share a name is the failure PLAN 4.11
 * is about, and a score on the wrong professor's page is worse than a missing
 * one. A department neither profile states is not evidence and does not
 * merge.
 */
export interface UnirateCollision {
  readonly normalizedKey: string;
  readonly keptExternalId: string;
  /** The same person, with the rating that profile published. */
  readonly merged: readonly UnirateInstructor[];
  /** Possibly a different person. Deliberately without a score. */
  readonly queued: readonly UnirateDuplicate[];
}

export interface UnirateCapture {
  readonly university: string;
  readonly scrapedAt: Date | null;
  readonly instructors: readonly UnirateInstructor[];
  readonly rejected: readonly UnirateRejection[];
  readonly collisions: readonly UnirateCollision[];
}

const DIGIT_RE = /[0-9٠-٩]/;
const DEPARTMENT_PREFIX_RE = /^\s*قسم/;
const PERCENT_RE = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function count(value: unknown): number {
  const parsed = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function percent(raw: string): number | null {
  const match = PERCENT_RE.exec(raw);
  if (!match) return null;
  const value = parseFloat(match[1]!);
  return value >= 0 && value <= 100 ? value : null;
}

/**
 * Why this record is not a person. Null means it is one.
 *
 * Each rule is chosen so it cannot fire on a name somebody actually has. No
 * Arabic personal name contains a digit; none is spelled entirely out of the
 * words of its own department; none begins with "department".
 */
function nonPersonReason(name: string, department: string): string | null {
  if (DIGIT_RE.test(name)) return "name contains a digit, so it is a course code";
  if (DEPARTMENT_PREFIX_RE.test(name)) return "name begins with قسم, so it is a department";

  const nameTokens = normalizeName(name).split(/\s+/).filter(Boolean);
  const departmentTokens = new Set(normalizeName(department).split(/\s+/).filter(Boolean));
  if (nameTokens.length > 0 && nameTokens.every((token) => departmentTokens.has(token))) {
    return "name is made only of words from its own department";
  }
  return null;
}

interface RawDoctor {
  doctor_key?: unknown;
  name?: unknown;
  department?: unknown;
  overall_rating?: unknown;
  reviews_count?: unknown;
  profile_url?: unknown;
}

export function parseUnirateCapture(payload: unknown): UnirateCapture {
  const root = (payload ?? {}) as Record<string, unknown>;
  const doctors = root["doctors"];
  if (!Array.isArray(doctors)) {
    throw new Error("unirate capture has no doctors array");
  }

  const instructors: UnirateInstructor[] = [];
  const rejected: UnirateRejection[] = [];
  const byKey = new Map<string, UnirateInstructor>();
  const merged = new Map<string, UnirateInstructor[]>();
  const queued = new Map<string, UnirateDuplicate[]>();

  for (const entry of doctors as RawDoctor[]) {
    const externalId = text(entry.doctor_key);
    const name = text(entry.name);
    const department = text(entry.department);

    if (!externalId || !name) {
      rejected.push({ name, externalId, reason: "record has no key or no name" });
      continue;
    }

    const reason = nonPersonReason(name, department);
    if (reason) {
      rejected.push({ name, externalId, reason });
      continue;
    }

    const normalizedKey = normalizeName(name);
    if (!normalizedKey) {
      rejected.push({ name, externalId, reason: "name folds to nothing" });
      continue;
    }

    const rawScore = text(entry.overall_rating);
    const reviewCount = count(entry.reviews_count);
    const instructor: UnirateInstructor = {
      externalId,
      nameAr: name,
      normalizedKey,
      department: department || null,
      profileUrl: text(entry.profile_url) || null,
      // No reviews means no score, whatever the page printed in the box.
      scorePercent: reviewCount === 0 ? null : percent(rawScore),
      rawScore,
      reviewCount,
    };
    const existing = byKey.get(normalizedKey);
    if (existing) {
      const sameDepartment =
        existing.department !== null && existing.department === instructor.department;
      if (sameDepartment) {
        merged.set(normalizedKey, [...(merged.get(normalizedKey) ?? []), instructor]);
      } else {
        queued.set(normalizedKey, [
          ...(queued.get(normalizedKey) ?? []),
          { externalId, nameAr: name, department: department || null },
        ]);
      }
      continue;
    }

    instructors.push(instructor);
    byKey.set(normalizedKey, instructor);
  }

  return {
    university: text(root["university"]),
    scrapedAt: text(root["scraped_at"])
      ? new Date(`${text(root["scraped_at"]).replace(" ", "T")}Z`)
      : null,
    instructors,
    rejected,
    collisions: [...new Set([...merged.keys(), ...queued.keys()])].map((normalizedKey) => ({
      normalizedKey,
      keptExternalId: byKey.get(normalizedKey)!.externalId,
      merged: merged.get(normalizedKey) ?? [],
      queued: queued.get(normalizedKey) ?? [],
    })),
  };
}
