import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * Every link on the site, with prefetching off (Khalid, 2026-12-06, pending his
 * review). Vercel's free plan allows 1,000,000 CDN requests a month and Next
 * spends one on every link that scrolls into view, so the course and instructor
 * lists and the prerequisite graph alone would use up a registration month.
 * `prefetch` is left out of the props, so no link can turn it back on alone.
 */
export default function Link(props: Omit<ComponentProps<typeof NextLink>, "prefetch">) {
  return <NextLink {...props} prefetch={false} />;
}
