/**
 * Readings of Banner rules the parser refuses, given by the person whose call
 * it is.
 *
 * A rule that mixes و and أو without brackets means two different things
 * depending on which binds first, and nothing on the page says which Banner
 * uses, so `parseBannerPrerequisites` refuses it and no precedence is ever
 * chosen for it. A reading Khalid has given for one course is applied here, on
 * top of that refusal and nowhere else.
 *
 * A ruling is keyed on the course AND on the rule exactly as the parser prints
 * it. Banner changing the rule therefore stops the ruling applying, and the
 * rule goes back to being refused instead of being read the old way without
 * anyone noticing. A ruling never touches a rule the parser read on its own,
 * and it must account for every row of the rule exactly once.
 */
import type { BannerCondition, BannerRuleSet } from "./banner-prereq.js";

export interface BannerRuling {
  /** Canonical code of the course the rule belongs to. */
  readonly courseCode: string;
  /** The rule as `parseBannerPrerequisites` prints it, which is what makes this ruling apply to it and to nothing else. */
  readonly expression: string;
  /** Canonical codes. Each inner list is one requirement of ORed options, and every row appears in exactly one. */
  readonly groups: readonly (readonly string[])[];
  readonly by: string;
  readonly on: string;
  readonly reading: string;
}

// Both were given by Khalid on 2026-10-12. Where a reading is not the one the
// printed order suggests, the reasoning is his, not Banner's: a run of أو is one
// requirement and each و starts the next.
export const BANNER_RULINGS: readonly BannerRuling[] = [
  {
    courseCode: "IT1392",
    expression: "IT1111 (60) أو IT281 (60) أو IT1211 (60) و (IT1220 (60) أو IT320 (60))",
    groups: [
      ["IT1111", "IT281", "IT1211"],
      ["IT1220", "IT320"],
    ],
    by: "Khalid",
    on: "2026-10-12",
    reading: "one of IT1111, IT281, IT1211 and one of IT1220, IT320",
  },
  {
    courseCode: "IS1497",
    expression:
      "(IS1235 (60) أو IS309 (60) أو IS335 (60) أو IS339 (60)) و (IS1321 (60) أو IS1221 (60) أو IS321 (60)) و (IS1330 (60) أو CS330 (60)) و (IS1290 (60) و IS1390 (60) أو IS401 (60))",
    groups: [
      ["IS1235", "IS309", "IS335", "IS339"],
      ["IS1321", "IS1221", "IS321"],
      ["IS1330", "CS330"],
      ["IS1290"],
      ["IS1390", "IS401"],
    ],
    by: "Khalid",
    on: "2026-10-12",
    reading: "IS1290 is always required, and IS401 can only replace IS1390",
  },
];

export function applyBannerRuling(
  courseCode: string,
  rules: BannerRuleSet,
  rulings: readonly BannerRuling[] = BANNER_RULINGS,
): BannerRuleSet {
  if (rules.state !== "unreadable") return rules;
  const ruling = rulings.find(
    (candidate) => candidate.courseCode === courseCode && candidate.expression === rules.expression,
  );
  if (!ruling) return rules;

  const used = new Set<BannerCondition>();
  const groups: { readonly options: readonly BannerCondition[] }[] = [];
  for (const codes of ruling.groups) {
    const options: BannerCondition[] = [];
    for (const code of codes) {
      const matches = rules.conditions.filter((condition) => condition.code === code);
      if (matches.length !== 1 || used.has(matches[0]!)) return rules;
      used.add(matches[0]!);
      options.push(matches[0]!);
    }
    groups.push({ options });
  }
  if (used.size !== rules.conditions.length) return rules;

  return {
    state: "rules",
    groups,
    expression: rules.expression,
    warnings: [`read by a ruling of ${ruling.by} on ${ruling.on}: ${ruling.reading}`, ...rules.warnings],
    conditions: rules.conditions,
    ruling: { by: ruling.by, on: ruling.on, reading: ruling.reading },
  };
}
