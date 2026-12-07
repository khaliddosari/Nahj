import { describe, expect, it } from "vitest";

import {
  DEPARTMENTS,
  departmentByShortCode,
  departmentOfProgramme,
  missingDepartmentCodes,
  type Department,
} from "../src/departments.js";

// Made-up codes: nothing here asserts a fact about the university.
const FIXTURE: readonly Department[] = [
  { shortCode: "CS", code: "0702", collegeCode: "07", programmes: ["بكا-عال حاسب"] },
  { shortCode: "IS", code: null, collegeCode: "07", programmes: [] },
];

describe("departmentOfProgramme", () => {
  it("finds the department whose own plan a report's programme is", () => {
    expect(departmentOfProgramme("بكا-عال حاسب", FIXTURE)?.shortCode).toBe("CS");
  });

  it("finds none for a programme nobody has assigned, such as a dropped تجسير one", () => {
    expect(departmentOfProgramme("تجسير-عال حاسب", FIXTURE)).toBeNull();
  });
});

describe("departmentByShortCode", () => {
  it("reads the short code a URL or a flag carries, in either case", () => {
    expect(departmentByShortCode("cs", FIXTURE)?.code).toBe("0702");
    expect(departmentByShortCode("CS", FIXTURE)?.code).toBe("0702");
    expect(departmentByShortCode("EE", FIXTURE)).toBeNull();
  });
});

describe("missingDepartmentCodes", () => {
  it("names the Banner codes not yet given, so an import can refuse rather than guess", () => {
    expect(missingDepartmentCodes(FIXTURE[0]!)).toEqual([]);
    expect(missingDepartmentCodes(FIXTURE[1]!)).toEqual(["code"]);
  });
});

describe("DEPARTMENTS", () => {
  it("gives each short code and each programme to one department only", () => {
    const shorts = DEPARTMENTS.map((d) => d.shortCode);
    expect(new Set(shorts).size).toBe(shorts.length);
    const programmes = DEPARTMENTS.flatMap((d) => d.programmes);
    expect(new Set(programmes).size).toBe(programmes.length);
    const codes = DEPARTMENTS.map((d) => d.code).filter((c) => c !== null);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("covers the three departments of the ruling of 2026-12-06", () => {
    expect(DEPARTMENTS.map((d) => d.shortCode)).toEqual(["CS", "IS", "IT"]);
  });

  it("takes each one's bachelor plan from the 1447 report, and no تجسير programme", () => {
    const programmes = ["بكا-عال حاسب", "بكا-عال نظم", "بكا-عال تقني"];
    expect(programmes.map((code) => departmentOfProgramme(code)?.shortCode)).toEqual(["CS", "IS", "IT"]);
    for (const bridging of ["تج-عال حاسب", "تج-عال نظم", "تج-عال تقني"]) {
      expect(departmentOfProgramme(bridging)).toBeNull();
    }
  });

  it("files each one under the Banner codes Khalid gave on 2026-12-07", () => {
    expect(DEPARTMENTS.map((d) => [d.shortCode, d.code, d.collegeCode])).toEqual([
      ["CS", "0712", "07"],
      ["IS", "0711", "07"],
      ["IT", "0780", "07"],
    ]);
  });
});
