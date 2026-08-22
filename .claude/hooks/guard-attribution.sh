#!/usr/bin/env bash
# House rule: nothing in this repository says Claude. Khalid is the only
# author, and the only contributor GitHub ever sees.
#
# Two surfaces, because attribution arrives two ways. Tools append trailers
# and footers to commits, tags and pull requests, so git-writing commands are
# checked. Attribution also gets typed into files, so written content is
# checked as well.
#
# CLAUDE.md and this script are exempt: both have to name the patterns in
# order to forbid them.
set -uo pipefail

input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi

ATTRIBUTION='co-authored-by|claude-session|generated with .{0,3}claude|noreply@anthropic\.com|claude\.com/claude-code|anthropic\.com/claude-code'

deny() {
  {
    echo "Blocked: AI attribution. Khalid is the sole author of this repository."
    echo "Remove the trailer or footer and retry. Matched:"
    printf '%s\n' "$1" | head -3 | sed 's/^/  /'
  } >&2
  exit 2
}

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)
if [ -n "$cmd" ]; then
  # Only git-writing commands. Content is the other branch's job, and a
  # blanket scan here would block every grep that mentions the patterns.
  if printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+(commit|tag)|gh[[:space:]]+(pr|issue)'; then
    hit=$(printf '%s' "$cmd" | grep -Eio "$ATTRIBUTION" || true)
    [ -n "$hit" ] && deny "$hit"
  fi
  exit 0
fi

path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
# Paths arrive with Windows separators, so match on a normalised copy.
# Pure bash rather than tr: the tr form needs an unescaped backslash, which
# GNU tr warns about on every call, so it printed noise on every edit.
backslash='\'
case "${path//"$backslash"//}" in
  */CLAUDE.md|CLAUDE.md|*/guard-attribution.sh) exit 0 ;;
esac

content=$(printf '%s' "$input" | jq -r '
  [.tool_input.content, .tool_input.new_string, (.tool_input.edits[]?.new_string)]
  | map(select(. != null)) | join("\n")
' 2>/dev/null)
[ -z "$content" ] && exit 0

hit=$(printf '%s' "$content" | grep -Eio "$ATTRIBUTION" || true)
[ -n "$hit" ] && deny "$hit"

exit 0
