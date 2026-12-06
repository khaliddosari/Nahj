// The command table is data, and `nahj help` is generated from it, so the
// thing worth testing is that the router and the help text cannot drift
// apart: every command the help advertises must be reachable, and a longer
// name must win over a prefix of it.
import { describe, expect, it } from "vitest";
import { COMMANDS, helpText, resolve } from "../src/commands.js";

describe("command table", () => {
  it("advertises every command in help", () => {
    for (const command of COMMANDS) expect(helpText()).toContain(command.name);
  });

  it("has no duplicate names", () => {
    const names = COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("names the commands that only read, since every other one tells the site it wrote", () => {
    const readers = COMMANDS.filter((command) => !command.writes).map((command) => command.name);
    expect(readers).toEqual(["plan read", "schedule read", "syllabus read", "review", "site refresh"]);
  });

  it("gives every unbuilt command a stage to wait on", () => {
    for (const command of COMMANDS) {
      if (!command.run) expect(command.stage).toMatch(/^S\d$/);
    }
  });
});

describe("resolve", () => {
  it("matches a two-word command and returns the rest", () => {
    const match = resolve(["plan", "import", "a.pdf", "--cohort", "1447"]);
    expect(match?.command.name).toBe("plan import");
    expect(match?.rest).toEqual(["a.pdf", "--cohort", "1447"]);
  });

  it("matches a one-word command", () => {
    expect(resolve(["scrape", "plans"])?.command.name).toBe("scrape");
    expect(resolve(["scrape", "plans"])?.rest).toEqual(["plans"]);
  });

  it("prefers the longest name, so a future 'plan' cannot shadow 'plan import'", () => {
    const table = [...COMMANDS].sort((a, b) => a.name.length - b.name.length);
    const prefixed = table.filter((c) => table.some((o) => o !== c && o.name.startsWith(`${c.name} `)));
    for (const shorter of prefixed) {
      const longer = table.find((o) => o !== shorter && o.name.startsWith(`${shorter.name} `))!;
      expect(resolve(longer.name.split(" "))?.command.name).toBe(longer.name);
    }
    expect(resolve(["plan", "import"])?.command.name).toBe("plan import");
  });

  it("returns null for a command that does not exist", () => {
    expect(resolve(["nonsense"])).toBe(null);
    expect(resolve([])).toBe(null);
  });

  it("does not match a command name that is only a prefix of the typed word", () => {
    expect(resolve(["scraper"])).toBe(null);
  });
});
