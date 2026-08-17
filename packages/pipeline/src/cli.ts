/**
 * `pnpm nahj` entry point. Scrapers, normalisers, and the Banner capture
 * land in S1 (see CLAUDE.md). Nothing here yet on purpose: this package is
 * a stub so `pnpm nahj` fails with a clear message instead of "command not
 * found" until that work starts.
 */
const [command] = process.argv.slice(2);

console.error(
  command
    ? `nahj ${command}: packages/pipeline has not been built yet (S1). See CLAUDE.md.`
    : "packages/pipeline has not been built yet (S1). See CLAUDE.md.",
);
process.exit(1);
