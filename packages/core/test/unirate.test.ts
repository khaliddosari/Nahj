// Reading a hand-run unirate capture. Three things in the real file need
// deciding, and all three are ways of not inventing something:
//
//   - 133 of 732 profiles show "0%" beside 0 reviews. That is not a score of
//     zero, it is nobody having rated them, and storing 0 would be a
//     confident wrong number on a professor's page. P6.
//   - 9 entries are courses rather than people. They are excluded by rules
//     that cannot misfire on a name, not by a list of strings.
//   - 8 names collide after folding. Merging two professors into one is the
//     failure 4.11 is about, so a collision is queued, never merged.
import { describe, expect, it } from "vitest";
import { parseUnirateCapture } from "../src/unirate.js";

function doctor(partial: Record<string, unknown> = {}) {
  return {
    doctor_key: "aaa111",
    name: "محمد عبدالله العتيبي",
    title_gender: "أستاذ",
    college: "",
    department: "علوم الحاسب",
    overall_rating: "88.5%",
    reviews_count: 12,
    views_count: 40,
    profile_url: "https://unirate.xyz/doctor/aaa111",
    ...partial,
  };
}

function capture(doctors: Record<string, unknown>[]) {
  return parseUnirateCapture({
    university: "جامعة الإمام محمد بن سعود الإسلامية",
    scraped_at: "2026-08-22 05:52:13",
    doctors,
    reviews: [],
  });
}

describe("parseUnirateCapture", () => {
  it("reads the capture metadata", () => {
    const result = capture([doctor()]);
    expect(result.university).toBe("جامعة الإمام محمد بن سعود الإسلامية");
    expect(result.scrapedAt).toEqual(new Date("2026-08-22T05:52:13Z"));
  });

  it("keeps the published figure alongside the parsed one", () => {
    const [instructor] = capture([doctor()]).instructors;
    expect(instructor!.scorePercent).toBe(88.5);
    expect(instructor!.rawScore).toBe("88.5%");
    expect(instructor!.reviewCount).toBe(12);
  });

  it("folds the name into the key fuzzy matching runs on", () => {
    const [instructor] = capture([doctor({ name: "د. محمد بن عبدالله العتيبي" })]).instructors;
    expect(instructor!.normalizedKey).toBe("محمد عبدالله العتيبي");
    expect(instructor!.nameAr).toBe("د. محمد بن عبدالله العتيبي");
  });

  it("carries the external id and url, so every row can say where it came from", () => {
    const [instructor] = capture([doctor()]).instructors;
    expect(instructor!.externalId).toBe("aaa111");
    expect(instructor!.profileUrl).toBe("https://unirate.xyz/doctor/aaa111");
  });

  it("never asserts a college, because the capture does not carry one", () => {
    const [instructor] = capture([doctor({ college: "" })]).instructors;
    expect(instructor!.department).toBe("علوم الحاسب");
    expect(instructor).not.toHaveProperty("collegeCode");
  });
});

describe("a 0% that means nobody has rated them", () => {
  it("reads an unrated profile as no score rather than as zero", () => {
    const [instructor] = capture([doctor({ overall_rating: "0%", reviews_count: 0 })]).instructors;
    expect(instructor!.scorePercent).toBe(null);
    expect(instructor!.reviewCount).toBe(0);
  });

  it("still keeps what the site published, so the decision stays auditable", () => {
    const [instructor] = capture([doctor({ overall_rating: "0%", reviews_count: 0 })]).instructors;
    expect(instructor!.rawScore).toBe("0%");
  });

  it("does keep a real zero, when somebody actually rated them zero", () => {
    const [instructor] = capture([doctor({ overall_rating: "0%", reviews_count: 4 })]).instructors;
    expect(instructor!.scorePercent).toBe(0);
  });
});

describe("entries that are courses rather than people", () => {
  const cases: [string, string, string][] = [
    ["فيز 1103", "قسم الفيزياء", "digit"],
    ["1101فيز", "قسم الفيزياء", "digit"],
    ["فيز٢٣٠", "قسم الفيزياء", "digit"],
    ["همك ٢١١", "قسم الهندسة الميكانيكية", "digit"],
    ["الفيزياء", "قسم الفيزياء", "department"],
    ["قسم فيزياء", "قسم الفيزياء", "department"],
  ];
  for (const [name, department, reason] of cases) {
    it(`rejects ${JSON.stringify(name)} as a ${reason}`, () => {
      const result = capture([doctor({ name, department })]);
      expect(result.instructors).toEqual([]);
      expect(result.rejected).toHaveLength(1);
      expect(result.rejected[0]!.name).toBe(name);
    });
  }

  it("does not reject a person who teaches in their own subject", () => {
    const result = capture([doctor({ name: "فهد الفيزيائي", department: "قسم الفيزياء" })]);
    expect(result.instructors).toHaveLength(1);
    expect(result.rejected).toEqual([]);
  });

  it("does not reject a name that merely shares a word with the department", () => {
    const result = capture([doctor({ name: "محمد عبدالله الفيزياء", department: "قسم الفيزياء" })]);
    expect(result.instructors).toHaveLength(1);
  });
});

describe("two profiles that fold to one name", () => {
  const result = capture([
    doctor({ doctor_key: "one", name: "أحمد عبدالله الجميد", department: "النحو" }),
    doctor({ doctor_key: "two", name: "احمد عبدالله الجميد", department: "النحو" }),
  ]);

  it("keeps the first and does not invent a second instructor", () => {
    expect(result.instructors).toHaveLength(1);
    expect(result.instructors[0]!.externalId).toBe("one");
  });

  it("queues the second rather than merging it", () => {
    expect(result.collisions).toHaveLength(1);
    expect(result.collisions[0]!.normalizedKey).toBe("احمد عبدالله الجميد");
    expect(result.collisions[0]!.queued.map((d) => d.externalId)).toEqual(["two"]);
  });

  it("does not carry the queued profile's rating, which may belong to someone else", () => {
    // The whole risk: two different professors sharing a folded name would
    // otherwise have one of their scores shown on the other's page.
    expect(result.collisions[0]!.queued[0]).not.toHaveProperty("scorePercent");
  });
});

describe("parseUnirateCapture refuses bad input", () => {
  it("rejects a payload with no doctors array", () => {
    expect(() => parseUnirateCapture({ university: "x" })).toThrow(/doctors/);
  });

  it("skips a record with no key or no name", () => {
    const result = capture([doctor({ doctor_key: "" }), doctor({ name: "  " })]);
    expect(result.instructors).toEqual([]);
    expect(result.rejected).toHaveLength(2);
  });

  it("tolerates an empty capture", () => {
    const result = capture([]);
    expect(result.instructors).toEqual([]);
    expect(result.rejected).toEqual([]);
  });
});
