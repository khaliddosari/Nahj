// 1448 is the only cohort the site covers, and it reads the 1447 plan rather
// than one of its own, so the year a catalog is keyed on and the cohort it is
// shown to are different numbers.
import { describe, expect, it } from "vitest";

import { covered } from "../src/lib/cohort.js";

describe("covered", () => {
  it("keeps the plan 1448 reads and drops every older cohort's", () => {
    const rows = [1447, 1445, 1444].map((admissionYear) => ({ admissionYear }));
    expect(covered(rows)).toEqual([{ admissionYear: 1447 }]);
  });

  it("does not take a catalog keyed 1448 for the plan 1448 reads", () => {
    expect(covered([{ admissionYear: 1448 }])).toEqual([]);
  });
});
