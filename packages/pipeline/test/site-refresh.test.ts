// An import tells the site it changed. What matters: the secret goes to the
// right route and nowhere else, and a site that cannot be told is reported
// without the import before it being treated as failed.
import { describe, expect, it, vi } from "vitest";

import { refreshSite } from "../src/site-refresh.js";

const ENV = { REVALIDATE_SECRET: "s3cret", SITE_URL: "https://example.test/" };

const answering = (status: number) => vi.fn<typeof fetch>(async () => new Response(null, { status }));

describe("refreshSite", () => {
  it("posts the secret to the site's revalidate route", async () => {
    const fetchImpl = answering(200);
    const outcome = await refreshSite(ENV, fetchImpl);
    expect(outcome.kind).toBe("refreshed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://example.test/api/revalidate");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer s3cret");
  });

  it("tells no one without both the secret and the address", async () => {
    const fetchImpl = answering(200);
    expect((await refreshSite({ SITE_URL: ENV.SITE_URL }, fetchImpl)).kind).toBe("skipped");
    expect((await refreshSite({ REVALIDATE_SECRET: ENV.REVALIDATE_SECRET }, fetchImpl)).kind).toBe("skipped");
    expect((await refreshSite({ ...ENV, REVALIDATE_SECRET: "" }, fetchImpl)).kind).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports a refusal, and never repeats the secret", async () => {
    const outcome = await refreshSite(ENV, answering(401));
    expect(outcome.kind).toBe("failed");
    expect(outcome.message).toContain("401");
    expect(outcome.message).not.toContain("s3cret");
  });

  it("reports a site it cannot reach", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const outcome = await refreshSite(ENV, fetchImpl);
    expect(outcome.kind).toBe("failed");
    expect(outcome.message).toContain("fetch failed");
  });

  it("refuses an address that is not one, before sending anything", async () => {
    const fetchImpl = answering(200);
    const outcome = await refreshSite({ ...ENV, SITE_URL: "nahj" }, fetchImpl);
    expect(outcome.kind).toBe("failed");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
