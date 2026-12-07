import { describe, expect, it } from "vitest";

import { foldSearchText, searchTerms } from "../src/search.js";

describe("foldSearchText", () => {
  it("folds the letters a student types several ways into one", () => {
    expect(foldSearchText("مُقدِّمة في البرمجة")).toBe("مقدمه في البرمجه");
    expect(foldSearchText("أساسيات إدارة آمنة")).toBe("اساسيات اداره امنه");
    expect(foldSearchText("مبادئ مسؤولية الذكاء الاصطناعى")).toBe("مبادي مسووليه الذكاء الاصطناعي");
    expect(foldSearchText("تـعـلـم")).toBe("تعلم");
  });

  it("reads presentation forms and bidi controls as the letters they stand for", () => {
    expect(foldSearchText("ﻋﺎﻝ‫1474")).toBe("عال1474");
  });

  it("writes every digit and Latin letter one way", () => {
    expect(foldSearchText("عال١٤٧٤")).toBe("عال1474");
    expect(foldSearchText("CS1474")).toBe("cs1474");
  });

  it("turns punctuation into spaces and keeps one space between words", () => {
    expect(foldSearchText("Machine-Learning (AI),  تعلم الآلة")).toBe("machine learning ai تعلم الاله");
  });

  it("joins a course's code and titles, skipping what is missing", () => {
    expect(foldSearchText("CS1474", "هندسة البرمجيات", null, undefined, "")).toBe("cs1474 هندسه البرمجيات");
  });

  it("is idempotent", () => {
    const once = foldSearchText("مُقدِّمة في البرمجة CS١١١١");
    expect(foldSearchText(once)).toBe(once);
  });
});

describe("searchTerms", () => {
  it("keeps the distinct words of three characters or more, which is what a trigram index can find", () => {
    expect(searchTerms("تعلم الآلة")).toEqual(["تعلم", "الاله"]);
    expect(searchTerms("CS 1474")).toEqual(["1474"]);
    expect(searchTerms("البرمجة البرمجه")).toEqual(["البرمجه"]);
  });

  it("finds nothing to search for in a query with no such word", () => {
    expect(searchTerms("cs")).toEqual([]);
    expect(searchTerms("  ")).toEqual([]);
  });
});
