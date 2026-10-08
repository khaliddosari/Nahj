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

  it("records the collision whichever way it is decided", () => {
    expect(result.collisions).toHaveLength(1);
    expect(result.collisions[0]!.normalizedKey).toBe("احمد عبدالله الجميد");
  });

  it("merges it here, because both profiles state the same department", () => {
    expect(result.collisions[0]!.merged.map((d) => d.externalId)).toEqual(["two"]);
    expect(result.collisions[0]!.queued).toEqual([]);
  });

  it("queues it instead when the departments differ", () => {
    // The risk the rule exists for: two different professors sharing a folded
    // name would otherwise have one of their scores on the other's page.
    const apart = capture([
      doctor({ doctor_key: "one", name: "أحمد عبدالله الجميد", department: "النحو" }),
      doctor({ doctor_key: "two", name: "احمد عبدالله الجميد", department: "الرياضيات" }),
    ]);
    expect(apart.collisions[0]!.merged).toEqual([]);
    expect(apart.collisions[0]!.queued[0]).not.toHaveProperty("scorePercent");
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

// Khalid asked for the duplicates that look like the same person to be
// merged. "Look like" needs a rule rather than a judgement per row, or the
// next capture has to be eyeballed again, so: two profiles whose names fold
// to one key AND whose departments are identical are one person with a
// duplicate profile. Anything else stays in the queue.
//
// Over the real capture that splits 8 collisions into 4 merged and 4 left,
// and the ones it leaves are the ones that genuinely look like two people:
// محمد أحمد ولد سيداتي appears in نظم المعلومات and in الرياضيات.
describe("deciding which duplicates are one person", () => {
  function twin(key: string, name: string, department: string) {
    return { doctor_key: key, name, department, overall_rating: "70%", reviews_count: 5 };
  }

  it("merges two profiles in the same department", () => {
    const result = capture([
      twin("one", "أحمد عبدالله أحمد الجميد", "قسم النحو"),
      twin("two", "احمد عبدالله احمد الجميد", "قسم النحو"),
    ]);
    expect(result.collisions[0]!.queued).toEqual([]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["two"]);
  });

  it("keeps the merged profile's own rating, because it is the same person's", () => {
    const result = capture([
      twin("one", "بدرية الحمود", "قسم القرآن"),
      { ...twin("two", "بدريه الحمود", "قسم القرآن"), overall_rating: "63.5%", reviews_count: 10 },
    ]);
    const merged = result.collisions[0]!.merged[0]!;
    expect(merged.scorePercent).toBe(63.5);
    expect(merged.reviewCount).toBe(10);
  });

  it("does not merge two profiles in different departments", () => {
    const result = capture([
      twin("one", "محمد أحمد ولد سيداتي", "قسم نظم المعلومات"),
      twin("two", "محمد احمد ولد سيداتي", "قسم الرياضيات"),
    ]);
    expect(result.collisions[0]!.merged).toEqual([]);
    expect(result.collisions[0]!.queued.map((p) => p.externalId)).toEqual(["two"]);
  });

  it("carries no rating on a profile it did not merge", () => {
    const result = capture([
      twin("one", "حازم مدخلي", "الفقه المقارن"),
      twin("two", "حازم مدخلي", "السياسة الشرعية"),
    ]);
    expect(result.collisions[0]!.queued[0]).not.toHaveProperty("scorePercent");
  });

  it("splits a three-way collision by department", () => {
    const result = capture([
      twin("one", "مريم النملة", "قسم اللغة الانجليزية"),
      twin("two", "مريم النمله", "قسم اللغة الانجليزية"),
      twin("three", "مريم النمله", "قسم إدارة الأعمال"),
    ]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["two"]);
    expect(result.collisions[0]!.queued.map((p) => p.externalId)).toEqual(["three"]);
  });

  it("will not merge on a department neither profile states", () => {
    // Two blank departments are not evidence of anything.
    const result = capture([
      twin("one", "سارة العتيبي", ""),
      twin("two", "ساره العتيبي", ""),
    ]);
    expect(result.collisions[0]!.merged).toEqual([]);
    expect(result.collisions[0]!.queued.map((p) => p.externalId)).toEqual(["two"]);
  });
});
