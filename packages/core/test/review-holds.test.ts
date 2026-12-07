import { describe, expect, it } from "vitest";

import { DEPARTMENTS } from "../src/departments.js";
import { heldForReview, REVIEW_HOLDS } from "../src/review-holds.js";

describe("REVIEW_HOLDS", () => {
  it("holds the three courses of 2026-12-07, each under its own department", () => {
    expect([...heldForReview("IT")]).toEqual(["IT1494", "CS1242"]);
    expect([...heldForReview("IS")]).toEqual(["IS1486"]);
    expect([...heldForReview("CS")]).toEqual([]);
  });

  it("names only departments Nahj shows, and no course twice in one", () => {
    const shown = new Set(DEPARTMENTS.map((d) => d.shortCode));
    expect(REVIEW_HOLDS.every((hold) => shown.has(hold.department))).toBe(true);
    const pairs = REVIEW_HOLDS.map((hold) => `${hold.department} ${hold.courseCode}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });
});
