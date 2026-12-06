/**
 * `pnpm nahj` entry point. The command table in commands.ts is the single
 * source of truth for what exists; this file only routes and reports.
 */
import { COMMANDS, helpText, resolve } from "./commands.js";
import { refreshAfterWrite } from "./site-refresh.js";

async function main(argv: readonly string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === "help" || argv[0] === "--help" || argv[0] === "-h") {
    console.log(helpText());
    return 0;
  }

  const match = resolve(argv);
  if (!match) {
    console.error(`nahj: unknown command '${argv.join(" ")}'.\n`);
    console.error(helpText());
    return 2;
  }

  const { command, rest } = match;
  if (!command.run) {
    console.error(
      `nahj ${command.name}: not built yet, lands in ${command.stage}. See CLAUDE.md.`,
    );
    return 1;
  }

  await command.run(rest);
  if (command.writes && !rest.includes("--dry-run")) await refreshAfterWrite();
  return 0;
}

// An unknown command exits 2 and an unbuilt one exits 1, so a CI step can
// tell "you typed it wrong" from "this is not ready".
main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`nahj: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });

export { COMMANDS };
