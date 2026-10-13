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
 * in miniature. Khalid has ruled that one name is one person, whatever
 * departments its pages state, so those merge. A page that states no
 * department says nothing about whose page it is, so it is queued for a
 * human with its rating deliberately left behind. A rating that might belong
 * to someone else is worse than no rating.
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
 * It is a rule rather than a judgement per row so the next capture does not
 * have to be read by eye again, and it is Khalid's: profiles with one folded
 * name that each state a department are one person, whether or not the
 * departments match (2026-10-13; before that only a matching department
 * merged, and he ruled every page that left one person). `merged` carries
 * each with its own rating, because that rating is that person's. A page
 * that states no department stays in `queued` with no rating at all, because
 * a score on the wrong professor's page is worse than a missing one.
 *
 * What the rule leaves, Khalid rules on, and a `SamePersonRuling` joins the
 * two profiles it names. Departments and rulings join profiles in any order
 * and transitively, so the outcome never depends on which profile the
 * capture happened to list first.
 */
export interface UnirateCollision {
  readonly normalizedKey: string;
  readonly keptExternalId: string;
  /** The same person, with the rating that profile published. */
  readonly merged: readonly UnirateInstructor[];
  /** Possibly a different person. Deliberately without a score. */
  readonly queued: readonly UnirateDuplicate[];
  /**
   * The department the person is filed under: whichever their kept and merged
   * pages hold the most reviews in, summed per department, with a tie staying
   * on the kept page's. Khalid's rule. Each page keeps stating its own. He
   * also named the department holding the latest reviews, which no capture
   * carries yet, so only the count decides.
   */
  readonly department: string | null;
}

/**
 * A human ruling that two profiles from one source are one person, where the
 * department rule could not say so. `name` is for whoever reads the list;
 * the keys are what is matched.
 */
export interface SamePersonRuling {
  readonly externalId: string;
  readonly sameAs: string;
  readonly name: string;
}

export interface UnusedRuling {
  readonly ruling: SamePersonRuling;
  readonly reason: string;
}

export interface UnirateCapture {
  readonly university: string;
  readonly scrapedAt: Date | null;
  readonly instructors: readonly UnirateInstructor[];
  readonly rejected: readonly UnirateRejection[];
  readonly collisions: readonly UnirateCollision[];
  /** Rulings this capture gave no way to apply. Reported, and never half-applied. */
  readonly unusedRulings: readonly UnusedRuling[];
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

/** Insertion order puts the kept page's department first, so a tie stays on it. */
function mostReviewedDepartment(pages: readonly UnirateInstructor[]): string | null {
  const reviews = new Map<string, number>();
  for (const page of pages) {
    if (page.department === null) continue;
    reviews.set(page.department, (reviews.get(page.department) ?? 0) + page.reviewCount);
  }
  let best: string | null = null;
  for (const [department, count] of reviews) {
    if (best === null || count > reviews.get(best)!) best = department;
  }
  return best;
}

interface RawDoctor {
  doctor_key?: unknown;
  name?: unknown;
  department?: unknown;
  overall_rating?: unknown;
  reviews_count?: unknown;
  profile_url?: unknown;
}

export function parseUnirateCapture(
  payload: unknown,
  rulings: readonly SamePersonRuling[] = [],
): UnirateCapture {
  const root = (payload ?? {}) as Record<string, unknown>;
  const doctors = root["doctors"];
  if (!Array.isArray(doctors)) {
    throw new Error("unirate capture has no doctors array");
  }

  const rejected: UnirateRejection[] = [];
  const byKey = new Map<string, UnirateInstructor[]>();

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
    byKey.set(normalizedKey, [...(byKey.get(normalizedKey) ?? []), instructor]);
  }

  const keyOf = new Map<string, string>();
  for (const [normalizedKey, profiles] of byKey) {
    for (const profile of profiles) keyOf.set(profile.externalId, normalizedKey);
  }
  const unusedRulings: UnusedRuling[] = [];
  const ruledJoins = new Map<string, [string, string][]>();
  for (const ruling of rulings) {
    const from = keyOf.get(ruling.externalId);
    const to = keyOf.get(ruling.sameAs);
    if (from === undefined || to === undefined) {
      const missing = from === undefined ? ruling.externalId : ruling.sameAs;
      unusedRulings.push({ ruling, reason: `${missing} is not in this capture` });
    } else if (from !== to) {
      unusedRulings.push({ ruling, reason: "the two names do not fold to one key" });
    } else {
      ruledJoins.set(from, [...(ruledJoins.get(from) ?? []), [ruling.externalId, ruling.sameAs]]);
    }
  }

  const instructors: UnirateInstructor[] = [];
  const collisions: UnirateCollision[] = [];
  for (const [normalizedKey, profiles] of byKey) {
    const kept = profiles[0]!;
    instructors.push(kept);
    if (profiles.length === 1) continue;

    const parent = new Map(profiles.map((profile) => [profile.externalId, profile.externalId]));
    const find = (id: string): string => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root)!;
      return root;
    };
    const join = (a: string, b: string) => parent.set(find(a), find(b));

    for (const [index, profile] of profiles.entries()) {
      for (const other of profiles.slice(index + 1)) {
        if (profile.department !== null && other.department !== null) {
          join(profile.externalId, other.externalId);
        }
      }
    }
    for (const [a, b] of ruledJoins.get(normalizedKey) ?? []) join(a, b);

    const keptPerson = find(kept.externalId);
    const rest = profiles.slice(1);
    const merged = rest.filter((profile) => find(profile.externalId) === keptPerson);
    collisions.push({
      normalizedKey,
      keptExternalId: kept.externalId,
      merged,
      queued: rest
        .filter((profile) => find(profile.externalId) !== keptPerson)
        .map(({ externalId, nameAr, department }) => ({ externalId, nameAr, department })),
      department: mostReviewedDepartment([kept, ...merged]),
    });
  }

  return {
    university: text(root["university"]),
    scrapedAt: text(root["scraped_at"])
      ? new Date(`${text(root["scraped_at"]).replace(" ", "T")}Z`)
      : null,
    instructors,
    rejected,
    collisions,
    unusedRulings,
  };
}
