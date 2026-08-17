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
    include: ["test/schema-drift.test.ts"],
  },
});
