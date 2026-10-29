// The clipped titles are the 1447 CCIS report's own, as the plan import
// stores them, beside the titles Banner's course listing gives the same codes.
import { describe, expect, it } from "vitest";
import { comparableTitle, isClippedTitle } from "../src/titles.js";

describe("comparableTitle", () => {
  it("reads a plan's Arabic-Indic digit and Banner's Latin one as the same title", () => {
    expect(comparableTitle("التفاضل والتكامل ١")).toBe(comparableTitle("التفاضل والتكامل 1"));
  });

  it("ignores runs of whitespace and the presentation forms a PDF stores", () => {
    expect(comparableTitle("  مقرر   اختبار ")).toBe("مقرر اختبار");
    expect(comparableTitle("ﻋﺎﻝ")).toBe("عال");
  });
});

describe("isClippedTitle", () => {
  it("recognises a title the report cut mid-word", () => {
    expect(isClippedTitle("مدخل إلى النظم المعلومات الجغر", "مدخل إلى النظم المعلومات الجغرافية")).toBe(true);
    expect(isClippedTitle("مواضيع مختارة في تجربة المستخ", "مواضيع مختارة في تجربة المستخدم")).toBe(true);
  });

  it("recognises a title the report cut between words", () => {
    expect(isClippedTitle("البنية التحتية والبيانات في", "البنية التحتية والبيانات في الحوسبة السحابية")).toBe(true);
  });

  it("does not take a different name for a cut one", () => {
    expect(isClippedTitle("التفاضل والتكامل التطبيقي ١", "حساب التفاضل والتكامل التطبيقي 1")).toBe(false);
  });

  it("finds nothing to complete when the two are one title", () => {
    expect(isClippedTitle("التفاضل والتكامل ١", "التفاضل والتكامل 1")).toBe(false);
    expect(isClippedTitle("مقرر اختبار", "مقرر اختبار")).toBe(false);
  });

  it("never completes the longer title from the shorter", () => {
    expect(isClippedTitle("مدخل إلى النظم المعلومات الجغرافية", "مدخل إلى النظم المعلومات الجغر")).toBe(false);
  });

  it("treats an empty title as nothing to complete", () => {
    expect(isClippedTitle("", "مقرر اختبار")).toBe(false);
    expect(isClippedTitle("   ", "مقرر اختبار")).toBe(false);
  });
});
