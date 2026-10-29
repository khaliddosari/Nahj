// Arabic counted nouns change form at 3, at 11 and at 100, which no template
// string does on its own. "10 تقييماً" is wrong; "10 تقييمات" is right.
import { describe, expect, it } from "vitest";
import {
  COURSE,
  countedNoun,
  INSTRUCTOR,
  REVIEW,
  RULE,
  SECTION,
  showsNumeral,
} from "../src/lib/arabic-count.js";

describe("countedNoun", () => {
  const cases: [number, string][] = [
    [0, "تقييم"],
    [1, "تقييم"],
    [2, "تقييمان"],
    [3, "تقييمات"],
    [10, "تقييمات"],
    [11, "تقييماً"],
    [87, "تقييماً"],
    [99, "تقييماً"],
    [100, "تقييم"],
    [103, "تقييمات"],
    [111, "تقييماً"],
    [200, "تقييم"],
  ];
  for (const [count, expected] of cases) {
    it(`${count} takes ${expected}`, () => {
      expect(countedNoun(count, REVIEW)).toBe(expected);
    });
  }
});

describe("a feminine noun with a broken plural", () => {
  it("counts rules the way the explorer and the plan pages print them", () => {
    expect(countedNoun(2, RULE)).toBe("قاعدتان");
    expect(countedNoun(5, RULE)).toBe("قواعد");
    expect(countedNoun(69, RULE)).toBe("قاعدة");
    expect(RULE.one).toBe("قاعدة واحدة");
  });

  it("counts sections the way the course page prints them", () => {
    expect(countedNoun(2, SECTION)).toBe("شعبتان");
    expect(countedNoun(4, SECTION)).toBe("شعب");
    expect(countedNoun(12, SECTION)).toBe("شعبة");
    expect(SECTION.one).toBe("شعبة واحدة");
  });
});

describe("a masculine noun with a sound plural", () => {
  it("counts instructors the way the home page prints them", () => {
    expect(countedNoun(3, INSTRUCTOR)).toBe("مدرّسين");
    expect(countedNoun(3807, INSTRUCTOR)).toBe("مدرّسين");
    expect(countedNoun(3738, INSTRUCTOR)).toBe("مدرّساً");
    expect(countedNoun(2, INSTRUCTOR, "oblique")).toBe("مدرّسين");
    expect(INSTRUCTOR.one).toBe("مدرّس واحد");
  });
});

// The dual is the one form whose spelling changes with case, and these
// sentences use both: "قبله مقرران" is nominative, while "على تقييمين" and
// "من أصل مقررين" follow a preposition. "على تقييمان" shipped on a card with
// exactly two reviews before this existed.
describe("the dual after a preposition", () => {
  it("takes the oblique form when asked", () => {
    expect(countedNoun(2, REVIEW, "oblique")).toBe("تقييمين");
    expect(countedNoun(2, COURSE, "oblique")).toBe("مقررين");
    expect(countedNoun(2, RULE, "oblique")).toBe("قاعدتين");
  });

  it("keeps the nominative by default", () => {
    expect(countedNoun(2, REVIEW)).toBe("تقييمان");
  });

  it("changes nothing but the dual", () => {
    for (const n of [0, 1, 3, 10, 11, 99, 100]) {
      expect(countedNoun(n, REVIEW, "oblique")).toBe(countedNoun(n, REVIEW));
    }
  });
});

describe("showsNumeral", () => {
  it("hides the numeral where the noun form already carries it", () => {
    expect(showsNumeral(1)).toBe(false);
    expect(showsNumeral(2)).toBe(false);
  });

  it("shows it everywhere else", () => {
    for (const n of [0, 3, 10, 11, 87, 100]) expect(showsNumeral(n)).toBe(true);
  });
});
