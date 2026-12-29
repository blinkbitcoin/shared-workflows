#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/checks/dependency-age.sh: the step of check-dependency-age.yml. It
# finds check-dependency-age beside itself, passes the consumer root and then
# the words of ARGUMENTS, and the program's exit code is the step's. `node` is
# a fake on PATH that writes each argument on a line of its own, so these
# assert what the program is asked, not the program: its own suite is
# packages/app-tooling/test/unit/check-dependency-age.test.mts.
#
# Covered: the root and the arguments in order; no arguments; words that look
# like shell (never globbed or evaluated) and a newline between them; a working
# directory below the workspace; a stale pin (1) and an error (2) failing the
# step with that status; the timed group; and each refusal - no
# WORKING_DIRECTORY, no node, no program beside the script.

load test_helper

SCRIPT="$REPO_ROOT/scripts/checks/dependency-age.sh"
PROGRAM="$REPO_ROOT/packages/app-tooling/dist/bin/check-dependency-age.mjs"

setup() {
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/ws"
  export WORKING_DIRECTORY=.
  mkdir -p "$GITHUB_WORKSPACE"
  # pwd -P, as consumer_root resolves it: $BATS_TEST_TMPDIR may sit under a link
  # (/var -> /private/var on macOS).
  ROOT="$(cd "$GITHUB_WORKSPACE" && pwd -P)"
  ARGS_FILE="$BATS_TEST_TMPDIR/node.args"
  fake_node 0
}

# fake_node STATUS - a node that writes each argument on its own line to
# ARGS_FILE and exits STATUS.
fake_node() {
  stub_cmd node "printf '%s\n' \"\$@\" > $(printf %q "$ARGS_FILE"); exit $1"
}

# expected LINE... - the argument lines the fake should have received.
expected() { printf '%s\n' "$@"; }

@test "the program is given the consumer root, and nothing else without ARGUMENTS" {
  unset ARGUMENTS
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  diff -u <(expected "$PROGRAM" --root "$ROOT") "$ARGS_FILE" || fail "the program was called with other arguments"
}

@test "an empty ARGUMENTS adds no argument, not an empty one" {
  ARGUMENTS='' run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  diff -u <(expected "$PROGRAM" --root "$ROOT") "$ARGS_FILE" || fail "the program was called with other arguments"
}

@test "the words of ARGUMENTS follow the root, in order, however they are spaced" {
  ARGUMENTS='  --runtime-days 14	--dev-days   60 ' run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  diff -u <(expected "$PROGRAM" --root "$ROOT" --runtime-days 14 --dev-days 60) "$ARGS_FILE" \
    || fail "the arguments did not reach the program as words, in order"
}

@test "ARGUMENTS on several lines are all passed" {
  ARGUMENTS=$'--runtime-days 14\n--flake-lock nix/flake.lock' run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  diff -u <(expected "$PROGRAM" --root "$ROOT" --runtime-days 14 --flake-lock nix/flake.lock) "$ARGS_FILE" \
    || fail "a word after the newline was dropped"
}

@test "a word that looks like shell reaches the program as its characters, never globbed or run" {
  touch "$ROOT/package.json"
  cd "$ROOT"
  # shellcheck disable=SC2016 # the dollar is the point: it must stay literal
  ARGUMENTS='--package-json * $(touch pwned) ${HOME}' run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  # shellcheck disable=SC2016
  diff -u <(expected "$PROGRAM" --root "$ROOT" --package-json '*' '$(touch' 'pwned)' '${HOME}') "$ARGS_FILE" \
    || fail "ARGUMENTS was globbed or expanded"
  [ ! -e "$ROOT/pwned" ] || fail "a command in ARGUMENTS ran"
}

@test "the root is the working directory below the workspace" {
  mkdir -p "$GITHUB_WORKSPACE/apps/wallet"
  WORKING_DIRECTORY=apps/wallet run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  diff -u <(expected "$PROGRAM" --root "$ROOT/apps/wallet") "$ARGS_FILE" || fail "the root is not the working directory"
}

@test "the program runs from the consumer root, so a relative --flake-lock is the consumer's" {
  mkdir -p "$GITHUB_WORKSPACE/apps/wallet"
  stub_cmd node "pwd -P > $(printf %q "$BATS_TEST_TMPDIR/node.cwd"); exit 0"
  WORKING_DIRECTORY=apps/wallet ARGUMENTS='--flake-lock nix/flake.lock' run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/node.cwd")" = "$ROOT/apps/wallet" ] || fail "node ran from $(cat "$BATS_TEST_TMPDIR/node.cwd")"
}

@test "a WORKING_DIRECTORY that does not exist fails with an annotation, and the program does not run" {
  WORKING_DIRECTORY=missing run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "expected a failure: $output"
  contains "$output" "::error::working-directory 'missing' is not a directory" || fail "no annotation: $output"
  [ ! -e "$ARGS_FILE" ] || fail "the program ran"
}

@test "the run is one timed group" {
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "expected exit 0, got $status: $output"
  traced "$output" "Check dependency age" || fail "no timed 'Check dependency age' group: $output"
}

@test "a stale pin fails the step with the program's status, 1" {
  fake_node 1
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::group::Check dependency age" || fail "the program did not run inside the group: $output"
}

@test "a usage or network error fails the step with the program's status, 2" {
  fake_node 2
  run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "expected exit 2, got $status: $output"
}

@test "a missing WORKING_DIRECTORY is named, with where it comes from, before node runs" {
  unset WORKING_DIRECTORY
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::missing required environment variable: WORKING_DIRECTORY (the working-directory input of check-dependency-age.yml)" \
    || fail "does not name the variable and its source: $output"
  [ ! -e "$ARGS_FILE" ] || fail "the program ran without a working directory"
}

@test "a runner without node is refused" {
  # Only what the script needs before its node check: dirname to find common.sh.
  local only="$BATS_TEST_TMPDIR/only"
  mkdir -p "$only"
  ln -s "$(command -v dirname)" "$only/dirname"
  run env PATH="$only" "$BASH" "$SCRIPT"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::missing command: node" || fail "does not name the missing command: $output"
}

@test "a checkout without the program beside the script is refused, naming the path" {
  local tree="$BATS_TEST_TMPDIR/tree"
  mkdir -p "$tree/scripts/checks" "$tree/scripts/lib"
  cp "$SCRIPT" "$tree/scripts/checks/dependency-age.sh"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$tree/scripts/lib/common.sh"
  run bash "$tree/scripts/checks/dependency-age.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::dependency-age.sh: no program at $tree/packages/app-tooling/dist/bin/check-dependency-age.mjs" \
    || fail "does not name where it looked: $output"
  [ ! -e "$ARGS_FILE" ] || fail "node ran with no program to run"
}
