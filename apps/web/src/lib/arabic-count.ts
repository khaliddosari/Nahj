/**
 * Counted nouns in Arabic, which do not work the way a template string
 * assumes.
 *
 * "10 تقييماً" is wrong and "10 تقييمات" is right, and the rule changes again
 * at 11 and at 100. Getting this wrong is the kind of thing that makes an
 * Arabic-first product read as translated, so it is a function rather than an
 * interpolation.
 *
 * The forms, by the last two digits of the number:
 *   1        singular, no numeral needed
 *   2        dual
 *   3 to 10  plural
 *   11 to 99 singular accusative (تمييز منصوب)
 *   0, 100+  singular genitive
 */
export interface CountedNoun {
  readonly singular: string;
  readonly dual: string;
  /** The dual after a preposition or as an object: "على تقييمين", never "على تقييمان". */
  readonly dualOblique: string;
  readonly plural: string;
  /** The accusative singular used after 11 to 99, if it differs. */
  readonly accusative?: string;
  /** Exactly one, said in words: "مقرر واحد" reads as Arabic, "1 مقرر" does not. */
  readonly one?: string;
}

export const REVIEW: CountedNoun = {
  singular: "تقييم",
  dual: "تقييمان",
  dualOblique: "تقييمين",
  plural: "تقييمات",
  accusative: "تقييماً",
};

export const COURSE: CountedNoun = {
  singular: "مقرر",
  dual: "مقرران",
  dualOblique: "مقررين",
  plural: "مقررات",
  accusative: "مقرراً",
  one: "مقرر واحد",
};

// Feminine, so its "one" agrees as واحدة, and its plural is broken rather
// than sound: "5 قواعد", never "5 قاعدات".
export const RULE: CountedNoun = {
  singular: "قاعدة",
  dual: "قاعدتان",
  dualOblique: "قاعدتين",
  plural: "قواعد",
  one: "قاعدة واحدة",
};

// Feminine with a broken plural, like RULE: "5 شعب", never "5 شعبات".
export const SECTION: CountedNoun = {
  singular: "شعبة",
  dual: "شعبتان",
  dualOblique: "شعبتين",
  plural: "شعب",
  one: "شعبة واحدة",
};

// A sound masculine plural, so after 3 to 10 it is genitive, "3 مدرّسين" and
// never "3 مدرّسون", which spells it the same as the oblique dual.
export const INSTRUCTOR: CountedNoun = {
  singular: "مدرّس",
  dual: "مدرّسان",
  dualOblique: "مدرّسين",
  plural: "مدرّسين",
  accusative: "مدرّساً",
  one: "مدرّس واحد",
};

/** Only the dual is spelled differently across the cases these sentences use. */
export type GrammaticalCase = "nominative" | "oblique";

/** The noun form for a count. The numeral is rendered separately, LTR. */
export function countedNoun(
  count: number,
  noun: CountedNoun,
  grammaticalCase: GrammaticalCase = "nominative",
): string {
  const n = Math.abs(Math.trunc(count));
  if (n === 1) return noun.singular;
  if (n === 2) return grammaticalCase === "oblique" ? noun.dualOblique : noun.dual;
  const lastTwo = n % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return noun.plural;
  if (lastTwo >= 11 && lastTwo <= 99) return noun.accusative ?? noun.singular;
  return noun.singular;
}

/**
 * Whether the numeral should be shown at all. "تقييم واحد" reads better than
 * "1 تقييم", and "تقييمان" already carries the two.
 */
export function showsNumeral(count: number): boolean {
  const n = Math.abs(Math.trunc(count));
  return n !== 1 && n !== 2;
}
