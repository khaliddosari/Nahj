#!/usr/bin/env bash
# Docs drift because a decision changes mid-session and the commit lands
# before the prose does. Nobody notices until the README describes a repo that
# no longer exists.
#
# This is aimed at the agent, not at Khalid. PreToolUse hooks only ever see
# tool calls, so a `git commit` typed into a terminal never reaches this file.
# The agent is the one that commits mid-session with the docs half a decision
# behind, and the agent is the one this stops.
#
# A hook cannot write prose, so this does not "update" anything. It refuses the
# commit, names the exact line, and the agent fixes the doc and retries. That
# is the half a script can do, and it is the half that stops drift reaching
# main.
#
# Every check here is an EXACT identifier comparison: a script name, an env var,
# a package directory, a renamed SQL column. Nothing tries to judge whether the
# prose is any good, because a check that guesses gets muted within a week, and
# a muted check is worse than no check.
#
# Failure policy is deliberately split:
#   - malformed hook input   -> fail CLOSED, same as the other guards
#   - a definite mismatch    -> fail CLOSED, that is the whole point
#   - cannot compute a check -> fail OPEN and stay silent
# The last one matters. If vitest is mid-refactor, blocking every commit until
# the suite runs again turns this into an obstacle rather than a guard.
set -uo pipefail

input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "Blocked: hook could not parse its input. Refusing to allow the call." >&2
  exit 2
fi

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)
[ -z "$cmd" ] && exit 0

printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+commit([[:space:]]|$)' || exit 0

REPO="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -d "$REPO" ] || exit 0
cd "$REPO" || exit 0

DOCS="CLAUDE.md README.md"

# `git commit -a` stages tracked changes at commit time, so the index does not
# yet hold them and --cached would report an empty changeset. Diff against HEAD
# in that case or every check below silently passes on exactly the commits that
# sweep up the most files.
if printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+commit[^|;]*[[:space:]]-[a-zA-Z]*a'; then
  staged=$(git diff --name-only HEAD 2>/dev/null)
else
  staged=$(git diff --cached --name-only 2>/dev/null)
fi
[ -z "$staged" ] && exit 0

problems=""
note() { problems="${problems}  - $1"$'\n'; }
staged_has() { printf '%s\n' "$staged" | grep -qx "$1"; }

# --- package.json scripts must appear in the Commands block ----------------
if staged_has "package.json"; then
  while read -r script; do
    [ -z "$script" ] && continue
    grep -qF "pnpm $script" CLAUDE.md \
      || note "package.json has script \"$script\" but CLAUDE.md's Commands block never mentions \`pnpm $script\`."
    # jq emits CRLF on Windows, so an unstripped name is "build\r" and every
    # lookup misses. That failure is silent and inverted: it reports drift on
    # scripts that are documented perfectly well.
  done <<< "$(jq -r '.scripts // {} | keys[]' package.json 2>/dev/null | tr -d '\r')"
fi

# --- .env.example variables must appear in the Environment table -----------
ENV_TEMPLATE=".env.example"
if staged_has "$ENV_TEMPLATE"; then
  while read -r var; do
    [ -z "$var" ] && continue
    grep -qF "\`$var\`" CLAUDE.md \
      || note "$ENV_TEMPLATE defines $var but CLAUDE.md's Environment table does not list it."
  done <<< "$(grep -oE '^[A-Z][A-Z0-9_]*=' "$ENV_TEMPLATE" 2>/dev/null | tr -d '=')"
fi

# --- a new workspace package must appear in the Layout block ---------------
while read -r manifest; do
  [ -z "$manifest" ] && continue
  dir=$(dirname "$manifest")
  # Only a NEW package is interesting. An edit to an existing manifest says
  # nothing about the Layout block being stale.
  git cat-file -e "HEAD:$manifest" 2>/dev/null && continue
  grep -qF "$dir/" CLAUDE.md \
    || note "new workspace package $dir/ is not in CLAUDE.md's Layout block."
done <<< "$(printf '%s\n' "$staged" | grep -E '^(packages|apps)/[^/]+/package\.json$')"

# --- a renamed or dropped SQL column must not survive in the prose ---------
# Old migrations are immutable history and legitimately keep the old name, so
# only the docs are searched. This is the score -> score_percent case: the
# column moved and CLAUDE.md kept describing the old one.
while read -r migration; do
  [ -z "$migration" ] && continue
  [ -f "$migration" ] || continue
  while read -r old; do
    [ -z "$old" ] && continue
    # Short names are skipped. `id`, `key`, `name` and friends turn up in prose
    # for a hundred unrelated reasons, and a check that cries wolf gets muted,
    # taking the useful checks with it.
    [ "${#old}" -lt 5 ] && continue
    for doc in $DOCS; do
      [ -f "$doc" ] || continue
      # Bounded on non-identifier characters rather than backticks. The docs
      # write it as `instructor_rating.score_percent`, so matching on exact
      # backticks would look correct and quietly find nothing.
      grep -qE "(^|[^A-Za-z0-9_])${old}([^A-Za-z0-9_]|\$)" "$doc" \
        && note "$migration renames or drops \`$old\`, but $doc still refers to it."
    done
  done <<< "$(grep -oiE 'RENAME[[:space:]]+COLUMN[[:space:]]+[a-z0-9_]+|DROP[[:space:]]+COLUMN[[:space:]]+(IF[[:space:]]+EXISTS[[:space:]]+)?[a-z0-9_]+' "$migration" 2>/dev/null | awk '{print $NF}' | tr -d '\r' | sort -u)"
done <<< "$(printf '%s\n' "$staged" | grep -E '^packages/db/migrations/.*\.sql$')"

# --- a hardcoded test count in the docs must still be true -----------------
# The only check here that costs real time, and the only one that has drifted
# twice. Skipped entirely unless a test or source file is staged AND a doc
# actually claims a number, so most commits never pay for it.
if printf '%s\n' "$staged" | grep -qE '^packages/.*/(test|src)/.*\.ts$'; then
  for doc in $DOCS; do
    [ -f "$doc" ] || continue
    claimed=$(grep -oE '[0-9]+ tests' "$doc" 2>/dev/null | head -1 | awk '{print $1}')
    [ -z "$claimed" ] && continue
    # vitest colours the summary, so the raw line is "Tests \e[32m123 passed".
    # Without stripping the escapes the pattern never matches, `actual` is
    # empty, and the fail-open branch below silently disables this check.
    actual=$(pnpm test 2>/dev/null \
      | sed -r 's/\x1b\[[0-9;]*[mK]//g' \
      | grep -oE 'Tests +[0-9]+ passed' | grep -oE '[0-9]+' | head -1)
    # Fail open: an unrunnable suite is not evidence the docs are wrong.
    [ -z "$actual" ] && continue
    [ "$claimed" = "$actual" ] \
      || note "$doc claims \"$claimed tests\" but the suite reports $actual."
  done
fi

if [ -n "$problems" ]; then
  {
    echo "Blocked: the docs would drift from this commit."
    echo
    printf '%s' "$problems"
    echo "Update the doc, stage it with the change, and commit again."
    echo
    echo "Do not edit this hook to get past it. If the rule is genuinely wrong,"
    echo "say so to Khalid and leave it to him, the same as every other guard."
  } >&2
  exit 2
fi

exit 0
