// Banner's section listing for a term: which sections run, who teaches them,
// where and when, and how full they are. Every name, id and address below is
// invented. The real file carries each instructor's Banner id and email
// address, which Nahj has no use for and must never store, so the first thing
// that happens to a capture is stripStaffIdentifiers, and the second is a
// normaliser that does not know those fields exist.
import { describe, expect, it } from "vitest";

import { bannerTerm } from "../src/banner-term.js";
import { normaliseBannerSections, sectionInstructors, stripStaffIdentifiers } from "../src/banner-sections.js";

const meeting = (over: Record<string, unknown> = {}) => ({
  meetingTime: {
    beginTime: "1540",
    endTime: "1630",
    building: "325",
    buildingDescription: "مبنى تجريبي",
    room: null,
    meetingType: "CLAS",
    meetingTypeDescription: "محاضرة",
    sunday: false,
    monday: false,
    tuesday: false,
    wednesday: true,
    thursday: false,
    friday: false,
    saturday: false,
    ...over,
  },
  faculty: [],
});

const teacher = (name: string, primary = true) => ({
  bannerId: "00000001",
  displayName: name,
  emailAddress: "someone@example.test",
  primaryIndicator: primary,
});

const section = (over: Record<string, unknown> = {}) => ({
  id: 2426078,
  term: "144810",
  termDesc: "الفصل الدراسي الأول 1448",
  courseReferenceNumber: "17119",
  courseNumber: "0103",
  subject: "احص",
  subjectDescription: "إحصاء",
  sequenceNumber: "F17",
  campusDescription: "مدينة الملك عبدالله -طالبات",
  scheduleTypeDescription: "نظري - محاضرة",
  courseTitle: "أساسيات الإحصاء",
  maximumEnrollment: 40,
  enrollment: 30,
  seatsAvailable: 10,
  openSection: true,
  faculty: [teacher("اسم تجريبي")],
  meetingsFaculty: [meeting()],
  ...over,
});

describe("a section", () => {
  it("becomes a section of a canonical course, with the campus kept as printed", () => {
    const { sections, rejected } = normaliseBannerSections([section()], "144810");
    expect(rejected).toEqual([]);
    expect(sections).toEqual([
      {
        term: "144810",
        crn: "17119",
        courseCode: "STAT0103",
        bannerSubject: "احص",
        sectionNumber: "F17",
        campus: "مدينة الملك عبدالله -طالبات",
        gender: "female",
        seatsCapacity: 40,
        seatsTaken: 30,
        seatsAvailable: 10,
        status: "open",
        instructorRaw: "اسم تجريبي",
        meetings: [
          { days: "W", beginTime: "15:40", endTime: "16:30", building: "مبنى تجريبي", room: null, meetingType: "محاضرة" },
        ],
      },
    ]);
  });

  it("is not tied to CCIS: a section of another college's course imports the same way", () => {
    const { sections } = normaliseBannerSections([section({ subject: "ترخ", courseNumber: "1320" })], "144810");
    expect(sections[0]!.courseCode).toBe("ترخ1320");
  });

  it("is closed when Banner says it is not open", () => {
    expect(normaliseBannerSections([section({ openSection: false })], "144810").sections[0]!.status).toBe("closed");
  });
});

// The campus name is the only place the gender of a section is written.
describe("gender", () => {
  it.each([
    ["مدينة الملك عبدالله -طالبات", "female"],
    ["المدينة الجامعية انتظام - طلاب", "male"],
    ["معهد جيبوتي - طلاب", "male"],
    ["التعليم عن بعد", null],
  ])("is read from the campus %s as %s", (campus, gender) => {
    expect(normaliseBannerSections([section({ campusDescription: campus })], "144810").sections[0]!.gender).toBe(gender);
  });

  it("is not guessed when a campus names both or neither", () => {
    expect(normaliseBannerSections([section({ campusDescription: "طلاب وطالبات" })], "144810").sections[0]!.gender).toBeNull();
    expect(normaliseBannerSections([section({ campusDescription: null })], "144810").sections[0]!.gender).toBeNull();
  });
});

describe("seats", () => {
  // 906 lecture sections in the real file say 1000, 5000 or 9999. Those are
  // markers for "no limit set", and showing a student 9999 seats would be a lie.
  it.each([1000, 5000, 9999])("a capacity of %i is a placeholder, so capacity and seats available are unknown", (cap) => {
    const draft = normaliseBannerSections([section({ maximumEnrollment: cap, seatsAvailable: cap - 30 })], "144810");
    expect(draft.sections[0]).toMatchObject({ seatsCapacity: null, seatsAvailable: null, seatsTaken: 30 });
    expect(draft.placeholderCapacities).toBe(1);
  });

  it("a capacity below the markers is kept as it is", () => {
    const draft = normaliseBannerSections([section({ maximumEnrollment: 999, seatsAvailable: 969 })], "144810");
    expect(draft.sections[0]).toMatchObject({ seatsCapacity: 999, seatsAvailable: 969 });
    expect(draft.placeholderCapacities).toBe(0);
  });

  it("a full section keeps its zero", () => {
    const draft = normaliseBannerSections([section({ maximumEnrollment: 30, enrollment: 30, seatsAvailable: 0 })], "144810");
    expect(draft.sections[0]).toMatchObject({ seatsCapacity: 30, seatsTaken: 30, seatsAvailable: 0 });
  });
});

describe("instructors", () => {
  it("are none when Banner lists none, which is not the same as a name we failed to match", () => {
    expect(normaliseBannerSections([section({ faculty: [] })], "144810").sections[0]!.instructorRaw).toBeNull();
  });

  it("are every name printed, the primary first, as printed and never linked to a person", () => {
    const { sections } = normaliseBannerSections(
      [section({ faculty: [teacher("ثانٍ", false), teacher("أول", true), teacher("ثانٍ", false)] })],
      "144810",
    );
    expect(sections[0]!.instructorRaw).toBe("أول | ثانٍ");
  });

  it("have their HTML entities decoded and whitespace collapsed", () => {
    const { sections } = normaliseBannerSections([section({ faculty: [teacher("  اسم&nbsp;  تجريبي ")] })], "144810");
    expect(sections[0]!.instructorRaw).toBe("اسم تجريبي");
  });

  it("split back into the names, the primary first, and into none where Banner listed none", () => {
    const named = normaliseBannerSections([section({ faculty: [teacher("ثانٍ", false), teacher("أول", true)] })], "144810");
    expect(sectionInstructors(named.sections[0]!.instructorRaw)).toEqual(["أول", "ثانٍ"]);
    const unnamed = normaliseBannerSections([section({ faculty: [] })], "144810");
    expect(sectionInstructors(unnamed.sections[0]!.instructorRaw)).toEqual([]);
  });
});

describe("meetings", () => {
  it("name their days in Banner's order, Sunday first", () => {
    const rows = [section({ meetingsFaculty: [meeting({ sunday: true, tuesday: true, wednesday: false, thursday: true })] })];
    expect(normaliseBannerSections(rows, "144810").sections[0]!.meetings[0]!.days).toBe("UTR");
  });

  it("keep a time with no day, and leave the day empty", () => {
    const rows = [section({ meetingsFaculty: [meeting({ wednesday: false })] })];
    expect(normaliseBannerSections(rows, "144810").sections[0]!.meetings).toEqual([
      { days: null, beginTime: "15:40", endTime: "16:30", building: "مبنى تجريبي", room: null, meetingType: "محاضرة" },
    ]);
  });

  it("are dropped when they state neither a day nor a time", () => {
    const rows = [section({ meetingsFaculty: [meeting({ wednesday: false, beginTime: null, endTime: null })] })];
    expect(normaliseBannerSections(rows, "144810").sections[0]!.meetings).toEqual([]);
  });

  it("are empty for a section Banner gives no meetings", () => {
    expect(normaliseBannerSections([section({ meetingsFaculty: [] })], "144810").sections[0]!.meetings).toEqual([]);
    expect(normaliseBannerSections([section({ meetingsFaculty: undefined })], "144810").sections[0]!.meetings).toEqual([]);
  });

  it("are several when a section meets more than once", () => {
    const rows = [section({ meetingsFaculty: [meeting(), meeting({ wednesday: false, sunday: true, beginTime: "0800", endTime: "0850" })] })];
    expect(normaliseBannerSections(rows, "144810").sections[0]!.meetings.map((m) => [m.days, m.beginTime])).toEqual([
      ["W", "15:40"],
      ["U", "08:00"],
    ]);
  });

  it("have a time that is not four digits left empty rather than invented", () => {
    const rows = [section({ meetingsFaculty: [meeting({ beginTime: "soon", endTime: "later" })] })];
    expect(normaliseBannerSections(rows, "144810").sections[0]!.meetings[0]).toMatchObject({ beginTime: null, endTime: null });
  });
});

describe("what cannot be imported", () => {
  it("is a subject nobody listed, counted with an example", () => {
    const draft = normaliseBannerSections(
      [section({ subject: "ضضض", courseNumber: "1001" }), section({ courseReferenceNumber: "2", subject: "ضضض", courseNumber: "1002" })],
      "144810",
    );
    expect(draft.sections).toEqual([]);
    expect(draft.rejected).toEqual([{ reason: "subject is not in Banner's list", subject: "ضضض", count: 2, example: "ضضض 1001 (CRN 17119)" }]);
  });

  it("is a section of another term, which would otherwise be filed under this one", () => {
    const draft = normaliseBannerSections([section({ term: "144820" })], "144810");
    expect(draft.sections).toEqual([]);
    expect(draft.rejected[0]).toMatchObject({ reason: "section belongs to term 144820, not 144810", count: 1 });
  });

  it("is a row with no CRN, or not a section at all", () => {
    const draft = normaliseBannerSections([section({ courseReferenceNumber: undefined }), null, "x"], "144810");
    expect(draft.sections).toEqual([]);
    expect(draft.rejected).toEqual([{ reason: "not a section row", subject: null, count: 3, example: null }]);
  });

  it("is a second row for a CRN already read: the first is kept and the repeat is reported", () => {
    const draft = normaliseBannerSections([section(), section({ sequenceNumber: "X1" })], "144810");
    expect(draft.sections).toHaveLength(1);
    expect(draft.sections[0]!.sectionNumber).toBe("F17");
    expect(draft.warnings.join(" ")).toMatch(/17119/);
  });

  it("refuses a file that is not a list", () => {
    expect(() => normaliseBannerSections({ sections: [] }, "144810")).toThrow(/array/);
  });
});

describe("staff identifiers", () => {
  const rows = [section({ meetingsFaculty: [{ ...meeting(), faculty: [teacher("اسم تجريبي")] }] })];

  it("are removed wherever they sit, and the name is kept", () => {
    const stripped = JSON.stringify(stripStaffIdentifiers(rows));
    expect(stripped).not.toMatch(/bannerId|emailAddress|@|00000001/);
    expect(stripped).toContain("اسم تجريبي");
  });

  it("are removed without touching the capture they came from", () => {
    stripStaffIdentifiers(rows);
    expect(JSON.stringify(rows)).toMatch(/emailAddress/);
  });

  it("never reach a normalised section, even if nobody stripped them", () => {
    expect(JSON.stringify(normaliseBannerSections(rows, "144810"))).not.toMatch(/bannerId|emailAddress|@|00000001/);
  });
});

describe("a term", () => {
  it("is read from Banner's code and description", () => {
    expect(bannerTerm("144810", "الفصل الدراسي الأول 1448")).toEqual({
      code: "144810",
      hijriYear: 1448,
      season: "first",
      nameAr: "الفصل الدراسي الأول 1448",
    });
  });

  it.each([
    ["144820", "second"],
    ["144740", "summer"],
    ["144729", null],
    ["144749", null],
    ["144800", null],
    ["144630", null],
  ])("%s has season %s: only the three the schema allows are named", (code, season) => {
    expect(bannerTerm(code, null).season).toBe(season);
  });

  it("has no name when the capture states none", () => {
    expect(bannerTerm("144810", null).nameAr).toBeNull();
  });

  it("refuses a code that is not six digits", () => {
    expect(() => bannerTerm("1448", null)).toThrow(/six digits/);
    expect(() => bannerTerm("abcdef", null)).toThrow(/six digits/);
  });
});
