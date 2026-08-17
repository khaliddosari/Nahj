#!/usr/bin/env bash
# Destructive commands, and anything aimed at production.
#
# The DATABASE_URL check is the important one: a non-localhost host is Neon,
# and a reset against Neon is not recoverable from here.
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

# Production database protection.
if [ -n "${DATABASE_URL:-}" ] && ! printf '%s' "$DATABASE_URL" | grep -Eq '@(localhost|127\.0\.0\.1|::1)'; then
  printf '%s' "$cmd" | grep -Eiq 'drop[[:space:]]+(schema|database)|db:reset|truncate[[:space:]]+table' \
    && deny "destructive SQL while DATABASE_URL points at a non-localhost host (that is Neon)."
  printf '%s' "$cmd" | grep -Eq 'nahj[[:space:]]+scrape' \
    && deny "scraping into the production database. Point DATABASE_URL at localhost first."
fi
exit 0
