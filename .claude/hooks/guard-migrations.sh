#!/usr/bin/env bash
# An applied migration is immutable: migrate.ts refuses to run once a
# file's checksum no longer matches what is recorded, and that failure
# surfaces days later on a different machine. This is the earlier check,
# for editors instead of the migrator: a migration file already committed
# has, for all anyone knows, already been applied somewhere, so editing it
# here is blocked the same way. A new, not-yet-committed migration file is
# unaffected. Changing the schema means a new numbered file, always.
set -uo pipefail

input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi

path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
[ -z "$path" ] && exit 0

# Paths arrive with Windows separators, so match on a normalised copy.
# Pure bash rather than tr: the tr form needs an unescaped backslash, which
# GNU tr warns about on every call, so it printed noise on every edit.
backslash='\'
# Both series: the SQLite one that runs on Turso, and the 17 Postgres ones,
# which stay untouched until they are archived.
case "${path//"$backslash"//}" in
  */packages/db/turso/migrations/*.sql|packages/db/turso/migrations/*.sql) ;;
  */packages/db/migrations/*.sql|packages/db/migrations/*.sql) ;;
  *) exit 0 ;;
esac

if git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
  echo "Blocked: $path is already committed, which makes it an applied migration." >&2
  echo "Add a new numbered migration file for the change instead." >&2
  exit 2
fi

exit 0
