/**
 * Prerequisite evaluation.
 *
 * Deliberately free of LLM calls. Whether a student may register for a
 * course is a factual question with a right answer, and a wrong answer here
 * sends someone to the registrar with a broken schedule. The model gets to
 * be creative about recommendations; it does not get to be creative about
 * eligibility.
 *
 * Rule semantics:
 *   - Groups are ANDed. Every group must be satisfied.
 *   - Within a group, satisfaction is ORed across: any listed course
 *     completed, or the credit threshold met, or the level threshold met.
 *     This mirrors how plan cells are written, where "90 hours" is its own
 *     clause rather than an extra condition on a course requirement.
 */

// Imam uses a 5.0 scale. Arabic letter grades appear on some transcripts.
const GRADE_POINTS: Record<string, number> = {
  "A+": 5.0, "A": 4.75, "B+": 4.5, "B": 4.0, "C+": 3.5,
  "C": 3.0, "D+": 2.5, "D": 2.0, "F": 1.0,
  "أ+": 5.0, "أ": 4.75, "ب+": 4.5, "ب": 4.0, "ج+": 3.5,
  "ج": 3.0, "د+": 2.5, "د": 2.0, "هـ": 1.0, "ه": 1.0,
  "ممتاز مرتفع": 5.0, "ممتاز": 4.75, "جيد جدا مرتفع": 4.5,
  "جيد جدا": 4.0, "جيد مرتفع": 3.5, "جيد": 3.0, "مقبول مرتفع": 2.5,
  "مقبول": 2.0, "راسب": 1.0,
  // A withdrawal, which students report as their outcome on unirate. Scored
  // at the floor rather than left unmapped so it aggregates as the worst
  // outcome instead of vanishing from the counts.
  //
  // 1.0 is the bottom of Imam's 5.0 scale, tied with F and راسب, and the
  // value matters less than the fact that it is below PASSING_THRESHOLD:
  // dropping a course must never satisfy a prerequisite.
  "حذفت المادة": 1.0,
};

const PASSING_THRESHOLD = 2.0;

export function gradePoints(grade: string | null | undefined): number | null {
  if (!grade) return null;
  const trimmed = grade.trim();
  return GRADE_POINTS[trimmed.toUpperCase()] ?? GRADE_POINTS[trimmed] ?? null;
}

export function isPassing(grade: string | null | undefined): boolean {
  const points = gradePoints(grade);
  return points !== null && points >= PASSING_THRESHOLD;
}

export interface CompletedCourse {
  code: string;
  grade?: string | null;
  credits?: number;
  inProgress?: boolean;
}

/**
 * One ANDed clause from the plan.
 *
 * Everything set on a group is ORed: any listed course, or the credit
 * threshold, or the level threshold. A group carrying both a course and a
 * threshold therefore means "either one", never "both". `parsePrerequisites`
 * only builds that shape from a cell with an explicit OR, and flags the
 * ambiguous cases for review instead. Anything else constructing a RuleGroup,
 * including a mapping from the LLM extraction schema, has to hold to the same
 * rule or it will overstate what a student is eligible for.
 */
export interface RuleGroup {
  options?: readonly string[];
  minGrades?: readonly (string | null)[];
  minCredits?: number | null;
  minLevel?: number | null;
  note?: string | null;
  needsReview?: boolean;
}

export interface EligibilityResult {
  eligible: boolean;
  satisfied: string[];
  missing: string[];
  /** Rules we could not evaluate. Surfaced to the student rather than silently treated as satisfied. */
  uncertain: string[];
}

export function isTrustworthy(result: EligibilityResult): boolean {
  return result.uncertain.length === 0;
}

/** The three states the UI renders. */
export type Verdict = "eligible" | "not_eligible" | "uncertain";

/**
 * Derived, not stored, so `eligible` and `uncertain[]` stay the one source of
 * truth. This exists because `if (result.eligible)` is the easy read and the
 * wrong one: it is true on a course whose rules we could not parse. Render
 * this instead.
 *
 * A rule we did read and found unmet outranks one we could not read. The
 * student cannot register either way, and naming the missing course is more
 * use than saying we are unsure.
 */
export function verdict(result: EligibilityResult): Verdict {
  if (!result.eligible) return "not_eligible";
  return result.uncertain.length > 0 ? "uncertain" : "eligible";
}

/**
 * Pure. No database, no network. The whole point of this module.
 *
 * `allowInProgress` answers "can I register for this next semester given
 * what I am taking now", which is the question students actually ask during
 * registration week.
 *
 * Pass `null` for `groups` when the prerequisites are unknown rather than
 * absent. It is a separate value rather than a flag because the type system
 * then forces the caller to have thought about which one they mean.
 */
export function evaluate(
  groups: readonly RuleGroup[] | null,
  completed: readonly CompletedCourse[],
  options: {
    completedCredits?: number;
    currentLevel?: number;
    allowInProgress?: boolean;
  } = {},
): EligibilityResult {
  const { completedCredits = 0, currentLevel = 0, allowInProgress = false } = options;

  const passed = new Map<string, CompletedCourse>();
  for (const course of completed) {
    if (course.inProgress && !allowInProgress) continue;
    if (!course.inProgress && !isPassing(course.grade)) continue;
    passed.set(course.code.toUpperCase(), course);
  }

  const result: EligibilityResult = { eligible: true, satisfied: [], missing: [], uncertain: [] };

  // An empty list and an absent one are different claims, and conflating
  // them is the P1 catastrophe in its purest form. [] means the source said
  // this course has no prerequisites, which is a fact and renders as a
  // confident 'eligible'. null means nobody has loaded prerequisites for
  // this catalog, which is not a fact about the course at all. The 1447 plan
  // carries no prerequisite column, so null is the live case rather than a
  // defensive flourish: without this, every course imported from it would
  // tell a student they are eligible, with nothing queued for review.
  if (groups === null) {
    result.uncertain.push("prerequisites for this catalog have not been loaded");
    return result;
  }

  for (const group of groups) {
    if (group.needsReview) {
      result.uncertain.push(group.note || "unparsed prerequisite rule");
      continue;
    }

    if (group.minCredits != null && completedCredits >= group.minCredits) {
      result.satisfied.push(`${group.minCredits} credit hours completed`);
      continue;
    }

    if (group.minLevel != null && currentLevel >= group.minLevel) {
      result.satisfied.push(`level ${group.minLevel} reached`);
      continue;
    }

    let matched = false;
    const options_ = group.options ?? [];
    for (let index = 0; index < options_.length; index++) {
      const code = options_[index]!;
      const course = passed.get(code.toUpperCase());
      if (!course) continue;

      const requiredGrade = group.minGrades?.[index];
      if (requiredGrade) {
        const have = gradePoints(course.grade);
        const need = gradePoints(requiredGrade);
        if (have === null || need === null || have < need) continue;
      }
      result.satisfied.push(code);
      matched = true;
      break;
    }

    if (matched) continue;

    result.eligible = false;
    // Every way the group could have been satisfied, not just the courses.
    // Telling a student "CS1110" when "or 90 credit hours" would also have
    // done sends them to plan around a requirement that was never theirs.
    const alternatives: string[] = [...(group.options ?? [])];
    if (group.minCredits != null) alternatives.push(`${group.minCredits} credit hours`);
    if (group.minLevel != null) alternatives.push(`level ${group.minLevel}`);

    if (alternatives.length > 0) {
      result.missing.push(alternatives.join(" or "));
    } else {
      result.uncertain.push(group.note || "empty prerequisite rule");
    }
  }

  return result;
}
