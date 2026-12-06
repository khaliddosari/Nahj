import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/.next/**", "**/node_modules/**", "**/next-env.d.ts"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // packages/core must never import from packages/db, packages/llm, or
    // anything that does I/O. If a function there needs a database
    // connection to be tested, the design is wrong: pass data in, get a
    // result out. This backs up test/purity.test.ts at lint time, before
    // the build even runs.
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "node:*",
                "@nahj/db",
                "@nahj/db/*",
                "@nahj/llm",
                "@nahj/llm/*",
                "@nahj/pipeline",
                "@nahj/pipeline/*",
                "postgres",
                "drizzle-orm",
                "drizzle-orm/*",
              ],
              message:
                "packages/core must stay pure: no DB, no network, no LLM. Pass data in, get a result out.",
            },
          ],
        },
      ],
    },
  },
  {
    // Link prefetching is off site-wide, pending Khalid's review (CLAUDE.md).
    // Every link goes through the one component that turns it off, so a direct
    // import of next/link cannot quietly turn it back on for part of the site.
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/components/link.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message: "Import Link from @/components/link, which keeps prefetching off.",
            },
          ],
        },
      ],
    },
  },
);
