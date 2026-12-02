#!/usr/bin/env bash
# check-coverage-scripts.sh [BATS_FILE...] - the line coverage of every bash
# script under scripts/, measured over the bats suite (default: every file
# under test/), and a gate on it: fails when the total is below
# COVERAGE_TOTAL_FLOOR percent or one script is below COVERAGE_FILE_FLOOR.
# `make check-coverage-scripts` passes both; they are only ever raised.
#
# bashcov (test/coverage/Gemfile) traces a command with bash's xtrace written to
# a file descriptor of its own (BASH_XTRACEFD), and every bash process the
# command starts inherits it, so a script a test runs with `run bash`, in a
# subshell or as a copy is traced too. One bashcov runs per bats file, as many
# side by side as there are cores (COVERAGE_JOBS), each with its own pipe:
# one bats run's processes do not interleave with another's, which `bats
# --jobs` under one bashcov would. test/coverage/bashcov-run.rb moves the hits
# of a copy (the app-tooling package's, or one under a test's temporary
# directory) onto the original, and test/coverage/coverage-report.rb merges
# every file's hits into one row per script, the lines no test ran, the total,
# and the verdict, written to COVERAGE_DIR/report.txt (default
# .coverage/scripts/). Each bats file's output is in COVERAGE_DIR/logs/.
#
# BASH_XTRACEFD needs bash 4.1 or later. macOS's /bin/bash is 3.2, which would
# write the trace into every test's stderr, so the first bash on PATH that is
# new enough (Homebrew's on a Mac) goes first on PATH for the run. A script
# whose shebang names /bin/bash still gets 3.2; its tests may fail under
# coverage, and the run warns naming each bats file that failed: a failing
# file's lines count as not run, so the floor, not this script, decides.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"

# One bats file under bashcov, the unit xargs runs side by side. Never fails:
# a failing bats file is recorded and reported once every file has run.
if [ "${1:-}" = "--one" ]; then
  file="${2:?usage: check-coverage-scripts.sh --one BATS_FILE}"
  name="$(basename "$file" .bats)"
  if ! bundle exec ruby "$root/test/coverage/bashcov-run.rb" "$root" "$COVERAGE_DIR/parts/$name.json" \
    -- "$COVERAGE_BATS" "$file" >"$COVERAGE_DIR/logs/$name.log" 2>&1; then
    : >"$COVERAGE_DIR/failed/$name"
  fi
  exit 0
fi

require_uint COVERAGE_TOTAL_FLOOR COVERAGE_FILE_FLOOR
require_cmd ruby bundle bats

# The first bash on PATH that has BASH_XTRACEFD (4.1 or later).
new_bash=""
candidates="$(type -ap bash)"
for candidate in $candidates; do
  # shellcheck disable=SC2016 # expanded by the candidate bash, not this one
  version="$("$candidate" -c 'echo $((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1]))')" || continue
  if [ "$version" -ge 401 ]; then
    new_bash="$candidate"
    break
  fi
done
[ -n "$new_bash" ] || die "no bash 4.1 or later on PATH: bashcov needs BASH_XTRACEFD (on a Mac: brew install bash)"
# bashcov starts the command with BASHCOV_BASH_PATH (else /bin/bash), and bats'
# launcher is itself bash.
PATH="$(dirname "$new_bash"):$PATH"
BASHCOV_BASH_PATH="$new_bash"

COVERAGE_DIR="${COVERAGE_DIR:-$root/.coverage/scripts}"
COVERAGE_BATS="$(command -v bats)"
BUNDLE_GEMFILE="$root/test/coverage/Gemfile"
BUNDLE_PATH="$root/.gems"
export PATH BASHCOV_BASH_PATH COVERAGE_DIR COVERAGE_BATS BUNDLE_GEMFILE BUNDLE_PATH
jobs="${COVERAGE_JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"

# Largest first: each bats file runs its tests one at a time (`bats --jobs`
# under one bashcov stalled), so the largest, workflow-shape.bats, is the run's
# long pole, and it starts at once rather than last.
if [ "$#" -gt 0 ]; then
  listed=("$@")
else
  listed=("$root"/test/*.bats)
fi
sizes=""
for file in "${listed[@]}"; do
  size="$(wc -c <"$file")"
  sizes+="$((size)) $file"$'\n'
done
sorted="$(printf '%s' "$sizes" | sort -rn | cut -d' ' -f2-)"
files=()
for file in $sorted; do files+=("$file"); done

bundle install --quiet
rm -rf "${COVERAGE_DIR:?}/parts" "${COVERAGE_DIR:?}/logs" "${COVERAGE_DIR:?}/failed"
mkdir -p "$COVERAGE_DIR/parts" "$COVERAGE_DIR/logs" "$COVERAGE_DIR/failed"

group "Run ${#files[@]} bats files under bashcov, $jobs at a time"
printf '%s\0' "${files[@]}" | xargs -0 -n 1 -P "$jobs" bash "$here/check-coverage-scripts.sh" --one
endgroup

failed="$(cd "$COVERAGE_DIR/failed" && ls)"
for name in $failed; do
  warn "test/$name.bats failed under coverage (its output: $COVERAGE_DIR/logs/$name.log); its lines count as not run"
done

group "Report the scripts' line coverage"
status=0
bundle exec ruby "$root/test/coverage/coverage-report.rb" "$root" "$COVERAGE_DIR/parts" "$COVERAGE_DIR/report.txt" \
  "$COVERAGE_TOTAL_FLOOR" "$COVERAGE_FILE_FLOOR" || status=$?
endgroup
log "the report: $COVERAGE_DIR/report.txt"
exit "$status"
