import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site";

/**
 * Nothing is disallowed here, and the instructor pages are still kept out of
 * search results. Those two facts belong together.
 *
 * The intuitive setting is the wrong one. A `Disallow` stops a crawler
 * fetching the page, which also stops it ever reading the `noindex` on it, so
 * the URL can still appear in results with no content behind it and no way to
 * ask for its removal. `noindex` is the instruction that actually removes a
 * page, and it only works on a page the crawler is allowed to read.
 *
 * So: crawling is open, and every instructor page carries `noindex` in its
 * own metadata. The sitemap still omits them, because advertising a page you
 * do not want indexed is a mixed signal.
 *
 * Why keep them out at all: those pages carry a named person's rating,
 * republished from a site Nahj does not control. PLAN 4.19 promises removal
 * on request, and a page removed from Nahj can sit in a search cache for
 * weeks afterwards. Khalid can reverse this.
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/" }],
    sitemap: new URL("/sitemap.xml", siteUrl()).toString(),
  };
}
