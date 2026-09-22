// Turning parsed plan blocks into the rows migration 003 wants. The shapes
// below are the real ones from the 1447 report: a level that requires
// everything it lists, a departmental pool that requires 3 of 19, the
// college free electives at 3 of 13, and the university requirement blocks.
import { describe, expect, it } from "vitest";
import { normalisePlan } from "../src/catalog.js";
import { type PlanBlock, type PlanHeader } from "../src/plan.js";

const HEADER: PlanHeader = {
  programCode: "بكا-عال حاسب",
  programNameAr: "بكالوريوس علوم الحاسب",
  collegeNameAr: "علوم الحاسب والمعلومات",
  admissionYear: 1447,
  totalCourses: 46,
  totalCredits: 135,
};

function course(code: string, titleAr: string, credits: number) {
  return { serial: null, rawCode: code, code, titleAr, credits };
}

function block(partial: Partial<PlanBlock> & { label: string }): PlanBlock {
  return {
    level: null,
    requiredCourses: null,
    requiredCredits: null,
    selection: "unknown",
    courses: [],
    warnings: [],
    ...partial,
  };
}

const LEVEL_ONE = block({
  label: "ف١",
  level: 1,
  requiredCourses: 3,
  requiredCredits: 10,
  selection: "all",
  courses: [
    course("MATH1112", "التفاضل والتكامل التطبيقي ١", 4),
    course("CS1111", "أساسيات الحوسبة والأخلاقيات", 3),
    course("PHYS1103", "الفيزياء العامة", 3),
  ],
});

const DEPARTMENT_POOL = block({
  label: "علوم حاسب متطلبات اختيارية",
  requiredCourses: 3,
  requiredCredits: 9,
  selection: "choose",
  courses: [
    course("CS1424", "مقدمة في الروبوتات", 3),
    course("CS1445", "تطوير تطبيقات الويب", 3),
    course("CS1461", "تعلم الآلة", 3),
  ],
});

const FREE_ELECTIVES = block({
  label: "مقررات حرة لكلية الحاسب",
  requiredCourses: 3,
  requiredCredits: 6,
  selection: "choose",
  courses: [
    course("ترخ1320", "كتابة المحتوى التاريخي", 2),
    course("جمع1447", "التنمية الحضرية وأنسنة المدن", 2),
  ],
});

const UNIVERSITY = block({
  label: "متطلب جامعي اجباري",
  requiredCourses: 2,
  requiredCredits: 4,
  selection: "all",
  courses: [course("قرا1001", "القرآن الكريم", 2), course("نحو1001", "المهارات اللغوية", 2)],
});

describe("normalisePlan", () => {
  const draft = normalisePlan(HEADER, [LEVEL_ONE, DEPARTMENT_POOL, FREE_ELECTIVES, UNIVERSITY]);

  it("carries the catalog key, which is programme and admission year", () => {
    expect(draft.programCode).toBe("بكا-عال حاسب");
    expect(draft.admissionYear).toBe(1447);
  });

  it("lists every course once, whichever block it came from", () => {
    expect(draft.courses).toHaveLength(10);
    expect(new Set(draft.courses.map((c) => c.code)).size).toBe(10);
  });

  it("splits a code into the subject and number the course table stores", () => {
    const maths = draft.courses.find((c) => c.code === "MATH1112")!;
    expect(maths.subject).toBe("MATH");
    expect(maths.number).toBe("1112");
    expect(maths.titleAr).toBe("التفاضل والتكامل التطبيقي ١");
    expect(maths.credits).toBe(4);
  });

  it("splits an Arabic-subject code the same way", () => {
    const history = draft.courses.find((c) => c.code === "ترخ1320")!;
    expect(history.subject).toBe("ترخ");
    expect(history.number).toBe("1320");
  });

  it("makes a level into direct requirements, carrying the level number", () => {
    const required = draft.requirements.filter((r) => r.kind === "program_required");
    expect(required.map((r) => r.courseCode)).toEqual(["MATH1112", "CS1111", "PHYS1103"]);
    expect(required.every((r) => r.level === 1)).toBe(true);
  });

  it("makes a choose block into a pool rather than into requirements", () => {
    expect(draft.requirements.map((r) => r.courseCode)).not.toContain("CS1424");
    const pool = draft.pools.find((p) => p.nameAr === "علوم حاسب متطلبات اختيارية")!;
    expect(pool.chooseCount).toBe(3);
    expect(pool.minCredits).toBe(9);
    expect(pool.courseCodes).toEqual(["CS1424", "CS1445", "CS1461"]);
  });

  it("classifies the departmental pool as a programme elective", () => {
    expect(draft.pools.find((p) => p.nameAr.includes("متطلبات اختيارية"))!.kind).toBe(
      "program_elective",
    );
  });

  it("classifies the college pool as a free elective", () => {
    expect(draft.pools.find((p) => p.nameAr.includes("مقررات حرة"))!.kind).toBe("free_elective");
  });

  it("classifies a university block as a university requirement", () => {
    const university = draft.requirements.filter((r) => r.kind === "university_required");
    expect(university.map((r) => r.courseCode)).toEqual(["قرا1001", "نحو1001"]);
  });

  it("reconciles the courses it produced against the programme total", () => {
    // 46 stated, 10 in this fixture, so it must say so rather than stay quiet.
    expect(draft.warnings.join(" ")).toMatch(/46/);
  });
});

describe("normalisePlan refuses to guess", () => {
  it("leaves a block it cannot classify unassigned, and says which", () => {
    const draft = normalisePlan(HEADER, [
      block({
        label: "مسار جديد لم يره أحد",
        requiredCourses: 1,
        requiredCredits: 2,
        selection: "choose",
        courses: [course("اصل1001", "مقاصد الشريعة", 2)],
      }),
    ]);
    expect(draft.pools[0]!.kind).toBe(null);
    expect(draft.warnings.join(" ")).toMatch(/مسار جديد/);
  });

  // The four pools below carry no متطلب جامعي in their names, so nothing in
  // the label says what they are. The document says it elsewhere: the older
  // export of the same report heads them المستوى : متطلب ١ through متطلب ٤,
  // and heads the fifth متطلب ٥ whose name is متطلب جامعي ٥. One series, so
  // the first four are university requirements as much as the fifth is.
  // Read off the document rather than inferred from the course subjects.
  it("classifies the four named university pools from the series they belong to", () => {
    const labels = [
      "المعارف والقيم الاسلامية",
      "قيم تاريخية ووطنية واجتماعية",
      "المهارات المهنية وسوق العمل",
      "المهارات التواصلية والشخصية",
    ];
    for (const label of labels) {
      const draft = normalisePlan(HEADER, [
        block({
          label,
          requiredCourses: 1,
          requiredCredits: 2,
          selection: "choose",
          courses: [course("اصل1001", "مقاصد الشريعة", 2)],
        }),
      ]);
      expect(draft.pools[0]!.kind).toBe("university_required");
      expect(draft.warnings.join(" ")).not.toMatch(/does not say which kind/);
    }
  });

  it("reads اختيارية through a hamza, since الإختيارية is the same word", () => {
    const draft = normalisePlan(HEADER, [
      block({
        label: "نظم معلومات الإختيارية",
        requiredCourses: 3,
        requiredCredits: 9,
        selection: "choose",
        courses: [course("IS1460", "موضوع", 3)],
      }),
    ]);
    expect(draft.pools[0]!.kind).toBe("program_elective");
  });

  it("drops a course row whose subject never resolved, and says so", () => {
    const draft = normalisePlan(HEADER, [
      block({
        label: "ف١",
        level: 1,
        selection: "all",
        requiredCourses: 1,
        requiredCredits: 3,
        courses: [{ serial: null, rawCode: "سلا١٣٢٠", code: null, titleAr: "مقرر", credits: 2 }],
      }),
    ]);
    expect(draft.courses).toEqual([]);
    expect(draft.warnings.join(" ")).toMatch(/سلا/);
  });

  it("keeps a block whose selection was never established out of both lists", () => {
    const draft = normalisePlan(HEADER, [
      block({ label: "ف١", level: 1, courses: [course("CS1111", "مقرر", 3)] }),
    ]);
    expect(draft.requirements).toEqual([]);
    expect(draft.pools).toEqual([]);
    expect(draft.warnings.join(" ")).toMatch(/states no totals/);
  });

  it("tolerates a programme with no blocks", () => {
    const draft = normalisePlan(HEADER, []);
    expect(draft.courses).toEqual([]);
    expect(draft.requirements).toEqual([]);
  });
});
