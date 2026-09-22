import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Everything under packages/db/test needs a live Postgres, so the whole
    // directory is excluded rather than the files named one at a time: the
    // second DB test went straight into `pnpm test` as a skip, and a skip is
    // one env var away from being a real connection. pnpm test:db runs them.
    include: [
      "packages/**/test/**/*.test.ts",
      "packages/**/src/**/*.test.ts",
      "apps/**/test/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "packages/db/test/**"],
  },
});
