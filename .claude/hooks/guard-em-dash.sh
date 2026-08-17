#!/usr/bin/env bash
# House rule: no em dashes. Not in prose, code, comments, or commit messages.
#
# One exception, and it is data rather than punctuation: the NO_PREREQ set in
# packages/core/src/prereq.ts holds a literal em dash (U+2014) and en dash
# (U+2013) on purpose, because plan cells use them to mean "this cell is
# empty". Deleting those entries silently breaks prerequisite parsing, so a
# line defining NO_PREREQ is allowed to carry one.
set -uo pipefail

input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi

# Built from its bytes so this file contains no em dash of its own to trip on.
em=$(printf '\xe2\x80\x94')

content=$(printf '%s' "$input" | jq -r '
  [.tool_input.content, .tool_input.new_string, (.tool_input.edits[]?.new_string)]
  | map(select(. != null)) | join("\n")
' 2>/dev/null)
[ -z "$content" ] && exit 0

offending=$(printf '%s' "$content" | grep -F "$em" | grep -v 'NO_PREREQ' || true)
[ -z "$offending" ] && exit 0

{
  echo "Blocked: em dash found. Use a comma, a colon, a full stop, or brackets."
  printf '%s\n' "$offending" | head -3 | sed 's/^/  /'
} >&2
exit 2
