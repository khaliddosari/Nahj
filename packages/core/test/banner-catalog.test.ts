// Banner's catalog listing for a term: every course the university holds, in
// every college. The rows below have the shape of the real file, with the
// values a test needs. Nothing here assumes CCIS: a course in another college
// is imported the same way, and the college and department are read off the
// row, never defaulted.
import { describe, expect, it } from "vitest";

import { normaliseBannerCatalog } from "../src/banner-catalog.js";

const row = (over: Record<string, unknown> = {}) => ({
  id: 54742,
  termEffective: "000000",
  courseNumber: "1111",
  subject: "عال",
  subjectCode: "عال",
  college: "علوم الحاسب والمعلومات",
  collegeCode: "07",
  department: "علوم الحاسب",
  departmentCode: "0702",
  courseTitle: "أساسيات الحوسبة والأخلاقيات",
  creditHourHigh: null,
  creditHourLow: 3,
  creditHourIndicator: null,
  lectureHourLow: 3,
  lectureHourHigh: null,
  subjectDescription: "علوم الحاسب",
  termStart: "000000",
  termEnd: "999999",
  preRequisiteCheckMethodCde: "B",
  ...over,
});

describe("a course row", () => {
  it("becomes a course with a canonical code and the college and department it states", () => {
    const { courses, rejected } = normaliseBannerCatalog([row()]);
    expect(rejected).toEqual([]);
    expect(courses).toEqual([
      {
        code: "CS1111",
        subject: "CS",
        number: "1111",
        bannerSubject: "عال",
        titleAr: "أساسيات الحوسبة والأخلاقيات",
        credits: 3,
        lectureHours: 3,
        collegeCode: "07",
        collegeNameAr: "علوم الحاسب والمعلومات",
        departmentCode: "0702",
        departmentNameAr: "علوم الحاسب",
      },
    ]);
  });

  it("is not tied to CCIS: a course in another college keeps that college", () => {
    const { courses } = normaliseBannerCatalog([
      row({
        subject: "ترخ",
        subjectCode: "ترخ",
        courseNumber: "1320",
        college: "العلوم الاجتماعية",
        collegeCode: "03",
        department: "التاريخ",
        departmentCode: "0301",
        courseTitle: "تاريخ الحضارات",
      }),
    ]);
    expect(courses[0]).toMatchObject({ code: "ترخ1320", collegeCode: "03", collegeNameAr: "العلوم الاجتماعية", departmentCode: "0301" });
  });

  it("leaves a college or department the row does not state empty rather than filling one in", () => {
    const { courses } = normaliseBannerCatalog([row({ college: null, collegeCode: null, department: "", departmentCode: undefined })]);
    expect(courses[0]).toMatchObject({ collegeCode: null, collegeNameAr: null, departmentCode: null, departmentNameAr: null });
  });

  it("keeps a course number exactly as Banner writes it, leading zeros included", () => {
    const { courses } = normaliseBannerCatalog([row({ courseNumber: "0001" }), row({ id: 2, courseNumber: "001" })]);
    expect(courses.map((course) => course.code)).toEqual(["CS0001", "CS001"]);
  });

  it("reads a number written in Arabic-Indic digits", () => {
    expect(normaliseBannerCatalog([row({ courseNumber: "١١١١" })]).courses[0]!.code).toBe("CS1111");
  });
});

describe("a title", () => {
  it("has its HTML entities decoded: the file prints a literal &nbsp;", () => {
    const { courses } = normaliseBannerCatalog([row({ courseTitle: "القراءة&nbsp;والاستيعاب" })]);
    expect(courses[0]!.titleAr).toBe("القراءة والاستيعاب");
  });

  it("has its whitespace collapsed and ends trimmed", () => {
    expect(normaliseBannerCatalog([row({ courseTitle: "  مقدمة   في الحاسب " })]).courses[0]!.titleAr).toBe("مقدمة في الحاسب");
  });

  it("is null when the row has none", () => {
    expect(normaliseBannerCatalog([row({ courseTitle: "" })]).courses[0]!.titleAr).toBeNull();
    expect(normaliseBannerCatalog([row({ courseTitle: undefined })]).courses[0]!.titleAr).toBeNull();
  });
});

describe("credit hours", () => {
  it("are the single value Banner states, including a stated zero", () => {
    expect(normaliseBannerCatalog([row({ creditHourLow: 0 })]).courses[0]!.credits).toBe(0);
    expect(normaliseBannerCatalog([row({ creditHourLow: 4 })]).courses[0]!.credits).toBe(4);
  });

  // A range is not a number of credits. Guessing the low end would tell a
  // student a course is worth less than it may be.
  it("are empty for a range, and the course is named", () => {
    const draft = normaliseBannerCatalog([row({ creditHourLow: 1, creditHourHigh: 3, creditHourIndicator: "OR" })]);
    expect(draft.courses[0]!.credits).toBeNull();
    expect(draft.creditRanges).toEqual(["CS1111"]);
  });

  it("are empty, with a warning, when the value is not a number", () => {
    const draft = normaliseBannerCatalog([row({ creditHourLow: "three" })]);
    expect(draft.courses[0]!.credits).toBeNull();
    expect(draft.warnings.join(" ")).toMatch(/CS1111/);
  });
});

describe("what cannot be imported", () => {
  it("is a subject nobody listed, counted by subject with an example, and never guessed", () => {
    const draft = normaliseBannerCatalog([
      row({ subject: "ضضض", subjectCode: "ضضض", courseNumber: "1001" }),
      row({ id: 3, subject: "ضضض", subjectCode: "ضضض", courseNumber: "1002" }),
      row({ id: 4 }),
    ]);
    expect(draft.courses.map((course) => course.code)).toEqual(["CS1111"]);
    expect(draft.rejected).toEqual([
      { reason: "subject is not in Banner's list", subject: "ضضض", count: 2, example: "ضضض 1001" },
    ]);
  });

  it("is a row that is not a course, and says so", () => {
    const draft = normaliseBannerCatalog([null, "text", { courseNumber: "1" }, row()]);
    expect(draft.courses).toHaveLength(1);
    expect(draft.rejected).toEqual([{ reason: "not a course row", subject: null, count: 3, example: null }]);
  });

  it("is a second row for a course already read: the first is kept and the repeat is reported", () => {
    const draft = normaliseBannerCatalog([row(), row({ id: 9, courseTitle: "عنوان آخر" })]);
    expect(draft.courses).toHaveLength(1);
    expect(draft.courses[0]!.titleAr).toBe("أساسيات الحوسبة والأخلاقيات");
    expect(draft.warnings.join(" ")).toMatch(/CS1111/);
  });

  it("refuses a file that is not a list of courses at all", () => {
    expect(() => normaliseBannerCatalog({ courses: [] })).toThrow(/array/);
    expect(() => normaliseBannerCatalog("nope")).toThrow(/array/);
  });
});
