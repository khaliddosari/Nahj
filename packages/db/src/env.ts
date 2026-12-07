/**
 * Node has read .env itself since v20.12, so there is no dotenv dependency
 * here to keep current.
 *
 * This exists because the tsx entry points never loaded .env at all. Next
 * loads it for the web app, but `pnpm db:migrate` and `pnpm db:status` read
 * process.env directly, so they reported the database address as unset while
 * it sat in .env the whole time.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Loads the repo-root .env when there is one. Absent is normal in CI. */
export function loadEnv(): void {
  const envPath = join(REPO_ROOT, ".env");
  if (existsSync(envPath)) process.loadEnvFile(envPath);
}
