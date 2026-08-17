// packages/core must never import from packages/db, packages/llm, or
// anything that does I/O. If a function here needs a database connection to
// be tested, the design is wrong: pass data in, get a result out.
//
// This is the runtime backstop for the ESLint no-restricted-imports rule
// scoped to this package: eslint.config.js catches it while you type, this
// fails the build even if a lint step was skipped.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

const FORBIDDEN_IMPORT_RE = /from\s+["'](node:|@nahj\/db|@nahj\/llm|@nahj\/pipeline|postgres|drizzle-orm)/;

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("core purity", () => {
  it.each(tsFiles(SRC_DIR))("%s has no forbidden imports", (file) => {
    const content = readFileSync(file, "utf8");
    expect(FORBIDDEN_IMPORT_RE.test(content)).toBe(false);
  });
});
