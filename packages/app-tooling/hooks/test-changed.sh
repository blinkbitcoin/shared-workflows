#!/usr/bin/env bash
# The pre-push hook's unit tests: the tests of what changed since origin/main,
# or every test while there is no origin/main yet.
# A git hook for a repository on the baseline; @blinkbitcoin/app-tooling ships it
# as hooks/test-changed.sh, and the shared lefthook preset calls it:
#
#   pre-push: bash <package>/hooks/test-changed.sh
#
# A repository's first push has no origin/main to compare with, and
# `jest --changedSince=origin/main` fails on the unknown revision, so that push
# was refused until the hook was skipped by hand (LEFTHOOK_EXCLUDE=unit). With
# no base, every test runs instead: the first push is held to the whole suite,
# never to none.
#
# No `--` before the flags: jest's parser stops at it and reads what follows as
# filename patterns, so `--passWithNoTests` became a pattern matching nothing
# and every push whose commits touched no test file was rejected. pnpm forwards
# trailing arguments to the script without it.
set -euo pipefail
top="$(git rev-parse --show-toplevel)"
cd "$top"

base=origin/main
if git rev-parse --verify --quiet "$base^{commit}" >/dev/null; then
  exec pnpm test "--changedSince=$base" --passWithNoTests
fi
echo "no $base yet (a repository's first push): running every test"
exec pnpm test --passWithNoTests
