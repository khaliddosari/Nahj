// Banner's own prerequisite table is what registration checks, so it is the
// strongest source P1 can have, and the one place a rule can say "this plan's
// course or the old plan's" (1492 or 1495, the graduation project either
// way). The first fixture is a real response, verbatim. The rest are built
// from its exact row markup with one thing changed, and say what changed.
import { describe, expect, it } from "vitest";

import { parseBannerPrerequisites } from "../src/banner-prereq.js";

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
