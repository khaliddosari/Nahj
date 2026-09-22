import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Separate from the root config on purpose: this is the one suite that
// needs a live Postgres, so it needs its own entry point rather than living
// inside the include/exclude split that keeps `pnpm test` DB-free. `root`
// is pinned here because this file is invoked with --config from the repo
// root, where relative include globs would otherwise resolve against the
// wrong directory.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    include: ["test/schema-drift.test.ts", "test/catalog-import.test.ts"],
    // The importer test mutates rows, so it must not race the drift test.
    fileParallelism: false,
    // drizzle-orm is ESM containing an internal require cycle. Left to
    // Node's resolver, vitest require()s it and Node refuses the cycle
    // outright, so the suite cannot even load. Inlining hands it to Vite,
    // which loads it as ESM. This only shows up on a clean install, which
    // is what CI does, so a passing local run does not prove it.
    server: { deps: { inline: [/drizzle-orm/] } },
  },
});
