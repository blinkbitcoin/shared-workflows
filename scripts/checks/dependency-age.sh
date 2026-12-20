#!/usr/bin/env bash
# The step of check-dependency-age.yml: run check-dependency-age, the program
# @blinkbitcoin/app-tooling ships, over the consumer's checkout. Runtime
# dependencies may lag a newer release by 30 days, development ones and the
# flake.lock inputs by 90; the program says the rest
# (packages/app-tooling/dist/bin/check-dependency-age.mjs).
#
#   WORKING_DIRECTORY  the consumer directory, relative to GITHUB_WORKSPACE
#   ARGUMENTS          optional: more flags for the program, split on
#                      whitespace and never evaluated (`--runtime-days 14`)
#   GITHUB_TOKEN       optional: read by the program, to lift GitHub's
#                      anonymous rate limit
#
# The program is dependency-free Node, found two directories up from this
# script, so the runner image's own node runs it with no setup. Its exit code is
# the step's: 1 when a pin is stale, 2 on a usage or network error.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
require_env WORKING_DIRECTORY:"the working-directory input of check-dependency-age.yml"
require_cmd node

program="$(cd "$(dirname "$0")/../.." && pwd)/packages/app-tooling/dist/bin/check-dependency-age.mjs"
[ -f "$program" ] || die "dependency-age.sh: no program at $program"

root="$(consumer_root)"
# Words, not code: `read -a` splits on whitespace (newlines included, with -d '')
# and neither globs nor expands, so a `*` or a `$(...)` in ARGUMENTS reaches the
# program as the characters it is. With -d '' read always meets the end of its
# input before a NUL, which it reports as status 1, hence the `|| :`.
extra=()
read -r -d '' -a extra <<<"${ARGUMENTS:-}" || :

# Relative paths in ARGUMENTS (--flake-lock nix/flake.lock) are the consumer's,
# so the program runs from the consumer root, not from GITHUB_WORKSPACE.
cd "$root"
group "Check dependency age"
node "$program" --root "$root" ${extra[@]+"${extra[@]}"}
endgroup
