#!/usr/bin/env bash
# Destructive commands, and anything aimed at production.
#
# The TURSO_DATABASE_URL check is the important one: anything but a file: or
# :memory: address is Turso, and a destructive statement against Turso is not
# recoverable from here.
#
# It sees the variable only when it is set in the environment the agent runs
# in. The CLI also reads .env, which no hook reads, so a command that should
# not reach Turso sets a file: address itself.
set -uo pipefail

input=$(cat)

# Fail CLOSED on malformed input. A guard that silently passes when it cannot
# read its own stdin is not a guard: any parse failure would become an open
# door, and the failure would be invisible.
if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)
[ -z "$cmd" ] && exit 0

deny() { printf 'Blocked: %s\n' "$1" >&2; exit 2; }

printf '%s' "$cmd" | grep -Eq 'rm[[:space:]]+(-[a-zA-Z]*[rR][a-zA-Z]*[fF]|-[a-zA-Z]*[fF][a-zA-Z]*[rR])' \
  && deny "recursive force delete. Remove specific paths instead."

# Every push, not just the dangerous ones. Khalid runs them, so there is no
# push this hook should let through, and a blanket rule cannot be reasoned
# around at three in the morning.
printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+push([[:space:]]|$)' \
  && deny "git push. Khalid runs every push. Commit locally and say what is ready."

# Production database protection. SQLite has no TRUNCATE: a DELETE FROM is how
# a table is emptied there.
case "${TURSO_DATABASE_URL:-}" in
  ""|file:*|:memory:) ;;
  *)
    printf '%s' "$cmd" | grep -Eiq 'drop[[:space:]]+(table|index|trigger|view)|delete[[:space:]]+from|db:reset' \
      && deny "destructive SQL while TURSO_DATABASE_URL points at Turso."
    printf '%s' "$cmd" | grep -Eq 'nahj[[:space:]]+scrape' \
      && deny "scraping into the production database. Point TURSO_DATABASE_URL at a file: address first."
    ;;
esac
exit 0
