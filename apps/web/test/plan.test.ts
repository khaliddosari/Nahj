// The plan page decides nothing: every verdict on it is core's `verdict()` over
// `evaluate()`. What it owns is the mapping into them, which rule rows become
// which groups and what a tick claims about a course, and a slip there tells a
// student they may register for what registration will reject. P1.
import type { PrerequisiteGroupRow } from "@nahj/db";
import { describe, expect, it } from "vitest";

import {
  completedCourses,
  inputsFor,
  outlook,
  parseSaved,
  read,
  rulesFor,
  savedKey,
  serialiseSaved,
  type Tick,
  tickedHours,
  toRule,
} from "../src/lib/plan.js";

const row = (over: Partial<PrerequisiteGroupRow> = {}): PrerequisiteGroupRow => ({
  groupId: 1,
  kind: "prerequisite",
  minCompletedCredits: null,
  minLevel: null,
  noteAr: null,
  needsReview: false,
  derivedFrom: "banner_prerequisites",
  options: [{ code: "CS1111", titleAr: "برمجة 1", minGrade: "D" }],
  ...over,
});

// CS1474's rule in the 1447 CS plan, as the Banner import wrote it.
const OLD_NUMBER =
  "لا يحقق هذا الشرط كما كُتب أي مقرر في هذه الخطة، فبانر لا يذكر إلا CS1372";
const flagged = row({
  noteAr: OLD_NUMBER,
  needsReview: true,
  options: [{ code: "CS1372", titleAr: null, minGrade: "D" }],
});

const ticks = (entries: Record<string, Tick> = {}) => new Map(Object.entries(entries));
const credits = new Map<string, number | null>([
  ["CS1111", 3],
  ["MATH1112", 4],
  ["PHYS1103", 4],
  ["CS1372", 3],
  ["ENG1050", null],
]);

function verdictsOf(rows: PrerequisiteGroupRow[] | null, entries: Record<string, Tick> = {}, level: number | null = null) {
  return read(rulesFor(rows), inputsFor({ ticks: ticks(entries), level }, credits));
}

describe("toRule", () => {
  it("carries every option, its minimum grade, both thresholds, the note and the flag", () => {
    const rule = toRule(
      row({
        minCompletedCredits: 90,
        minLevel: 6,
        noteAr: "ملاحظة",
        needsReview: true,
        options: [
          { code: "CS1111", titleAr: null, minGrade: "D" },
          { code: "CS1112", titleAr: null, minGrade: null },
        ],
      }),
    );
    expect(rule).toEqual({
      options: ["CS1111", "CS1112"],
      minGrades: ["D", null],
      minCredits: 90,
      minLevel: 6,
      note: "ملاحظة",
      needsReview: true,
    });
  });

  // A threshold of 0 hours is met by everyone, so absent has to stay absent.
  it("keeps an absent credit threshold absent rather than zero", () => {
    expect(toRule(row()).minCredits).toBeNull();
  });
});

describe("rulesFor", () => {
  it("reads an absent rule set as unknown", () => {
    expect(rulesFor(undefined)).toBeNull();
    expect(rulesFor(null)).toBeNull();
  });

  // Only a course a source covered comes back from the database as an empty
  // list, so an empty list is that source saying "none".
  it("reads an empty rule set as no prerequisites", () => {
    expect(rulesFor([])).toEqual([]);
  });

  it("counts a corequisite with the rest, which can understate and never overstates", () => {
    const reading = verdictsOf([row({ kind: "corequisite" })]);
    expect(reading.next).toBe("not_eligible");
  });
});

describe("a course a source says has no prerequisites", () => {
  it("is open with nothing ticked, and has no rule lines to mark", () => {
    const reading = verdictsOf([]);
    expect(reading.now).toBe("eligible");
    expect(reading.next).toBe("eligible");
    expect(reading.lines).toEqual([]);
  });
});

describe("a course with no rules recorded", () => {
  it("reads uncertain however much is ticked", () => {
    const reading = verdictsOf(null, { CS1111: "passed", MATH1112: "passed", PHYS1103: "taking" });
    expect(reading.now).toBe("uncertain");
    expect(reading.next).toBe("uncertain");
    expect(reading.lines).toBeNull();
  });
});

describe("a rule flagged for review", () => {
  it("reads uncertain even with its course passed, and names the rule", () => {
    const reading = verdictsOf([flagged], { CS1372: "passed" });
    expect(reading.next).toBe("uncertain");
    expect(reading.result.uncertain).toEqual([OLD_NUMBER]);
    expect(reading.lines).toEqual([{ now: "uncertain", next: "uncertain" }]);
  });

  it("stays uncertain on its own line when another rule is unmet", () => {
    const reading = verdictsOf([row(), flagged]);
    expect(reading.next).toBe("not_eligible");
    expect(reading.lines).toEqual([
      { now: "not_eligible", next: "not_eligible" },
      { now: "uncertain", next: "uncertain" },
    ]);
  });
});

describe("a tick", () => {
  it("claims the weakest pass, which meets Banner's 60", () => {
    expect(completedCourses(ticks({ CS1111: "passed" }))).toEqual([
      { code: "CS1111", grade: "D", inProgress: false },
    ]);
    expect(verdictsOf([row()], { CS1111: "passed" }).now).toBe("eligible");
  });

  // No 1447 rule asks for more than a D. If one ever does, a tick must not
  // meet it, since the page has not asked for the grade.
  it("does not meet a minimum above a D", () => {
    const strict = row({ options: [{ code: "CS1111", titleAr: null, minGrade: "C" }] });
    expect(verdictsOf([strict], { CS1111: "passed" }).next).toBe("not_eligible");
  });

  it("is not a pass of any other course", () => {
    expect(verdictsOf([row()], { MATH1112: "passed" }).next).toBe("not_eligible");
  });
});

describe("a course being taken now", () => {
  it("counts for next term only, and against the minimum as a pass", () => {
    const reading = verdictsOf([row()], { CS1111: "taking" });
    expect(reading.now).toBe("not_eligible");
    expect(reading.next).toBe("eligible");
    expect(reading.lines).toEqual([{ now: "not_eligible", next: "eligible" }]);
  });

  it("is marked on the verdict that rests on it", () => {
    expect(outlook(verdictsOf([row()], { CS1111: "taking" }))).toEqual({
      verdict: "eligible",
      ifPassed: true,
    });
    expect(outlook(verdictsOf([row()], { CS1111: "passed" }))).toEqual({
      verdict: "eligible",
      ifPassed: false,
    });
  });
});

describe("hours", () => {
  const entries = ticks({ CS1111: "passed", MATH1112: "taking", ENG1050: "passed", CS9999: "passed" });

  it("sums the ticked courses' credits, a course being taken now for next term only", () => {
    expect(tickedHours(entries, credits, "now")).toBe(3);
    expect(tickedHours(entries, credits, "next")).toBe(7);
  });

  it("meets a credit threshold only on the hours the ticks add up to", () => {
    const threshold = row({ minCompletedCredits: 7, options: [] });
    const reading = verdictsOf([threshold], { CS1111: "passed", MATH1112: "taking" });
    expect(reading.now).toBe("not_eligible");
    expect(reading.next).toBe("eligible");
  });
});

describe("level", () => {
  const levelRule = row({ minLevel: 6, options: [] });

  it("is not reached when the student has not given one", () => {
    expect(verdictsOf([levelRule]).next).toBe("not_eligible");
  });

  it("is read as given", () => {
    expect(verdictsOf([levelRule], {}, 6).now).toBe("eligible");
    expect(verdictsOf([levelRule], {}, 5).now).toBe("not_eligible");
  });
});

describe("saved ticks", () => {
  const codes = new Set(["CS1111", "MATH1112"]);

  const empty = { ticks: new Map(), level: null, unlisted: new Map() };

  it("round-trips", () => {
    const saved = { ticks: ticks({ CS1111: "passed", MATH1112: "taking" }), level: 2, unlisted: ticks() };
    expect(parseSaved(serialiseSaved(saved), codes)).toEqual(saved);
  });

  it("starts empty from nothing or from what is not JSON", () => {
    expect(parseSaved(null, codes)).toEqual(empty);
    expect(parseSaved("{", codes)).toEqual(empty);
    expect(parseSaved("[]", codes)).toEqual(empty);
  });

  it("drops a state it does not know and a level that is no level, and sets aside a course the plan does not list", () => {
    const raw = JSON.stringify({
      ticks: { CS1111: "passed", MATH1112: "failed", CS1372: "passed" },
      level: 2.5,
    });
    expect(parseSaved(raw, codes)).toEqual({
      ticks: ticks({ CS1111: "passed" }),
      level: null,
      unlisted: ticks({ CS1372: "passed" }),
    });
  });
});

// Khalid, 2026-12-07: a student's ticks carry over when their department
// publishes a new plan.
describe("ticks and a new plan", () => {
  it("are filed under the department, not the plan", () => {
    expect(savedKey("CS")).toBe("nahj:ticks:CS");
    expect(savedKey("IS")).not.toBe(savedKey("CS"));
  });

  it("carry over for the courses the new plan lists, and are never counted for one it dropped", () => {
    const before = serialiseSaved({
      ticks: ticks({ CS1111: "passed", CS1372: "passed" }),
      level: null,
      unlisted: ticks(),
    });
    const after = parseSaved(before, new Set(["CS1111", "CS1472"]));
    expect(after.ticks).toEqual(ticks({ CS1111: "passed" }));
    expect(completedCourses(after.ticks).map((course) => course.code)).toEqual(["CS1111"]);
  });

  it("keeps a dropped course's tick for a later plan that lists it again", () => {
    const first = parseSaved(
      serialiseSaved({ ticks: ticks({ CS1372: "taking" }), level: null, unlisted: ticks() }),
      new Set(["CS1111"]),
    );
    const later = parseSaved(serialiseSaved(first), new Set(["CS1372"]));
    expect(later.ticks).toEqual(ticks({ CS1372: "taking" }));
  });
});
