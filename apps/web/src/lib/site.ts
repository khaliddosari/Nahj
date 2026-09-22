/**
 * The site's own address, which robots.txt, the sitemap and every canonical
 * URL need as an absolute value.
 *
 * Read at request time on the server, which is why the variable has no
 * NEXT_PUBLIC_ prefix: Next inlines those at build time, so a deploy that
 * sets the address only in its runtime environment would ship a robots.txt
 * advertising a sitemap on localhost. Nothing in the browser needs this.
 *
 * Nothing is deployed yet, so the fallback is localhost rather than a guessed
 * domain: a sitemap full of URLs on a hostname nobody owns is worse than one
 * that is obviously local.
 */
export function siteUrl(): URL {
  return new URL(process.env["SITE_URL"] ?? "http://localhost:3000");
}

export const SITE_NAME = "نهج";
