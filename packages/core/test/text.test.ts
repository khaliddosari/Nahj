// The fixtures here are not hand-written: they are the exact codepoints
// `pdftotext -layout` produces from the official 1447 CCIS study plan
// (SWRCAPP, cs_studyplan-144710.pdf). A PDF stores the contextual glyph it
// painted, not the letter that was typed, so 'عال 1140' comes back as
// presentation forms with bidi embedding controls wrapped around the digits.
// Every course code in every Arabic source arrives in this shape.
import { describe, expect, it } from "vitest";
import { foldSourceText } from "../src/text.js";
import { parsePrerequisites } from "../src/prereq.js";
import { canonicalSubject, courseCode } from "../src/subjects.js";

// 'عال‪ ١١٤٠‬' as extracted, lam in its isolated form U+FEDD.
const PLAN_CS1140 = "ﻋﺎﻝ‪ ١١٤٠‬";
// 'عال‪ ١٣١٢‬', the algorithms course in the same table.
const PLAN_CS1312 = "ﻋﺎﻝ‪ ١٣١٢‬";
// The same subject written with the other lam form some pages use.
const PLAN_SUBJECT_ALT_LAM = "ﻋﺎﻟ";

describe("foldSourceText", () => {
  it("folds Arabic presentation forms back to the letters they were typed as", () => {
    expect(foldSourceText("ﻋﺎﻝ")).toBe("عال");
    expect(foldSourceText(PLAN_SUBJECT_ALT_LAM)).toBe("عال");
  });

  it("removes the bidi embedding controls a PDF interleaves", () => {
    expect(foldSourceText(PLAN_CS1140)).toBe("عال ١١٤٠");
    expect(foldSourceText("‫عال‬")).toBe("عال");
    expect(foldSourceText("‏عال‎")).toBe("عال");
    expect(foldSourceText("⁦عال⁩")).toBe("عال");
  });

  it("leaves Arabic-Indic digits alone, because normaliseDigits owns those", () => {
    expect(foldSourceText("١١٤٠")).toBe("١١٤٠");
  });

  it("leaves text that was already clean untouched", () => {
    expect(foldSourceText("عال 1140")).toBe("عال 1140");
    expect(foldSourceText("CS 1140")).toBe("CS 1140");
  });

  it("is idempotent", () => {
    const once = foldSourceText(PLAN_CS1140);
    expect(foldSourceText(once)).toBe(once);
  });

  it("treats a missing cell as empty rather than throwing", () => {
    expect(foldSourceText(null)).toBe("");
    expect(foldSourceText(undefined)).toBe("");
    expect(foldSourceText("")).toBe("");
  });
});

describe("subject mapping on source-shaped text", () => {
  it("resolves a subject that arrives as presentation forms", () => {
    expect(canonicalSubject("ﻋﺎﻝ")).toBe("CS");
    expect(canonicalSubject(PLAN_SUBJECT_ALT_LAM)).toBe("CS");
  });

  it("resolves a subject wrapped in bidi controls", () => {
    expect(canonicalSubject("‫عال‬")).toBe("CS");
  });

  it("does not turn an unreadable subject into a plausible Latin code", () => {
    expect(canonicalSubject("‫‬")).toBe(null);
  });

  it("builds a course code from a presentation-form subject", () => {
    expect(courseCode("ﻋﺎﻝ", "1140")).toBe("CS1140");
  });
});

describe("prerequisite cells as a PDF hands them over", () => {
  it("reads a course code out of the raw extraction", () => {
    expect(parsePrerequisites(PLAN_CS1140)).toEqual({
      groups: [{ options: ["CS1140"], minCredits: null, minLevel: null }],
      unparsed: null,
    });
  });

  it("reads an ANDed pair out of the raw extraction", () => {
    const parsed = parsePrerequisites(`${PLAN_CS1140} + ${PLAN_CS1312}`);
    expect(parsed.unparsed).toBe(null);
    expect(parsed.groups).toEqual([
      { options: ["CS1140"], minCredits: null, minLevel: null },
      { options: ["CS1312"], minCredits: null, minLevel: null },
    ]);
  });

  it("reads an ORed pair out of the raw extraction", () => {
    const parsed = parsePrerequisites(`${PLAN_CS1140} أو ${PLAN_CS1312}`);
    expect(parsed.unparsed).toBe(null);
    expect(parsed.groups).toEqual([
      { options: ["CS1140", "CS1312"], minCredits: null, minLevel: null },
    ]);
  });

  it("still sends an unreadable cell to review rather than guessing", () => {
    const parsed = parsePrerequisites("‫اجتياز مقرر ما‬");
    expect(parsed.groups).toEqual([]);
    expect(parsed.unparsed).not.toBe(null);
  });
});
