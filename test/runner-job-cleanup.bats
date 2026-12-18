#!/usr/bin/env bats
# scripts/runner/job-cleanup.sh - the job-started and job-completed hooks of a
# self-hosted macOS runner. Run against fakes of df, du, xcrun, pnpm and rm (the
# fake rm runs the real one, so what it removed is both logged and gone), with
# HOME, RUNNER_DIR and TMPDIR under $BATS_TEST_TMPDIR.
#
# Covers: a missing or unknown phase; the cleaning at start (simulators shut
# down and erased, the CoreSimulator caches and Maestro's test output emptied,
# RUNNER_TEMP left alone) and at completion (RUNNER_TEMP but its file commands,
# and GITHUB_WORKSPACE); the three kept caches (DerivedData, CocoaPods, the pnpm
# store) kept under their caps, each emptied alone over its cap, the caps
# overridable, a du failure leaving the cache alone as a problem, a malformed
# cap dying at start and warning at completion; the phase timed; the disk gate
# at start (every kept cache emptied when short, then passing or failing; failing
# under the default and under RUNNER_MIN_FREE_GB, passing above it, a malformed
# minimum, no reading from df); completion exiting 0 whatever goes wrong, even when the script stops
# early; rm only ever inside $HOME, RUNNER_DIR/_work and TMPDIR, a workspace
# outside _work and a symbolic link out of $HOME left alone; nothing run for a
# missing path, a missing xcrun or pnpm; pnpm printing no store; TMPDIR's old
# entries removed and new ones kept, TMPDIR set to / refused, and nothing
# pruned when TMPDIR is unset (a Mac's platform_tmp_dir); RUNNER_PLATFORM
# missing, malformed or naming no platform layer refused; and RUNNER_DIR
# found from the hook's own place when unset. For several runners on one Mac:
# only WORKFLOWS_SIM_NAME's simulator erased (its shutdown failing tolerated,
# its erase failing a problem); the busy mark written at start, cleared at
# completion and after a failed start, under RUNNER_INDEX or 1, a malformed
# index refused; another runner's fresh mark skipping a cap overrun, the
# shared caches and TMPDIR's old entries, and failing a short start naming
# why, while a stale one is passed over; TMPDIR pruned under the lock; the
# lock released after every run, a held one leaving the shared caches alone
# after its wait, one whose hook exited, one older than the last boot and one
# holding no process id (with a boot time and without) each taken over under
# its own reason, against a fake sysctl, two waiters
# taking one over at once (the second giving back the live lock it moved, or
# naming it when it cannot), another hook's lock never let go, and a
# malformed wait refused; and no place for that state only a problem. On
# Linux (RUNNER_PLATFORM=linux): the job-completed hook removing the locks a
# killed emulator left in this runner's virtual device, named from
# WORKFLOWS_EMULATOR_PORT, and keeping the device and its snapshot; Maestro's
# test output emptied each job while no CoreSimulator directory is touched;
# and a short start naming Android's packages to remove.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/job-cleanup.sh"
  # Resolved, as the script resolves every path before it removes anything.
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export HOME="$BASE/home" RUNNER_DIR="$BASE/runner" TMPDIR="$BASE/tmp"
  mkdir -p "$HOME" "$RUNNER_DIR/_work" "$TMPDIR"
  unset RUNNER_TEMP GITHUB_WORKSPACE RUNNER_MIN_FREE_GB GITHUB_STEP_SUMMARY \
    RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB \
    WORKFLOWS_SIM_NAME RUNNER_INDEX RUNNER_CACHE_LOCK_WAIT_SECONDS
  # The platform layer the installed hook wrappers name.
  export RUNNER_PLATFORM=macos
  export FREE_FILE="$BASE/free-kb"
  # df -k /: FAKE_FREE_KB free (100 GB unless a test says otherwise), or what
  # the fake rm wrote to $FREE_FILE once it ran; nothing at all with FAKE_DF_FAIL.
  stub_cmd df '[ -z "${FAKE_DF_FAIL:-}" ] || exit 1
free="$(cat "$FREE_FILE" 2>/dev/null || echo "${FAKE_FREE_KB:-104857600}")"
printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/disk3s1 1 1 %s 1%% /\n" "$free"'
  # du -sk DIRECTORY: FAKE_DU_<DERIVED|COCOAPODS|PNPM>_KB kilobytes (1 MB unless
  # a test says otherwise), or a failure with FAKE_DU_FAIL_<the same>.
  stub_cmd du - <<'EOF'
case "$2" in
  */DerivedData) name=DERIVED ;;
  */CocoaPods) name=COCOAPODS ;;
  *) name=PNPM ;;
esac
failure="FAKE_DU_FAIL_$name" size="FAKE_DU_${name}_KB"
[ -z "${!failure:-}" ] || exit 1
printf '%s\t%s\n' "${!size:-1024}" "$2"
EOF
  # xcrun simctl: the available devices, mac-one-20 among them to show that
  # mac-one-2 is matched whole; FAKE_SHUTDOWN_FAIL and FAKE_ERASE_FAIL fail
  # those, and FAKE_XCRUN_FAIL every call.
  stub_cmd xcrun '[ -z "${FAKE_XCRUN_FAIL:-}" ] || exit 1
case "$2 ${3:-}" in
  "list devices") printf "== Devices ==\n-- iOS 18.2 --\n    mac-one-20 (UDID-20) (Shutdown)\n    mac-one-1 (UDID-1) (Shutdown)\n    mac-one-2 (UDID-2) (Booted)\n" ;;
  "shutdown "*) [ -z "${FAKE_SHUTDOWN_FAIL:-}" ] ;;
  "erase "*) [ -z "${FAKE_ERASE_FAIL:-}" ] ;;
esac'
  stub_cmd pnpm 'printf "%s\n" "${FAKE_PNPM_STORE-$HOME/Library/pnpm/store/v10}"'
  # sysctl -n kern.boottime: FAKE_BOOT_TIME (seconds since the epoch), or no
  # boot time at all, as on Linux; never the machine's own, which would decide
  # a case differently on a Mac and in CI.
  stub_cmd sysctl '[ -n "${FAKE_BOOT_TIME:-}" ] || exit 1
printf "{ sec = %s, usec = 0 } Thu Jan  1 00:00:00 1970\n" "$FAKE_BOOT_TIME"'
  # Removing frees space: with FAKE_FREE_AFTER_KB, df reports it from then on.
  stub_cmd rm '[ -z "${FAKE_FREE_AFTER_KB:-}" ] || echo "$FAKE_FREE_AFTER_KB" >"$FREE_FILE"
exec /bin/rm "$@"'
  DERIVED="$HOME/Library/Developer/Xcode/DerivedData"
  COCOAPODS="$HOME/Library/Caches/CocoaPods"
  STORE="$HOME/Library/pnpm/store/v10"
  STATE="$HOME/.macos-runner"
}

# removed: what the fake rm was given, but the busy mark completion clears.
removed() { stub_calls rm | grep -v "$STATE/busy/\|$STATE/cache-lock" || true; }

# busy INDEX [STAMP]: another runner's busy mark, fresh unless STAMP (touch -t)
# says when it was written.
busy() {
  mkdir -p "$STATE/busy"
  printf '4242 0\n' >"$STATE/busy/$1"
  [ -z "${2:-}" ] || touch -t "$2" "$STATE/busy/$1"
}

# fill_caches: something in each of the three kept caches.
fill_caches() { fill "$DERIVED" "$COCOAPODS" "$STORE"; }
GB=1048576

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

@test "at start: simulators erased, the per-job caches emptied, the kept caches and the job's temporary directory left alone" {
  local cleaned=("$HOME/Library/Developer/CoreSimulator/Caches" "$HOME/.maestro/tests")
  fill "${cleaned[@]}" "$RUNNER_DIR/_work/_temp"
  fill_caches
  RUNNER_TEMP="$RUNNER_DIR/_work/_temp" cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local directory
  for directory in "${cleaned[@]}"; do
    empty "$directory" || fail "not emptied: $directory ($(ls -A "$directory"))"
  done
  for directory in "$DERIVED" "$COCOAPODS" "$STORE"; do
    [ -f "$directory/file" ] || fail "a kept cache was emptied: $directory"
  done
  contains "$output" "Xcode DerivedData: 0 GB of its 30 GB cap ($DERIVED)" || fail "output: $output"
  contains "$output" "CocoaPods cache: 0 GB of its 10 GB cap ($COCOAPODS)" || fail "output: $output"
  contains "$output" "pnpm store: 0 GB of its 20 GB cap ($STORE)" || fail "output: $output"
  [ "$(stub_calls du | sort)" = "$(printf '%s\n' "-sk $COCOAPODS" "-sk $DERIVED" "-sk $STORE" | sort)" ] || fail "du: $(stub_calls du)"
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
  contains "$output" "::error::only 20 GB free on / after cleaning and emptying the caches; this runner needs 60 GB (RUNNER_MIN_FREE_GB)" || fail "output: $output"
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
  # Over its cap, so the link would be emptied if it pointed inside HOME.
  FAKE_DU_DERIVED_KB=$((40 * GB)) GITHUB_WORKSPACE="$outside" RUNNER_TEMP="$RUNNER_DIR" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$outside/file" ] && [ -d "$outside/sub" ] || fail "something outside the roots was removed"
  contains "$output" "::warning::not cleaning $HOME/Library/Developer/Xcode/DerivedData: it is not inside $(cd "$HOME" && pwd -P)" || fail "output: $output"
  contains "$output" "::warning::not cleaning $outside: it is not inside" || fail "output: $output"
  contains "$output" "::warning::not cleaning $RUNNER_DIR: it is not inside" || fail "the runner directory itself was not refused: $output"
  [ -d "$RUNNER_DIR/_work" ] || fail "the runner's _work was removed"
  [ -z "$(removed)" ] || fail "rm ran: $(removed)"
}

@test "a workspace with no _work directory to hold it is refused" {
  /bin/rm -rf "$RUNNER_DIR/_work"
  fill "$RUNNER_DIR/elsewhere"
  GITHUB_WORKSPACE="$RUNNER_DIR/elsewhere" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::not cleaning $RUNNER_DIR/elsewhere: it is not inside a known root" || fail "output: $output"
  [ -f "$RUNNER_DIR/elsewhere/file" ] || fail "removed"
}

# tools_without DIRECTORY NAME...: DIRECTORY holding a link to every tool the
# script uses, but none of the tools named, so `command -v` finds none of them.
tools_without() {
  local directory="$1" tool path
  shift
  mkdir -p "$directory"
  for tool in dirname find awk id date mkdir rmdir rm cat sed stat touch sysctl sleep ls mv ln head tr sort grep basename mktemp uname; do
    case " $* " in *" $tool "*) continue ;; esac
    path="$(command -v "$tool" || true)"
    [ -z "$path" ] || ln -s "$path" "$directory/$tool"
  done
}

@test "nothing runs for a missing path or a missing xcrun" {
  local tools="$BATS_TEST_TMPDIR/tools"
  tools_without "$tools"
  run env PATH="$BATS_TEST_TMPDIR/stub-bin-only:$tools" /bin/bash "$SCRIPT" completed </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "erased every simulator" || fail "output: $output"
  not_contains "$output" "emptied" || fail "output: $output"
  not_contains "$output" "cleanup stopped with status" || fail "the script stopped early: $output"
  # And with every fake on PATH but no directory to clean, rm never runs.
  cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(removed)" ] || fail "rm ran: $(removed)"
  not_contains "$output" "::warning::" || fail "output: $output"
}

@test "without pnpm the store is never measured or emptied, and nothing is warned" {
  local tools="$BATS_TEST_TMPDIR/tools"
  tools_without "$tools"
  /bin/rm -f "$BATS_TEST_TMPDIR/stub-bin/pnpm"
  fill_caches
  PATH="$BATS_TEST_TMPDIR/stub-bin:$tools" command -v pnpm >/dev/null && fail "pnpm is still on PATH"
  FAKE_DU_DERIVED_KB=$((40 * GB)) FAKE_DU_PNPM_KB=$((90 * GB)) run env PATH="$BATS_TEST_TMPDIR/stub-bin:$tools" /bin/bash "$SCRIPT" completed </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "::warning::" || fail "output: $output"
  contains "$output" "Xcode DerivedData" || fail "the other caches were not handled: $output"
  empty "$DERIVED" || fail "DerivedData over its cap was kept"
  [ -f "$STORE/file" ] || fail "the pnpm store was emptied without pnpm to name it"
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

# Every runner on the Mac runs as one user, so TMPDIR is theirs together: a
# day-old metro-cache there can be another runner's live Metro cache.
@test "while another runner is busy, TMPDIR's old entries are left alone" {
  busy 2
  fill "$TMPDIR/metro-cache"
  touch -t 202001010000 "$TMPDIR/metro-cache"
  RUNNER_INDEX=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$TMPDIR/metro-cache/file" ] || fail "TMPDIR was pruned while runner 2 was busy"
  contains "$output" "left TMPDIR's old entries alone: runner 2 is running a job" || fail "output: $output"
  not_contains "$output" "::warning::" || fail "a skip was a problem: $output"
}

@test "TMPDIR is pruned under the cache lock, like the other shared caches" {
  fill "$TMPDIR/metro-cache"
  touch -t 202001010000 "$TMPDIR/metro-cache"
  stub_cmd rm '[ ! -d "$HOME/.macos-runner/cache-lock" ] || echo "$*" >>"$HOME/under-lock"
exec /bin/rm "$@"'
  cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$TMPDIR/metro-cache" ] || fail "the day-old entry is still there"
  grep -q "$TMPDIR/metro-cache" "$HOME/under-lock" 2>/dev/null || fail "TMPDIR was pruned without the lock: $(cat "$HOME/under-lock" 2>/dev/null)"
}

@test "TMPDIR set to / is refused" {
  TMPDIR=/ cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::not cleaning TMPDIR: it is /" || fail "output: $output"
  [ -z "$(removed)" ] || fail "rm ran: $(removed)"
}

# A Mac's hook with no TMPDIR prunes nothing, as before the platform layer: the
# fallback is the platform's (platform_tmp_dir), and a Mac's is none. The rm
# here refuses anything outside $BASE, so a fallback to the machine's own /tmp
# coming back fails this test instead of pruning it.
@test "an unset TMPDIR prunes nothing on a Mac" {
  local system_tmp="$BASE/system-tmp"
  fill "$system_tmp/metro-cache"
  touch -t 202001010000 "$system_tmp/metro-cache"
  stub_cmd rm 'for argument in "$@"; do
  case "$argument" in -*) ;; "$BASE"/*) ;; *) echo "refused to remove $argument" >&2; exit 1 ;; esac
done
exec /bin/rm "$@"'
  unset TMPDIR
  BASE="$BASE" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$system_tmp/metro-cache/file" ] || fail "an old entry was pruned without TMPDIR: $output"
  not_contains "$output" "entries older than a day" || fail "pruned a temporary directory: $output"
  not_contains "$output" "could not remove the old entries" || fail "tried to prune one: $output"
}

@test "a missing, malformed or unknown RUNNER_PLATFORM is refused before anything is cleaned" {
  fill "$HOME/.maestro/tests"
  RUNNER_PLATFORM="" cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_PLATFORM" || fail "output: $output"
  RUNNER_PLATFORM=../macos cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "RUNNER_PLATFORM must name a platform layer, such as macos (got '../macos')" || fail "output: $output"
  RUNNER_PLATFORM=plan9 cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no platform layer for plan9 ($REPO_ROOT/scripts/runner/platform/plan9.sh)" || fail "output: $output"
  [ -f "$HOME/.maestro/tests/file" ] || fail "cleaned before refusing"
  [ -z "$(removed)" ] || fail "rm ran: $(removed)"
}

@test "unset, RUNNER_DIR is the directory two levels above the hook, as host-setup.sh lays it out" {
  local runner="$BASE/installed" workspace
  mkdir -p "$runner/hooks/runner/platform" "$runner/hooks/lib"
  cp "$SCRIPT" "$REPO_ROOT/scripts/runner/lib.sh" "$runner/hooks/runner/"
  cp "$REPO_ROOT/scripts/runner/platform/macos.sh" "$runner/hooks/runner/platform/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$runner/hooks/lib/"
  workspace="$runner/_work/app/app"
  fill "$workspace"
  unset RUNNER_DIR
  GITHUB_WORKSPACE="$workspace" run bash "$runner/hooks/runner/job-cleanup.sh" completed </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$workspace" || fail "workspace holds: $(ls -A "$workspace")"
}

@test "each kept cache over its cap is emptied, and only that one" {
  local over kept name
  for over in DERIVED COCOAPODS PNPM; do
    fill_caches
    : >"$(stub_log rm)"
    env "FAKE_DU_${over}_KB=$((50 * GB))" bash "$SCRIPT" completed </dev/null >"$BASE/out" 2>&1 || fail "exited $?: $(cat "$BASE/out")"
    for name in DERIVED COCOAPODS PNPM; do
      case "$name" in DERIVED) kept="$DERIVED" ;; COCOAPODS) kept="$COCOAPODS" ;; PNPM) kept="$STORE" ;; esac
      if [ "$name" = "$over" ]; then
        empty "$kept" || fail "$name over its cap was not emptied: $(cat "$BASE/out")"
      else
        [ -f "$kept/file" ] || fail "$name under its cap was emptied when $over was over: $(cat "$BASE/out")"
      fi
    done
    grep -q "emptied the .* it was over its [0-9]* GB cap" "$BASE/out" || fail "not logged: $(cat "$BASE/out")"
    ! grep -q '::warning::' "$BASE/out" || fail "warned: $(cat "$BASE/out")"
  done
  rm_inside_roots
}

@test "a cache at its cap is kept, and the caps come from the environment" {
  fill_caches
  FAKE_DU_DERIVED_KB=$((30 * GB)) FAKE_DU_PNPM_KB=$((6 * GB)) RUNNER_PNPM_STORE_CAP_GB=5 RUNNER_DERIVED_DATA_CAP_GB=30 \
    RUNNER_COCOAPODS_CAP_GB=0 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$DERIVED/file" ] || fail "DerivedData at its cap was emptied: $output"
  empty "$STORE" || fail "the pnpm store over a 5 GB cap was kept: $output"
  empty "$COCOAPODS" || fail "CocoaPods over a 0 GB cap was kept: $output"
  contains "$output" "Xcode DerivedData: 30 GB of its 30 GB cap" || fail "output: $output"
  contains "$output" "emptied the pnpm store: it was over its 5 GB cap" || fail "output: $output"
}

@test "du failing leaves that cache alone and reports a problem" {
  fill_caches
  FAKE_DU_FAIL_COCOAPODS=1 FAKE_DU_DERIVED_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$COCOAPODS/file" ] || fail "the unmeasured cache was emptied"
  contains "$output" "::warning::could not measure the CocoaPods cache ($COCOAPODS) with du; left it alone" || fail "output: $output"
  contains "$output" "::warning::1 cleanup steps had a problem" || fail "output: $output"
  empty "$DERIVED" || fail "the other caches were not still capped: $output"
}

@test "a malformed cap fails the start, and at completion warns and leaves that cache alone" {
  local name
  for name in RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB; do
    ! env "$name=big" bash "$SCRIPT" started </dev/null >"$BASE/out" 2>&1 || fail "$name=big passed the start"
    grep -qF "::error::$name must be a whole number of gigabytes (got 'big'); fix it in the runner's .env" "$BASE/out" || fail "$name: $(cat "$BASE/out")"
    ! grep -q '::group::' "$BASE/out" || fail "cleaned before refusing: $(cat "$BASE/out")"
  done
  fill_caches
  RUNNER_DERIVED_DATA_CAP_GB=big FAKE_DU_DERIVED_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::RUNNER_DERIVED_DATA_CAP_GB must be a whole number of gigabytes (got 'big')" || fail "output: $output"
  contains "$output" "::warning::1 cleanup steps had a problem" || fail "output: $output"
  [ -f "$DERIVED/file" ] || fail "the cache with a malformed cap was emptied"
  [ -f "$COCOAPODS/file" ] || fail "a cache under its cap was emptied"
}

@test "at start with too little disk every kept cache is emptied, and the job passes once there is enough" {
  fill_caches
  FAKE_FREE_KB=$((40 * GB)) FAKE_FREE_AFTER_KB=$((90 * GB)) cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  { empty "$DERIVED" && empty "$COCOAPODS" && empty "$STORE"; } || fail "not every cache was emptied: $output"
  contains "$output" "only 40 GB free on /, under the 60 GB a job needs: emptying every kept cache" || fail "output: $output"
  contains "$output" "emptied the pnpm store for the free space" || fail "output: $output"
  contains "$output" "90 GB free on /, at least the 60 GB a job needs" || fail "output: $output"
  rm_inside_roots
}

@test "at start, still too little disk after emptying every kept cache fails the job" {
  fill_caches
  FAKE_FREE_KB=$((40 * GB)) FAKE_FREE_AFTER_KB=$((50 * GB)) cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  { empty "$DERIVED" && empty "$COCOAPODS" && empty "$STORE"; } || fail "not every cache was emptied: $output"
  contains "$output" "::error::only 50 GB free on / after cleaning and emptying the caches; this runner needs 60 GB" || fail "output: $output"
}

@test "at completion low disk empties no kept cache" {
  fill_caches
  FAKE_FREE_KB=$((1 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  { [ -f "$DERIVED/file" ] && [ -f "$COCOAPODS/file" ] && [ -f "$STORE/file" ]; } || fail "a cache was emptied: $output"
}

@test "with WORKFLOWS_SIM_NAME only that simulator is shut down and erased, by the identifier of the available device of that name" {
  WORKFLOWS_SIM_NAME=mac-one-2 FAKE_SHUTDOWN_FAIL=1 cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls xcrun)" = $'simctl list devices available\nsimctl shutdown UDID-2\nsimctl erase UDID-2' ] || fail "xcrun: $(stub_calls xcrun)"
  contains "$output" "shut down and erased this runner's simulator, mac-one-2 (UDID-2)" || fail "output: $output"
  not_contains "$output" "::warning::" || fail "a device already down was a problem: $output"
  WORKFLOWS_SIM_NAME=mac-one-2 FAKE_ERASE_FAIL=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::xcrun simctl erase UDID-2 (mac-one-2) failed" || fail "output: $output"
  WORKFLOWS_SIM_NAME=mac-one-3 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::no available simulator named mac-one-3 to erase" || fail "output: $output"
}

@test "a start marks the runner busy under its index, and its completion clears the mark" {
  RUNNER_INDEX=3 cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$STATE/busy/3" ] || fail "no busy mark: $(ls -A "$STATE/busy" 2>&1)"
  read -r process stamp <"$STATE/busy/3"
  [[ "$process" =~ ^[0-9]+$ ]] && [[ "$stamp" =~ ^[0-9]+$ ]] || fail "the mark holds: $(cat "$STATE/busy/3")"
  [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind"
  RUNNER_INDEX=3 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$STATE/busy/3" ] || fail "the mark stayed after completion"
  [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind"
  cleanup started
  [ -f "$STATE/busy/1" ] || fail "without RUNNER_INDEX the mark is not runner 1's: $(ls -A "$STATE/busy")"
}

@test "a failed start clears its busy mark, and a malformed index or lock wait is refused" {
  FAKE_FREE_KB=$((20 * GB)) RUNNER_INDEX=2 cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ ! -e "$STATE/busy/2" ] || fail "a start that failed left its runner busy"
  [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind"
  RUNNER_INDEX=two cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::RUNNER_INDEX must be a whole number (got 'two')" || fail "output: $output"
  RUNNER_CACHE_LOCK_WAIT_SECONDS=soon cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::RUNNER_CACHE_LOCK_WAIT_SECONDS must be a whole number of seconds (got 'soon')" || fail "output: $output"
}

@test "while another runner is busy, a cap overrun and the shared caches are left alone" {
  busy 2
  fill_caches
  fill "$HOME/Library/Developer/CoreSimulator/Caches" "$HOME/.maestro/tests"
  RUNNER_INDEX=1 FAKE_DU_DERIVED_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$DERIVED/file" ] || fail "a cache was emptied while runner 2 was busy"
  [ -f "$HOME/Library/Developer/CoreSimulator/Caches/file" ] || fail "the CoreSimulator caches were emptied while runner 2 was busy"
  [ -f "$HOME/.maestro/tests/file" ] || fail "Maestro's test output was emptied while runner 2 was busy"
  contains "$output" "skipped emptying the Xcode DerivedData, over its 30 GB cap: runner 2 is running a job" || fail "output: $output"
  contains "$output" "left the CoreSimulator caches and Maestro's test output alone: runner 2 is running a job" || fail "output: $output"
  not_contains "$output" "::warning::" || fail "a skip was a problem: $output"
  [ -f "$STATE/busy/2" ] || fail "another runner's mark was removed"
}

@test "while another runner is busy, a start short of disk fails naming the space and why the caches stayed" {
  busy 2
  fill_caches
  FAKE_FREE_KB=$((40 * GB)) cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ -f "$DERIVED/file" ] && [ -f "$STORE/file" ] || fail "a cache was emptied while runner 2 was busy"
  contains "$output" "::error::only 40 GB free on / after cleaning, with the kept caches left alone (runner 2 is running a job); this runner needs 60 GB" || fail "output: $output"
}

@test "a busy mark older than the last boot is passed over: the reboot ended its job" {
  # BSD date takes -v, GNU date -d; neither knows the other.
  hour_ago="$(date -v-1H +%Y%m%d%H%M 2>/dev/null || date -d '1 hour ago' +%Y%m%d%H%M)"
  busy 2 "$hour_ago"
  fill_caches
  FAKE_BOOT_TIME="$(date +%s)" FAKE_DU_PNPM_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$STORE" || fail "the store over its cap was kept: $output"
  contains "$output" "passing over runner 2's busy mark: it is older than the last boot" || fail "output: $output"
}

@test "a busy mark more than a day old is passed over" {
  busy 2 202001010000
  fill_caches
  FAKE_DU_PNPM_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$STORE" || fail "the store over its cap was kept: $output"
  contains "$output" "passing over runner 2's busy mark: it is more than 24 hours old" || fail "output: $output"
}

@test "a lock another hook holds leaves the shared caches alone once the wait is over" {
  mkdir -p "$STATE/cache-lock"
  fill_caches
  RUNNER_CACHE_LOCK_WAIT_SECONDS=1 FAKE_DU_COCOAPODS_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$COCOAPODS/file" ] || fail "a cache was emptied without the lock"
  contains "$output" "::warning::could not take $STATE/cache-lock; leaving the shared caches alone" || fail "output: $output"
  contains "$output" "skipped emptying the CocoaPods cache, over its 10 GB cap: another runner's hook held $STATE/cache-lock for over 1 seconds" || fail "output: $output"
  [ -d "$STATE/cache-lock" ] || fail "another hook's lock was removed"
}

@test "a lock whose hook has exited, or that is older than the last boot, is taken over and released" {
  mkdir -p "$STATE/cache-lock"
  sleep 0 &
  dead=$!
  wait "$dead"
  echo "$dead" >"$STATE/cache-lock/pid"
  fill_caches
  # A boot long before the lock, so only the exited process decides.
  FAKE_BOOT_TIME=1 RUNNER_CACHE_LOCK_WAIT_SECONDS=0 FAKE_DU_COCOAPODS_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$COCOAPODS" || fail "the cache over its cap was kept: $output"
  contains "$output" "took over $STATE/cache-lock: its hook, process $dead, has exited" || fail "output: $output"
  [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind"
  ! ls -d "$STATE"/cache-lock.stale.* >/dev/null 2>&1 || fail "the stale lock was left aside"
  # A process id reused after a reboot: the lock, naming a live process,
  # predates the boot.
  mkdir -p "$STATE/cache-lock"
  echo "$$" >"$STATE/cache-lock/pid"
  touch -t 202001010000 "$STATE/cache-lock"
  fill_caches
  FAKE_BOOT_TIME="$(date +%s)" RUNNER_CACHE_LOCK_WAIT_SECONDS=0 FAKE_DU_COCOAPODS_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "took over $STATE/cache-lock: it is older than the last boot" || fail "output: $output"
  empty "$COCOAPODS" || fail "the cache over its cap was kept: $output"
}

@test "a lock that holds no process id a minute after it was made is taken over, with a boot time or without one" {
  for boot in 1 ""; do
    mkdir -p "$STATE/cache-lock"
    touch -t 202001010000 "$STATE/cache-lock"
    FAKE_BOOT_TIME="$boot" RUNNER_CACHE_LOCK_WAIT_SECONDS=0 cleanup completed
    [ "$status" -eq 0 ] || fail "exited $status (boot time '$boot'): $output"
    contains "$output" "took over $STATE/cache-lock: it holds no process id" || fail "an old lock with no process id (boot time '$boot'): $output"
    [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind (boot time '$boot')"
  done
}

@test "a lock a live hook holds is never taken over, and it records the holder's process id" {
  mkdir -p "$STATE/cache-lock"
  echo "$$" >"$STATE/cache-lock/pid"
  touch -t 202001010000 "$STATE/cache-lock"
  # A boot time older than the lock, so only the process id decides.
  FAKE_BOOT_TIME=1 RUNNER_CACHE_LOCK_WAIT_SECONDS=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "could not take $STATE/cache-lock" || fail "a live hook's lock was taken: $output"
  [ "$(cat "$STATE/cache-lock/pid")" = "$$" ] || fail "the holder's lock was touched"
  rm -rf "$STATE/cache-lock"
  # The lock this hook takes holds its own process id while it is held.
  stub_cmd du 'cat "$HOME/.macos-runner/cache-lock/pid" >"$HOME/pid-under-lock"; printf "1\t%s\n" "$2"'
  fill_caches
  cleanup completed
  [ -s "$HOME/pid-under-lock" ] || fail "the lock held no process id"
  [ ! -d "$STATE/cache-lock" ] || fail "the lock was left behind"
}

# Of two waiters taking over one stale lock, only one can move it aside.
@test "a stale lock another waiter moved first is waited on, not taken twice" {
  mkdir -p "$STATE/cache-lock"
  touch -t 202001010000 "$STATE/cache-lock"
  stub_cmd mv 'exit 1'
  RUNNER_CACHE_LOCK_WAIT_SECONDS=1 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "took over" || fail "took a lock it could not move: $output"
  contains "$output" "could not take $STATE/cache-lock" || fail "output: $output"
}

# Two waiters taking over one stale lock at once: both judge it stale, then
# the other waiter moves it aside and makes its own lock before this one's
# move, which carries off that live lock instead. The fake mv plays the other
# waiter, once, just before the real move.
@test "of two waiters taking over one stale lock at once, the second gives back the live lock it moved" {
  mkdir -p "$STATE/cache-lock"
  sleep 0 &
  dead=$!
  wait "$dead"
  echo "$dead" >"$STATE/cache-lock/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$BASE/rival-done"
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : >"$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" >"$1/pid"
fi
exec /bin/mv "$@"'
  fill_caches
  RUNNER_CACHE_LOCK_WAIT_SECONDS=1 FAKE_DU_COCOAPODS_KB=$((50 * GB)) cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -e "$RIVAL_DONE" ] || fail "the other waiter never ran"
  not_contains "$output" "took over" || fail "took over the other waiter's live lock: $output"
  contains "$output" "gave $STATE/cache-lock back: another hook took the stale lock over first" || fail "output: $output"
  contains "$output" "could not take $STATE/cache-lock" || fail "output: $output"
  [ "$(cat "$STATE/cache-lock/pid")" = "$RIVAL_PID" ] || fail "the other waiter's lock was not given back"
  [ -f "$COCOAPODS/file" ] || fail "a cache was emptied beside the other waiter"
  ! ls -d "$STATE"/cache-lock.stale.* >/dev/null 2>&1 || fail "a lock was left aside"
}

# When a third hook made the lock before the moved one could go back, the
# moved one is left aside, named, rather than moved into the third's.
@test "a live lock that cannot be given back is left aside and named" {
  mkdir -p "$STATE/cache-lock"
  sleep 0 &
  dead=$!
  wait "$dead"
  echo "$dead" >"$STATE/cache-lock/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$BASE/rival-done"
  # The first move plays the other waiter; the second, the give-back, finds
  # a third hook's lock there first.
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : >"$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" >"$1/pid"
  exec /bin/mv "$@"
fi
/bin/mkdir -p "$2" && echo "$RIVAL_PID" >"$2/pid"
exit 1'
  RUNNER_CACHE_LOCK_WAIT_SECONDS=0 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "could not give $STATE/cache-lock back to the hook that took it over first; it is left at $STATE/cache-lock.stale." || fail "output: $output"
  not_contains "$output" "took over" || fail "took over a live lock: $output"
}

# A hook lets go only of a lock that still holds its own process id.
@test "a hook leaves alone a lock that no longer holds its process id" {
  stub_cmd du 'echo "$RIVAL_PID" >"$HOME/.macos-runner/cache-lock/pid"; printf "1\t%s\n" "$2"'
  export RIVAL_PID="$$"
  fill_caches
  cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$STATE/cache-lock/pid")" = "$RIVAL_PID" ] || fail "another hook's lock was let go"
}

# The busy mark is written under the lock: a start that cannot have it does
# not start the job beside a hook emptying the caches.
@test "a start that cannot have the lock within the wait fails the job, and leaves no busy mark" {
  mkdir -p "$STATE/cache-lock"
  echo "$$" >"$STATE/cache-lock/pid"
  RUNNER_CACHE_LOCK_WAIT_SECONDS=1 cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::another runner's hook held $STATE/cache-lock for over 1 seconds, emptying a cache this job would use; the job is not started beside it" ||
    fail "output: $output"
  [ ! -e "$STATE/busy/1" ] || fail "a busy mark was left"
}

@test "the lock is held only for the shared caches, not for this runner's own workspace" {
  mkdir -p "$RUNNER_DIR/_work/repo"
  echo x >"$RUNNER_DIR/_work/repo/file"
  stub_cmd rm '[ ! -d "$HOME/.macos-runner/cache-lock" ] || echo "$*" >>"$HOME/under-lock"
exec /bin/rm "$@"'
  GITHUB_WORKSPACE="$RUNNER_DIR/_work/repo" cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_DIR/_work/repo/file" ] || fail "the workspace was not emptied"
  ! grep -q "_work" "$HOME/under-lock" 2>/dev/null || fail "the workspace was emptied under the lock: $(cat "$HOME/under-lock")"
}

@test "no place for the shared state is a problem, and the job still starts" {
  printf 'not a directory\n' >"$STATE"
  fill_caches
  cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::could not take $STATE/cache-lock; leaving the shared caches alone" || fail "output: $output"
  contains "$output" "::warning::could not mark runner 1 busy in $STATE/busy/1" || fail "output: $output"
  [ -f "$DERIVED/file" ] || fail "a cache was touched without the lock"
}

@test "Linux: the job-completed hook removes the locks a killed emulator left, and keeps the virtual device and its snapshot" {
  local avd="$HOME/.android/avd/test-5558-0123abcd.avd"
  mkdir -p "$avd/snapshots/default_boot" "$avd/hardware-qemu.ini.lock" "$HOME/.android/avd/test-5554-0123abcd.avd"
  touch "$avd/multiinstance.lock" "$avd/config.ini" "$avd/snapshots/default_boot/ram.bin" "$HOME/.android/avd/test-5558-0123abcd.ini" \
    "$HOME/.android/avd/test-5554-0123abcd.avd/multiinstance.lock"
  RUNNER_PLATFORM=linux RUNNER_INDEX=3 WORKFLOWS_EMULATOR_PORT=5558 cleanup completed
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "removed the locks a stopped emulator left in $avd; kept the virtual device test-5558-0123abcd and its snapshot" ||
    fail "output: $output"
  [ ! -e "$avd/multiinstance.lock" ] && [ ! -e "$avd/hardware-qemu.ini.lock" ] || fail "a lock stayed: $(ls -A "$avd")"
  [ -f "$avd/config.ini" ] && [ -f "$avd/snapshots/default_boot/ram.bin" ] && [ -f "$HOME/.android/avd/test-5558-0123abcd.ini" ] ||
    fail "the device or its snapshot went"
  [ -f "$HOME/.android/avd/test-5554-0123abcd.avd/multiinstance.lock" ] || fail "another runner's emulator lost its lock"
  not_contains "$output" "problem" || fail "a problem: $output"
  rm_inside_roots
}

@test "Linux: Maestro's output is emptied each job, and a short start names Android's packages to remove" {
  fill "$HOME/.maestro/tests" "$HOME/Library/Developer/CoreSimulator/Caches"
  RUNNER_PLATFORM=linux cleanup started
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  empty "$HOME/.maestro/tests" || fail "Maestro's output was kept"
  [ -f "$HOME/Library/Developer/CoreSimulator/Caches/file" ] || fail "a Mac directory was emptied on Linux"
  contains "$output" "no virtual device test-5554-* yet (in $HOME/.android/avd); this runner's first Android E2E job makes it" ||
    fail "output: $output"
  RUNNER_PLATFORM=linux FAKE_FREE_KB=$((20 * 1048576)) cleanup started
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this runner needs 60 GB (RUNNER_MIN_FREE_GB) before a job. Remove Android SDK packages no job uses (sdkmanager --list_installed, then sdkmanager --uninstall, in ANDROID_HOME)" ||
    fail "output: $output"
  not_contains "$output" "xcrun" || fail "named Xcode on Linux: $output"
  # Another runner's busy mark, in the Linux state directory.
  STATE="$HOME/.linux-runner" busy 2
  RUNNER_PLATFORM=linux cleanup started
  contains "$output" "left Maestro's test output alone: runner 2 is running a job" || fail "busy: $output"
}
