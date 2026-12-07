// Reading a hand-run unirate capture. Three things in the real file need
// deciding, and all three are ways of not inventing something:
//
//   - 133 of 732 profiles show "0%" beside 0 reviews. That is not a score of
//     zero, it is nobody having rated them, and storing 0 would be a
//     confident wrong number on a professor's page. P6.
//   - 9 entries are courses rather than people. They are excluded by rules
//     that cannot misfire on a name, not by a list of strings.
//   - 8 names collide after folding. Khalid has ruled that one name on
//     unirate is one person whatever departments its pages state, so a
//     collision merges wherever each page states one. A page that states
//     none merges only on one of his rulings, and is otherwise queued.
import { describe, expect, it } from "vitest";
import { parseUnirateCapture, type SamePersonRuling } from "../src/unirate.js";
import { UNIRATE_SAME_PERSON } from "../src/unirate-rulings.js";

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

  it("merges it too when the departments differ", () => {
    const apart = capture([
      doctor({ doctor_key: "one", name: "أحمد عبدالله الجميد", department: "النحو" }),
      doctor({ doctor_key: "two", name: "احمد عبدالله الجميد", department: "الرياضيات" }),
    ]);
    expect(apart.collisions[0]!.merged.map((d) => d.externalId)).toEqual(["two"]);
    expect(apart.collisions[0]!.queued).toEqual([]);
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
// merged, and first that meant a matching department too. Every page that
// rule left he then ruled one person, محمد أحمد ولد سيداتي in نظم المعلومات and
// in الرياضيات among them, and on 2026-10-13 he made that the rule: a name in
// two departments is one person, filed under the department with the most
// reviews. A department is still required, because a page that states none
// says nothing about whose page it is.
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

  it("merges two profiles in different departments", () => {
    const result = capture([
      twin("one", "محمد أحمد ولد سيداتي", "قسم نظم المعلومات"),
      twin("two", "محمد احمد ولد سيداتي", "قسم الرياضيات"),
    ]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["two"]);
    expect(result.collisions[0]!.queued).toEqual([]);
  });

  it("merges every page of a three-way collision", () => {
    const result = capture([
      twin("one", "مريم النملة", "قسم اللغة الانجليزية"),
      twin("two", "مريم النمله", "قسم اللغة الانجليزية"),
      twin("three", "مريم النمله", "قسم إدارة الأعمال"),
    ]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["two", "three"]);
    expect(result.collisions[0]!.queued).toEqual([]);
  });

  it("will not merge a page that states no department", () => {
    const result = capture([
      twin("one", "حازم مدخلي", "الفقه المقارن"),
      twin("two", "حازم مدخلي", ""),
    ]);
    expect(result.collisions[0]!.merged).toEqual([]);
    expect(result.collisions[0]!.queued.map((p) => p.externalId)).toEqual(["two"]);
  });

  it("carries no rating on a profile it did not merge", () => {
    const result = capture([
      twin("one", "حازم مدخلي", "الفقه المقارن"),
      twin("two", "حازم مدخلي", ""),
    ]);
    expect(result.collisions[0]!.queued[0]).not.toHaveProperty("scorePercent");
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

// A ruling is data keyed on unirate's own doctor keys, applied by the parser
// on every import, so it survives a re-import and a fresh database alike.
// Since the department rule now joins any two pages that state a department,
// what a ruling still decides is a page that states none.
describe("rulings that two profiles are one person", () => {
  function profile(key: string, name: string, department: string, rating = "70%", reviews = 5) {
    return { doctor_key: key, name, department, overall_rating: rating, reviews_count: reviews };
  }

  function ruled(doctors: Record<string, unknown>[], rulings: readonly SamePersonRuling[]) {
    return parseUnirateCapture({ scraped_at: "2026-08-22 05:52:13", doctors }, rulings);
  }

  it("merges a profile the department rule queued, with that profile's own rating", () => {
    const result = ruled(
      [
        profile("kept", "محمد أحمد ولد سيداتي", "قسم نظم المعلومات", "35%", 14),
        profile("other", "محمد احمد ولد سيداتي", "", "24.7%", 85),
      ],
      [{ externalId: "other", sameAs: "kept", name: "محمد أحمد ولد سيداتي" }],
    );
    expect(result.collisions[0]!.queued).toEqual([]);
    expect(
      result.collisions[0]!.merged.map((p) => [p.externalId, p.scorePercent, p.reviewCount]),
    ).toEqual([["other", 24.7, 85]]);
    expect(result.unusedRulings).toEqual([]);
  });

  // unirate does not promise an order, and a ruling must not depend on one.
  it("holds whichever of the two profiles the capture lists first", () => {
    const result = ruled(
      [
        profile("other", "محمد احمد ولد سيداتي", "قسم الرياضيات"),
        profile("kept", "محمد أحمد ولد سيداتي", "قسم نظم المعلومات"),
      ],
      [{ externalId: "other", sameAs: "kept", name: "محمد أحمد ولد سيداتي" }],
    );
    expect(result.instructors.map((p) => p.externalId)).toEqual(["other"]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["kept"]);
  });

  // The real order: the Business profile comes first, and the two English
  // ones match each other but not it. Comparing each profile only with the
  // first left the English pair unjoined, which is the bug this pins.
  it("joins later profiles that share a department, not only ones matching the first", () => {
    const doctors = [
      profile("business", "مريم النمله", "قسم إدارة الأعمال"),
      profile("english1", "مريم النمله", "قسم اللغة الانجليزية"),
      profile("english2", "مريم النملة", "قسم اللغة الانجليزية"),
    ];
    const result = ruled(doctors, [{ externalId: "english1", sameAs: "business", name: "مريم النمله" }]);
    expect(result.collisions[0]!.merged.map((p) => p.externalId)).toEqual(["english1", "english2"]);
    expect(result.collisions[0]!.queued).toEqual([]);
  });

  it("leaves a profile queued when neither a ruling nor a department joins it", () => {
    const result = ruled(
      [
        profile("business", "مريم النمله", "قسم إدارة الأعمال"),
        profile("blank1", "مريم النمله", ""),
        profile("blank2", "مريم النملة", ""),
      ],
      [],
    );
    expect(result.collisions[0]!.merged).toEqual([]);
    expect(result.collisions[0]!.queued.map((p) => p.externalId)).toEqual(["blank1", "blank2"]);
  });

  it("reports a ruling whose profile is not in the capture, and applies nothing", () => {
    const result = ruled(
      [profile("kept", "حازم مدخلي", "الفقه المقارن")],
      [{ externalId: "gone", sameAs: "kept", name: "حازم مدخلي" }],
    );
    expect(result.unusedRulings).toHaveLength(1);
    expect(result.unusedRulings[0]!.reason).toMatch(/not in this capture/);
  });

  // A ruling joins profiles that already share a folded name. Joining two
  // different names is a larger claim, and this is not the mechanism for it.
  it("refuses a ruling between names that do not fold together", () => {
    const result = ruled(
      [profile("a", "فهد الداود", "قسم الفقه"), profile("b", "فهد بن عبدالعزيز الداود", "قسم الفقه")],
      [{ externalId: "b", sameAs: "a", name: "فهد الداود" }],
    );
    expect(result.instructors).toHaveLength(2);
    expect(result.unusedRulings[0]!.reason).toMatch(/do not fold/);
  });
});

describe("the rulings Nahj ships with", () => {
  it("name two different profiles each, and rule on no profile twice", () => {
    const ruledOn = UNIRATE_SAME_PERSON.map((ruling) => ruling.externalId);
    expect(new Set(ruledOn).size).toBe(ruledOn.length);
    for (const ruling of UNIRATE_SAME_PERSON) expect(ruling.externalId).not.toBe(ruling.sameAs);
  });
});

// Khalid: a person with several pages is listed under the department those
// pages hold the most reviews in. Each page still states its own department;
// this decides only which one the person is filed under. He also named the
// department with the latest reviews, and the count wins where they disagree.
describe("the department a person with several pages is listed under", () => {
  function page(key: string, name: string, department: string, reviews: number) {
    return { doctor_key: key, name, department, overall_rating: "70%", reviews_count: reviews };
  }

  function listed(doctors: Record<string, unknown>[], rulings: readonly SamePersonRuling[] = []) {
    return parseUnirateCapture({ scraped_at: "2026-08-22 05:52:13", doctors }, rulings).collisions[0]!
      .department;
  }

  const same = (externalId: string, sameAs: string): SamePersonRuling => ({ externalId, sameAs, name: "" });

  it("is the department holding the most reviews, summed across that department's pages", () => {
    const department = listed(
      [
        page("business", "مريم النمله", "قسم إدارة الأعمال", 5),
        page("english1", "مريم النمله", "قسم اللغة الانجليزية", 65),
        page("english2", "مريم النملة", "قسم اللغة الانجليزية", 2),
      ],
      [same("english1", "business")],
    );
    expect(department).toBe("قسم اللغة الانجليزية");
  });

  it("stays with the first page's department on a tie", () => {
    const department = listed(
      [page("first", "حازم مدخلي", "الفقه المقارن", 0), page("second", "حازم مدخلي", "السياسة الشرعية", 0)],
      [same("second", "first")],
    );
    expect(department).toBe("الفقه المقارن");
  });

  it("moves a name in two departments to the one with more reviews, with no ruling", () => {
    const department = listed([
      page("kept", "محمد أحمد ولد سيداتي", "قسم نظم المعلومات", 14),
      page("other", "محمد احمد ولد سيداتي", "قسم الرياضيات", 85),
    ]);
    expect(department).toBe("قسم الرياضيات");
  });

  it("does not let a page with no department win", () => {
    const department = listed(
      [page("kept", "سارة العتيبي", "قسم الاختبار", 3), page("blank", "ساره العتيبي", "", 50)],
      [same("blank", "kept")],
    );
    expect(department).toBe("قسم الاختبار");
  });
});
