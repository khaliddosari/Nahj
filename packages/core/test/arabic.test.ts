// These cases are the actual failure modes: the same professor written with
// a title on one site and without on another, with أ vs ا, with and without
// بن, and 'عبد الله' split or joined.
import { describe, expect, it } from "vitest";
import { guardedSimilarity, nameTokens, normalizeName } from "../src/arabic.js";

describe("normalisation", () => {
  it("strips titles", () => {
    expect(normalizeName("د. محمد العتيبي")).toBe(normalizeName("محمد العتيبي"));
    expect(normalizeName("الدكتور محمد العتيبي")).toBe(normalizeName("محمد العتيبي"));
    expect(normalizeName("أ.د محمد العتيبي")).toBe(normalizeName("محمد العتيبي"));
  });

  it("strips Latin titles", () => {
    expect(normalizeName("Dr. Mohammed Alotaibi")).toBe(normalizeName("Mohammed Alotaibi"));
    expect(normalizeName("Prof. Mohammed Alotaibi")).toBe(normalizeName("Mohammed Alotaibi"));
  });

  it("keeps الشيخ, which is a family name as well as a title", () => {
    expect(normalizeName("محمد بن عبدالله آل الشيخ")).toBe("محمد عبدالله ال الشيخ");
    expect(normalizeName("د. نورة الشيخ")).toBe("نوره الشيخ");
  });

  it("folds alef forms", () => {
    expect(normalizeName("أحمد الشمري")).toBe(normalizeName("احمد الشمري"));
    expect(normalizeName("إبراهيم")).toBe(normalizeName("ابراهيم"));
    expect(normalizeName("آدم الغامدي")).toBe(normalizeName("ادم الغامدي"));
  });

  it("folds ya and ta-marbuta", () => {
    expect(normalizeName("يحيى القحطاني")).toBe(normalizeName("يحيي القحطاني"));
    expect(normalizeName("حمزة السالم")).toBe(normalizeName("حمزه السالم"));
  });

  it("drops بن", () => {
    expect(normalizeName("محمد بن عبدالله السالم")).toBe(normalizeName("محمد عبدالله السالم"));
  });

  it("joins عبد compounds", () => {
    // 'عبد الله' and 'عبدالله' are the same name.
    expect(normalizeName("عبد الله السالم")).toBe(normalizeName("عبدالله السالم"));
    expect(normalizeName("عبد الرحمن القحطاني")).toBe(normalizeName("عبدالرحمن القحطاني"));
  });

  it("strips diacritics", () => {
    expect(normalizeName("مُحَمَّد العتيبي")).toBe(normalizeName("محمد العتيبي"));
  });

  it("strips tatweel", () => {
    expect(normalizeName("محـــمد العتيبي")).toBe(normalizeName("محمد العتيبي"));
  });

  it("collapses whitespace and punctuation", () => {
    expect(normalizeName("  محمد   العتيبي  ")).toBe(normalizeName("محمد العتيبي"));
    expect(normalizeName("محمد، العتيبي")).toBe(normalizeName("محمد العتيبي"));
  });

  it("is idempotent", () => {
    const once = normalizeName("د. محمد بن عبد الله العُتيبي");
    expect(normalizeName(once)).toBe(once);
  });

  it.each([null, "", "   ", "د.", "-"])("returns empty for %s", (value) => {
    expect(normalizeName(value)).toBe("");
  });
});

describe("tokens", () => {
  it("returns first and last", () => {
    expect(nameTokens("محمد عبدالله العتيبي")).toEqual(["محمد", "العتيبي"]);
  });

  it("handles a single token", () => {
    expect(nameTokens("محمد")).toEqual(["محمد", "محمد"]);
  });

  it("handles empty input", () => {
    expect(nameTokens("")).toEqual(["", ""]);
  });
});

describe("guarded similarity", () => {
  it("scores identical names at 100", () => {
    const key = normalizeName("محمد العتيبي");
    expect(guardedSimilarity(key, key)).toBe(100);
  });

  it("scores the same person with a different middle name highly", () => {
    const a = normalizeName("محمد عبدالله العتيبي");
    const b = normalizeName("محمد العتيبي");
    expect(guardedSimilarity(a, b)).toBeGreaterThan(70);
  });

  it("caps a different family name", () => {
    // This is the case the guard exists for. Token overlap on the given
    // name must never be enough to auto-merge two different professors.
    const a = normalizeName("محمد العتيبي");
    const b = normalizeName("محمد الشمري");
    expect(guardedSimilarity(a, b)).toBeLessThan(82);
  });

  it("caps a different given name", () => {
    const a = normalizeName("محمد العتيبي");
    const b = normalizeName("خالد العتيبي");
    expect(guardedSimilarity(a, b)).toBeLessThan(82);
  });

  it("is not prevented from matching by a title difference", () => {
    const a = normalizeName("د. محمد العتيبي");
    const b = normalizeName("محمد العتيبي");
    expect(guardedSimilarity(a, b)).toBe(100);
  });
});
