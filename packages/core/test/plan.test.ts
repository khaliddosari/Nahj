// PLAN_PAGE_3 is captured verbatim out of `1447 CCIS first sem plan.pdf`
// page 3 (بكالوريوس علوم الحاسب), y 555..626, via pdfjs text items with
// foldSourceText already applied. It covers the two blocks that sit side by
// side on that band, ف١ on the right and ف٧ on the left, plus the column
// header they share. Item order is the PDF's own, which is grouped by font
// run and not by row: reconstructing rows from geometry is the job here.
import { describe, expect, it } from "vitest";
import { parsePlanPage, type PositionedText, readPlanHeader } from "../src/plan.js";

const PLAN_PAGE_3: PositionedText[] = [
  { text: "ف١", x: 501.4, y: 616.2, width: 15.8 },
  { text: "ف٧", x: 214.7, y: 616.2, width: 15.8 },
  { text: "٣", x: 380.3, y: 618.1, width: 5.6 },
  { text: "٣", x: 94.1, y: 618.1, width: 5.6 },
  { text: "١٠", x: 326.9, y: 618.1, width: 11.2 },
  { text: "٩", x: 41.8, y: 618.1, width: 5.6 },
  { text: "المقررات", x: 401.1, y: 623.3, width: 26.3 },
  { text: "المطلوبة", x: 402.6, y: 613.3, width: 24.8 },
  { text: "المقررات", x: 115, y: 623.3, width: 26.3 },
  { text: "المطلوبة", x: 116.4, y: 613.3, width: 24.8 },
  { text: "١", x: 587.1, y: 585.1, width: 5.3 },
  { text: "٢", x: 587.1, y: 571.6, width: 5.3 },
  { text: "٣", x: 585.4, y: 558.1, width: 5.3 },
  { text: "١", x: 300.9, y: 585.1, width: 5.3 },
  { text: "٢", x: 300.9, y: 571.6, width: 5.3 },
  { text: "٣", x: 299.2, y: 558.1, width: 5.3 },
  { text: "ريض١١١٢", x: 533.8, y: 585.1, width: 39.3 },
  { text: "عال١١١١", x: 534.7, y: 571.6, width: 33.6 },
  { text: "فيز١١٠٣", x: 526.3, y: 558.1, width: 31 },
  { text: "عال١٤٦١", x: 243.8, y: 585.1, width: 33.6 },
  { text: "عال١٤٧٢", x: 246.5, y: 571.6, width: 33.6 },
  { text: "عال١٤٩٥", x: 243.6, y: 558.1, width: 33.6 },
  { text: "التفاضل والتكامل التطبيقي ١", x: 388.9, y: 585.1, width: 90.5 },
  { text: "أساسيات الحوسبة والأخلاقيات", x: 383.5, y: 571.6, width: 95.2 },
  { text: "الفيزياء العامة", x: 412.6, y: 558.1, width: 43.8 },
  { text: "تعلم الآلة", x: 143.2, y: 585.1, width: 27.9 },
  { text: "أمن المعلومات", x: 138.5, y: 571.6, width: 45.8 },
  { text: "مشروع التخرج ١", x: 122.6, y: 558.1, width: 57 },
  { text: "٤", x: 337.9, y: 585.1, width: 5.3 },
  { text: "٣", x: 337.9, y: 571.6, width: 5.3 },
  { text: "٣", x: 337.9, y: 558.1, width: 5.3 },
  { text: "٣", x: 51.7, y: 585.1, width: 5.3 },
  { text: "٣", x: 51.7, y: 571.6, width: 5.3 },
  { text: "٣", x: 51.7, y: 558.1, width: 5.3 },
  { text: "م", x: 589.4, y: 597.7, width: 4 },
  { text: "م", x: 303.3, y: 597.7, width: 4 },
  { text: "رمز المقرر", x: 519, y: 597.7, width: 39.7 },
  { text: "رمز المقرر", x: 232.8, y: 597.7, width: 39.7 },
  { text: "الوحدات", x: 326.5, y: 597.7, width: 28.9 },
  { text: "الوحدات", x: 40.3, y: 597.7, width: 28.9 },
  { text: "الوحدات", x: 345.2, y: 618.8, width: 23.7 },
  { text: "الوحدات", x: 59, y: 618.8, width: 23.7 },
  { text: "اسم المقرر", x: 412.1, y: 597.7, width: 38.7 },
  { text: "اسم المقرر", x: 125.9, y: 597.7, width: 38.7 },
];

describe("parsePlanPage", () => {
  const blocks = parsePlanPage(PLAN_PAGE_3);

  it("finds both blocks on the band, and orders them right to left", () => {
    expect(blocks.map((b) => b.label)).toEqual(["ف١", "ف٧"]);
  });

  it("reads the level out of the block label", () => {
    expect(blocks.map((b) => b.level)).toEqual([1, 7]);
  });

  it("keeps each block's courses in the order the table lists them", () => {
    expect(blocks[0]!.courses.map((c) => c.code)).toEqual(["MATH1112", "CS1111", "PHYS1103"]);
    expect(blocks[1]!.courses.map((c) => c.code)).toEqual(["CS1461", "CS1472", "CS1495"]);
  });

  it("does not put a course from one table into the other", () => {
    for (const block of blocks) {
      expect(block.courses).toHaveLength(3);
    }
  });

  it("reads titles, credits and serials off the right columns", () => {
    expect(blocks[0]!.courses[0]).toEqual({
      serial: 1,
      rawCode: "ريض١١١٢",
      code: "MATH1112",
      titleAr: "التفاضل والتكامل التطبيقي ١",
      credits: 4,
    });
    expect(blocks[1]!.courses[2]).toEqual({
      serial: 3,
      rawCode: "عال١٤٩٥",
      code: "CS1495",
      titleAr: "مشروع التخرج ١",
      credits: 3,
    });
  });

  it("does not mistake a long title for the credits column", () => {
    // 'أساسيات الحوسبة والأخلاقيات' starts at x=383.5, further left than any
    // other title in its table, which is where a nearest-anchor rule breaks.
    const course = blocks[0]!.courses[1]!;
    expect(course.titleAr).toBe("أساسيات الحوسبة والأخلاقيات");
    expect(course.credits).toBe(3);
  });

  it("reads the totals the block header states", () => {
    expect(blocks[0]!.requiredCourses).toBe(3);
    expect(blocks[0]!.requiredCredits).toBe(10);
    expect(blocks[1]!.requiredCourses).toBe(3);
    expect(blocks[1]!.requiredCredits).toBe(9);
  });

  it("calls a level a block that requires everything it lists", () => {
    expect(blocks.map((b) => b.selection)).toEqual(["all", "all"]);
  });

  it("agrees with the totals, so the page reconciles", () => {
    for (const block of blocks) {
      expect(block.courses).toHaveLength(block.requiredCourses!);
      const sum = block.courses.reduce((t, c) => t + (c.credits ?? 0), 0);
      expect(sum).toBe(block.requiredCredits);
      expect(block.warnings).toEqual([]);
    }
  });
});

describe("parsePlanPage reconciliation", () => {
  it("warns when the rows do not add up to the required credits", () => {
    const tampered = PLAN_PAGE_3.map((i) =>
      i.x === 337.9 && i.y === 585.1 ? { ...i, text: "٢" } : i,
    );
    const block = parsePlanPage(tampered)[0]!;
    expect(block.warnings.join(" ")).toMatch(/credits/i);
  });

  it("warns when fewer rows parsed than the block requires", () => {
    const missing = PLAN_PAGE_3.filter((i) => i.text !== "فيز١١٠٣");
    const block = parsePlanPage(missing)[0]!;
    expect(block.warnings.join(" ")).toMatch(/course/i);
  });

  it("keeps a course whose subject is not in the alias map, with code null", () => {
    // سلا is not a subject any plan prints. ترخ used to stand here and no
    // longer can: it is one of the 25 non-CCIS prefixes the 1447 report does
    // print, so it now resolves. The row survives either way, which is the
    // property being tested.
    const foreign = PLAN_PAGE_3.map((i) =>
      i.text === "فيز١١٠٣" ? { ...i, text: "سلا١٣٢٠" } : i,
    );
    const course = parsePlanPage(foreign)[0]!.courses[2]!;
    expect(course.rawCode).toBe("سلا١٣٢٠");
    expect(course.code).toBe(null);
    expect(course.titleAr).toBe("الفيزياء العامة");
  });

  it("returns nothing rather than guessing when there is no column header", () => {
    const headerless = PLAN_PAGE_3.filter((i) => i.text !== "رمز المقرر");
    expect(parsePlanPage(headerless)).toEqual([]);
  });

  it("tolerates an empty page", () => {
    expect(parsePlanPage([])).toEqual([]);
  });
});

// 'اختياري-الأمن السيبراني' on page 1 lists five courses under a header
// reading المقررات المطلوبة ١ / الوحدات المطلوبة ٣. The document is stating
// a choice, not failing to add up: pick one of the five. Same shape as
// 'مقررات حرة لكلية الحاسب', which offers thirteen and requires three.
describe("elective pools", () => {
  const POOL_HEADER: PositionedText[] = [
    { text: "اختياري-الأمن السيبراني", x: 179, y: 249, width: 51 },
    { text: "المقررات", x: 115, y: 256, width: 26.3 },
    { text: "المطلوبة", x: 116, y: 246, width: 24.8 },
    { text: "١", x: 96, y: 251, width: 5.6 },
    { text: "الوحدات", x: 59, y: 252, width: 23.7 },
    { text: "٣", x: 40, y: 251, width: 5.6 },
    { text: "م", x: 303.3, y: 231, width: 4 },
    { text: "رمز المقرر", x: 232.8, y: 231, width: 39.7 },
    { text: "اسم المقرر", x: 125.9, y: 231, width: 38.7 },
    { text: "الوحدات", x: 40.3, y: 231, width: 28.9 },
  ];
  const row = (serial: string, code: string, title: string, y: number): PositionedText[] => [
    { text: serial, x: 300.9, y, width: 5.3 },
    { text: code, x: 244, y, width: 33.6 },
    { text: title, x: 140, y, width: 45 },
    { text: "٣", x: 51.7, y, width: 5.3 },
  ];
  const POOL: PositionedText[] = [
    ...POOL_HEADER,
    ...row("١", "عال١٤٧٣", "أمن نظم التشغيل", 218),
    ...row("٢", "عال١٤٧٤", "أمن شبكات الحاسب", 205),
    ...row("٣", "عال١٤٧٥", "أمن البرمجيات", 191),
    ...row("٤", "عال١٤٧٦", "التحليل الجنائي الرقمي", 178),
    ...row("٥", "عال١٤٧٧", "أمن التطبيقات", 164),
  ];

  const block = parsePlanPage(POOL)[0]!;

  it("reads the choice off the header instead of calling it a mismatch", () => {
    expect(block.selection).toBe("choose");
    expect(block.requiredCourses).toBe(1);
    expect(block.requiredCredits).toBe(3);
    expect(block.courses).toHaveLength(5);
  });

  it("does not warn, because listing more than you require is the point", () => {
    expect(block.warnings).toEqual([]);
  });

  it("warns when a choice costs more credits than the pool can offer", () => {
    const impossible = POOL.map((i) =>
      i.x === 40 && i.y === 251 ? { ...i, text: "٩٩" } : i,
    );
    expect(parsePlanPage(impossible)[0]!.warnings.join(" ")).toMatch(/only offer/i);
  });
});

// cs_studyplan-144710.pdf is an older export of the same report and lays its
// block headers out differently: the label reads 'المستوى :' and the totals
// are not where this parser looks. It must say so rather than report a clean
// reconciliation it never performed.
describe("a block header this parser cannot read", () => {
  const NO_TOTALS: PositionedText[] = [
    { text: "المستوى :", x: 501.4, y: 616.2, width: 30 },
    { text: "م", x: 589.4, y: 597.7, width: 4 },
    { text: "رمز المقرر", x: 519, y: 597.7, width: 39.7 },
    { text: "اسم المقرر", x: 412.1, y: 597.7, width: 38.7 },
    { text: "الوحدات", x: 326.5, y: 597.7, width: 28.9 },
    { text: "١", x: 587.1, y: 585.1, width: 5.3 },
    { text: "عال١١٤٠", x: 533.8, y: 585.1, width: 39.3 },
    { text: "مقدمة في برمجة الحاسب", x: 388.9, y: 585.1, width: 90.5 },
    { text: "٤", x: 337.9, y: 585.1, width: 5.3 },
  ];

  const block = parsePlanPage(NO_TOTALS)[0]!;

  it("still reads the rows", () => {
    expect(block.courses.map((c) => c.code)).toEqual(["CS1140"]);
  });

  it("reports that it has no totals rather than inventing them", () => {
    expect(block.selection).toBe("unknown");
    expect(block.requiredCourses).toBe(null);
    expect(block.requiredCredits).toBe(null);
  });

  it("does not claim the block reconciles, and does not claim it fails either", () => {
    expect(block.warnings).toEqual([]);
  });
});

// Captured from page 3 of `1447 CCIS first sem plan.pdf`, y > 630, in the
// presentation forms the PDF actually stores. The report puts six programmes
// in one file, so without this a course row does not know which catalog it
// belongs to, and catalog is (programme, admission year).
describe("readPlanHeader", () => {
  const HEADER: PositionedText[] = [
    { text: "ﺍﻟﺖﺤﺠﻩ ﺍﻟﺃﺤﺍﺳﻴﺔ", x: 295.2, y: 696, width: 78.8 },
    { text: "علوم الحاسب والمعلومات", x: 92, y: 757.9, width: 148.7 },
    { text: "الفصل الدراسي الأول ١٤٤٧", x: 74.2, y: 725.5, width: 134.1 },
    { text: "بكالوريوس علوم الحاسب", x: 368.5, y: 664, width: 114.9 },
    { text: "٤٦", x: 224.8, y: 644.5, width: 15.7 },
    { text: "١٣٥", x: 86.7, y: 644.5, width: 23.6 },
    { text: "إجمالي مقررات البرنامج", x: 182.4, y: 665.7, width: 94.2 },
    { text: "إجمالي وحدات البرنامج", x: 52.8, y: 665.7, width: 90.8 },
    { text: "القسم", x: 544.5, y: 661.8, width: 24.4 },
    { text: "بكا-عال حاسب", x: 387.7, y: 644.5, width: 66 },
    { text: "البرنامج", x: 543.2, y: 644.5, width: 36.8 },
  ];

  const header = readPlanHeader(HEADER)!;

  it("reads the programme code the report prints", () => {
    expect(header.programCode).toBe("بكا-عال حاسب");
  });

  it("reads the programme name", () => {
    expect(header.programNameAr).toBe("بكالوريوس علوم الحاسب");
  });

  it("reads the cohort year, which is never inferred from the clock", () => {
    expect(header.admissionYear).toBe(1447);
  });

  it("reads the programme totals, which are the page's own checksum", () => {
    expect(header.totalCourses).toBe(46);
    expect(header.totalCredits).toBe(135);
  });

  it("reads the college", () => {
    expect(header.collegeNameAr).toBe("علوم الحاسب والمعلومات");
  });

  it("returns null on a page with no programme header", () => {
    expect(readPlanHeader([{ text: "الوحدات", x: 40, y: 500, width: 29 }])).toBe(null);
  });
});
