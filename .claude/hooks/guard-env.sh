#!/usr/bin/env bash
# Secrets and student records. Two things must never be read, written, or
# reach a commit:
#
#   .env             OPENROUTER_API_KEY, and whichever DATABASE_URL is
#                    currently active (which, per guard-bash.sh, may be Neon).
#                    .env.example is documentation and stays open.
#   *.transcript.*   A transcript is a student's academic record. It is parsed,
#                    the useful fields are kept, and the file is discarded; it
#                    has no business being opened here. P4.
#
# Bash is matched as well as Read/Edit/Write, because `cat .env` bypasses a
# file_path check entirely.
set -uo pipefail

input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi

deny_env() {
  echo "Blocked: .env is never read or edited directly. Use .env.example as the reference." >&2
  exit 2
}

deny_transcript() {
  echo "Blocked: transcript files are student academic records and are never opened here." >&2
  exit 2
}

# Each name as a whole token. The leading guard is anything that cannot be part
# of a longer name, which covers a path separator, a quote and a plain space
# alike: `cat .env` has to be caught as surely as an absolute path to it. The
# trailing guard is what keeps .env.example and .environment readable.
BOUNDARY='(^|[^[:alnum:]_.-])'
ENV_RE="${BOUNDARY}[.]env([^.[:alnum:]_-]|\$)"
TRANSCRIPT_RE="[.]transcript[.]|${BOUNDARY}transcripts(/|\\\\|\$)"

path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
if [ -n "$path" ]; then
  printf '%s' "$path" | grep -Eq "$ENV_RE" && deny_env
  printf '%s' "$path" | grep -Eq "$TRANSCRIPT_RE" && deny_transcript
  exit 0
fi

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)
if [ -n "$cmd" ]; then
  printf '%s' "$cmd" | grep -Eq "$ENV_RE" && deny_env
  printf '%s' "$cmd" | grep -Eq "$TRANSCRIPT_RE" && deny_transcript
fi

exit 0
