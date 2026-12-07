import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { fromRepoRoot } from "../src/client.js";
import { REPO_ROOT } from "../src/env.js";

describe("fromRepoRoot", () => {
  it("reads a relative file: address from the repo root, wherever the command runs", () => {
    expect(fromRepoRoot("file:nahj.db")).toBe(pathToFileURL(join(REPO_ROOT, "nahj.db")).href);
  });

  it("keeps what follows the path", () => {
    expect(fromRepoRoot("file:nahj.db?mode=ro")).toBe(
      `${pathToFileURL(join(REPO_ROOT, "nahj.db")).href}?mode=ro`,
    );
  });

  it("leaves Turso, memory and absolute addresses alone", () => {
    for (const url of [
      "libsql://nahj-example.aws-eu-central-1.turso.io",
      ":memory:",
      "file::memory:",
      "file:/var/nahj.db",
      "file:///var/nahj.db",
    ]) {
      expect(fromRepoRoot(url)).toBe(url);
    }
  });
});
