#!/usr/bin/env bats
# scripts/runner/job-cleanup.sh - the job-started and job-completed hooks of a
# self-hosted macOS runner. Run against fakes of df, xcrun, pnpm and rm (the
# fake rm runs the real one, so what it removed is both logged and gone), with
# HOME, RUNNER_DIR and TMPDIR under $BATS_TEST_TMPDIR.
#
# Covers: a missing or unknown phase; the cleaning at start (simulators shut
# down and erased, DerivedData, the CoreSimulator caches, the CocoaPods cache,
# Maestro's test output and the pnpm store emptied, RUNNER_TEMP left alone) and
# at completion (RUNNER_TEMP but its file commands, and GITHUB_WORKSPACE); the
# phase timed; the disk gate at start (failing under the default and under
# RUNNER_MIN_FREE_GB, passing above it, a malformed minimum, no reading from
# df); completion exiting 0 whatever goes wrong, even when the script stops
# early; rm only ever inside $HOME, RUNNER_DIR/_work and TMPDIR, a workspace
# outside _work and a symbolic link out of $HOME left alone; nothing run for a
# missing path, a missing xcrun or pnpm; pnpm printing no store; TMPDIR's old
# entries removed and new ones kept, and TMPDIR set to / refused; and RUNNER_DIR
# found from the hook's own place when unset.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/job-cleanup.sh"
  # Resolved, as the script resolves every path before it removes anything.
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export HOME="$BASE/home" RUNNER_DIR="$BASE/runner" TMPDIR="$BASE/tmp"
  mkdir -p "$HOME" "$RUNNER_DIR/_work" "$TMPDIR"
  unset RUNNER_TEMP GITHUB_WORKSPACE RUNNER_MIN_FREE_GB GITHUB_STEP_SUMMARY
  # df -k /: FAKE_FREE_KB free (100 GB unless a test says otherwise), or nothing
  # at all with FAKE_DF_FAIL.
  stub_cmd df '[ -z "${FAKE_DF_FAIL:-}" ] || exit 1
printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/disk3s1 1 1 %s 1%% /\n" "${FAKE_FREE_KB:-104857600}"'
  stub_cmd xcrun '[ -z "${FAKE_XCRUN_FAIL:-}" ] || exit 1'
  stub_cmd pnpm 'printf "%s\n" "${FAKE_PNPM_STORE-$HOME/Library/pnpm/store/v10}"'
  stub_cmd rm 'exec /bin/rm "$@"'
}

cleanup() { run bash "$SCRIPT" "$@" </dev/null; }

# fill DIRECTORY...: one file and one subdirectory in each DIRECTORY.
fill() {
  local directory
  for directory in "$@"; do
    mkdir -p "$directory/sub"
    printf 'x\n' >"$directory/file"
  done
}
empty() { [ -d "$1" ] && [ -z "$(ls -A "$1")" ]; }

# rm_inside_roots: every path the fake rm was given lies under $HOME,
# RUNNER_DIR/_work or TMPDIR.
rm_inside_roots() {
  local line path
  while IFS= read -r line; do
    for path in $line; do
      case "$path" in
        -*) ;;
        "$HOME"/?* | "$RUNNER_DIR/_work"/?* | "$TMPDIR"/?*) ;;
        *) fail "rm outside its roots: $path"; return 1 ;;
      esac
    done
  done < <(stub_calls rm)
}

@test "no phase, or an unknown one, is a usage error" {
  cleanup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "usage: job-cleanup.sh started|completed (got '')" || fail "output: $output"
  cleanup finished
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "(got 'finished')" || fail "output: $output"
}

@test "at start: simulators erased and the caches emptied, the job's temporary directory left alone" {
  local caches=("$HOME/Library/Developer/Xcode/DerivedData" "$HOME/Library/Developer/CoreSimulator/Caches"
    "$HOME/Library/Caches/CocoaPods" "$HOME/.maestro/tests" "$HOME/Library/pnpm/store/v10")
  fill "${caches[@]}" "$RUNNER_DIR/_work/_temp"
  RUNNER_TEMP="$RUNNER_DIR/_work/_temp" cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local directory
  for directory in "${caches[@]}"; do
    empty "$directory" || fail "not emptied: $directory ($(ls -A "$directory"))"
  done
  [ -f "$RUNNER_DIR/_work/_temp/file" ] || fail "RUNNER_TEMP was cleaned at start"
  [ "$(stub_calls xcrun)" = $'simctl shutdown all\nsimctl erase all' ] || fail "xcrun: $(stub_calls xcrun)"
  [ "$(stub_calls pnpm)" = "store path" ] || fail "pnpm: $(stub_calls pnpm)"
  traced "$output" "Clean the runner (job started)" || fail "phase not timed: $output"
  contains "$output" "free on / before: 100 GB" || fail "output: $output"
  contains "$output" "free on / after: 100 GB (freed 0 MB)" || fail "output: $output"
  contains "$output" "100 GB free on /, at least the 60 GB a job needs" || fail "output: $output"
  not_contains "$output" "::warning::" || fail "warned: $output"
  rm_inside_roots
}

@test "at completion: the job's temporary directory, but its file commands, and its workspace too" {
  local workspace="$RUNNER_DIR/_work/app/app"
  fill "$RUNNER_DIR/_work/_temp" "$RUNNER_DIR/_work/_temp/_runner_file_commands" "$workspace"
  RUNNER_TEMP="$RUNNER_DIR/_work/_temp" GITHUB_WORKSPACE="$workspace" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(ls -A "$RUNNER_DIR/_work/_temp")" = _runner_file_commands ] || fail "_temp holds: $(ls -A "$RUNNER_DIR/_work/_temp")"
  [ -f "$RUNNER_DIR/_work/_temp/_runner_file_commands/file" ] || fail "the file commands were touched"
  empty "$workspace" || fail "workspace holds: $(ls -A "$workspace")"
  traced "$output" "Clean the runner (job completed)" || fail "phase not timed: $output"
  rm_inside_roots
}

@test "at start, too little disk after cleaning fails the job, naming the space and what to remove" {
  FAKE_FREE_KB=$((20 * 1048576)) cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::only 20 GB free on / after cleaning; this runner needs 60 GB (RUNNER_MIN_FREE_GB)" || fail "output: $output"
  contains "$output" "xcrun simctl runtime delete" || fail "output: $output"
}

@test "RUNNER_MIN_FREE_GB moves the gate both ways, and a malformed one fails the start" {
  FAKE_FREE_KB=$((20 * 1048576)) RUNNER_MIN_FREE_GB=10 cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "20 GB free on /, at least the 10 GB a job needs" || fail "output: $output"
  RUNNER_MIN_FREE_GB=200 cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this runner needs 200 GB" || fail "output: $output"
  RUNNER_MIN_FREE_GB=lots cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "RUNNER_MIN_FREE_GB must be a whole number of gigabytes (got 'lots')" || fail "output: $output"
}

@test "at start, no reading from df fails the job rather than passing the gate blind" {
  FAKE_DF_FAIL=1 cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::warning::df gave no free space for /" || fail "output: $output"
  contains "$output" "::error::could not read the free space on / from df" || fail "output: $output"
}

@test "completion never fails: low disk, a failing xcrun and no df only warn" {
  FAKE_FREE_KB=1 FAKE_XCRUN_FAIL=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::xcrun simctl shutdown all failed" || fail "output: $output"
  contains "$output" "::warning::xcrun simctl erase all failed" || fail "output: $output"
  contains "$output" "::warning::2 cleanup steps had a problem" || fail "output: $output"
  not_contains "$output" "::error::" || fail "output: $output"
  FAKE_DF_FAIL=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::df gave no free space for /" || fail "output: $output"
}

@test "completion exits 0 even when the script stops early, and start does not" {
  HOME="$BATS_TEST_TMPDIR/no-such-home" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the job-completed cleanup stopped with status 1; the job result is unchanged" || fail "output: $output"
  HOME="$BATS_TEST_TMPDIR/no-such-home" cleanup started
  [ "$status" -ne 0 ] || fail "start passed without a home: $output"
}

@test "rm stays inside its roots: a workspace outside _work and a link out of HOME are left alone" {
  local outside="$BASE/outside"
  fill "$outside"
  mkdir -p "$HOME/Library/Developer/Xcode"
  ln -s "$outside" "$HOME/Library/Developer/Xcode/DerivedData"
  GITHUB_WORKSPACE="$outside" RUNNER_TEMP="$RUNNER_DIR" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$outside/file" ] && [ -d "$outside/sub" ] || fail "something outside the roots was removed"
  contains "$output" "::warning::not cleaning $HOME/Library/Developer/Xcode/DerivedData: it is not inside $(cd "$HOME" && pwd -P)" || fail "output: $output"
  contains "$output" "::warning::not cleaning $outside: it is not inside" || fail "output: $output"
  contains "$output" "::warning::not cleaning $RUNNER_DIR: it is not inside" || fail "the runner directory itself was not refused: $output"
  [ -d "$RUNNER_DIR/_work" ] || fail "the runner's _work was removed"
  [ -z "$(stub_calls rm)" ] || fail "rm ran: $(stub_calls rm)"
}

@test "a workspace with no _work directory to hold it is refused" {
  /bin/rm -rf "$RUNNER_DIR/_work"
  fill "$RUNNER_DIR/elsewhere"
  GITHUB_WORKSPACE="$RUNNER_DIR/elsewhere" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::not cleaning $RUNNER_DIR/elsewhere: it is not inside a known root" || fail "output: $output"
  [ -f "$RUNNER_DIR/elsewhere/file" ] || fail "removed"
}

@test "nothing runs for a missing path, a missing xcrun or a missing pnpm" {
  local tools="$BATS_TEST_TMPDIR/tools" tool
  mkdir -p "$tools"
  for tool in dirname find awk id; do ln -s "$(command -v "$tool")" "$tools/$tool"; done
  run env PATH="$BATS_TEST_TMPDIR/stub-bin-only:$tools" /bin/bash "$SCRIPT" completed </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "erased every simulator" || fail "output: $output"
  not_contains "$output" "emptied" || fail "output: $output"
  # And with every fake on PATH but no directory to clean, rm never runs.
  cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(stub_calls rm)" ] || fail "rm ran: $(stub_calls rm)"
  not_contains "$output" "::warning::" || fail "output: $output"
}

@test "pnpm printing no store is a warning, not a guess" {
  FAKE_PNPM_STORE="" cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::pnpm store path printed no store" || fail "output: $output"
}

@test "TMPDIR loses this user's entries older than a day and keeps the newer ones" {
  fill "$TMPDIR/metro-cache" "$TMPDIR/haste-map-app"
  touch -t 202001010000 "$TMPDIR/metro-cache"
  cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$TMPDIR/metro-cache" ] || fail "the day-old entry is still there"
  [ -f "$TMPDIR/haste-map-app/file" ] || fail "the new entry was removed"
  rm_inside_roots
}

@test "TMPDIR set to / is refused" {
  TMPDIR=/ cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::not cleaning TMPDIR: it is /" || fail "output: $output"
  [ -z "$(stub_calls rm)" ] || fail "rm ran: $(stub_calls rm)"
}

@test "unset, RUNNER_DIR is the directory two levels above the hook, as host-setup.sh lays it out" {
  local runner="$BASE/installed" workspace
  mkdir -p "$runner/hooks/runner" "$runner/hooks/lib"
  cp "$SCRIPT" "$runner/hooks/runner/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$runner/hooks/lib/"
  workspace="$runner/_work/app/app"
  fill "$workspace"
  unset RUNNER_DIR
  GITHUB_WORKSPACE="$workspace" run bash "$runner/hooks/runner/job-cleanup.sh" completed </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$workspace" || fail "workspace holds: $(ls -A "$workspace")"
}
