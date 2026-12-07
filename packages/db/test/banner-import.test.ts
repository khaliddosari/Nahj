/**
 * The Banner course and section importers, on libSQL in memory.
 *
 * The properties worth testing are the ones a re-run or an out-of-order run
 * could break: importing the same capture twice must leave what one import
 * would, a plan's title and credits must survive a Banner listing that
 * disagrees, an older capture must never overwrite a newer one, and a link a
 * person made between a section and an instructor must still be there after
 * the section is re-imported.
 */
import type { Client } from "@libsql/client";
import { bannerTerm, type BannerCourseDraft, type BannerSectionDraft } from "@nahj/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importBannerCatalog } from "../src/banner-catalog-import.js";
import { importBannerSections, storedTime } from "../src/banner-sections-import.js";
import { courseSections } from "../src/course-queries.js";
import { instructorTeaching } from "../src/instructor-queries.js";
import { count, memoryDatabase, one, rows } from "./memory.js";

const NEW = { term: "999920", capturedAt: new Date("2026-10-12T01:00:00Z") };
const OLD = { term: "999910", capturedAt: new Date("2026-03-01T01:00:00Z") };

const courseDraft = (over: Partial<BannerCourseDraft> = {}): BannerCourseDraft => ({
  code: "TST1001",
  subject: "TST",
  number: "1001",
  bannerSubject: "تست",
  titleAr: "مقرر اختبار",
  credits: 3,
  lectureHours: 3,
  collegeCode: "C-TEST",
  collegeNameAr: "كلية الاختبار",
  departmentCode: "D-TEST",
  departmentNameAr: "قسم الاختبار",
  ...over,
});

const sectionDraft = (over: Partial<BannerSectionDraft> = {}): BannerSectionDraft => ({
  term: "999910",
  crn: "90001",
  courseCode: "TST1001",
  bannerSubject: "تست",
  sectionNumber: "F17",
  campus: "حرم الاختبار -طالبات",
  gender: "female",
  seatsCapacity: 40,
  seatsTaken: 30,
  seatsAvailable: 10,
  status: "open",
  instructorRaw: "اسم تجريبي",
  meetings: [{ days: "UTR", beginTime: "08:00", endTime: "08:50", building: "مبنى", room: null, meetingType: "محاضرة" }],
  ...over,
});

let db: Client;

beforeEach(async () => {
  db = await memoryDatabase();
});

const course = (columns: string) => one(db, `SELECT ${columns} FROM course WHERE code = 'TST1001'`);
const addPerson = async (name: string) =>
  Number(
    (await one(db, "INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES (?, 'test-person') RETURNING id", [name]))[
      "id"
    ],
  );

describe("importBannerCatalog", () => {
  it("writes a course with the college and department Banner states, and the two themselves", async () => {
    const result = await importBannerCatalog(db, [courseDraft()], OLD);
    expect(result).toMatchObject({ inserted: 1, updated: 0, keptNewer: 0, creditDisagreements: [], titleDisagreements: [] });
    expect(
      await course("title_ar, credits, college_code, department_code, banner_term, banner_credit_hours, banner_lecture_hours, banner_fetched_at"),
    ).toEqual({
      title_ar: "مقرر اختبار",
      credits: 3,
      college_code: "C-TEST",
      department_code: "D-TEST",
      banner_term: "999910",
      banner_credit_hours: 3,
      banner_lecture_hours: 3,
      banner_fetched_at: OLD.capturedAt.getTime(),
    });
    expect(await one(db, "SELECT code, name_ar FROM college")).toEqual({ code: "C-TEST", name_ar: "كلية الاختبار" });
    expect(await one(db, "SELECT code, college_code, name_ar, short_code FROM department")).toEqual({
      code: "D-TEST",
      college_code: "C-TEST",
      name_ar: "قسم الاختبار",
      short_code: null,
    });
  });

  it("leaves a college it was not told as null, never a default", async () => {
    await importBannerCatalog(
      db,
      [courseDraft({ collegeCode: null, collegeNameAr: null, departmentCode: null, departmentNameAr: null })],
      OLD,
    );
    expect(await course("college_code, department_code")).toEqual({ college_code: null, department_code: null });
    expect(await count(db, "SELECT 1 FROM college")).toBe(0);
  });

  it("files no course under a department Banner names without a college, and says which", async () => {
    const result = await importBannerCatalog(db, [courseDraft({ collegeCode: null, collegeNameAr: null })], OLD);
    expect(result.departmentsWithoutCollege).toEqual(["D-TEST"]);
    expect(await course("department_code")).toEqual({ department_code: null });
  });

  it("leaves credits empty for a range, since a range is not a number of credits", async () => {
    await importBannerCatalog(db, [courseDraft({ credits: null })], OLD);
    expect(await course("credits, banner_credit_hours")).toEqual({ credits: null, banner_credit_hours: null });
  });

  it("is idempotent: the same listing twice leaves what one import would", async () => {
    const both = [courseDraft(), courseDraft({ code: "TST1002", number: "1002" })];
    await importBannerCatalog(db, both, OLD);
    const again = await importBannerCatalog(db, both, OLD);
    expect(again).toMatchObject({ inserted: 0, updated: 2 });
    expect(await count(db, "SELECT 1 FROM course")).toBe(2);
  });

  // A plan is the authority for what a course is called and worth. Banner is
  // allowed to disagree, and the disagreement is reported rather than settled.
  it("keeps the title and credits a plan set, stores Banner's beside them, and reports the disagreement", async () => {
    await db.execute("INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'عنوان الخطة', 3.0)");
    const result = await importBannerCatalog(db, [courseDraft({ titleAr: "عنوان بانر", credits: 4 })], OLD);
    expect(await course("title_ar, credits, banner_credit_hours, college_code")).toEqual({
      title_ar: "عنوان الخطة",
      credits: 3,
      banner_credit_hours: 4,
      college_code: "C-TEST",
    });
    expect(result.creditDisagreements).toEqual([{ code: "TST1001", plan: "3", banner: "4" }]);
    expect(result.titleDisagreements).toEqual([{ code: "TST1001", plan: "عنوان الخطة", banner: "عنوان بانر" }]);
  });

  it("does not call two spellings of the same title a disagreement", async () => {
    await db.execute("INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'مقرر   اختبار', 3.0)");
    expect((await importBannerCatalog(db, [courseDraft()], OLD)).titleDisagreements).toEqual([]);
  });

  it("does not call Arabic-Indic and Latin digits a disagreement", async () => {
    await db.execute("INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'التفاضل والتكامل ١', 3.0)");
    const result = await importBannerCatalog(db, [courseDraft({ titleAr: "التفاضل والتكامل 1" })], OLD);
    expect(result.titleDisagreements).toEqual([]);
  });

  // The 1447 report cuts long titles at its cell's edge. That is one title
  // printed in part, not a second name, so Banner's full one is kept.
  it("completes a title the plan's report cut short, reports it, and indexes the full one", async () => {
    await db.execute(
      "INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'مواضيع مختارة في الحوسبة السح', 3.0)",
    );
    const result = await importBannerCatalog(db, [courseDraft({ titleAr: "مواضيع مختارة في الحوسبة السحابية" })], OLD);
    expect((await course("title_ar"))["title_ar"]).toBe("مواضيع مختارة في الحوسبة السحابية");
    expect(result.titleDisagreements).toEqual([]);
    expect(result.titleCompletions).toEqual([
      { code: "TST1001", plan: "مواضيع مختارة في الحوسبة السح", banner: "مواضيع مختارة في الحوسبة السحابية" },
    ]);
    expect(await count(db, "SELECT 1 FROM course_search WHERE course_search MATCH ?", ['"السحابيه"'])).toBe(1);
  });

  it("does not complete a title from an older capture than the one the course carries", async () => {
    await importBannerCatalog(db, [courseDraft({ titleAr: "مقرر" })], NEW);
    await importBannerCatalog(db, [courseDraft({ titleAr: "مقرر اختبار قديم" })], OLD);
    expect((await course("title_ar"))["title_ar"]).toBe("مقرر");
  });

  it("fills a title or credits the course did not have", async () => {
    await db.execute("INSERT INTO course (code, subject, number) VALUES ('TST1001', 'TST', '1001')");
    await importBannerCatalog(db, [courseDraft()], OLD);
    expect(await course("title_ar, credits")).toEqual({ title_ar: "مقرر اختبار", credits: 3 });
  });

  it("never lets an older capture overwrite a newer one", async () => {
    await importBannerCatalog(db, [courseDraft({ collegeCode: "C-NEW", collegeNameAr: "الأحدث", credits: 5 })], NEW);
    const older = await importBannerCatalog(
      db,
      [courseDraft({ credits: 3 }), courseDraft({ code: "TST1002", number: "1002" })],
      OLD,
    );
    expect(older).toMatchObject({ inserted: 1, updated: 0, keptNewer: 1 });
    expect(await course("college_code, banner_credit_hours, banner_term")).toEqual({
      college_code: "C-NEW",
      banner_credit_hours: 5,
      banner_term: "999920",
    });
  });

  it("lets a newer capture replace an older one", async () => {
    await importBannerCatalog(db, [courseDraft()], OLD);
    await importBannerCatalog(db, [courseDraft({ departmentCode: "D-NEW", departmentNameAr: "قسم جديد" })], NEW);
    expect(await course("department_code, banner_term")).toEqual({ department_code: "D-NEW", banner_term: "999920" });
  });
});

describe("importBannerSections", () => {
  const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");
  const run = (drafts: BannerSectionDraft[], options = { term, capturedAt: OLD.capturedAt }) =>
    importBannerSections(db, drafts, options);

  beforeEach(async () => {
    await importBannerCatalog(db, [courseDraft()], OLD);
  });

  it("creates the term, leaves it not current, and writes sections with their meetings", async () => {
    const result = await run([sectionDraft()]);
    expect(result).toMatchObject({ inserted: 1, updated: 0, keptNewer: 0, meetings: 1, missingCourses: [], absentFromCapture: 0 });

    expect(await one(db, "SELECT name_ar, hijri_year, season, is_current, sections_synced_at FROM term WHERE code = '999910'")).toEqual({
      name_ar: "الفصل الدراسي الأول 9999",
      hijri_year: 9999,
      season: "first",
      is_current: 0,
      sections_synced_at: OLD.capturedAt.getTime(),
    });
    expect(
      await one(
        db,
        `SELECT c.code AS course, s.section_number, s.instructor_id, s.instructor_raw, s.gender,
                s.seats_capacity, s.seats_taken, s.seats_available, s.status
           FROM section s JOIN course c ON c.id = s.course_id WHERE s.crn = '90001'`,
      ),
    ).toEqual({
      course: "TST1001",
      section_number: "F17",
      instructor_id: null,
      instructor_raw: "اسم تجريبي",
      gender: "female",
      seats_capacity: 40,
      seats_taken: 30,
      seats_available: 10,
      status: "open",
    });
    expect(await rows(db, "SELECT days, begin_time, end_time, building, room FROM section_meeting")).toEqual([
      { days: "UTR", begin_time: "08:00:00", end_time: "08:50:00", building: "مبنى", room: null },
    ]);
  });

  it("is idempotent, and re-importing replaces a section's meetings instead of adding to them", async () => {
    await run([sectionDraft()]);
    const again = await run([sectionDraft()]);
    expect(again).toMatchObject({ inserted: 0, updated: 1, meetings: 1 });
    expect(await count(db, "SELECT 1 FROM section")).toBe(1);
    expect(await count(db, "SELECT 1 FROM section_meeting")).toBe(1);

    await run([sectionDraft({ meetings: [] })]);
    expect(await count(db, "SELECT 1 FROM section_meeting")).toBe(0);
  });

  it("keeps a section's meetings in the order Banner lists them", async () => {
    const meeting = sectionDraft().meetings[0]!;
    await run([sectionDraft({ meetings: [{ ...meeting, days: "M" }, { ...meeting, days: "U" }, { ...meeting, days: "W" }] })]);
    expect((await rows(db, "SELECT days FROM section_meeting ORDER BY id")).map((row) => row["days"])).toEqual(["M", "U", "W"]);
  });

  // Whether a name is a person Nahj knows is a ruling for a human. Re-importing
  // the section must not undo it.
  it("never touches an instructor link a person made", async () => {
    await run([sectionDraft()]);
    const person = await addPerson("اسم تجريبي");
    await db.execute({ sql: "UPDATE section SET instructor_id = ? WHERE crn = '90001'", args: [person] });
    await run([sectionDraft({ instructorRaw: "اسم تجريبي آخر" })]);
    expect(await one(db, "SELECT instructor_id, instructor_raw FROM section WHERE crn = '90001'")).toEqual({
      instructor_id: person,
      instructor_raw: "اسم تجريبي آخر",
    });
  });

  it("leaves is_current alone, since which term students choose for is not a file's to say", async () => {
    await run([sectionDraft()]);
    await db.execute("UPDATE term SET is_current = 1 WHERE code = '999910'");
    await run([sectionDraft()]);
    expect((await one(db, "SELECT is_current FROM term WHERE code = '999910'"))["is_current"]).toBe(1);
  });

  it("skips a section whose course is not in the course table, and says which", async () => {
    const result = await run([
      sectionDraft(),
      sectionDraft({ crn: "90002", courseCode: "TST7777" }),
      sectionDraft({ crn: "90003", courseCode: "TST7777" }),
    ]);
    expect(result.inserted).toBe(1);
    expect(result.missingCourses).toEqual([{ code: "TST7777", sections: 2 }]);
  });

  it("counts a stored section the capture no longer lists, and does not delete it", async () => {
    await run([sectionDraft(), sectionDraft({ crn: "90002" })]);
    const result = await run([sectionDraft()]);
    expect(result.absentFromCapture).toBe(1);
    expect(await count(db, "SELECT 1 FROM section")).toBe(2);
  });

  it("never lets an older capture overwrite a newer one, its meetings included", async () => {
    await run([sectionDraft({ seatsTaken: 38, seatsAvailable: 2 })], { term, capturedAt: new Date("2026-10-12T01:00:00Z") });
    const older = await run([sectionDraft({ seatsTaken: 10, seatsAvailable: 30, meetings: [] })], {
      term,
      capturedAt: new Date("2026-09-01T01:00:00Z"),
    });
    expect(older).toMatchObject({ keptNewer: 1, updated: 0 });
    expect(await one(db, "SELECT seats_taken, seats_available FROM section WHERE crn = '90001'")).toEqual({
      seats_taken: 38,
      seats_available: 2,
    });
    expect(await count(db, "SELECT 1 FROM section_meeting")).toBe(1);
  });

  it("moves a term's synced time forward and never back", async () => {
    const unnamed = bannerTerm("999910", null);
    await run([sectionDraft()], { term: unnamed, capturedAt: new Date("2026-10-12T01:00:00Z") });
    await run([sectionDraft()], { term: unnamed, capturedAt: new Date("2026-09-01T01:00:00Z") });
    expect((await one(db, "SELECT sections_synced_at FROM term WHERE code = '999910'"))["sections_synced_at"]).toBe(
      new Date("2026-10-12T01:00:00Z").getTime(),
    );
  });

  it("stores a meeting time the way SQLite's time() prints it, and refuses one it cannot read", () => {
    expect(storedTime("08:00")).toBe("08:00:00");
    expect(storedTime("13:50:00")).toBe("13:50:00");
    expect(storedTime(null)).toBeNull();
    expect(() => storedTime("8am")).toThrow(/HH:MM/);
  });
});

describe("courseSections", () => {
  const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");

  beforeEach(async () => {
    await importBannerCatalog(db, [courseDraft(), courseDraft({ code: "TST1002", number: "1002" })], OLD);
  });

  it("gives a captured term's sections, with a linked first name under the person's own", async () => {
    await importBannerSections(db, [sectionDraft({ instructorRaw: "اسم تجريبي | اسم ثان" })], {
      term,
      capturedAt: OLD.capturedAt,
    });
    const person = await addPerson("د. اسم تجريبي");
    await db.execute({ sql: "UPDATE section SET instructor_id = ? WHERE crn = '90001'", args: [person] });

    const captured = (await courseSections(db, "TST1001")).find((entry) => entry.termCode === "999910");
    expect(captured).toEqual({
      termCode: "999910",
      termNameAr: "الفصل الدراسي الأول 9999",
      capturedAt: OLD.capturedAt,
      sections: [
        {
          crn: "90001",
          sectionNumber: "F17",
          campus: "حرم الاختبار -طالبات",
          instructorId: person,
          instructorName: "د. اسم تجريبي",
          instructorRaw: "اسم تجريبي | اسم ثان",
        },
      ],
    });
  });

  it("still gives a captured term that lists none of the course's sections, with none", async () => {
    await importBannerSections(db, [sectionDraft()], { term, capturedAt: OLD.capturedAt });
    const captured = (await courseSections(db, "TST1002")).find((entry) => entry.termCode === "999910");
    expect(captured?.sections).toEqual([]);
  });
});

describe("instructorTeaching", () => {
  const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");

  beforeEach(async () => {
    await importBannerCatalog(db, [courseDraft()], OLD);
  });

  it("counts a person's sections per course from the links made on first-listed names, and no other", async () => {
    await importBannerSections(
      db,
      [
        sectionDraft(),
        sectionDraft({ crn: "90002", campus: "حرم الاختبار -طلاب", gender: "male" }),
        sectionDraft({ crn: "90003", instructorRaw: "اسم آخر | اسم تجريبي" }),
      ],
      { term, capturedAt: OLD.capturedAt },
    );
    const person = await addPerson("اسم تجريبي");
    await db.execute({ sql: "UPDATE section SET instructor_id = ? WHERE crn IN ('90001', '90002')", args: [person] });

    const captured = (await instructorTeaching(db, person)).find((entry) => entry.termCode === "999910");
    expect(captured?.capturedAt).toEqual(OLD.capturedAt);
    expect(captured?.courses).toHaveLength(1);
    expect(captured!.courses[0]).toMatchObject({ code: "TST1001", titleAr: "مقرر اختبار", sections: 2 });
    expect([...captured!.courses[0]!.campuses].sort()).toEqual(["حرم الاختبار -طالبات", "حرم الاختبار -طلاب"].sort());
  });

  it("gives a captured term with nothing linked to the person, with no courses", async () => {
    await importBannerSections(db, [sectionDraft()], { term, capturedAt: OLD.capturedAt });
    const person = await addPerson("اسم تجريبي");
    const captured = (await instructorTeaching(db, person)).find((entry) => entry.termCode === "999910");
    expect(captured?.courses).toEqual([]);
  });
});
