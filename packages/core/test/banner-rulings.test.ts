// A rule that mixes و and أو without brackets means two different things
// depending on which binds first, and nothing on Banner's page says which
// Banner uses. The parser refuses it. A reading Khalid has given for one
// course is applied on top of that refusal and nowhere else: it is keyed on
// the course and on the rule exactly as the parser prints it, so a rule that
// Banner later changes falls back to being refused rather than being
// silently read the old way.
import { describe, expect, it } from "vitest";

import { type BannerRuleSet, parseBannerPrerequisites } from "../src/banner-prereq.js";
import { applyBannerRuling, BANNER_RULINGS, type BannerRuling } from "../src/banner-rulings.js";
import { CS1322, IS1497, IT1392 } from "./banner-fixtures.js";

const codes = (rules: BannerRuleSet) => rules.groups?.map((group) => group.options.map((option) => option.code));

describe("a rule with and and or mixed without brackets", () => {
  it("is refused when no ruling covers it", () => {
    for (const fixture of [IT1392, IS1497]) {
      const { catalog } = parseBannerPrerequisites(fixture);
      expect(catalog.state).toBe("unreadable");
      expect(catalog.groups).toBeNull();
      expect(catalog.ruling).toBeNull();
    }
  });

  it("is read as ruled for IT 1392: one course from each list", () => {
    const { catalog } = parseBannerPrerequisites(IT1392, "IT1392");
    expect(catalog.state).toBe("rules");
    expect(codes(catalog)).toEqual([
      ["IT1111", "IT281", "IT1211"],
      ["IT1220", "IT320"],
    ]);
    expect(catalog.ruling).toMatchObject({ by: "Khalid", on: "2026-10-12" });
    expect(catalog.warnings.join(" ")).toMatch(/ruling/);
  });

  it("is read as ruled for IS 1497: 1290 is needed by everyone, 401 can only replace 1390", () => {
    const { catalog } = parseBannerPrerequisites(IS1497, "IS1497");
    expect(catalog.state).toBe("rules");
    expect(codes(catalog)).toEqual([
      ["IS1235", "IS309", "IS335", "IS339"],
      ["IS1321", "IS1221", "IS321"],
      ["IS1330", "CS330"],
      ["IS1290"],
      ["IS1390", "IS401"],
    ]);
  });

  it("keeps the minimum grade of every row it reads by ruling", () => {
    const { catalog } = parseBannerPrerequisites(IT1392, "IT1392");
    for (const group of catalog.groups!) {
      for (const option of group.options) expect(option).toMatchObject({ minGrade: "60", minGradeLetter: "D" });
    }
  });

  it("is still refused for any other course", () => {
    expect(parseBannerPrerequisites(IT1392, "IT1393").catalog.state).toBe("unreadable");
    expect(parseBannerPrerequisites(IT1392, "IS1497").catalog.state).toBe("unreadable");
    expect(parseBannerPrerequisites(IT1392).catalog.state).toBe("unreadable");
  });

  it("is refused again once Banner changes the rule", () => {
    const changed = IT1392.replace("<td>1220</td>", "<td>1221</td>");
    expect(changed).not.toBe(IT1392);
    const { catalog } = parseBannerPrerequisites(changed, "IT1392");
    expect(catalog.state).toBe("unreadable");
    expect(catalog.ruling).toBeNull();
  });
});

describe("a ruling", () => {
  it("never touches a rule that reads on its own", () => {
    const { catalog } = parseBannerPrerequisites(CS1322, "IT1392");
    expect(catalog.state).toBe("rules");
    expect(catalog.ruling).toBeNull();
  });

  it("matches the rule it was made on, for every ruling there is", () => {
    const fixtures: Record<string, string> = { IT1392, IS1497 };
    expect(BANNER_RULINGS.map((ruling) => ruling.courseCode).sort()).toEqual(["IS1497", "IT1392"]);
    for (const ruling of BANNER_RULINGS) {
      const unruled = parseBannerPrerequisites(fixtures[ruling.courseCode]!).catalog;
      expect(unruled.expression).toBe(ruling.expression);
    }
  });

  // A ruling has to account for every row of the rule exactly once. One that
  // leaves a row out would tell a student a requirement does not exist.
  it("is not applied if it leaves a row out or names a course the rule does not hold", () => {
    const unruled = parseBannerPrerequisites(IT1392).catalog;
    const base = BANNER_RULINGS.find((ruling) => ruling.courseCode === "IT1392")!;
    const leavesOut: BannerRuling = { ...base, groups: [["IT1111", "IT281", "IT1211"], ["IT1220"]] };
    const invents: BannerRuling = { ...base, groups: [["IT1111", "IT281", "IT1211"], ["IT1220", "IT320", "IT999"]] };
    const repeats: BannerRuling = { ...base, groups: [["IT1111", "IT281", "IT1211"], ["IT1220", "IT320"], ["IT1111"]] };
    for (const ruling of [leavesOut, invents, repeats]) {
      expect(applyBannerRuling("IT1392", unruled, [ruling]).state).toBe("unreadable");
    }
  });
});
