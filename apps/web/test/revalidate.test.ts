// The one door into the site's cache. A wrong guess, a near miss and a site
// with no secret configured must all be refused alike.
import { describe, expect, it } from "vitest";

import { authorised } from "../src/lib/revalidate.js";

describe("authorised", () => {
  it("accepts the secret as a bearer token", () => {
    expect(authorised("Bearer s3cret", "s3cret")).toBe(true);
  });

  it("refuses a wrong, partial, longer or bare token, and none at all", () => {
    expect(authorised("Bearer s3cre", "s3cret")).toBe(false);
    expect(authorised("Bearer s3crets", "s3cret")).toBe(false);
    expect(authorised("Bearer S3CRET", "s3cret")).toBe(false);
    expect(authorised("s3cret", "s3cret")).toBe(false);
    expect(authorised(null, "s3cret")).toBe(false);
  });

  it("refuses everyone when the site has no secret", () => {
    expect(authorised("Bearer ", "")).toBe(false);
    expect(authorised("Bearer undefined", undefined)).toBe(false);
  });
});
