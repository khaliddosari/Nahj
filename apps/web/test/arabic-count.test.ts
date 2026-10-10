// Arabic counted nouns change form at 3, at 11 and at 100, which no template
// string does on its own. "10 تقييماً" is wrong; "10 تقييمات" is right.
import { describe, expect, it } from "vitest";
import { countedNoun, REVIEW, RULE, showsNumeral } from "../src/lib/arabic-count.js";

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
