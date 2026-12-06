/**
 * Tells the deployed site that the database changed, so every held page is
 * rebuilt on its next visit rather than within the hour. The CLI does this
 * after each command that writes; `nahj site refresh` does it after anything
 * else that writes, such as a term's SQL files run by hand.
 *
 * It needs REVALIDATE_SECRET and SITE_URL, the pair the site holds too. A
 * refresh that fails never fails the import before it: the data is in, and the
 * hour still brings the pages round.
 */
import { loadEnv } from "@nahj/db";

export interface RefreshOutcome {
  readonly kind: "refreshed" | "skipped" | "failed";
  readonly message: string;
}

const CATCH_UP = "its held pages catch up within the hour";

export async function refreshSite(
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<RefreshOutcome> {
  const secret = env["REVALIDATE_SECRET"];
  const site = env["SITE_URL"];
  if (!secret || !site) {
    return {
      kind: "skipped",
      message: `The site was not told, since REVALIDATE_SECRET and SITE_URL are not both set: ${CATCH_UP}.`,
    };
  }

  let endpoint: URL;
  try {
    endpoint = new URL("/api/revalidate", site);
  } catch {
    return { kind: "failed", message: `The site was not told: SITE_URL is not an address (${site}).` };
  }

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      return { kind: "refreshed", message: `Told ${endpoint.origin}: every page is rebuilt on its next visit.` };
    }
    return { kind: "failed", message: `${endpoint.origin} refused the refresh (HTTP ${response.status}), so ${CATCH_UP}.` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { kind: "failed", message: `Could not reach ${endpoint.origin} (${reason}), so ${CATCH_UP}.` };
  }
}

/** After a command that wrote: report the refresh, and never fail on it. */
export async function refreshAfterWrite(): Promise<void> {
  loadEnv();
  const outcome = await refreshSite();
  if (outcome.kind === "refreshed") console.log(`\n${outcome.message}`);
  else console.warn(`\n${outcome.message}`);
}

/** `nahj site refresh`: asked for by name, so anything short of done fails. */
export async function siteRefresh(argv: readonly string[]): Promise<void> {
  if (argv.length > 0) throw new Error("site refresh takes no arguments.");
  loadEnv();
  const outcome = await refreshSite();
  if (outcome.kind !== "refreshed") throw new Error(outcome.message);
  console.log(outcome.message);
}
