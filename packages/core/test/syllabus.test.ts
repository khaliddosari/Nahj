// The ABET course syllabi are the prerequisite source for the 1445 and
// transit plans, and nothing else describes those, so the thing that matters
// here is that a requirement can never go missing quietly. Two ways it nearly
// did:
//
//   - A prerequisite is a vertical list. CS 1492 requires CS 1481, CS 1343
//     and CS 1323 on three separate lines. Reading only the first line drops
//     two of three and tells a student to register for a graduation project
//     they cannot take.
//   - pdftotext merges the second line into the row beneath it, which is
//     where a phantom "Co-requisites CS 1343" came from. Reading the form by
//     geometry instead is what fixes it, so these tests are written against
//     coordinates.
import { describe, expect, it } from "vitest";
import { type PositionedText } from "../src/geometry.js";
import { assembleSyllabus, type FormRow, readFormRows } from "../src/syllabus.js";

// Captured from ABET_Course_Syllabi_New_Plan.pdf page 1, y 660..715.
const CS1100_HEADER: PositionedText[] = [
  { text: "1.", x: 54.1, y: 710.4, width: 8.3 },
  { text: "Course Number", x: 67.6, y: 710.4, width: 75.6 },
  { text: "CS 1100", x: 162.8, y: 710.4, width: 38.3 },
  { text: "Course Name", x: 261, y: 710.4, width: 63.9 },
  { text: "Discrete Structures 1", x: 369.7, y: 710.4, width: 92.4 },
  { text: "2.", x: 54.1, y: 695.4, width: 8.3 },
  { text: "Credit hours", x: 67.6, y: 695.4, width: 60.3 },
  { text: "3", x: 162.8, y: 695.4, width: 5.5 },
  { text: "Contact hours", x: 261, y: 695.4, width: 67.1 },
  { text: "45", x: 369.7, y: 695.4, width: 11 },
  { text: "Level / Year", x: 67.6, y: 680.3, width: 57.6 },
  { text: "Level 2 / First Year", x: 162.8, y: 680.3, width: 86.2 },
  { text: "3.", x: 54.1, y: 665.3, width: 8.3 },
  { text: "Course", x: 67.6, y: 665.3, width: 33.7 },
  { text: "Dr. Yassin Mohamed Taher Daada", x: 162.8, y: 665.3, width: 153.7 },
];

describe("readFormRows", () => {
  const rows = readFormRows(CS1100_HEADER);

  it("splits each line into its label and its value", () => {
    expect(rows[0]).toEqual({ label: "1. Course Number", value: "CS 1100 Course Name Discrete Structures 1" });
  });

  it("keeps a row whose label column is empty, because it continues the row above", () => {
    const continued = readFormRows([
      { text: "b. Prerequisites", x: 67.6, y: 474, width: 80 },
      { text: "CS 1481", x: 163, y: 474, width: 38 },
      { text: "CS 1343", x: 163, y: 461, width: 38 },
    ]);
    expect(continued).toEqual([
      { label: "b. Prerequisites", value: "CS 1481" },
      { label: "", value: "CS 1343" },
    ]);
  });

  it("orders rows down the page", () => {
    expect(rows.map((r) => r.label)).toEqual([
      "1. Course Number",
      "2. Credit hours",
      "Level / Year",
      "3. Course",
    ]);
  });
});

function row(label: string, value: string): FormRow {
  return { label, value };
}

describe("assembleSyllabus", () => {
  const courses = assembleSyllabus([
    row("1. Course Number", "CS 1100 Course Name Discrete Structures 1"),
    row("2. Credit hours", "3 Contact hours 45"),
    row("b. Prerequisites", "No pre-requisites"),
    row("Co-requisites", "No co-requisites"),
    row("c. Required,", "Required"),
    row("1. Course Number", "CS 1492 Course Name Graduation Project 1"),
    row("2. Credit hours", "4 Contact hours 60"),
    row("b. Prerequisites", "CS 1481"),
    row("", "CS 1343"),
    row("", "CS 1323"),
    row("Co-requisites", "No co-requisites"),
    row("c. Required,", "Required"),
  ]);

  it("finds one course per Course Number row", () => {
    expect(courses.map((c) => c.code)).toEqual(["CS1100", "CS1492"]);
  });

  it("splits the code from the title", () => {
    expect(courses[0]!.rawCode).toBe("CS 1100");
    expect(courses[0]!.titleEn).toBe("Discrete Structures 1");
  });

  it("splits credit hours from contact hours", () => {
    expect(courses[0]!.credits).toBe(3);
    expect(courses[0]!.contactHours).toBe(45);
    expect(courses[1]!.credits).toBe(4);
  });

  it("reads the required or elective flag", () => {
    expect(courses[0]!.requirement).toBe("required");
  });

  it("treats a declared absence of prerequisites as an empty rule set", () => {
    expect(courses[0]!.prerequisites).toEqual({ groups: [], unparsed: null });
    expect(courses[0]!.prerequisitesRaw).toBe("No pre-requisites");
  });

  it("collects every line of a multi-line prerequisite", () => {
    const parsed = courses[1]!.prerequisites!;
    expect(parsed.unparsed).toBe(null);
    expect(parsed.groups.map((g) => g.options)).toEqual([["CS1481"], ["CS1343"], ["CS1323"]]);
  });

  it("never loses a line off a multi-line prerequisite", () => {
    expect(courses[1]!.prerequisitesRaw).toContain("CS 1343");
    expect(courses[1]!.prerequisitesRaw).toContain("CS 1323");
  });
});

describe("assembleSyllabus refuses to guess", () => {
  it("reports a prerequisite it cannot read rather than dropping it", () => {
    const [course] = assembleSyllabus([
      row("1. Course Number", "CS 1221 Course Name Computer Architecture"),
      row("b. Prerequisites", "the design of hardware of computer architecture and its"),
      row("c. Required,", "Required"),
    ]);
    expect(course!.prerequisites!.groups).toEqual([]);
    expect(course!.prerequisites!.unparsed).not.toBe(null);
  });

  it("gives a course with no prerequisite row a null rule set, not an empty one", () => {
    // null is "nobody told us", which evaluate() renders as uncertain. [] is
    // "the source said none", which renders as a confident eligible. A
    // syllabus page that never mentions prerequisites must not claim the
    // second.
    const [course] = assembleSyllabus([
      row("1. Course Number", "CS 1110 Course Name Introduction to Computer Science"),
      row("2. Credit hours", "3 Contact hours 45"),
    ]);
    expect(course!.prerequisites).toBe(null);
    expect(course!.warnings.join(" ")).toMatch(/prerequisite/i);
  });

  it("keeps a code whose subject is not in the alias map, unresolved", () => {
    const [course] = assembleSyllabus([
      row("1. Course Number", "CS 1221 Course Name Computer Architecture"),
      row("b. Prerequisites", "CS 1242"),
      row("", "PHY 1104"),
      row("c. Required,", "Required"),
    ]);
    // PHY now resolves to PHYS, because the 1447 plan lists فيز١١٠٤ for the
    // same course number. Khalid confirmed it. The course itself is still
    // not described by this document, but it is another subject, so it is a
    // service course rather than a dangling reference.
    expect(course!.prerequisites!.groups.map((g) => g.options)).toEqual([["CS1242"], ["PHYS1104"]]);
    // PHYS1104 is another subject, so it is a service course and not flagged.
    // CS1242 is the same subject and this one-course fixture does not
    // describe it, so it is flagged, which is the rule working.
    expect(course!.danglingPrerequisites).toEqual(["CS1242"]);
  });

  it("ignores rows before the first course", () => {
    expect(assembleSyllabus([row("COURSE DESCRIPTION", ""), row("", "Third Semester")])).toEqual([]);
  });

  it("tolerates an empty document", () => {
    expect(assembleSyllabus([])).toEqual([]);
  });
});

// CS 1323 is the course this nearly lost. Its number is two text runs,
// "CS 1" and "323", butted together with a 0.00pt gap. Joining them on a
// space produces "CS 1 323", which resolves to no course, while three other
// courses list CS 1323 as a prerequisite. A dangling edge in the graph.
describe("a course number the PDF split mid-token", () => {
  const CS1323: PositionedText[] = [
    { text: "1.", x: 54.8, y: 710.4, width: 8.3 },
    { text: "Course Number", x: 72.8, y: 710.4, width: 75.6 },
    { text: "CS 1", x: 162.8, y: 710.4, width: 21.8 },
    { text: "323", x: 184.6, y: 710.4, width: 16.5 },
    { text: "Course Name", x: 261, y: 710.4, width: 63.9 },
    { text: "Distributed Systems", x: 369.7, y: 710.4, width: 88.9 },
    { text: "Level / Year", x: 67.6, y: 680.3, width: 57.6 },
    { text: "Level", x: 162.8, y: 680.3, width: 25.1 },
    { text: "9", x: 190.7, y: 680.3, width: 5.5 },
    { text: "/ Third Year", x: 199, y: 680.3, width: 54.3 },
  ];

  it("rejoins the number without inventing a space", () => {
    const [course] = assembleSyllabus(readFormRows(CS1323));
    expect(course!.rawCode).toBe("CS 1323");
    expect(course!.code).toBe("CS1323");
    expect(course!.titleEn).toBe("Distributed Systems");
  });

  it("still puts a space where the page has one", () => {
    expect(readFormRows(CS1323)[1]!.value).toBe("Level 9 / Third Year");
  });
});

// The transit plan contradicts itself: CS 242, CS 364 and CS 393 are named
// as prerequisites and described nowhere in it, and CS 364 is named by five
// courses. The nearest real courses are CS 252, CS 361 and CS 392, one digit
// away each, which is exactly why the parser must not "correct" them. A
// guessed prerequisite is the P1 catastrophe with extra steps.
//
// A reference to another subject is different: a CS syllabus naming MATH1227
// is a service course, not a typo, and must not be flagged.
describe("prerequisites naming a course the document never describes", () => {
  const rows: FormRow[] = [
    row("1. Course Number", "CS 383 Course Name Professional Development Seminar"),
    row("b. Prerequisites", "CS 393"),
    row("c. Required,", "Required"),
    row("1. Course Number", "CS 392 Course Name Software Engineering 2"),
    row("b. Prerequisites", "CS 290"),
    row("c. Required,", "Required"),
    row("1. Course Number", "CS 290 Course Name Software Engineering 1"),
    row("b. Prerequisites", "MATH 227"),
    row("c. Required,", "Required"),
  ];
  const courses = assembleSyllabus(rows);
  const byCode = new Map(courses.map((c) => [c.code, c]));

  it("flags a same-subject reference that resolves to nothing", () => {
    expect(byCode.get("CS383")!.danglingPrerequisites).toEqual(["CS393"]);
  });

  it("says so in the warnings, where a human will read it", () => {
    expect(byCode.get("CS383")!.warnings.join(" ")).toMatch(/CS393/);
  });

  it("does not flag a service course from another subject", () => {
    expect(byCode.get("CS290")!.danglingPrerequisites).toEqual([]);
    expect(byCode.get("CS290")!.warnings.join(" ")).not.toMatch(/MATH227/);
  });

  it("does not flag a reference that does resolve", () => {
    expect(byCode.get("CS392")!.danglingPrerequisites).toEqual([]);
  });

  it("never rewrites the code to the one it probably meant", () => {
    expect(byCode.get("CS383")!.prerequisites!.groups[0]!.options).toEqual(["CS393"]);
  });
});
