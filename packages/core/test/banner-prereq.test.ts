// Banner's own prerequisite table is what registration checks, so it is the
// strongest source P1 can have, and the one place a rule can say "this plan's
// course or the old plan's" (1492 or 1495, the graduation project either
// way). The first fixture is a real response, verbatim. The rest are built
// from its exact row markup with one thing changed, and say what changed.
import { describe, expect, it } from "vitest";

import { parseBannerPrerequisites } from "../src/banner-prereq.js";
import { BANNER_SUBJECT_LIST } from "../src/banner-subjects.js";
import { bannerSubject } from "../src/subjects.js";
import { CS1322, CS1360, IS1290 } from "./banner-fixtures.js";

const REAL = `<section aria-labelledby="preReqs">
    <h3>المتطلبات السابقة للدليل</h3>


            <table class="basePreqTable">
                <thead>
                <tr>
                    <th>و / أو</th>
                    <th></th>
                    <th>الاختبار</th>
                    <th>النتيجة</th>
                    <th>المادة</th>
                    <th>رقم المقرر</th>
                    <th>المرحلة</th>
                    <th>الدرجة</th>
                    <th></th>
                </tr>
                </thead>
                <tbody>

                    <tr>

                            <td></td>

                        <td></td>
                        <td></td>
                        <td></td>
                        <td>علوم الحاسب</td>
                        <td>1492</td>
                        <td>الجامعية</td>
                        <td>60</td>
                        <td></td>
                    </tr>

                    <tr>

                            <td>أو</td>

                        <td></td>
                        <td></td>
                        <td></td>
                        <td>علوم الحاسب</td>
                        <td>1495</td>
                        <td>الجامعية</td>
                        <td>60</td>
                        <td></td>
                    </tr>

                </tbody>
            </table>






        <h3>المتطلبات السابقة حسب البرنامج</h3>

            لا توجد معلومات عن متطلبات سابقة.


</section>`;

const HEAD = `<thead><tr><th>و / أو</th><th></th><th>الاختبار</th><th>النتيجة</th><th>المادة</th>
  <th>رقم المقرر</th><th>المرحلة</th><th>الدرجة</th><th></th></tr></thead>`;

interface Row {
  join?: string;
  open?: string;
  test?: string;
  score?: string;
  subject?: string;
  number?: string;
  grade?: string;
  close?: string;
}

function row(r: Row): string {
  return `<tr><td>${r.join ?? ""}</td><td>${r.open ?? ""}</td><td>${r.test ?? ""}</td>
    <td>${r.score ?? ""}</td><td>${r.subject ?? ""}</td><td>${r.number ?? ""}</td>
    <td>الجامعية</td><td>${r.grade ?? ""}</td><td>${r.close ?? ""}</td></tr>`;
}

function page(rows: Row[], programme = "لا توجد معلومات عن متطلبات سابقة."): string {
  return `<section aria-labelledby="preReqs"><h3>المتطلبات السابقة للدليل</h3>
    <table class="basePreqTable">${HEAD}<tbody>${rows.map(row).join("")}</tbody></table>
    <h3>المتطلبات السابقة حسب البرنامج</h3>${programme}</section>`;
}

const cs = (number: string, extra: Partial<Row> = {}): Row => ({
  subject: "علوم الحاسب",
  number,
  grade: "60",
  ...extra,
});

const codes = (groups: readonly { readonly options: readonly { readonly code: string | null }[] }[] | null) =>
  groups?.map((group) => group.options.map((option) => option.code));

describe("a real Banner prerequisite response", () => {
  const parsed = parseBannerPrerequisites(REAL);

  it("reads the two rows as one requirement, either course satisfying it", () => {
    expect(parsed.catalog.state).toBe("rules");
    expect(codes(parsed.catalog.groups)).toEqual([["CS1492", "CS1495"]]);
  });

  // Kept as printed. What 60 means on Imam's scale is a fact about the
  // university that nothing here has a source for yet.
  it("keeps each course's minimum grade exactly as Banner printed it", () => {
    expect(parsed.catalog.groups![0]!.options.map((option) => option.minGrade)).toEqual(["60", "60"]);
  });

  it("reads the programme section's sentence as Banner stating none", () => {
    expect(parsed.programme.state).toBe("none");
  });
});

describe("how the rows combine", () => {
  it("makes each و its own requirement", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111"), cs("1100", { join: "و" })]));
    expect(codes(parsed.catalog.groups)).toEqual([["CS1111"], ["CS1100"]]);
  });

  it("reads a bracketed أو inside a و", () => {
    // (CS1111 or CS1100) and CS1140
    const parsed = parseBannerPrerequisites(
      page([cs("1111", { open: "(" }), cs("1100", { join: "أو", close: ")" }), cs("1140", { join: "و" })]),
    );
    expect(codes(parsed.catalog.groups)).toEqual([["CS1111", "CS1100"], ["CS1140"]]);
  });

  // (A and B) or C is exactly (A or C) and (B or C). The rewrite is a
  // boolean identity, not a reading of intent.
  it("rewrites a bracketed و inside a أو into requirements that mean the same", () => {
    const parsed = parseBannerPrerequisites(
      page([cs("1111", { open: "(" }), cs("1100", { join: "و", close: ")" }), cs("1140", { join: "أو" })]),
    );
    expect(codes(parsed.catalog.groups)).toEqual([
      ["CS1111", "CS1140"],
      ["CS1100", "CS1140"],
    ]);
  });

  // A or B and C means two different things depending on which binds
  // first, and nothing on the page says which Banner does. P1: kept for a
  // human, never read either way.
  it("refuses to choose when و and أو mix without brackets", () => {
    const parsed = parseBannerPrerequisites(
      page([cs("1111"), cs("1100", { join: "أو" }), cs("1140", { join: "و" })]),
    );
    expect(parsed.catalog.state).toBe("unreadable");
    expect(parsed.catalog.groups).toBeNull();
    expect(parsed.catalog.expression).toContain("1140");
  });

  it("refuses brackets that do not balance", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111", { open: "(" }), cs("1100", { join: "و" })]));
    expect(parsed.catalog.state).toBe("unreadable");
  });
});

describe("what a row can name", () => {
  it("keeps a subject it cannot name as a course with no code, and says so", () => {
    const parsed = parseBannerPrerequisites(page([{ subject: "مادة لم تُرَ", number: "1001", grade: "60" }]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ code: null, subject: "مادة لم تُرَ" });
    expect(parsed.catalog.warnings.join(" ")).toMatch(/مادة لم تُرَ/);
  });

  it("reads a test score as a condition of its own", () => {
    const parsed = parseBannerPrerequisites(page([{ test: "اختبار تحديد المستوى", score: "70" }]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({
      kind: "test",
      test: "اختبار تحديد المستوى",
      minScore: "70",
      code: null,
    });
  });

  it("reads a course number written in Arabic-Indic digits", () => {
    const parsed = parseBannerPrerequisites(page([cs("١٤٩٢")]));
    expect(codes(parsed.catalog.groups)).toEqual([["CS1492"]]);
  });
});

describe("pages that say less", () => {
  it("reads both sections stating none", () => {
    const parsed = parseBannerPrerequisites(
      `<section aria-labelledby="preReqs"><h3>المتطلبات السابقة للدليل</h3>
        لا توجد معلومات عن متطلبات سابقة.
        <h3>المتطلبات السابقة حسب البرنامج</h3>
        لا توجد معلومات عن متطلبات سابقة.</section>`,
    );
    expect(parsed.catalog.state).toBe("none");
    expect(parsed.programme.state).toBe("none");
  });

  // A layout this parser has not seen is reported, never read as no rules.
  it("calls a table with columns it does not know unreadable", () => {
    const parsed = parseBannerPrerequisites(
      `<section><h3>المتطلبات السابقة للدليل</h3><table><thead><tr><th>عمود</th></tr></thead>
        <tbody><tr><td>شيء</td></tr></tbody></table>
        <h3>المتطلبات السابقة حسب البرنامج</h3>لا توجد معلومات عن متطلبات سابقة.</section>`,
    );
    expect(parsed.catalog.state).toBe("unreadable");
  });

  it("calls a page missing a section unreadable rather than empty", () => {
    expect(parseBannerPrerequisites("<section></section>").catalog.state).toBe("unreadable");
  });
});

// Banner names a prerequisite course by its subject description. Each pair
// below was printed in a real response, and each code is the one Banner's own
// subject list gives that description, so none of them is a guess.
describe("naming the subjects a rule uses", () => {
  const seen: readonly (readonly [string, string, string])[] = [
    ["علوم الحاسب", "1111", "CS1111"],
    ["نظم المعلومات", "1130", "IS1130"],
    ["تقنية المعلومات", "1110", "IT1110"],
    ["الرياضيات", "1227", "MATH1227"],
    ["إحصاء", "1011", "STAT1011"],
    ["الفيزياء", "1104", "PHYS1104"],
    ["محاسبة", "1250", "حسب1250"],
    ["التمويل والإستثمار", "300", "مال300"],
    ["تسويق", "301", "تسق301"],
  ];

  it.each(seen)("reads %s %s as %s", (subject, number, code) => {
    const parsed = parseBannerPrerequisites(page([{ subject, number, grade: "60" }]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ code, subject });
    expect(parsed.catalog.warnings).toEqual([]);
  });

  // Every subject Banner lists, so a rule in any college names its courses.
  it("names a course in every subject Banner lists, by the description it prints", () => {
    const shared = new Map<string, number>();
    for (const { description } of BANNER_SUBJECT_LIST) shared.set(description, (shared.get(description) ?? 0) + 1);
    let named = 0;
    for (const { code, description } of BANNER_SUBJECT_LIST) {
      if (shared.get(description)! > 1) continue;
      const parsed = parseBannerPrerequisites(page([{ subject: description, number: "1001", grade: "60" }]));
      expect(parsed.catalog.groups![0]!.options[0]!.code, description).toBe(`${bannerSubject(code)}1001`);
      named++;
    }
    expect(named).toBe(150);
  });

  // اطب and حيا are both printed as الأحياء. Naming one of them would be a guess.
  it("will not name a description that two subjects share", () => {
    const parsed = parseBannerPrerequisites(page([{ subject: "الأحياء", number: "1001", grade: "60" }]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ code: null, subject: "الأحياء" });
    expect(parsed.catalog.warnings.join(" ")).toMatch(/الأحياء/);
  });

  it("reads the business-college route in IS 1290 as a real response prints it", () => {
    const parsed = parseBannerPrerequisites(IS1290);
    expect(parsed.catalog.state).toBe("rules");
    expect(codes(parsed.catalog.groups)).toEqual([
      ["IS1200", "تسق301"],
      ["IS1200", "مال300"],
    ]);
  });

  it("names every course in a real rule that mixes mathematics and statistics", () => {
    const parsed = parseBannerPrerequisites(CS1360);
    expect(parsed.catalog.state).toBe("rules");
    expect(parsed.catalog.warnings).toEqual([]);
    const named = parsed.catalog.groups!.flatMap((group) => group.options.map((option) => option.code));
    expect(named).toContain("MATH1227");
    expect(named).toContain("STAT1011");
    expect(named).not.toContain(null);
  });
});

// Khalid, 2026-10-12: 60 is a D, which simply means passed. evaluate() reads
// letters, and gradePoints("60") is null, so a number reaching it unchanged
// would never be satisfied.
describe("a minimum grade of 60", () => {
  it("is a D, and the number as printed is still kept", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111")]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ minGrade: "60", minGradeLetter: "D" });
    expect(parsed.catalog.warnings).toEqual([]);
  });

  // Nothing says what 75 is. Treating it as a bare pass would tell a student a
  // stricter rule is met, so it gets no letter and a warning instead.
  it("is the only mark with a letter: any other number gets none and a warning", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111", { grade: "75" })]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ minGrade: "75", minGradeLetter: null });
    expect(parsed.catalog.warnings.join(" ")).toMatch(/75/);
  });

  it("has no letter when the row states no minimum", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111", { grade: "" })]));
    expect(parsed.catalog.groups![0]!.options[0]).toMatchObject({ minGrade: null, minGradeLetter: null });
  });
});

// The rewrite into ANDed requirements of ORed options is a boolean identity,
// so it may also drop what the identity makes redundant: a repeated option, a
// repeated requirement, and any requirement that contains another (it cannot
// fail while the smaller one holds). None of that changes what a student must
// have done, and it is what lets a rule printed as many and-pairs be read.
describe("simplifying what the rewrite repeats", () => {
  it("keeps an option once", () => {
    const parsed = parseBannerPrerequisites(page([cs("1111"), cs("1111", { join: "أو" })]));
    expect(codes(parsed.catalog.groups)).toEqual([["CS1111"]]);
  });

  it("drops a requirement that contains a smaller one", () => {
    // CS1111 and (CS1111 or CS1100) means CS1111.
    const parsed = parseBannerPrerequisites(
      page([cs("1111"), cs("1111", { join: "و", open: "(" }), cs("1100", { join: "أو", close: ")" })]),
    );
    expect(codes(parsed.catalog.groups)).toEqual([["CS1111"]]);
  });

  it("reads CS 1322 as Banner prints it: twelve and-pairs are two requirements", () => {
    const parsed = parseBannerPrerequisites(CS1322);
    expect(parsed.catalog.state).toBe("rules");
    const groups = (codes(parsed.catalog.groups) ?? []).map((group) => [...group].sort());
    expect(groups).toHaveLength(2);
    expect(groups).toContainEqual(["CS1242", "CS242", "CS252"]);
    expect(groups).toContainEqual(["CS1221", "CS1223", "CS228", "IS1130"]);
  });

  it("still refuses a rule that really is too large to read", () => {
    // Seven pairs of different courses joined by or: 128 requirements, none redundant.
    const rows: Row[] = [];
    for (let pair = 0; pair < 7; pair++) {
      rows.push(
        cs(String(1001 + pair * 2), { open: "(", ...(pair === 0 ? {} : { join: "أو" }) }),
        cs(String(1002 + pair * 2), { join: "و", close: ")" }),
      );
    }
    const parsed = parseBannerPrerequisites(page(rows));
    expect(parsed.catalog.state).toBe("unreadable");
    expect(parsed.catalog.groups).toBeNull();
    expect(parsed.catalog.warnings.join(" ")).toMatch(/128/);
  });

  // The proof that simplifying changes nothing: random bracketed rules over
  // five courses, each checked against the rule as written for every possible
  // set of completed courses.
  it("never changes which students a rule admits", () => {
    const atoms = ["1111", "1100", "1140", "1220", "1241"];
    let seed = 20261012;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    type Tree = { atom: string } | { op: "and" | "or"; kids: Tree[] };
    const grow = (depth: number, op: "and" | "or"): Tree => ({
      op,
      kids: Array.from({ length: 2 + Math.floor(rand() * 2) }, (): Tree =>
        depth > 0 && rand() < 0.45
          ? grow(depth - 1, op === "and" ? "or" : "and")
          : { atom: atoms[Math.floor(rand() * atoms.length)]! },
      ),
    });
    const render = (tree: Tree, join: string | undefined, wrap: boolean): Row[] => {
      const rows =
        "atom" in tree
          ? [cs(tree.atom)]
          : tree.kids.flatMap((kid, i) => render(kid, i === 0 ? undefined : tree.op === "and" ? "و" : "أو", !("atom" in kid)));
      if (wrap) {
        rows[0]!.open = "(" + (rows[0]!.open ?? "");
        rows[rows.length - 1]!.close = (rows[rows.length - 1]!.close ?? "") + ")";
      }
      if (join) rows[0]!.join = join;
      return rows;
    };
    const holds = (tree: Tree, have: ReadonlySet<string>): boolean =>
      "atom" in tree
        ? have.has(tree.atom)
        : tree.op === "and"
          ? tree.kids.every((kid) => holds(kid, have))
          : tree.kids.some((kid) => holds(kid, have));

    for (let run = 0; run < 300; run++) {
      const tree = grow(2, rand() < 0.5 ? "and" : "or");
      const parsed = parseBannerPrerequisites(page(render(tree, undefined, false)));
      expect(parsed.catalog.state).toBe("rules");
      for (let mask = 0; mask < 1 << atoms.length; mask++) {
        const have = new Set(atoms.filter((_, bit) => mask & (1 << bit)));
        const admitted = parsed.catalog.groups!.every((group) => group.options.some((option) => have.has(option.number!)));
        expect(admitted).toBe(holds(tree, have));
      }
    }
  });
});
