/**
 * The Banner course and section importers against a real Postgres.
 *
 * The properties worth testing are the ones a re-run or an out-of-order run
 * could break: importing the same capture twice must leave what one import
 * would, a plan's title and credits must survive a Banner listing that
 * disagrees, an older capture must never overwrite a newer one, and a link a
 * person made between a section and an instructor must still be there after
 * the section is re-imported.
 *
 * Needs DATABASE_URL. Not part of `pnpm test`, which stays DB-free.
 */
import { bannerTerm, type BannerCourseDraft, type BannerSectionDraft } from "@nahj/core";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { importBannerCatalog } from "../src/banner-catalog-import.js";
import { importBannerSections } from "../src/banner-sections-import.js";
import { connect, type Connection } from "../src/client.js";
import { courseSections } from "../src/course-queries.js";
import { instructorTeaching } from "../src/instructor-queries.js";
import { migrate } from "../src/migrate.js";

const databaseUrl = process.env["DATABASE_URL"];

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
  collegeCode: "07",
  collegeNameAr: "كلية الاختبار",
  departmentCode: "0702",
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

describe.skipIf(!databaseUrl)("Banner importers", () => {
  let connection: Connection;
  const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });

  const clean = async () => {
    await sql`DELETE FROM term WHERE code LIKE '9999%'`;
    await sql`DELETE FROM course WHERE code LIKE 'TST%'`;
    await sql`DELETE FROM instructor WHERE normalized_key LIKE 'test-%'`;
  };

  beforeAll(async () => {
    await migrate(databaseUrl!);
    connection = connect(databaseUrl!);
  });

  afterAll(async () => {
    await clean();
    await connection.close();
    await sql.end();
  });

  beforeEach(clean);

  describe("importBannerCatalog", () => {
    it("writes a course with the college and department Banner states", async () => {
      const result = await importBannerCatalog(connection.db, [courseDraft()], OLD);
      expect(result).toMatchObject({ inserted: 1, updated: 0, keptNewer: 0, creditDisagreements: [], titleDisagreements: [] });
      const [row] = await sql`SELECT * FROM course WHERE code = 'TST1001'`;
      expect(row).toMatchObject({
        title_ar: "مقرر اختبار",
        college_code: "07",
        college_name_ar: "كلية الاختبار",
        department_code: "0702",
        department_name_ar: "قسم الاختبار",
        banner_term: "999910",
      });
      expect(Number(row!["credits"])).toBe(3);
      expect(Number(row!["banner_credit_hours"])).toBe(3);
      expect(Number(row!["banner_lecture_hours"])).toBe(3);
      expect(new Date(row!["banner_fetched_at"] as string).toISOString()).toBe("2026-03-01T01:00:00.000Z");
    });

    it("leaves a college it was not told as null, never a default", async () => {
      await importBannerCatalog(connection.db, [courseDraft({ collegeCode: null, collegeNameAr: null, departmentCode: null, departmentNameAr: null })], OLD);
      const [row] = await sql`SELECT college_code, college_name_ar, department_code, department_name_ar FROM course WHERE code = 'TST1001'`;
      expect(row).toEqual({ college_code: null, college_name_ar: null, department_code: null, department_name_ar: null });
    });

    it("leaves credits empty for a range, since a range is not a number of credits", async () => {
      await importBannerCatalog(connection.db, [courseDraft({ credits: null })], OLD);
      const [row] = await sql`SELECT credits, banner_credit_hours FROM course WHERE code = 'TST1001'`;
      expect(row).toEqual({ credits: null, banner_credit_hours: null });
    });

    it("is idempotent: the same listing twice leaves what one import would", async () => {
      await importBannerCatalog(connection.db, [courseDraft(), courseDraft({ code: "TST1002", number: "1002" })], OLD);
      const again = await importBannerCatalog(connection.db, [courseDraft(), courseDraft({ code: "TST1002", number: "1002" })], OLD);
      expect(again).toMatchObject({ inserted: 0, updated: 2 });
      const [count] = await sql`SELECT count(*)::int AS n FROM course WHERE code LIKE 'TST%'`;
      expect(count!["n"]).toBe(2);
    });

    // A plan is the authority for what a course is called and worth. Banner is
    // allowed to disagree, and the disagreement is reported rather than settled.
    it("keeps the title and credits a plan set, stores Banner's beside them, and reports the disagreement", async () => {
      await sql`INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'عنوان الخطة', 3.0)`;
      const result = await importBannerCatalog(connection.db, [courseDraft({ titleAr: "عنوان بانر", credits: 4 })], OLD);
      const [row] = await sql`SELECT title_ar, credits, banner_credit_hours, college_code FROM course WHERE code = 'TST1001'`;
      expect(row!["title_ar"]).toBe("عنوان الخطة");
      expect(Number(row!["credits"])).toBe(3);
      expect(Number(row!["banner_credit_hours"])).toBe(4);
      expect(row!["college_code"]).toBe("07");
      expect(result.creditDisagreements).toEqual([{ code: "TST1001", plan: "3", banner: "4" }]);
      expect(result.titleDisagreements).toEqual([{ code: "TST1001", plan: "عنوان الخطة", banner: "عنوان بانر" }]);
    });

    it("does not call two spellings of the same title a disagreement", async () => {
      await sql`INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'مقرر   اختبار', 3.0)`;
      const result = await importBannerCatalog(connection.db, [courseDraft()], OLD);
      expect(result.titleDisagreements).toEqual([]);
    });

    it("does not call Arabic-Indic and Latin digits a disagreement", async () => {
      await sql`INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'التفاضل والتكامل ١', 3.0)`;
      const result = await importBannerCatalog(connection.db, [courseDraft({ titleAr: "التفاضل والتكامل 1" })], OLD);
      expect(result.titleDisagreements).toEqual([]);
    });

    // The 1447 report cuts long titles at its cell's edge. That is one title
    // printed in part, not a second name, so Banner's full one is kept.
    it("completes a title the plan's report cut short, and reports it as a completion", async () => {
      await sql`INSERT INTO course (code, subject, number, title_ar, credits) VALUES ('TST1001', 'TST', '1001', 'مواضيع مختارة في الحوسبة السح', 3.0)`;
      const result = await importBannerCatalog(connection.db, [courseDraft({ titleAr: "مواضيع مختارة في الحوسبة السحابية" })], OLD);
      const [row] = await sql`SELECT title_ar FROM course WHERE code = 'TST1001'`;
      expect(row!["title_ar"]).toBe("مواضيع مختارة في الحوسبة السحابية");
      expect(result.titleDisagreements).toEqual([]);
      expect(result.titleCompletions).toEqual([
        { code: "TST1001", plan: "مواضيع مختارة في الحوسبة السح", banner: "مواضيع مختارة في الحوسبة السحابية" },
      ]);
    });

    it("does not complete a title from an older capture than the one the course carries", async () => {
      await importBannerCatalog(connection.db, [courseDraft({ titleAr: "مقرر" })], NEW);
      await importBannerCatalog(connection.db, [courseDraft({ titleAr: "مقرر اختبار قديم" })], OLD);
      const [row] = await sql`SELECT title_ar FROM course WHERE code = 'TST1001'`;
      expect(row!["title_ar"]).toBe("مقرر");
    });

    it("fills a title or credits the course did not have", async () => {
      await sql`INSERT INTO course (code, subject, number) VALUES ('TST1001', 'TST', '1001')`;
      await importBannerCatalog(connection.db, [courseDraft()], OLD);
      const [row] = await sql`SELECT title_ar, credits FROM course WHERE code = 'TST1001'`;
      expect(row!["title_ar"]).toBe("مقرر اختبار");
      expect(Number(row!["credits"])).toBe(3);
    });

    it("never lets an older capture overwrite a newer one", async () => {
      await importBannerCatalog(connection.db, [courseDraft({ collegeCode: "99", collegeNameAr: "الأحدث", credits: 5 })], NEW);
      const older = await importBannerCatalog(connection.db, [courseDraft({ collegeCode: "07", credits: 3 }), courseDraft({ code: "TST1002", number: "1002" })], OLD);
      expect(older).toMatchObject({ inserted: 1, updated: 0, keptNewer: 1 });
      const [row] = await sql`SELECT college_code, college_name_ar, banner_credit_hours, banner_term FROM course WHERE code = 'TST1001'`;
      expect(row).toMatchObject({ college_code: "99", college_name_ar: "الأحدث", banner_term: "999920" });
      expect(Number(row!["banner_credit_hours"])).toBe(5);
    });

    it("lets a newer capture replace an older one", async () => {
      await importBannerCatalog(connection.db, [courseDraft()], OLD);
      await importBannerCatalog(connection.db, [courseDraft({ departmentCode: "0799", departmentNameAr: "قسم جديد" })], NEW);
      const [row] = await sql`SELECT department_code, banner_term FROM course WHERE code = 'TST1001'`;
      expect(row).toEqual({ department_code: "0799", banner_term: "999920" });
    });
  });

  describe("importBannerSections", () => {
    const run = (drafts: BannerSectionDraft[], opts = { term: bannerTerm("999910", "الفصل الدراسي الأول 9999"), capturedAt: OLD.capturedAt }) =>
      importBannerSections(connection.db, drafts, opts);

    beforeEach(async () => {
      await importBannerCatalog(connection.db, [courseDraft()], OLD);
    });

    it("creates the term, leaves it not current, and writes sections with their meetings", async () => {
      const result = await run([sectionDraft()]);
      expect(result).toMatchObject({ inserted: 1, updated: 0, keptNewer: 0, meetings: 1, missingCourses: [], absentFromCapture: 0 });

      const [termRow] = await sql`SELECT * FROM term WHERE code = '999910'`;
      expect(termRow).toMatchObject({ name_ar: "الفصل الدراسي الأول 9999", hijri_year: 9999, season: "first", is_current: false });
      expect(new Date(termRow!["sections_synced_at"] as string).toISOString()).toBe("2026-03-01T01:00:00.000Z");

      const [row] = await sql`SELECT s.*, c.code AS course FROM section s JOIN course c ON c.id = s.course_id WHERE s.crn = '90001'`;
      expect(row).toMatchObject({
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
      const meetings = await sql`SELECT days, to_char(begin_time, 'HH24:MI') AS begin, to_char(end_time, 'HH24:MI') AS "end", building, room FROM section_meeting m JOIN section s ON s.id = m.section_id WHERE s.term_code LIKE '9999%'`;
      expect(meetings).toEqual([{ days: "UTR", begin: "08:00", end: "08:50", building: "مبنى", room: null }]);
    });

    it("is idempotent, and re-importing replaces a section's meetings instead of adding to them", async () => {
      await run([sectionDraft()]);
      const again = await run([sectionDraft()]);
      expect(again).toMatchObject({ inserted: 0, updated: 1, meetings: 1 });
      const [counts] = await sql`SELECT (SELECT count(*)::int FROM section WHERE term_code LIKE '9999%') AS sections, (SELECT count(*)::int FROM section_meeting m JOIN section s ON s.id = m.section_id WHERE s.term_code LIKE '9999%') AS meetings`;
      expect(counts).toEqual({ sections: 1, meetings: 1 });

      await run([sectionDraft({ meetings: [] })]);
      const [after] = await sql`SELECT count(*)::int AS n FROM section_meeting m JOIN section s ON s.id = m.section_id WHERE s.term_code LIKE '9999%'`;
      expect(after!["n"]).toBe(0);
    });

    // Whether a name is a person Nahj knows is a ruling for a human. Re-importing
    // the section must not undo it.
    it("never touches an instructor link a person made", async () => {
      await run([sectionDraft()]);
      const [person] = await sql`INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('اسم تجريبي', 'test-person') RETURNING id`;
      await sql`UPDATE section SET instructor_id = ${person!["id"]} WHERE crn = '90001'`;
      await run([sectionDraft({ instructorRaw: "اسم تجريبي آخر" })]);
      const [row] = await sql`SELECT instructor_id, instructor_raw FROM section WHERE crn = '90001'`;
      expect(row).toEqual({ instructor_id: person!["id"], instructor_raw: "اسم تجريبي آخر" });
    });

    it("leaves is_current alone, since which term students choose for is not a file's to say", async () => {
      await run([sectionDraft()]);
      await sql`UPDATE term SET is_current = true WHERE code = '999910'`;
      await run([sectionDraft()]);
      const [row] = await sql`SELECT is_current FROM term WHERE code = '999910'`;
      expect(row!["is_current"]).toBe(true);
    });

    it("skips a section whose course is not in the course table, and says which", async () => {
      const result = await run([sectionDraft(), sectionDraft({ crn: "90002", courseCode: "TST7777" }), sectionDraft({ crn: "90003", courseCode: "TST7777" })]);
      expect(result.inserted).toBe(1);
      expect(result.missingCourses).toEqual([{ code: "TST7777", sections: 2 }]);
    });

    it("counts a stored section the capture no longer lists, and does not delete it", async () => {
      await run([sectionDraft(), sectionDraft({ crn: "90002" })]);
      const result = await run([sectionDraft()]);
      expect(result.absentFromCapture).toBe(1);
      const [count] = await sql`SELECT count(*)::int AS n FROM section WHERE term_code LIKE '9999%'`;
      expect(count!["n"]).toBe(2);
    });

    it("never lets an older capture overwrite a newer one", async () => {
      const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");
      await run([sectionDraft({ seatsTaken: 38, seatsAvailable: 2 })], { term, capturedAt: new Date("2026-10-12T01:00:00Z") });
      const older = await run([sectionDraft({ seatsTaken: 10, seatsAvailable: 30 })], { term, capturedAt: new Date("2026-09-01T01:00:00Z") });
      expect(older).toMatchObject({ keptNewer: 1, updated: 0 });
      const [row] = await sql`SELECT seats_taken, seats_available FROM section WHERE crn = '90001'`;
      expect(row).toEqual({ seats_taken: 38, seats_available: 2 });
    });

    it("moves a term's synced time forward and never back", async () => {
      const term = bannerTerm("999910", null);
      await run([sectionDraft()], { term, capturedAt: new Date("2026-10-12T01:00:00Z") });
      await run([sectionDraft()], { term, capturedAt: new Date("2026-09-01T01:00:00Z") });
      const [row] = await sql`SELECT sections_synced_at FROM term WHERE code = '999910'`;
      expect(new Date(row!["sections_synced_at"] as string).toISOString()).toBe("2026-10-12T01:00:00.000Z");
    });
  });

  describe("courseSections", () => {
    const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");

    beforeEach(async () => {
      await importBannerCatalog(connection.db, [courseDraft(), courseDraft({ code: "TST1002", number: "1002" })], OLD);
    });

    it("gives a captured term's sections, with a linked first name under the person's own", async () => {
      await importBannerSections(connection.db, [sectionDraft({ instructorRaw: "اسم تجريبي | اسم ثان" })], {
        term,
        capturedAt: OLD.capturedAt,
      });
      const [person] = await sql`INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('د. اسم تجريبي', 'test-person') RETURNING id`;
      await sql`UPDATE section SET instructor_id = ${person!["id"]} WHERE crn = '90001'`;

      const captured = (await courseSections(connection.db, "TST1001")).find((entry) => entry.termCode === "999910");
      expect(captured).toEqual({
        termCode: "999910",
        termNameAr: "الفصل الدراسي الأول 9999",
        capturedAt: OLD.capturedAt,
        sections: [
          {
            crn: "90001",
            sectionNumber: "F17",
            campus: "حرم الاختبار -طالبات",
            instructorId: person!["id"],
            instructorName: "د. اسم تجريبي",
            instructorRaw: "اسم تجريبي | اسم ثان",
          },
        ],
      });
    });

    it("still gives a captured term that lists none of the course's sections, with none", async () => {
      await importBannerSections(connection.db, [sectionDraft()], { term, capturedAt: OLD.capturedAt });
      const captured = (await courseSections(connection.db, "TST1002")).find((entry) => entry.termCode === "999910");
      expect(captured?.sections).toEqual([]);
    });
  });

  describe("instructorTeaching", () => {
    const term = bannerTerm("999910", "الفصل الدراسي الأول 9999");

    beforeEach(async () => {
      await importBannerCatalog(connection.db, [courseDraft()], OLD);
    });

    it("counts a person's sections per course from the links made on first-listed names, and no other", async () => {
      await importBannerSections(
        connection.db,
        [
          sectionDraft(),
          sectionDraft({ crn: "90002", campus: "حرم الاختبار -طلاب", gender: "male" }),
          sectionDraft({ crn: "90003", instructorRaw: "اسم آخر | اسم تجريبي" }),
        ],
        { term, capturedAt: OLD.capturedAt },
      );
      const [person] = await sql`INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('اسم تجريبي', 'test-person') RETURNING id`;
      await sql`UPDATE section SET instructor_id = ${person!["id"]} WHERE crn IN ('90001', '90002')`;

      const captured = (await instructorTeaching(connection.db, person!["id"] as number)).find(
        (entry) => entry.termCode === "999910",
      );
      expect(captured?.capturedAt).toEqual(OLD.capturedAt);
      expect(captured?.courses).toHaveLength(1);
      expect(captured!.courses[0]).toMatchObject({ code: "TST1001", titleAr: "مقرر اختبار", sections: 2 });
      expect([...captured!.courses[0]!.campuses].sort()).toEqual(["حرم الاختبار -طالبات", "حرم الاختبار -طلاب"].sort());
    });

    it("gives a captured term with nothing linked to the person, with no courses", async () => {
      await importBannerSections(connection.db, [sectionDraft()], { term, capturedAt: OLD.capturedAt });
      const [person] = await sql`INSERT INTO instructor (canonical_name_ar, normalized_key) VALUES ('اسم تجريبي', 'test-person') RETURNING id`;
      const captured = (await instructorTeaching(connection.db, person!["id"] as number)).find(
        (entry) => entry.termCode === "999910",
      );
      expect(captured?.courses).toEqual([]);
    });
  });
});
