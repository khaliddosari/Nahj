import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The database suites run on libSQL in memory, so every suite runs here:
    // no database server and no network.
    include: ["packages/**/test/**/*.test.ts", "packages/**/src/**/*.test.ts", "apps/**/test/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
  },
});
