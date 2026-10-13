// The newer unirate scraper writes a bare array of profiles, where the importer
// reads an object with a doctors array. This adapter is the only place that
// difference lives. It carries nothing the importer does not use, and it cleans
// what the scraper copied off the page: the department of 120 profiles ended in
// a zero-width space, which no pattern treats as whitespace and which would make
// two pages of one person look like two different departments.
import { describe, expect, it } from "vitest";

import { parseUnirateCapture } from "../src/unirate.js";
import { unirateScrapeToCapture } from "../src/unirate-scrape.js";

const profile = (over: Record<string, unknown> = {}) => ({
  key: "whem8ZGCOx",
  url: "https://unirate.example/doctor/whem8ZGCOx",
  name: "إبراهيم إبراهيم السيد البطل",
  rank: "محاضر",
  department: "قسم الرياضيات",
  overall_score: "81.1%",
  score_teaching: "80.9%",
  top_tags: ["اختبارات سهلة", "اختبارات سهلة"],
  views_count: 296,
  ratings_count: 82,
  reviews: ["مرن في الحضور"],
  ...over,
});

const UNIVERSITY = "جامعة الإمام محمد بن سعود الإسلامية";
const meta = { university: UNIVERSITY, scrapedAt: new Date("2026-10-12T03:12:08Z") };
const read = (rows: unknown[]) => parseUnirateCapture(unirateScrapeToCapture(rows, meta));

describe("a scraped profile", () => {
  it("becomes the record the importer reads", () => {
    const capture = unirateScrapeToCapture([profile()], meta) as {
      university: string;
      scraped_at: string;
      doctors: Record<string, unknown>[];
    };
    expect(capture.university).toBe(UNIVERSITY);
    expect(capture.scraped_at).toBe("2026-10-12 03:12:08");
    expect(capture.doctors).toEqual([
      {
        doctor_key: "whem8ZGCOx",
        name: "إبراهيم إبراهيم السيد البطل",
        department: "قسم الرياضيات",
        overall_rating: "81.1%",
        reviews_count: 82,
        profile_url: "https://unirate.example/doctor/whem8ZGCOx",
      },
    ]);
  });

  it("carries no review text and no tags forward", () => {
    const [doctor] = (unirateScrapeToCapture([profile()], meta) as { doctors: object[] }).doctors;
    expect(JSON.stringify(doctor)).not.toMatch(/اختبارات|مرن|top_tags|reviews"/);
  });

  it("is read by the importer with its score, count and department", () => {
    const { instructors } = read([profile()]);
    expect(instructors).toHaveLength(1);
    expect(instructors[0]).toMatchObject({ externalId: "whem8ZGCOx", department: "قسم الرياضيات", scorePercent: 81.1, reviewCount: 82 });
  });

  it("is unrated, with no score at all, when nobody has rated it: the box prints 0%, which is not a score", () => {
    const { instructors } = read([profile({ overall_score: "0%", ratings_count: 0 })]);
    expect(instructors[0]).toMatchObject({ scorePercent: null, reviewCount: 0, rawScore: "0%" });
  });

  it("keeps a real 0% when it has ratings", () => {
    const { instructors } = read([profile({ overall_score: "0%", ratings_count: 1 })]);
    expect(instructors[0]).toMatchObject({ scorePercent: 0, reviewCount: 1 });
  });
});

describe("what the scraper copied off the page", () => {
  it("loses its zero-width spaces and bidi marks, which no pattern treats as whitespace", () => {
    const { instructors } = read([profile({ department: "قسم الكيمياء\u200B", name: "أحلام\u200E القاسمي\u200F" })]);
    expect(instructors[0]!.department).toBe("قسم الكيمياء");
    expect(instructors[0]!.nameAr).toBe("أحلام القاسمي");
  });

  it("has its doubled spaces collapsed", () => {
    const { instructors } = read([profile({ name: "أحلام مولدي  القاسمي" })]);
    expect(instructors[0]!.nameAr).toBe("أحلام مولدي القاسمي");
  });

  // A person is filed under the department their pages hold the most reviews
  // in, summed by department name. With the hidden character left in, the two
  // chemistry pages would count as two departments and physics would win.
  it("sums two pages of one department, whichever of them had the hidden character", () => {
    const { instructors, collisions } = read([
      profile({ key: "A", department: "قسم الكيمياء\u200B", overall_score: "10%", ratings_count: 3 }),
      profile({ key: "B", department: "قسم الكيمياء", overall_score: "20%", ratings_count: 3 }),
      profile({ key: "C", department: "قسم الفيزياء", overall_score: "30%", ratings_count: 5 }),
    ]);
    expect(instructors).toHaveLength(1);
    expect(collisions[0]).toMatchObject({ keptExternalId: "A", queued: [], department: "قسم الكيمياء" });
  });

  it("merges one name in two departments, on Khalid's ruling that it is one person", () => {
    const { collisions } = read([profile({ key: "A" }), profile({ key: "B", department: "قسم الفيزياء" })]);
    expect(collisions[0]!.merged.map((page) => page.externalId)).toEqual(["B"]);
    expect(collisions[0]!.queued).toEqual([]);
  });
});

describe("what is not a profile", () => {
  it("is passed to the importer, which rejects it by name and says why", () => {
    const { instructors, rejected } = read([profile({ key: "", name: "" }), profile({ key: "C1", name: "قسم الرياضيات" }), profile()]);
    expect(instructors).toHaveLength(1);
    expect(rejected.map((entry) => entry.reason)).toEqual([
      "record has no key or no name",
      "name begins with قسم, so it is a department",
    ]);
  });

  it("is a file that is not an array of profiles at all", () => {
    expect(() => unirateScrapeToCapture({ doctors: [] }, meta)).toThrow(/array/);
    expect(() => unirateScrapeToCapture("nope", meta)).toThrow(/array/);
  });

  it("states no capture time when it was not given one", () => {
    const capture = unirateScrapeToCapture([profile()], { university: UNIVERSITY, scrapedAt: null }) as { scraped_at?: string };
    expect(capture.scraped_at).toBeUndefined();
  });
});
