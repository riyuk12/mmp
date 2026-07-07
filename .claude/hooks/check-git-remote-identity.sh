#!/bin/bash
# PreToolUse hook (Bash matcher): HARD RULE — any git command touching the
# remote for this repo must run under the personal ID riyuk12
# <rajatbose2641@gmail.com> with the riyuk12 remote. Blocks otherwise.
# EXPECTED_* env overrides exist only so the deny path can be tested.

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
EXPECTED_NAME="${EXPECTED_NAME:-riyuk12}"
EXPECTED_EMAIL="${EXPECTED_EMAIL:-rajatbose2641@gmail.com}"

cmd=$(jq -r '.tool_input.command // empty')

# Fast exit unless the command is git touching a remote.
printf '%s' "$cmd" | grep -qE '(^|[^[:alnum:]_-])git([^[:alnum:]_-]|$)' || exit 0
printf '%s' "$cmd" | grep -qE '(^|[^[:alnum:]_-])(push|pull|fetch|ls-remote|remote)([^[:alnum:]_-]|$)' || exit 0

name=$(git -C "$REPO_DIR" config user.name)
email=$(git -C "$REPO_DIR" config user.email)
remote_url=$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null)

if [ "$name" = "$EXPECTED_NAME" ] && [ "$email" = "$EXPECTED_EMAIL" ] && printf '%s' "$remote_url" | grep -q 'riyuk12'; then
  exit 0
fi

reason="BLOCKED: remote git actions in this repo must use the personal ID ${EXPECTED_NAME} <${EXPECTED_EMAIL}> with a riyuk12 remote. Found: ${name:-unset} <${email:-unset}>, remote: ${remote_url:-none}. Fix: git config user.name riyuk12 && git config user.email rajatbose2641@gmail.com"
jq -cn --arg r "$reason" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
exit 0
