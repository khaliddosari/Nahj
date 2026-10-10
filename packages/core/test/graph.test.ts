// The graph walk answers what a student asks before "am I eligible": what has
// to come first, and what is waiting on this. It never decides eligibility,
// so a mistake here misleads a plan rather than a registration, but the same
// rule holds as in evaluate(): a number we cannot stand behind is labelled,
// never presented as exact.
import { describe, expect, it } from "vitest";

import type { RuleGroup } from "../src/eligibility.js";
import { type GraphCourse, walkPrerequisites } from "../src/graph.js";

function course(code: string, groups: readonly RuleGroup[] | null): GraphCourse {
  return { code, groups };
}

function needs(...codes: string[]): RuleGroup[] {
  return codes.map((code) => ({ options: [code] }));
}

describe("the chain before a course", () => {
  it("is empty for a course the source says has no prerequisites", () => {
    const walk = walkPrerequisites([course("A", [])]);
    expect(walk.get("A")).toMatchObject({ chain: [], atLeast: false, unconfirmed: false });
  });

  // P1's absent-versus-empty rule, carried into the walk. Nobody has said
  // whether this course has prerequisites, so its chain is a floor.
  it("is a floor for a course nobody has recorded rules for", () => {
    const walk = walkPrerequisites([course("A", null)]);
    expect(walk.get("A")).toMatchObject({ chain: [], atLeast: true });
  });

  it("runs earliest first, ending with the course directly before", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("C", needs("B")),
    ]);
    expect(walk.get("C")!.chain).toEqual(["A", "B"]);
    expect(walk.get("C")!.atLeast).toBe(false);
  });

  // Groups are ANDed, so every one of them has to be passed and the longest
  // of them sets how long the student waits.
  it("follows the longest of several required groups", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("E", []),
      course("D", needs("E", "B")),
    ]);
    expect(walk.get("D")!.chain).toEqual(["A", "B"]);
  });

  // Options are ORed, so the student picks, and the quickest way through is
  // the one that bounds the wait.
  it("follows the shortest option inside a group", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("E", []),
      course("X", [{ options: ["B", "E"] }]),
    ]);
    expect(walk.get("X")!.chain).toEqual(["E"]);
  });

  it("prefers the option it can vouch for when two are equally short", () => {
    const walk = walkPrerequisites([
      course("P", null),
      course("Q", []),
      course("X", [{ options: ["P", "Q"] }]),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: ["Q"], atLeast: false });
  });

  // A threshold is ORed with the group's courses, so the group can be met
  // with no course at all.
  it("adds nothing for a group a credit or level threshold can satisfy", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("X", [{ options: ["B"], minCredits: 90 }]),
      course("Y", [{ minLevel: 7 }]),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: [], atLeast: false });
    expect(walk.get("Y")).toMatchObject({ chain: [], atLeast: false });
  });

  it("is a floor when a rule could not be read at all", () => {
    const walk = walkPrerequisites([
      course("X", [{ options: [], note: "موافقة القسم", needsReview: true }]),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: [], atLeast: true, unconfirmed: true });
  });

  // Every ANDed group must be passed, so an unknown one can turn out to be
  // the longest even though the recorded route runs elsewhere.
  it("is a floor when any required group is unknown, even off the longest route", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("U", null),
      course("X", needs("B", "U")),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: ["A", "B"], atLeast: true });
  });

  it("stays exact when the unknown option is one the student can route around", () => {
    const walk = walkPrerequisites([
      course("B", []),
      course("U", null),
      course("X", [{ options: ["B", "U"] }]),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: ["B"], atLeast: false });
  });

  it("is a floor when the shortest option is the unknown one", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("U", null),
      course("X", [{ options: ["B", "U"] }]),
    ]);
    expect(walk.get("X")).toMatchObject({ chain: ["U"], atLeast: true });
  });

  it("counts a course outside the graph, and cannot vouch for what precedes it", () => {
    const walk = walkPrerequisites([course("X", needs("ELSEWHERE"))]);
    expect(walk.get("X")).toMatchObject({ chain: ["ELSEWHERE"], atLeast: true });
  });

  it("is deterministic whatever order the courses arrive in", () => {
    const courses = [
      course("A", []),
      course("B", []),
      course("C", needs("A")),
      course("D", needs("B")),
      course("X", needs("C", "D")),
    ];
    const forward = walkPrerequisites(courses).get("X")!.chain;
    const backward = walkPrerequisites([...courses].reverse()).get("X")!.chain;
    expect(forward).toEqual(backward);
    expect(forward).toEqual(["A", "C"]);
  });

  // The shape of the real 1447 sheet: five single-course groups, ANDed.
  it("handles a course with several single-course groups", () => {
    const walk = walkPrerequisites([
      course("CS1111", []),
      course("CS1140", needs("CS1111")),
      course("CS1242", needs("CS1140")),
      course("CS1313", needs("CS1242")),
      course("CS1330", []),
      course("CS1351", []),
      course("CS1360", []),
      course("CS1381", []),
      course("CS1495", needs("CS1381", "CS1360", "CS1330", "CS1351", "CS1313")),
    ]);
    expect(walk.get("CS1495")!.chain).toEqual(["CS1111", "CS1140", "CS1242", "CS1313"]);
  });
});

describe("rules flagged for review", () => {
  it("marks every course behind a flagged rule, chosen route or not", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("F", [{ options: ["A"], needsReview: true }]),
      course("X", [{ options: ["B", "F"] }]),
      course("Y", needs("X")),
    ]);
    expect(walk.get("F")!.unconfirmed).toBe(true);
    expect(walk.get("X")!.unconfirmed).toBe(true);
    expect(walk.get("Y")!.unconfirmed).toBe(true);
    expect(walk.get("B")!.unconfirmed).toBe(false);
  });
});

describe("what a course is waited on by", () => {
  it("lists the courses that name it directly", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("C", needs("A")),
      course("B", [{ options: ["A", "Z"] }]),
    ]);
    expect(walk.get("A")!.requiredBy).toEqual(["B", "C"]);
  });

  // "Blocks" is the stronger claim: these cannot be taken without it. A
  // course that is one of two options blocks nothing on its own, and neither
  // does one a threshold can stand in for.
  it("blocks only what has no other way through", () => {
    const walk = walkPrerequisites([
      course("A", []),
      course("B", needs("A")),
      course("C", needs("B")),
      course("D", [{ options: ["A", "Z"] }]),
      course("E", [{ options: ["A"], minCredits: 90 }]),
    ]);
    expect(walk.get("A")!.blocks).toEqual(["B", "C"]);
    expect(walk.get("A")!.requiredBy).toEqual(["B", "D", "E"]);
  });
});

describe("rules that require each other", () => {
  // A cycle is a source error, and a serious one: nobody can ever take any
  // course on it. It is reported, never resolved by dropping an edge.
  it("marks every course on the cycle and gives none of them a chain", () => {
    const walk = walkPrerequisites([course("A", needs("B")), course("B", needs("A"))]);
    expect(walk.get("A")).toMatchObject({ cyclic: true, chain: null });
    expect(walk.get("B")).toMatchObject({ cyclic: true, chain: null });
  });

  it("marks a course that requires itself", () => {
    const walk = walkPrerequisites([course("A", needs("A"))]);
    expect(walk.get("A")).toMatchObject({ cyclic: true, chain: null });
  });

  it("does not spread the cycle to a course that merely depends on it", () => {
    const walk = walkPrerequisites([
      course("A", needs("B")),
      course("B", needs("A")),
      course("C", needs("A")),
    ]);
    expect(walk.get("C")).toMatchObject({ cyclic: false, chain: ["A"], atLeast: true });
  });
});
