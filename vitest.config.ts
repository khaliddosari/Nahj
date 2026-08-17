import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // schema-drift.test.ts needs a live Postgres, so it is excluded here.
    // pnpm test stays DB-free and network-free; CI runs it separately once
    // the service container is up.
    include: ["packages/**/test/**/*.test.ts", "packages/**/src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/schema-drift.test.ts"],
  },
});
