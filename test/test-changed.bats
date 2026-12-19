#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/hooks/test-changed.sh: the pre-push hook's unit tests. It runs in a
# throwaway repository, as lefthook would, with pnpm replaced by a fake that
# records its arguments and the directory it ran in.
# Covered:
# - with an origin/main, only the tests of what changed since it;
# - with none (a repository's first push), every test, saying why;
# - a failing test run failing the hook, both ways;
# - a start from a subdirectory running at the repository's top;
# - a start outside any repository failing.
load test_helper

SCRIPT="$REPO_ROOT/scripts/hooks/test-changed.sh"

setup() {
  REPO="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$REPO/src"
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com
  git -C "$REPO" init -q -b main
  printf 'one\n' > "$REPO/src/file.txt"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m base
  stub_cmd pnpm 'echo "in $PWD"'
}

# with_origin_main - the state after any push: origin/main names a commit.
with_origin_main() { git -C "$REPO" update-ref refs/remotes/origin/main HEAD; }

# hook [DIR] - the script, run from DIR (the repository's top by default).
hook() { (cd "${1:-$REPO}" && bash "$SCRIPT"); }

@test "with an origin/main, only the tests of what changed since it run" {
  with_origin_main
  run hook
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls pnpm)" = "test --changedSince=origin/main --passWithNoTests" ] || fail "pnpm: $(stub_calls pnpm)"
  not_contains "$output" "first push" || fail "said first push with a base: $output"
}

@test "with no origin/main (a repository's first push) every test runs, and the hook says why" {
  run hook
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls pnpm)" = "test --passWithNoTests" ] || fail "pnpm: $(stub_calls pnpm)"
  contains "$output" "no origin/main yet (a repository's first push): running every test" || fail "output: $output"
}

@test "a failing test run fails the hook, with a base and without one" {
  stub_cmd pnpm 'exit 3'
  run hook
  [ "$status" -eq 3 ] || fail "without a base: exited $status: $output"
  with_origin_main
  run hook
  [ "$status" -eq 3 ] || fail "with a base: exited $status: $output"
}

@test "started from a subdirectory, the tests run at the repository's top" {
  with_origin_main
  run hook "$REPO/src"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "in $(cd "$REPO" && pwd -P)" || fail "did not run at the top: $output"
}

@test "outside a git repository the hook fails and runs no tests" {
  mkdir -p "$BATS_TEST_TMPDIR/plain"
  run hook "$BATS_TEST_TMPDIR/plain"
  [ "$status" -ne 0 ] || fail "passed outside a repository: $output"
  [ -z "$(stub_calls pnpm)" ] || fail "ran tests: $(stub_calls pnpm)"
}
