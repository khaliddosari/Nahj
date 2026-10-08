// Turning parsed syllabus courses into prerequisite_group and
// prerequisite_option rows. The rule that matters is the one P1 turns on:
// absence of rows must never be how "we do not know" is stored, because an
// absent rule set reads as no prerequisites and a course with no
// prerequisites is one every student is eligible for.
import { describe, expect, it } from "vitest";
import { normaliseSchedule, normaliseSyllabus } from "../src/prerequisites.js";
import { type SyllabusCourse } from "../src/syllabus.js";
import { parsePrerequisites } from "../src/prereq.js";

function syllabusCourse(partial: Partial<SyllabusCourse> & { code: string }): SyllabusCourse {
  return {
    rawCode: partial.code,
    titleEn: "",
    credits: null,
    contactHours: null,
    levelText: "",
    instructor: "",
    prerequisitesRaw: "",
    prerequisites: null,
    corequisitesRaw: "",
    requirement: "unknown",
    danglingPrerequisites: [],
    warnings: [],
    ...partial,
  };
}

describe("normaliseSyllabus", () => {
  it("makes one group per ANDed clause, with its options inside", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({
        code: "CS1492",
        prerequisitesRaw: "CS 1481 + CS 1343 + CS 1323",
        prerequisites: parsePrerequisites("CS 1481 + CS 1343 + CS 1323"),
      }),
    ]);
    expect(draft.groups).toHaveLength(3);
    expect(draft.groups.map((g) => g.options.map((o) => o.requiresCourseCode))).toEqual([
      ["CS1481"],
      ["CS1343"],
      ["CS1323"],
    ]);
    expect(draft.groups.every((g) => g.courseCode === "CS1492")).toBe(true);
    expect(draft.groups.every((g) => g.kind === "prerequisite")).toBe(true);
  });

  it("puts ORed alternatives inside one group rather than across two", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({
        code: "CS1140",
        prerequisites: parsePrerequisites("عال 1110 أو عال 1130"),
      }),
    ]);
    expect(draft.groups).toHaveLength(1);
    expect(draft.groups[0]!.options.map((o) => o.requiresCourseCode)).toEqual(["CS1110", "CS1130"]);
  });

  it("emits nothing for a course the source says has no prerequisites", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({
        code: "CS1100",
        prerequisitesRaw: "No pre-requisites",
        prerequisites: parsePrerequisites("No pre-requisites"),
      }),
    ]);
    expect(draft.groups).toEqual([]);
  });

  it("emits a review group for a course whose prerequisites were never recorded", () => {
    // The P1 case. No rows at all would read as "no prerequisites", which is
    // a different and much more dangerous claim than "nobody told us".
    const draft = normaliseSyllabus([syllabusCourse({ code: "CS1110", prerequisites: null })]);
    expect(draft.groups).toHaveLength(1);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.options).toEqual([]);
    expect(draft.groups[0]!.noteAr).toMatch(/\S/);
  });

  it("never lets an unknown course look satisfiable", () => {
    const [group] = normaliseSyllabus([syllabusCourse({ code: "CS1110", prerequisites: null })])
      .groups;
    // No options, no credit threshold, no level threshold: nothing about it
    // can be met, and needsReview carries it to the queue.
    expect(group!.minCompletedCredits).toBe(null);
    expect(group!.minLevel).toBe(null);
  });

  it("keeps an unreadable cell as its own review group, with the original text", () => {
    const raw = "the design of hardware of computer architecture";
    const draft = normaliseSyllabus([
      syllabusCourse({ code: "CS1221", prerequisitesRaw: raw, prerequisites: parsePrerequisites(raw) }),
    ]);
    expect(draft.groups).toHaveLength(1);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toContain("hardware");
  });

  it("flags the group holding a prerequisite that resolves to nothing", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({
        code: "CS383",
        prerequisites: parsePrerequisites("CS 393"),
        danglingPrerequisites: ["CS393"],
      }),
    ]);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toMatch(/CS393/);
    // Still recorded as the requirement the document states, not corrected.
    expect(draft.groups[0]!.options.map((o) => o.requiresCourseCode)).toEqual(["CS393"]);
  });

  it("does not flag a group whose codes all resolve", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({ code: "CS1141", prerequisites: parsePrerequisites("CS 1140") }),
    ]);
    expect(draft.groups[0]!.needsReview).toBe(false);
    expect(draft.groups[0]!.noteAr).toBe(null);
  });

  it("carries a credit threshold onto the group rather than losing it", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({ code: "CS1494", prerequisites: parsePrerequisites("اجتياز 90 ساعة") }),
    ]);
    expect(draft.groups[0]!.minCompletedCredits).toBe(90);
    expect(draft.groups[0]!.options).toEqual([]);
  });

  it("records a corequisite as its own kind", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({ code: "CS1490", corequisitesRaw: "CS 1343" }),
    ]);
    const coreq = draft.groups.filter((g) => g.kind === "corequisite");
    expect(coreq).toHaveLength(1);
    expect(coreq[0]!.options.map((o) => o.requiresCourseCode)).toEqual(["CS1343"]);
  });

  it("emits nothing for the corequisite every real page carries", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({
        code: "CS1100",
        corequisitesRaw: "No co-requisites",
        prerequisites: parsePrerequisites("No pre-requisites"),
      }),
    ]);
    expect(draft.groups).toEqual([]);
  });

  it("skips a course with no resolvable code, and says so", () => {
    const draft = normaliseSyllabus([
      syllabusCourse({ code: null as unknown as string, rawCode: "CS 1 323" }),
    ]);
    expect(draft.groups).toEqual([]);
    expect(draft.warnings.join(" ")).toContain("CS 1 323");
  });

  it("tolerates an empty document", () => {
    expect(normaliseSyllabus([])).toEqual({ groups: [], warnings: [] });
  });
});

// The schedule sheet is the 1447 prerequisite source, and it reaches the
// database through the same groups-and-options shape the syllabi do. What it
// must not lose on the way is the distinction P1 turns on: a blank cell under
// a Prerequisites column is the source saying "none", and a course with no
// such column at all is "nobody told us".
describe("normaliseSchedule", () => {
  function scheduleCourse(code: string, prereq: string | null) {
    return {
      section: "Semester One",
      rawCode: code,
      code,
      titleEn: "",
      titleAr: "",
      credits: 3,
      prerequisites: prereq === null ? null : parsePrerequisites(prereq),
    };
  }

  it("makes one group per ANDed requirement", () => {
    const draft = normaliseSchedule([scheduleCourse("CS1360", "CS 1312, STA 1011, MAT 1227")]);
    expect(draft.groups.map((g) => g.options.map((o) => o.requiresCourseCode))).toEqual([
      ["CS1312"],
      ["STAT1011"],
      ["MATH1227"],
    ]);
    expect(draft.groups.every((g) => g.courseCode === "CS1360")).toBe(true);
  });

  it("writes nothing for a course the sheet says has no prerequisites", () => {
    expect(normaliseSchedule([scheduleCourse("CS1111", "")]).groups).toEqual([]);
  });

  it("writes an unsatisfiable review group when the column was absent", () => {
    const [group] = normaliseSchedule([scheduleCourse("CS1111", null)]).groups;
    expect(group!.needsReview).toBe(true);
    expect(group!.options).toEqual([]);
    expect(group!.minCompletedCredits).toBe(null);
  });

  it("flags a group whose requirement names a course the sheet never listed", () => {
    const draft = normaliseSchedule([scheduleCourse("CS1140", "CS 1110")], ["CS1110"]);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toMatch(/CS1110/);
    // Recorded as stated, never corrected to the course it probably meant.
    expect(draft.groups[0]!.options.map((o) => o.requiresCourseCode)).toEqual(["CS1110"]);
  });

  it("does not flag a group whose requirements all resolve", () => {
    const draft = normaliseSchedule([scheduleCourse("CS1140", "CS 1111")], []);
    expect(draft.groups[0]!.needsReview).toBe(false);
  });

  it("skips a course with no resolvable code and says so", () => {
    const draft = normaliseSchedule([
      { ...scheduleCourse("x", ""), code: null, rawCode: "CS 14xx" },
    ]);
    expect(draft.groups).toEqual([]);
    expect(draft.warnings.join(" ")).toContain("CS 14xx");
  });
});
