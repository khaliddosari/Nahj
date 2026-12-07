// Turning parsed syllabus courses into prerequisite_group and
// prerequisite_option rows. The rule that matters is the one P1 turns on:
// absence of rows must never be how "we do not know" is stored, because an
// absent rule set reads as no prerequisites and a course with no
// prerequisites is one every student is eligible for.
import { describe, expect, it } from "vitest";
import { type BannerCondition, type BannerRuleSet, parseBannerPrerequisites } from "../src/banner-prereq.js";
import { normaliseBannerPrerequisites, normaliseSchedule, normaliseSyllabus } from "../src/prerequisites.js";
import { type SyllabusCourse } from "../src/syllabus.js";
import { parsePrerequisites } from "../src/prereq.js";
import { IS1497 } from "./banner-fixtures.js";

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

// Banner's table is per course, not per cohort, so the same rules reach every
// catalog that holds the course, and each catalog is checked on its own: a
// requirement only an old plan's course can meet is one this plan's students
// cannot meet as written, whatever registration does behind it. That is
// flagged and never trusted, and an old number is renumbered only where a
// course of the plan carries its name.
describe("normaliseBannerPrerequisites", () => {
  const course = (code: string, minGrade: string | null = "60", minGradeLetter: string | null = "D"): BannerCondition => ({
    kind: "course",
    code,
    subject: "علوم الحاسب",
    number: code.replace(/^\D+/, ""),
    level: "الجامعية",
    minGrade,
    minGradeLetter,
    test: null,
    minScore: null,
  });
  const NONE: BannerRuleSet = { state: "none", groups: [], expression: "", warnings: [], conditions: [], ruling: null };
  const rules = (groups: BannerCondition[][]): BannerRuleSet => ({
    state: "rules",
    groups: groups.map((options) => ({ options })),
    expression: groups.map((options) => options.map((option) => option.code).join(" أو ")).join(" و "),
    warnings: [],
    conditions: groups.flat(),
    ruling: null,
  });
  const entry = (courseCode: string, catalog: BannerRuleSet, programme: BannerRuleSet = NONE) => ({
    courseCode,
    rules: { catalog, programme },
  });
  const plan = new Set(["CS1360", "CS1312", "CS1472", "CS1474", "CS1111", "MATH1227"]);
  const codesOf = (draft: ReturnType<typeof normaliseBannerPrerequisites>) =>
    draft.groups.map((group) => group.options.map((option) => option.requiresCourseCode));

  it("writes each ANDed requirement as a group of its ORed options, old-plan numbers included", () => {
    const draft = normaliseBannerPrerequisites(
      [entry("CS1360", rules([[course("CS1312"), course("CS215")], [course("MATH1227"), course("MATH227")]]))],
      plan,
    );
    expect(codesOf(draft)).toEqual([
      ["CS1312", "CS215"],
      ["MATH1227", "MATH227"],
    ]);
    expect(draft.groups.every((group) => group.courseCode === "CS1360" && !group.needsReview)).toBe(true);
  });

  // evaluate() reads letters, and gradePoints("60") is null: the printed
  // number passed through would never be satisfied.
  it("stores the letter a minimum stands for", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1360", rules([[course("CS1312")]]))], plan);
    expect(draft.groups[0]!.options[0]!.minGrade).toBe("D");
  });

  it("flags a minimum with no known letter and keeps the number as printed", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1360", rules([[course("CS1312", "70", null)]]))], plan);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.options[0]!.minGrade).toBe("70");
    expect(draft.groups[0]!.noteAr).toMatch(/70/);
  });

  it("flags a requirement no course of this catalog meets, naming what Banner asks for", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1474", rules([[course("CS1372")]]))], plan);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toMatch(/CS1372/);
    expect(codesOf(draft)).toEqual([["CS1372"]]);
  });

  it("writes nothing for a course Banner says has none, and still counts it covered", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1111", NONE)], plan);
    expect(draft.groups).toEqual([]);
    expect(draft.covered).toEqual(["CS1111"]);
  });

  it("writes a rule it could not read as a group nothing satisfies, flagged, with the rule", () => {
    const unreadable: BannerRuleSet = { ...NONE, state: "unreadable", groups: null, expression: "CS1312 أو CS215 و CS1111" };
    const [group] = normaliseBannerPrerequisites([entry("CS1360", unreadable)], plan).groups;
    expect(group).toMatchObject({ needsReview: true, options: [], minCompletedCredits: null, minLevel: null });
    expect(group!.noteAr).toContain("CS1312 أو CS215 و CS1111");
  });

  it("flags a test score, which nothing here can check", () => {
    const test: BannerCondition = { ...course("CS1312"), kind: "test", code: null, test: "اختبار تحديد المستوى", minScore: "70" };
    const draft = normaliseBannerPrerequisites([entry("CS1360", rules([[test]]))], plan);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toMatch(/اختبار تحديد المستوى/);
  });

  it("flags a course whose subject it could not name", () => {
    const unnamed: BannerCondition = { ...course("CS1312"), code: null, subject: "مادة لم تُرَ", number: "1001" };
    const draft = normaliseBannerPrerequisites([entry("CS1360", rules([[unnamed, course("CS1312")]]))], plan);
    expect(draft.groups[0]!.needsReview).toBe(true);
    expect(draft.groups[0]!.noteAr).toMatch(/مادة لم تُرَ 1001/);
    expect(codesOf(draft)).toEqual([["CS1312"]]);
  });

  // Which programme a "حسب البرنامج" rule belongs to is not on the page.
  it("flags a rule from the programme section", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1360", NONE, rules([[course("CS1312")]]))], plan);
    expect(draft.groups[0]!.needsReview).toBe(true);
  });

  it("writes nothing for a course this catalog does not hold", () => {
    const draft = normaliseBannerPrerequisites([entry("IS1290", rules([[course("IS1130")]]))], plan);
    expect(draft.groups).toEqual([]);
    expect(draft.covered).toEqual([]);
  });

  // Khalid's ruling of 2026-12-07: an old number under the same name as a
  // course of this plan is that course.
  const named = (titles: Record<string, string>) => new Map(Object.entries(titles));
  const security = named({ CS1372: "أمن المعلومات", CS372: "أمن المعلومات", CS1472: "أمن المعلومات" });

  it("takes the plan's number for an old one under the same name, and says so", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1474", rules([[course("CS1372")]]))], plan, security);
    expect(codesOf(draft)).toEqual([["CS1472"]]);
    expect(draft.groups[0]).toMatchObject({ needsReview: false, options: [{ minGrade: "D" }] });
    expect(draft.groups[0]!.noteAr).toMatch(/CS1372.*CS1472/);
    expect(draft.renumbered).toEqual([{ courseCode: "CS1474", from: "CS1372", to: "CS1472" }]);
  });

  it("writes the new number once however many old ones carry its name", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1474", rules([[course("CS1372"), course("CS372")]]))], plan, security);
    expect(codesOf(draft)).toEqual([["CS1472"]]);
  });

  it("reads one name through its spelling and its digits", () => {
    const draft = normaliseBannerPrerequisites(
      [entry("CS1475", rules([[course("CS1251")]]))],
      new Set(["CS1475", "CS1351"]),
      named({ CS1251: "هندسه البرمجيات 2", CS1351: "هندسة البرمجيات ٢" }),
    );
    expect(codesOf(draft)).toEqual([["CS1351"]]);
  });

  it("keeps the old number, flagged, unless exactly one course of its subject shares the name", () => {
    const cases: [Set<string>, Map<string, string>][] = [
      [new Set(["CS1446"]), named({ CS1344: "تطوير التطبيقات", CS1446: "تطوير تطبيقات الجوال" })],
      [new Set(["CS1446", "CS1390", "CS1490"]), named({ CS1344: "ندوة", CS1390: "ندوة", CS1490: "ندوة" })],
      [new Set(["CS1446", "IS1344"]), named({ CS1344: "تطوير التطبيقات", IS1344: "تطوير التطبيقات" })],
      [new Set(["CS1446"]), named({})],
    ];
    for (const [holds, titles] of cases) {
      const draft = normaliseBannerPrerequisites([entry("CS1446", rules([[course("CS1344")]]))], holds, titles);
      expect(codesOf(draft)).toEqual([["CS1344"]]);
      expect(draft.groups[0]!.needsReview).toBe(true);
      expect(draft.renumbered).toEqual([]);
    }
  });

  // Banner's rule for CS1241 offers CS151, which is CS1241's own old number.
  it("never makes a course require itself", () => {
    const draft = normaliseBannerPrerequisites(
      [entry("CS1241", rules([[course("CS151")]]))],
      new Set(["CS1241"]),
      named({ CS151: "البرمجة الشيئية", CS1241: "البرمجة الشيئية" }),
    );
    expect(codesOf(draft)).toEqual([["CS151"]]);
    expect(draft.groups[0]!.needsReview).toBe(true);
  });

  it("drops an old number offered beside the new one that carries its name", () => {
    const draft = normaliseBannerPrerequisites([entry("CS1474", rules([[course("CS1472"), course("CS1372")]]))], plan, security);
    expect(codesOf(draft)).toEqual([["CS1472"]]);
    expect(draft.groups[0]!.noteAr).toBeNull();
  });

  // IS401 carries IS1290's name and stands beside the seminar, IS1390, in
  // IS1497's rule, which asks for IS1290 as well. Renumbering it would leave
  // IS1290 alone meeting both. The 1447 IS plan holds no IS1390.
  it("never renumbers into a way round another requirement", () => {
    for (const seminar of [["IS1390"], []]) {
      const draft = normaliseBannerPrerequisites(
        [{ courseCode: "IS1497", rules: parseBannerPrerequisites(IS1497, "IS1497") }],
        new Set(["IS1497", "IS1235", "IS1321", "IS1330", "IS1290", ...seminar]),
        named({ IS401: "علاقات الأعمال", IS1290: "علاقات الأعمال", IS1390: "ندوة" }),
      );
      expect(codesOf(draft).at(-1)).toEqual(["IS1390", "IS401"]);
      expect(draft.groups.at(-1)!.needsReview).toBe(seminar.length === 0);
      expect(draft.renumbered).toEqual([]);
    }
  });

  // A held course is one a person has yet to settle: Banner's requirements
  // stay, and one nothing meets is added, so it is never shown as open.
  it("adds a requirement nothing meets to a held course, beside Banner's own", () => {
    const draft = normaliseBannerPrerequisites(
      [entry("CS1360", rules([[course("CS1312")]])), entry("CS1111", NONE)],
      plan,
      new Map(),
      new Set(["CS1360", "CS1111"]),
    );
    expect(codesOf(draft)).toEqual([["CS1312"], [], []]);
    expect(draft.groups[0]!.needsReview).toBe(false);
    for (const group of draft.groups.slice(1)) {
      expect(group).toMatchObject({ needsReview: true, minCompletedCredits: null, minLevel: null });
      expect(group.noteAr).toMatch(/قيد التحقق/);
    }
    expect(draft.groups.map((group) => group.courseCode)).toEqual(["CS1360", "CS1360", "CS1111"]);
    expect(draft.covered).toEqual(["CS1360", "CS1111"]);
  });

  // A ruling is a person's reading of a rule Banner prints without brackets.
  // The page says so, and says nothing about who: the site never names anyone.
  it("marks a ruling's requirements as a person's reading, without a name", () => {
    const parsed = parseBannerPrerequisites(IS1497, "IS1497");
    const holds = new Set(["IS1497", "IS1235", "IS1321", "IS1330", "IS1290", "IS1390"]);
    const draft = normaliseBannerPrerequisites([{ courseCode: "IS1497", rules: parsed }], holds);
    expect(draft.groups).toHaveLength(5);
    expect(draft.groups.every((group) => !group.needsReview)).toBe(true);
    for (const group of draft.groups) {
      expect(group.noteAr).toMatch(/2026-10-12/);
      expect(group.noteAr).not.toMatch(/Khalid|خالد/);
    }
  });
});
