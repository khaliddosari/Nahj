// Eligibility is the part that must never be wrong, so it gets the most tests.
import { describe, expect, it } from "vitest";
import {
  type CompletedCourse,
  evaluate,
  gradePoints,
  isPassing,
  isTrustworthy,
  type RuleGroup,
  verdict,
} from "../src/eligibility.js";

function done(code: string, grade = "B", credits = 3.0): CompletedCourse {
  return { code, grade, credits };
}

function taking(code: string): CompletedCourse {
  return { code, grade: null, credits: 3.0, inProgress: true };
}

describe("grades", () => {
  it("reads the Latin scale", () => {
    expect(gradePoints("A+")).toBe(5.0);
    expect(gradePoints("D")).toBe(2.0);
    expect(gradePoints("F")).toBe(1.0);
  });

  // Students report 'حذفت المادة' as their outcome on unirate, and it is
  // treated as the bottom of the scale rather than as missing data.
  //
  // The second assertion is the one that matters. A withdrawal must never
  // satisfy a prerequisite, so it has to sit below PASSING_THRESHOLD. Giving
  // it any value at or above 2.0 would tell a student who dropped a course
  // that they had completed it, which is P1.
  it("treats a withdrawal as the lowest grade, never as a pass", () => {
    expect(gradePoints("حذفت المادة")).toBe(1.0);
    expect(isPassing("حذفت المادة")).toBe(false);
  });

  it("does not let a withdrawal satisfy a prerequisite", () => {
    const result = evaluate([{ options: ["CS1110"] }], [{ code: "CS1110", grade: "حذفت المادة" }]);
    expect(result.eligible).toBe(false);
    expect(result.missing).toEqual(["CS1110"]);
  });

  it("reads Arabic letters", () => {
    expect(gradePoints("أ+")).toBe(5.0);
    expect(gradePoints("ج")).toBe(3.0);
  });

  it("reads Arabic words", () => {
    expect(gradePoints("ممتاز مرتفع")).toBe(5.0);
    expect(gradePoints("مقبول")).toBe(2.0);
  });

  it("treats an unknown grade as null", () => {
    expect(gradePoints("Z")).toBeNull();
    expect(gradePoints(null)).toBeNull();
  });

  it("draws the passing boundary at D", () => {
    expect(isPassing("D")).toBe(true);
    expect(isPassing("F")).toBe(false);
    // An unknown grade is not a pass. Failing closed matters here: a
    // student told they are eligible when they are not wastes a
    // registration slot.
    expect(isPassing("???")).toBe(false);
  });
});

describe("single requirement", () => {
  it("is satisfied when the course is completed", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }];
    const result = evaluate(rules, [done("CS140")]);
    expect(result.eligible).toBe(true);
    expect(result.satisfied).toEqual(["CS140"]);
  });

  it("reports what is missing", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }];
    const result = evaluate(rules, [done("CS104")]);
    expect(result.eligible).toBe(false);
    expect(result.missing).toEqual(["CS140"]);
  });

  it("does not count a failed prerequisite", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }];
    const result = evaluate(rules, [done("CS140", "F")]);
    expect(result.eligible).toBe(false);
  });

  it("matches course codes case-insensitively", () => {
    const rules: RuleGroup[] = [{ options: ["cs140"] }];
    expect(evaluate(rules, [done("CS140")]).eligible).toBe(true);
  });
});

describe("OR groups", () => {
  it("is satisfied by either option", () => {
    const rules: RuleGroup[] = [{ options: ["CS140", "CS141"] }];
    expect(evaluate(rules, [done("CS141")]).eligible).toBe(true);
    expect(evaluate(rules, [done("CS140")]).eligible).toBe(true);
  });

  it("fails with a readable message when neither option is met", () => {
    const rules: RuleGroup[] = [{ options: ["CS140", "CS141"] }];
    const result = evaluate(rules, [done("CS104")]);
    expect(result.eligible).toBe(false);
    expect(result.missing).toEqual(["CS140 or CS141"]);
  });
});

describe("AND groups", () => {
  it("requires every group", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }, { options: ["MATH201"] }];
    expect(evaluate(rules, [done("CS140")]).eligible).toBe(false);
    expect(evaluate(rules, [done("CS140"), done("MATH201")]).eligible).toBe(true);
  });

  it("mixes AND and OR", () => {
    // (CS140 or CS141) and MATH201
    const rules: RuleGroup[] = [{ options: ["CS140", "CS141"] }, { options: ["MATH201"] }];
    expect(evaluate(rules, [done("CS141"), done("MATH201")]).eligible).toBe(true);
    expect(evaluate(rules, [done("CS141")]).eligible).toBe(false);
  });
});

describe("thresholds", () => {
  it("evaluates a credit threshold", () => {
    const rules: RuleGroup[] = [{ minCredits: 90 }];
    expect(evaluate(rules, [], { completedCredits: 95 }).eligible).toBe(true);
    expect(evaluate(rules, [], { completedCredits: 80 }).eligible).toBe(false);
  });

  it("evaluates a level threshold", () => {
    const rules: RuleGroup[] = [{ minLevel: 6 }];
    expect(evaluate(rules, [], { currentLevel: 7 }).eligible).toBe(true);
    expect(evaluate(rules, [], { currentLevel: 5 }).eligible).toBe(false);
  });

  it("formats a credit threshold message", () => {
    const result = evaluate([{ minCredits: 90 }], [], { completedCredits: 10 });
    expect(result.missing).toEqual(["90 credit hours"]);
  });

  it.each([0, 89.5, 90, 200])("draws the credit boundary at 90 (%s)", (credits) => {
    const rules: RuleGroup[] = [{ minCredits: 90 }];
    expect(evaluate(rules, [], { completedCredits: credits }).eligible).toBe(credits >= 90);
  });
});

describe("minimum grade", () => {
  it("enforces the grade requirement", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"], minGrades: ["C"] }];
    expect(evaluate(rules, [done("CS140", "B")]).eligible).toBe(true);
    expect(evaluate(rules, [done("CS140", "D")]).eligible).toBe(false);
  });

  it("passes on the exact minimum grade", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"], minGrades: ["C"] }];
    expect(evaluate(rules, [done("CS140", "C")]).eligible).toBe(true);
  });
});

describe("in-progress courses", () => {
  it("is excluded by default", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }];
    expect(evaluate(rules, [taking("CS140")]).eligible).toBe(false);
  });

  it("is included when planning ahead", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }];
    expect(evaluate(rules, [taking("CS140")], { allowInProgress: true }).eligible).toBe(true);
  });
});

describe("uncertainty", () => {
  it("surfaces an unparsed rule rather than ignoring it", () => {
    const rules: RuleGroup[] = [{ needsReview: true, note: "اجتياز مقررات المستوى السادس" }];
    const result = evaluate(rules, []);
    expect(isTrustworthy(result)).toBe(false);
    expect(result.uncertain).toContain("اجتياز مقررات المستوى السادس");
  });

  it("does not block eligibility when other rules pass", () => {
    // The student is told "probably eligible, but check this rule", which
    // is more useful than a hard no.
    const rules: RuleGroup[] = [{ options: ["CS140"] }, { needsReview: true, note: "unclear" }];
    const result = evaluate(rules, [done("CS140")]);
    expect(result.eligible).toBe(true);
    expect(isTrustworthy(result)).toBe(false);
  });
});

describe("edge cases", () => {
  it("treats no rules as eligible", () => {
    const result = evaluate([], []);
    expect(result.eligible).toBe(true);
    expect(isTrustworthy(result)).toBe(true);
  });

  it("treats an empty group as uncertain, not satisfied", () => {
    const result = evaluate([{}], []);
    expect(result.uncertain.length).toBeGreaterThan(0);
  });
});

describe("verdict", () => {
  it("is eligible only when nothing is unread", () => {
    expect(verdict(evaluate([{ options: ["CS140"] }], [done("CS140")]))).toBe("eligible");
  });

  it("is not_eligible when a rule we read is unmet", () => {
    expect(verdict(evaluate([{ options: ["CS140"] }], []))).toBe("not_eligible");
  });

  it("is uncertain when a rule could not be read", () => {
    const rules: RuleGroup[] = [{ options: ["CS140"] }, { needsReview: true, note: "unclear" }];
    expect(verdict(evaluate(rules, [done("CS140")]))).toBe("uncertain");
  });

  it("prefers not_eligible over uncertain when both apply", () => {
    // The student cannot register either way, and naming the missing course
    // is more use than saying we are unsure.
    const rules: RuleGroup[] = [{ options: ["CS140"] }, { needsReview: true, note: "unclear" }];
    expect(verdict(evaluate(rules, []))).toBe("not_eligible");
  });
});

describe("missing message", () => {
  it("names every alternative, not just the courses", () => {
    const rules: RuleGroup[] = [{ options: ["CS1110"], minCredits: 90 }];
    const result = evaluate(rules, [], { completedCredits: 10 });
    expect(result.missing).toEqual(["CS1110 or 90 credit hours"]);
  });

  it("names a level alternative too", () => {
    const rules: RuleGroup[] = [{ options: ["CS1110"], minLevel: 6 }];
    const result = evaluate(rules, [], { currentLevel: 2 });
    expect(result.missing).toEqual(["CS1110 or level 6"]);
  });
});

// "No prerequisite rules" and "we never loaded the prerequisite rules" are
// the same empty array, and they must not be the same answer. The 1447 plan
// has no prerequisite column anywhere in it, so this is the live case, not a
// hypothetical: every course imported from it would otherwise read as
// eligible with nothing to review.
describe("prerequisites that were never loaded", () => {
  const completed = [done("CS1140"), done("CS1100")];

  it("a course with genuinely no prerequisites stays confidently eligible", () => {
    const result = evaluate([], completed);
    expect(verdict(result)).toBe("eligible");
    expect(isTrustworthy(result)).toBe(true);
  });

  it("a catalog whose prerequisites are unknown is never confidently eligible", () => {
    const result = evaluate(null, completed);
    expect(verdict(result)).toBe("uncertain");
    expect(isTrustworthy(result)).toBe(false);
  });

  it("says why, rather than leaving an empty reason on the page", () => {
    expect(evaluate(null, completed).uncertain).toHaveLength(1);
    expect(evaluate(null, completed).uncertain[0]).toMatch(/not been loaded/i);
  });

  it("claims nothing satisfied and nothing missing, because it knows neither", () => {
    const result = evaluate(null, completed);
    expect(result.satisfied).toEqual([]);
    expect(result.missing).toEqual([]);
  });

  it("does not become eligible just because the student has taken a lot", () => {
    const result = evaluate(null, completed, { completedCredits: 200, currentLevel: 8 });
    expect(verdict(result)).toBe("uncertain");
  });

  it("is still uncertain with no completed courses at all", () => {
    expect(verdict(evaluate(null, []))).toBe("uncertain");
  });
});
