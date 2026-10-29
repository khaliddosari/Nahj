// A term's sections of one course, grouped by campus for the course page. The
// line that matters is the ruling's: only a section's first-listed name was
// ever linked to a person, so only that name may carry a link, and a printed
// name is never promoted to a person because it looks like one elsewhere.
import type { SectionRow } from "@nahj/db";
import { describe, expect, it } from "vitest";

import { byCampus } from "../src/lib/sections.js";

const MEN = "المدينة الجامعية انتظام - طلاب";
const WOMEN = "مدينة الملك عبدالله -طالبات";

const section = (over: Partial<SectionRow> = {}): SectionRow => ({
  crn: "1",
  sectionNumber: "1",
  campus: MEN,
  instructorId: null,
  instructorName: null,
  instructorRaw: null,
  ...over,
});

describe("byCampus", () => {
  it("groups by campus, the campus with the most sections first", () => {
    const campuses = byCampus([section({ campus: WOMEN }), section({ crn: "2" }), section({ crn: "3" })]);
    expect(campuses.map((entry) => [entry.campus, entry.sections])).toEqual([
      [MEN, 2],
      [WOMEN, 1],
    ]);
  });

  it("links the first-listed name under the person's own name, and keeps the rest as printed", () => {
    const [campus] = byCampus([
      section({ instructorId: 7, instructorName: "د. أحمد التجريبي", instructorRaw: "أحمد التجريبي | سعد التجريبي" }),
    ]);
    expect(campus!.teachers).toEqual([
      { id: 7, name: "د. أحمد التجريبي", sections: 1 },
      { id: null, name: "سعد التجريبي", sections: 1 },
    ]);
  });

  it("counts a teacher once per campus, with how many sections they have", () => {
    const [campus] = byCampus([
      section({ instructorId: 7, instructorName: "أحمد", instructorRaw: "أحمد" }),
      section({ crn: "2", instructorId: 7, instructorName: "أحمد", instructorRaw: "أحمد" }),
    ]);
    expect(campus!.teachers).toEqual([{ id: 7, name: "أحمد", sections: 2 }]);
  });

  it("does not link a printed name that only matches a linked first name elsewhere", () => {
    const [campus] = byCampus([
      section({ instructorId: 7, instructorName: "أحمد", instructorRaw: "أحمد" }),
      section({ crn: "2", instructorRaw: "سعد | أحمد" }),
    ]);
    expect(campus!.teachers).toContainEqual({ id: 7, name: "أحمد", sections: 1 });
    expect(campus!.teachers).toContainEqual({ id: null, name: "أحمد", sections: 1 });
  });

  it("counts a section that names nobody rather than inventing a name for it", () => {
    const [campus] = byCampus([section(), section({ crn: "2", instructorRaw: "سعد" })]);
    expect(campus!.unnamed).toBe(1);
    expect(campus!.teachers).toEqual([{ id: null, name: "سعد", sections: 1 }]);
  });
});
