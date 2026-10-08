// The 1447 two-semester schedule sheet, which is the only document that
// carries prerequisites for the current cohort. The plan report has no
// prerequisite column at all, so until this arrived every 1447 course was
// `null`, meaning "nobody has told us", and sat out of every eligible list.
//
// The rows below are the real ones. The sheet is a sequence of titled
// sections (Semester One..Eight, then the four elective tracks), each with
// its own header row, and the rows between them are courses. Blank-code rows
// are placeholders for a choice the student has not made yet
// ("مقرر من المتطلبات الجامعية") and are not courses.
import { describe, expect, it } from "vitest";
import { parseScheduleSheet, type ScheduleCell } from "../src/schedule.js";

function row(...cells: (string | number | null)[]): ScheduleCell[] {
  return cells.map((value) => (value === null ? "" : String(value)));
}

const SHEET: ScheduleCell[][] = [
  row("Semester One"),
  row("Course Code", "Course Name", "Credit Hours", "Lec.", "Lab.", "Rec.", "Prerequisites", "Course Name in Arabic"),
  row("CS 1111", "Computing Fundamentals and Ethics", 3, 2, 0, 2, "", "أساسيات الحوسبة والأخلاقيات"),
  row("PHY 1103", "General Physics", 3, 2, 2, 0, "", "الفيزياء العامة"),
  row("QUR 1001", "The Holy Qur’an", 2, 2, 0, 0, "", "القرآن الكريم"),
  row("Total", "", 18, 21),
  row("Semester Two"),
  row("Course Code", "Course Name", "Credit Hours", "Lec.", "Lab.", "Rec.", "Prerequisites", "Course Name in Arabic"),
  row("CS 1140", "Introduction to Computer Programming", 4, 2, 2, 2, "CS 1111", "مقدمة في برمجة الحاسب"),
  row("MAT 1113", "Applied Calculus 2", 4, 3, 0, 2, "MAT 1112", "حساب التفاضل والتكامل التطبيقي2"),
  row("", "", 2, 2, 0, 0, "", "مقرر من المتطلبات الجامعية"),
  row("Total", "", 19, 23),
  row("Elective Courses"),
  row("Artificial Intelligence"),
  row("Course Code", "Course Name", "Credit Hours", "Lec.", "Lab.", "Rec.", "Prerequisites", "Course Name in Arabic"),
  row("CS 1360", "Artificial Intelligence", 4, 4, 0, 0, "CS 1312, STA 1011, MAT 1227", "الذكاء الاصطناعي"),
];

describe("parseScheduleSheet", () => {
  const sheet = parseScheduleSheet(SHEET);

  it("finds one course per coded row and ignores the rest", () => {
    expect(sheet.courses.map((course) => course.code)).toEqual([
      "CS1111",
      "PHYS1103",
      "قرا1001",
      "CS1140",
      "MATH1113",
      "CS1360",
    ]);
  });

  it("keeps the section each course was listed under", () => {
    expect(sheet.courses[0]!.section).toBe("Semester One");
    expect(sheet.courses.at(-1)!.section).toBe("Artificial Intelligence");
  });

  it("reads both names and the credits", () => {
    const course = sheet.courses[0]!;
    expect(course.rawCode).toBe("CS 1111");
    expect(course.titleEn).toBe("Computing Fundamentals and Ethics");
    expect(course.titleAr).toBe("أساسيات الحوسبة والأخلاقيات");
    expect(course.credits).toBe(3);
  });

  it("reads a single prerequisite", () => {
    const course = sheet.courses.find((c) => c.code === "CS1140")!;
    expect(course.prerequisites!.groups.map((g) => g.options)).toEqual([["CS1111"]]);
    expect(course.prerequisites!.unparsed).toBe(null);
  });

  it("reads a comma-separated list as ANDed requirements, not alternatives", () => {
    // "CS 1312, STA 1011, MAT 1227" means all three. One group each.
    const course = sheet.courses.find((c) => c.code === "CS1360")!;
    expect(course.prerequisites!.groups.map((g) => g.options)).toEqual([
      ["CS1312"],
      ["STAT1011"],
      ["MATH1227"],
    ]);
  });

  it("treats a blank prerequisite cell as the source saying there are none", () => {
    // [] and null are different claims. The sheet has a Prerequisites column
    // and left it empty, which is a statement; a course with no such column
    // would be null.
    const course = sheet.courses[0]!;
    expect(course.prerequisites).toEqual({ groups: [], unparsed: null });
  });

  it("ignores a placeholder row standing in for a choice not yet made", () => {
    expect(sheet.courses.map((c) => c.titleAr)).not.toContain("مقرر من المتطلبات الجامعية");
    expect(sheet.placeholders).toBe(1);
  });

  it("resolves the Latin subjects to the codes the Arabic plan uses", () => {
    expect(sheet.courses.map((c) => c.code)).toContain("PHYS1103");
    expect(sheet.courses.map((c) => c.code)).toContain("MATH1113");
    expect(sheet.courses.map((c) => c.code)).toContain("قرا1001");
  });
});

describe("parseScheduleSheet reports rather than guesses", () => {
  it("flags every prerequisite naming a course the sheet never defines", () => {
    // This fixture is a slice, so four of its prerequisites point outside it.
    // The real 1447 sheet has none: 69 edges, every one resolving to a course
    // the sheet itself lists.
    const sheet = parseScheduleSheet(SHEET);
    expect(sheet.dangling).toEqual([
      { code: "MATH1112", requiredBy: ["MATH1113"] },
      { code: "CS1312", requiredBy: ["CS1360"] },
      { code: "STAT1011", requiredBy: ["CS1360"] },
      { code: "MATH1227", requiredBy: ["CS1360"] },
    ]);
  });

  it("keeps an unreadable prerequisite cell for review instead of dropping it", () => {
    const sheet = parseScheduleSheet([
      row("Course Code", "Course Name", "Credit Hours", "Lec.", "Lab.", "Rec.", "Prerequisites", "Course Name in Arabic"),
      row("CS 1500", "Something", 3, 3, 0, 0, "ask the department", "مقرر"),
    ]);
    expect(sheet.courses[0]!.prerequisites!.groups).toEqual([]);
    expect(sheet.courses[0]!.prerequisites!.unparsed).toBe("ask the department");
  });

  it("keeps a course whose subject does not resolve, with a null code", () => {
    const sheet = parseScheduleSheet([
      row("Course Code", "Course Name", "Credit Hours", "Lec.", "Lab.", "Rec.", "Prerequisites", "Course Name in Arabic"),
      row("سلا 1320", "Unknown", 2, 2, 0, 0, "", "مقرر"),
    ]);
    expect(sheet.courses[0]!.code).toBe(null);
    expect(sheet.courses[0]!.rawCode).toBe("سلا 1320");
  });

  it("tolerates an empty sheet", () => {
    expect(parseScheduleSheet([])).toEqual({ courses: [], placeholders: 0, dangling: [] });
  });
});
