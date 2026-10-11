// These strings are the shapes that actually appear in CCIS plan tables. The
// rule the tests encode: anything we cannot parse must end up in
// `unparsed`, never silently dropped. A dropped prerequisite means telling
// a student they are eligible for a course they cannot register for.
import { describe, expect, it } from "vitest";
import { BANNER_SUBJECT_LIST } from "../src/banner-subjects.js";
import { isOk, parsePrerequisites } from "../src/prereq.js";
import { bannerSubject, canonicalSubject, courseCode } from "../src/subjects.js";

describe("subject mapping", () => {
  // Verified against the 1447 CCIS plan by counting which prefix dominates
  // each program's section: تال under بكالوريوس تقنية المعلومات, نال under
  // نظم معلومات, عال under علوم الحاسب. Confirmed by Khalid. These are the
  // codes the plans actually use; نظم and تقن are the department words.
  it("maps the CCIS program prefixes", () => {
    expect(canonicalSubject("عال")).toBe("CS");
    expect(canonicalSubject("نال")).toBe("IS");
    expect(canonicalSubject("تال")).toBe("IT");
  });

  it("maps the service subjects that CCIS plans depend on", () => {
    expect(canonicalSubject("ريض")).toBe("MATH");
    expect(canonicalSubject("احص")).toBe("STAT");
    expect(canonicalSubject("فيز")).toBe("PHYS");
    expect(canonicalSubject("نجل")).toBe("ENG");
  });

  it("resolves the real codes seen in the plan", () => {
    expect(courseCode("تال", "1410")).toBe("IT1410");
    expect(courseCode("نال", "1460")).toBe("IS1460");
    expect(courseCode("احص", "1011")).toBe("STAT1011");
    expect(courseCode("فيز", "1103")).toBe("PHYS1103");
  });

  it("passes Latin codes through", () => {
    expect(canonicalSubject("CS")).toBe("CS");
    expect(canonicalSubject("cs")).toBe("CS");
  });

  it("keeps unknown Latin codes usable", () => {
    expect(canonicalSubject("PHYS")).toBe("PHYS");
  });

  it("rejects unknown Arabic prefixes", () => {
    expect(canonicalSubject("زززز")).toBeNull();
  });

  it("assembles a course code", () => {
    expect(courseCode("عال", "1110")).toBe("CS1110");
    expect(courseCode("CS", "140")).toBe("CS140");
  });
});

describe("empty cases", () => {
  it.each([null, "", "-", "لا يوجد", "لايوجد", "none", "N/A"])(
    "treats %s as no prerequisite",
    (value) => {
      const parsed = parsePrerequisites(value);
      expect(parsed.groups).toEqual([]);
      expect(parsed.unparsed).toBeNull();
    },
  );

  // "No prerequisite" is a rule we read successfully, not one we failed to
  // read. Both parse to zero groups, so anything distinguishing them has to
  // look at `unparsed`. A normaliser writing `needs_review = !isOk(...)`
  // would otherwise queue every unrestricted course for human review, and a
  // queue that is mostly false positives stops being read at all.
  it.each([null, "", "-", "لا يوجد", "none"])("reports %s as read, not as review", (value) => {
    expect(isOk(parsePrerequisites(value))).toBe(true);
  });
});

describe("single", () => {
  it("parses an Arabic code", () => {
    const parsed = parsePrerequisites("عال 1110");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
    expect(isOk(parsed)).toBe(true);
  });

  it("parses without a space", () => {
    const parsed = parsePrerequisites("عال1110");
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
  });

  it("parses a Latin code", () => {
    const parsed = parsePrerequisites("CS 140");
    expect(parsed.groups[0]!.options).toEqual(["CS140"]);
  });

  it("parses Arabic digits", () => {
    const parsed = parsePrerequisites("عال ١١١٠");
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
  });
});

describe("AND", () => {
  it("splits on +", () => {
    const parsed = parsePrerequisites("عال 1110 + عال 1120");
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
    expect(parsed.groups[1]!.options).toEqual(["CS1120"]);
  });

  it("splits on و", () => {
    const parsed = parsePrerequisites("عال 1110 و عال 1120");
    expect(parsed.groups).toHaveLength(2);
  });

  it("splits on a comma", () => {
    const parsed = parsePrerequisites("عال 1110، عال 1120");
    expect(parsed.groups).toHaveLength(2);
  });
});

describe("OR", () => {
  it("splits on أو", () => {
    const parsed = parsePrerequisites("عال 1110 أو عال 1130");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.options).toEqual(["CS1110", "CS1130"]);
  });

  it("splits on او without the hamza", () => {
    const parsed = parsePrerequisites("عال 1110 او عال 1130");
    expect(parsed.groups[0]!.options).toEqual(["CS1110", "CS1130"]);
  });

  it("splits on a slash", () => {
    const parsed = parsePrerequisites("عال 1110 / عال 1130");
    expect(parsed.groups[0]!.options).toEqual(["CS1110", "CS1130"]);
  });
});

describe("mixed", () => {
  it("handles an AND of ORs", () => {
    // نال, not نظم. This fixture used the department word until the 1447 plan
    // showed which prefix the codes actually carry.
    const parsed = parsePrerequisites("عال 1110 أو عال 1130 + نال 2210");
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.groups[0]!.options).toEqual(["CS1110", "CS1130"]);
    expect(parsed.groups[1]!.options).toEqual(["IS2210"]);
  });

  // The department words are not course-code prefixes, so a cell using one is
  // something we have not seen and must not silently resolve. Flagging beats
  // inventing IS2210 out of a token no plan uses.
  it("flags a department word used where a code prefix belongs", () => {
    const parsed = parsePrerequisites("نظم 2210");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).toContain("نظم 2210");
  });
});

describe("thresholds", () => {
  it("reads a credit-hours rule", () => {
    const parsed = parsePrerequisites("اجتياز 90 ساعة");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.minCredits).toBe(90.0);
    expect(parsed.groups[0]!.options).toEqual([]);
  });

  it("reads a bare credit-hours rule", () => {
    const parsed = parsePrerequisites("90 ساعة معتمدة");
    expect(parsed.groups[0]!.minCredits).toBe(90.0);
  });

  it("reads a level rule", () => {
    const parsed = parsePrerequisites("المستوى 6");
    expect(parsed.groups[0]!.minLevel).toBe(6);
  });

  it("does not read a course number as credit hours", () => {
    // 'عال 1110' contains digits that could be mistaken for an hour
    // threshold. It must not be.
    const parsed = parsePrerequisites("عال 1110");
    expect(parsed.groups[0]!.minCredits).toBeNull();
  });

  it("combines a credit rule with a course", () => {
    const parsed = parsePrerequisites("عال 1110 + اجتياز 90 ساعة");
    expect(parsed.groups).toHaveLength(2);
    const codes = parsed.groups.map((g) => g.options);
    expect(codes).toContainEqual(["CS1110"]);
    expect(parsed.groups.some((g) => g.minCredits === 90.0)).toBe(true);
  });
});

describe("unparseable", () => {
  it("flags free text instead of dropping it", () => {
    const parsed = parsePrerequisites("موافقة القسم");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).not.toBeNull();
    expect(isOk(parsed)).toBe(false);
  });

  it("flags the remainder of a partial parse", () => {
    const parsed = parsePrerequisites("عال 1110 + موافقة المرشد الأكاديمي");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
    expect(parsed.unparsed).not.toBeNull();
    expect(isOk(parsed)).toBe(false);
  });
});

describe("nothing is dropped silently", () => {
  // Each of these used to parse "cleanly" with a requirement missing from the
  // result. The parser must report the clause so the row reaches review.
  it.each([
    "عال 1110 مع عال 1120",
    "عال 1110 أو موافقة القسم",
    "عال 1110 أو خخخ 2220",
  ])("flags the part it could not read in %s", (cell) => {
    const parsed = parsePrerequisites(cell);
    expect(isOk(parsed)).toBe(false);
    expect(parsed.unparsed).not.toBeNull();
  });

  it("keeps the original text so a human can read the rule", () => {
    // Two codes joined by a connector we do not know: keeping CS1110 as a
    // required group would assert an AND we cannot justify, so the clause is
    // held whole for review instead.
    const parsed = parsePrerequisites("عال 1110 مع عال 1120");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).toContain("عال 1110 مع عال 1120");
  });

  it("keeps a readable alternative alongside an unreadable one", () => {
    const parsed = parsePrerequisites("عال 1110 أو موافقة القسم");
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
    expect(parsed.unparsed).not.toBeNull();
  });

  it("flags a grade qualifier rather than dropping it", () => {
    // PrereqGroup cannot express a minimum grade, so parsing this to a bare
    // CS1110 would tell a student with a D that they are eligible.
    const parsed = parsePrerequisites("عال 1110 بتقدير C على الأقل");
    expect(isOk(parsed)).toBe(false);
  });

  it("flags a course code juxtaposed with a level rule", () => {
    // Reading this as OR told a level 7 student they were eligible without
    // CS1110. Reading it as AND would be an equally unfounded guess.
    const parsed = parsePrerequisites("عال 1110 المستوى 6");
    expect(isOk(parsed)).toBe(false);
    expect(parsed.groups).toEqual([]);
  });

  it("keeps an explicit OR of a course and a threshold as an OR", () => {
    const parsed = parsePrerequisites("عال 1110 أو اجتياز 90 ساعة");
    expect(isOk(parsed)).toBe(true);
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.options).toEqual(["CS1110"]);
    expect(parsed.groups[0]!.minCredits).toBe(90);
  });

  it("reads a credit threshold whose number is long enough to look like a course", () => {
    expect(parsePrerequisites("اجتياز 120 ساعة").groups[0]!.minCredits).toBe(120);
  });

  it("reads the ya spelling of the level rule", () => {
    expect(parsePrerequisites("المستوي 6").groups[0]!.minLevel).toBe(6);
  });

  it("treats an irregularly spaced empty cell as empty", () => {
    const parsed = parsePrerequisites("لا  يوجد");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).toBeNull();
  });
});

// The ABET syllabi write "no prerequisite" as a sentence, and neither
// document is consistent about it. These five spellings are every form the
// two of them actually contain.
describe("the English ways of saying there is no prerequisite", () => {
  for (const cell of [
    "No pre-requisites",
    "No co-requisites",
    "No Co-requisites",
    "No co-requisite",
    "Noco-requisites",
    "None",
  ]) {
    it(`reads ${JSON.stringify(cell)} as an empty rule set`, () => {
      expect(parsePrerequisites(cell)).toEqual({ groups: [], unparsed: null });
    });
  }

  it("does not swallow a longer sentence that merely starts that way", () => {
    // The pattern is anchored, so this is still read as a requirement rather
    // than as an empty cell. Here that happens to be right: the sentence does
    // require CS 1140.
    const parsed = parsePrerequisites("No pre-requisites are needed beyond CS 1140");
    expect(parsed.groups.map((g) => g.options)).toEqual([["CS1140"]]);
  });

  it("sends a sentence it cannot read to review rather than calling it empty", () => {
    const parsed = parsePrerequisites("No pre-requisites listed, ask the department");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).not.toBe(null);
  });
});

// The syllabi abbreviate the service subjects the Arabic plans spell in
// Arabic, and the course numbers corroborate each other across the two
// documents: the 1447 plan lists احص١٠١١ and فيز١١٠٤, and the 1445 syllabi
// require STA 1011 and PHY 1104 for the same courses. Same subject, same
// number, two alphabets.
describe("the Latin abbreviations the ABET syllabi use", () => {
  it("maps STA to the same subject as احص", () => {
    expect(canonicalSubject("STA")).toBe(canonicalSubject("احص"));
    expect(courseCode("STA", "1011")).toBe("STAT1011");
  });

  it("maps PHY to the same subject as فيز", () => {
    expect(canonicalSubject("PHY")).toBe(canonicalSubject("فيز"));
    expect(courseCode("PHY", "1104")).toBe("PHYS1104");
  });

  it("agrees with ريض on MATH, which already matched", () => {
    expect(canonicalSubject("MATH")).toBe(canonicalSubject("ريض"));
  });

  it("gives one course one code whichever document it came from", () => {
    expect(parsePrerequisites("STA 1011").groups[0]!.options).toEqual(["STAT1011"]);
    expect(parsePrerequisites("احص ١٠١١").groups[0]!.options).toEqual(["STAT1011"]);
  });
});

// A dash between two course codes is an AND separator. A dash on its own is
// how a plan cell says there is no prerequisite, and NO_PREREQ holds three
// kinds of it. Those two never collide, because one has a code either side
// and the other has no code at all, so the rewrite below is limited to cells
// that are nothing but codes joined by dashes.
describe("a dash joining two course codes", () => {
  // All five are real cells from ABET_Course_Syllabi_Transit_Plan.pdf.
  const cases: [string, string[][]][] = [
    ["CS 151 – CS 114", [["CS151"], ["CS114"]]],
    ["CS 114 - STA 111", [["CS114"], ["STAT111"]]],
    ["CS 125 - PHY 104", [["CS125"], ["PHYS104"]]],
    ["CS 252 - CS 205", [["CS252"], ["CS205"]]],
    ["CS 125 – CS 252", [["CS125"], ["CS252"]]],
  ];
  for (const [cell, expected] of cases) {
    it(`reads ${JSON.stringify(cell)} as an AND`, () => {
      const parsed = parsePrerequisites(cell);
      expect(parsed.unparsed).toBe(null);
      expect(parsed.groups.map((g) => g.options)).toEqual(expected);
    });
  }

  it("still reads a lone dash as no prerequisite", () => {
    for (const dash of ["-", "--", "—", "–", " - "]) {
      expect(parsePrerequisites(dash)).toEqual({ groups: [], unparsed: null });
    }
  });

  it("does not rewrite a dash that has no code on both sides", () => {
    // One requirement, not two: the dash here separates a code from prose,
    // so the rewrite must not fire and manufacture a second group.
    const parsed = parsePrerequisites("CS 1140 - with departmental approval");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.options).toEqual(["CS1140"]);
  });

  it("handles three codes chained by dashes", () => {
    const parsed = parsePrerequisites("CS 114 - CS 151 - CS 205");
    expect(parsed.groups.map((g) => g.options)).toEqual([["CS114"], ["CS151"], ["CS205"]]);
  });
});

// The 25 prefixes below are every non-CCIS subject in the 1447 report, with
// the counts they were observed at. They are the university requirements and
// the free electives, and the free electives are the product: a CS student
// picks 3 of 13 from مقررات حرة لكلية الحاسب.
//
// They map to themselves. No Latin rendering of any of them appears in any
// document we hold, so inventing one (HIST for ترخ, SOC for جمع) would be
// precisely the plausible-and-wrong failure this file exists to prevent, and
// a course keyed on an invented code is a course no other source can match.
// The Arabic prefix is what every source actually prints.
describe("the non-CCIS subjects the 1447 plan lists", () => {
  it("resolves the seven subjects the CS free electives are drawn from", () => {
    expect(courseCode("ترخ", "1320")).toBe("ترخ1320");
    expect(courseCode("جغر", "1104")).toBe("جغر1104");
    expect(courseCode("جمع", "1447")).toBe("جمع1447");
    expect(courseCode("خدم", "1217")).toBe("خدم1217");
    expect(courseCode("صحف", "1101")).toBe("صحف1101");
    expect(courseCode("علق", "1308")).toBe("علق1308");
    expect(courseCode("نفس", "1308")).toBe("نفس1308");
  });

  it("resolves the university-requirement subjects", () => {
    for (const subject of ["قرا", "نحو", "اصل", "سنه", "عقد", "فقه", "ثقف", "ادت", "دار", "رحب", "مال", "ادب", "حيا", "ذاع", "اصت", "بلغ", "نهج", "حسب"]) {
      expect(canonicalSubject(subject)).toBe(subject);
    }
  });

  it("still refuses an Arabic prefix nobody has seen in a plan", () => {
    expect(canonicalSubject("سلا")).toBe(null);
    expect(courseCode("سلا", "1101")).toBe(null);
  });

  it("does not disturb the CCIS subjects", () => {
    expect(canonicalSubject("عال")).toBe("CS");
    expect(canonicalSubject("احص")).toBe("STAT");
  });
});

// Khalid, 2026-10-12: Nahj covers every college, so a subject read from a
// structured Banner field (the subject column of its course and section
// listings and of its prerequisite table) is accepted if Banner's own list
// prints it. Free text is not given the same trust, because a few Banner
// subjects are also words plan prose uses for something else.
describe("the subjects Banner's own list prints", () => {
  it("are all accepted from a structured Banner field, mapping to themselves", () => {
    expect(BANNER_SUBJECT_LIST).toHaveLength(152);
    expect(new Set(BANNER_SUBJECT_LIST.map((subject) => subject.code)).size).toBe(152);
    for (const { code } of BANNER_SUBJECT_LIST) expect(bannerSubject(code), code).not.toBeNull();
    expect(bannerSubject("تسق")).toBe("تسق");
    expect(bannerSubject("سلا")).toBe("سلا");
  });

  it("keep a plan's Latin form for the subjects it already had one for", () => {
    for (const [code, latin] of [["عال", "CS"], ["نال", "IS"], ["تال", "IT"], ["ريض", "MATH"], ["احص", "STAT"], ["فيز", "PHYS"], ["نجل", "ENG"]] as const) {
      expect(BANNER_SUBJECT_LIST.some((subject) => subject.code === code)).toBe(true);
      expect(bannerSubject(code)).toBe(latin);
    }
  });

  it("still refuse a prefix that neither a plan nor Banner's list has", () => {
    expect(bannerSubject("ضضض")).toBe(null);
  });

  // نظم is الأنظمة in Banner and "نظم معلومات" in a CCIS plan note. Resolving it
  // in a prerequisite cell would turn an information-systems course into a law
  // course without a sound, so free text keeps refusing it.
  it("are not accepted from free text just for being listed", () => {
    expect(BANNER_SUBJECT_LIST).toContainEqual({ code: "نظم", description: "الأنظمة" });
    expect(bannerSubject("نظم")).toBe("نظم");
    expect(canonicalSubject("نظم")).toBeNull();
    expect(canonicalSubject("تقن")).toBeNull();
    expect(canonicalSubject("سلا")).toBeNull();
    expect(courseCode("نظم", "2210")).toBeNull();
    expect(parsePrerequisites("نظم 2210").groups).toEqual([]);
  });
});

// The 1447 two-semester sheet writes every subject in Latin and prints the
// Arabic course name beside it, which is what lets each pairing be checked
// rather than guessed: match the two documents on the Arabic title, and the
// course numbers either agree or they do not. Over the 53 courses in that
// sheet they agree every time, 41 of them matching on title as well.
describe("the Latin subjects the 1447 schedule sheet uses", () => {
  it("maps MAT to the same subject as ريض", () => {
    // MAT 1112, 1113 and 1227 line up with ريض١١١٢, ريض١١١٣ and ريض١٢٢٧.
    // The ABET syllabi spell the same subject MATH, which already mapped.
    expect(canonicalSubject("MAT")).toBe(canonicalSubject("ريض"));
    expect(courseCode("MAT", "1227")).toBe("MATH1227");
  });

  it("maps the university-requirement subjects it prints in Latin", () => {
    // Each matched on an identical Arabic title and an identical number:
    // QUR 1001 القرآن الكريم, COM 1001 مهارات الاتصال, ARB 1001 المهارات اللغوية.
    expect(canonicalSubject("QUR")).toBe(canonicalSubject("قرا"));
    expect(canonicalSubject("COM")).toBe(canonicalSubject("ذاع"));
    expect(canonicalSubject("ARB")).toBe(canonicalSubject("نحو"));
    expect(courseCode("QUR", "1001")).toBe("قرا1001");
  });

  it("keeps ENG where it already was, since نجل already maps there", () => {
    expect(courseCode("ENG", "1001")).toBe("ENG1001");
    expect(canonicalSubject("نجل")).toBe("ENG");
  });

  it("still refuses a Latin prefix that means nothing here", () => {
    // Three letters and unknown is passed through as itself, which is the
    // documented behaviour for Latin; it is an Arabic prefix that gets
    // rejected. This guards the distinction rather than the value.
    expect(canonicalSubject("ZZZ")).toBe("ZZZ");
    expect(canonicalSubject("سلا")).toBe(null);
  });
});
