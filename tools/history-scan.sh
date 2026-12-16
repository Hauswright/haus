#!/usr/bin/env bash
# Full-history secrets scan (#49): refuses to run on a shallow clone so older commits can never be silently skipped.
set -euo pipefail

if ! git rev-parse --git-dir >/dev/null 2>&1; then
  echo "ERROR: not inside a git repository." >&2
  exit 2
fi

SHALLOW="$(git rev-parse --is-shallow-repository)"
if [ "$SHALLOW" != "false" ]; then
  echo "ERROR: shallow clone detected (git rev-parse --is-shallow-repository = $SHALLOW). Run 'git fetch --unshallow' first." >&2
  exit 1
fi

cd "$(git rev-parse --show-toplevel)"

COMMIT_COUNT="$(git rev-list --all --count)"
echo "history-scan: full clone verified (is-shallow-repository=false); scanning $COMMIT_COUNT commits across all branches and tags (5 patterns, including merge diffs)..."

PATTERN='(sk-ant-api[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----)'
PROD_HITS="$(git log --all -m -G"$PATTERN" --oneline -- . ':!test/' || true)"
TEST_HITS="$(git log --all -m -G"$PATTERN" --oneline -- test/ || true)"

if [ -n "$PROD_HITS" ]; then
  echo "FAIL: potential secret pattern found outside test/ in commit history:" >&2
  echo "$PROD_HITS" >&2
  exit 1
fi

if [ -n "$TEST_HITS" ]; then
  TEST_COUNT="$(printf '%s\n' "$TEST_HITS" | wc -l | tr -d ' ')"
  echo "INFO: $TEST_COUNT commit(s) contain planted dummy test-key patterns under test/ (expected for redaction/provenance tests)."
fi

echo "PASS: scanned $COMMIT_COUNT commits across all refs (5 patterns, including merge diffs); zero hits outside test/."
