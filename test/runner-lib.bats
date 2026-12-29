#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/runner/lib.sh - the helpers the runner setup's parts share: a file
# written only when it changes, KEY=VALUE lines in an .env, the lock directory
# with its stale take-over, the size of each slot and the busy marks. Each case
# sources it in a fresh bash after scripts/lib/common.sh, as its callers do,
# with platform_boot_time defined by the case (FAKE_BOOT_TIME, or no boot
# time).
#
# Covers runner_write_if_changed (a new file and its directory, the same
# content left alone, new content replacing the old; a directory it cannot
# make, no temporary file, the write failing and the rename failing, none
# leaving a temporary file); runner_env_set (a key added to a missing file,
# the same value left alone, a value replaced with the other lines kept, a
# failed write passed on); runner_env_unset (an absent key, a removed one, the
# last one); runner_env_get (the first value, an absent key, a missing file);
# runner_take_lock and runner_release_lock (a free lock taken with this
# shell's process id and let go; another process's lock never let go; a live
# holder waited on until the wait runs out, and never displaced where mkdir
# says yes to two processes; a lock whose process exited, one
# older than the last boot and one holding no process id a minute on, each
# taken over under its own reason; a fresh lock with no process id waited on;
# a stale lock another waiter moved first; one the other waiter took over and
# made its own first, given back or, when a third took the place, left aside
# and named; no place for the lock); and runner_size_slots (one and two slots
# on 12 cores and 32 GB, the smallest slots on a small machine, an overcommit
# and malformed or zero inputs refused); and runner_busy (no mark, a fresh one
# with and without a boot time, one older than the boot, one over a day old);
# and runner_busy_clear (one runner's mark, every mark, none there).
load test_helper

setup() {
  LIB="$REPO_ROOT/scripts/runner/lib.sh"
  W="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  LOCK="$W/state/lock"
  unset FAKE_BOOT_TIME
}

# in_lib BODY: BODY in a fresh strict bash with common.sh and the library
# sourced, and a platform_boot_time that prints FAKE_BOOT_TIME when it is set.
in_lib() {
  run bash -c ": ; set -euo pipefail; . '$REPO_ROOT/scripts/lib/common.sh'; source '$LIB'
platform_boot_time() { [ -n \"\${FAKE_BOOT_TIME:-}\" ] || return 1; printf '%s\n' \"\$FAKE_BOOT_TIME\"; }
$1" </dev/null
}

# dead_pid: the process id of a process that has exited.
dead_pid() {
  sleep 0 &
  dead=$!
  wait "$dead"
}

@test "runner_write_if_changed writes a new file and its directory, and prints nothing" {
  in_lib "printf 'one\n' | runner_write_if_changed '$W/a/b/file' 640; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ "$(cat "$W/a/b/file")" = one ] || fail "content: $(cat "$W/a/b/file")"
  [ "$(stat -c %a "$W/a/b/file" 2>/dev/null || stat -f %Lp "$W/a/b/file")" = 640 ] || fail "mode: $(ls -l "$W/a/b/file")"
}

@test "runner_write_if_changed leaves the same content alone and replaces other content" {
  mkdir -p "$W/a"
  printf 'one\n' >"$W/a/file"
  touch -t 202001010000 "$W/a/file"
  in_lib "printf 'one\n' | runner_write_if_changed '$W/a/file' 644 || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "output: $output"
  [ -z "$(find "$W/a/file" -newermt 2021-01-01 2>/dev/null)" ] || fail "the unchanged file was written"
  in_lib "printf 'two\n' | runner_write_if_changed '$W/a/file' 644; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ "$(cat "$W/a/file")" = two ] || fail "content: $(cat "$W/a/file")"
  [ "$(ls -A "$W/a")" = file ] || fail "a temporary file was left: $(ls -A "$W/a")"
}

@test "runner_write_if_changed returns 2 when it cannot make the directory, 3 with no temporary file" {
  printf 'a file, not a directory\n' >"$W/blocker"
  in_lib "printf 'one\n' | runner_write_if_changed '$W/blocker/sub/file' 644 || echo \"status \$?\""
  contains "$output" "status 2" || fail "output: $output"
  stub_cmd mktemp 'exit 1'
  in_lib "printf 'one\n' | runner_write_if_changed '$W/out/file' 644 || echo \"status \$?\""
  contains "$output" "status 3" || fail "output: $output"
  [ ! -e "$W/out/file" ] || fail "written anyway"
}

@test "runner_write_if_changed returns 4 when the write or the rename fails, leaving no temporary file" {
  stub_cmd cat 'exit 1'
  in_lib "printf 'one\n' | runner_write_if_changed '$W/out/file' 644 || echo \"status \$?\""
  contains "$output" "status 4" || fail "output: $output"
  [ -z "$(ls -A "$W/out")" ] || fail "left: $(ls -A "$W/out")"
  rm -f "$BATS_TEST_TMPDIR/stub-bin/cat"
  stub_cmd mv 'exit 1'
  in_lib "printf 'one\n' | runner_write_if_changed '$W/out/file' 644 || echo \"status \$?\""
  contains "$output" "status 4" || fail "output: $output"
  [ -z "$(ls -A "$W/out")" ] || fail "left: $(ls -A "$W/out")"
}

@test "runner_env_set adds a key to a missing file, leaves the same value alone and replaces another" {
  in_lib "runner_env_set '$W/r/.env' A 1; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ "$(cat "$W/r/.env")" = A=1 ] || fail ".env: $(cat "$W/r/.env")"
  in_lib "runner_env_set '$W/r/.env' A 1 || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "output: $output"
  printf 'B=2\nA=1\nC=3\n' >"$W/r/.env"
  in_lib "runner_env_set '$W/r/.env' A 9; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ "$(cat "$W/r/.env")" = "B=2
C=3
A=9" ] || fail ".env: $(cat "$W/r/.env")"
}

@test "runner_env_set passes a failed write on" {
  printf 'a file, not a directory\n' >"$W/blocker"
  in_lib "runner_env_set '$W/blocker/.env' A 1 || echo \"status \$?\""
  contains "$output" "status 2" || fail "output: $output"
}

@test "runner_env_unset leaves a file without the key alone, and removes it, down to the last" {
  mkdir -p "$W/r"
  printf 'A=1\nB=2\n' >"$W/r/.env"
  in_lib "runner_env_unset '$W/r/.env' C || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "output: $output"
  in_lib "runner_env_unset '$W/r/.env' A; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ "$(cat "$W/r/.env")" = B=2 ] || fail ".env: $(cat "$W/r/.env")"
  in_lib "runner_env_unset '$W/r/.env' B; echo \"status \$?\""
  [ "$output" = "status 0" ] || fail "output: $output"
  [ ! -s "$W/r/.env" ] || fail ".env: $(cat "$W/r/.env")"
  in_lib "runner_env_unset '$W/missing/.env' A || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "a missing file: $output"
}

@test "runner_github_api names an organisation's or a repository's path, and refuses anything else" {
  in_lib "runner_github_api https://github.com/example; runner_github_api https://github.com/example/app/"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$output" = $'orgs/example\nrepos/example/app' ] || fail "wrong paths: $output"
  in_lib "runner_github_api https://gitlab.com/example"
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_URL must be https://github.com/<organisation>" || fail "accepted: $output"
}

@test "runner_env_get prints the first value, and nothing for an absent key or a missing file" {
  mkdir -p "$W/r"
  printf 'A=first=1\nB=2\nA=second\n' >"$W/r/.env"
  in_lib "runner_env_get '$W/r/.env' A"
  [ "$status" -eq 0 ] && [ "$output" = first=1 ] || fail "A: $status $output"
  in_lib "runner_env_get '$W/r/.env' C"
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "C: $status $output"
  in_lib "runner_env_get '$W/missing/.env' A"
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "missing: $status $output"
}

@test "runner_env_get prints the first value of a key that thousands of lines repeat" {
  mkdir -p "$W/r"
  awk 'BEGIN { print "A=first"; for (i = 0; i < 20000; i++) print "A=again" }' >"$W/r/.env"
  in_lib "runner_env_get '$W/r/.env' A"
  [ "$status" -eq 0 ] && [ "$output" = first ] || fail "A: $status $output"
}

@test "runner_take_lock takes a free lock with this shell's process id, and runner_release_lock lets it go" {
  in_lib "runner_take_lock '$LOCK' 0; [ \"\$(cat '$LOCK/pid')\" = \"\$\$\" ] && echo held; runner_release_lock '$LOCK'; [ ! -e '$LOCK' ] && echo released"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "held
released" ] || fail "output: $output"
}

@test "runner_release_lock leaves alone a lock that holds another process id, or none" {
  mkdir -p "$LOCK"
  echo "$$" >"$LOCK/pid"
  in_lib "runner_release_lock '$LOCK'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$LOCK/pid")" = "$$" ] || fail "another process's lock was let go"
  rm -rf "$LOCK"
  in_lib "runner_release_lock '$LOCK'"
  [ "$status" -eq 0 ] || fail "no lock: exited $status: $output"
}

@test "runner_take_lock waits on a live holder and returns 1 once the wait is over" {
  mkdir -p "$LOCK"
  echo "$$" >"$LOCK/pid"
  touch -t 202001010000 "$LOCK"
  # A boot long before the lock, so only the live process id decides.
  FAKE_BOOT_TIME=1 in_lib "runner_take_lock '$LOCK' 1 || echo \"status \$?\""
  contains "$output" "status 1" || fail "output: $output"
  not_contains "$output" "took over" || fail "took a live lock: $output"
  [ "$(cat "$LOCK/pid")" = "$$" ] || fail "the holder's lock was touched"
}

# uutils' mkdir, Ubuntu 26.04's, can tell two processes that each made one
# directory. This one always says so.
@test "runner_take_lock leaves a live holder its lock where mkdir says yes to both" {
  mkdir -p "$LOCK"
  echo "$$" >"$LOCK/pid"
  stub_cmd mkdir 'exec /bin/mkdir -p "$@"'
  FAKE_BOOT_TIME=1 in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 1" || fail "took a held lock: $output"
  [ "$(cat "$LOCK/pid")" = "$$" ] || fail "the holder's process id was overwritten: $(cat "$LOCK/pid")"
}

@test "runner_take_lock takes over a lock whose process exited, and one older than the last boot" {
  dead_pid
  mkdir -p "$LOCK"
  echo "$dead" >"$LOCK/pid"
  FAKE_BOOT_TIME=1 in_lib "runner_take_lock '$LOCK' 0 && cat '$LOCK/pid'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "took over $LOCK: its hook, process $dead, has exited" || fail "output: $output"
  ! ls -d "$LOCK".stale.* >/dev/null 2>&1 || fail "the stale lock was left aside"
  rm -rf "$LOCK"
  mkdir -p "$LOCK"
  echo "$$" >"$LOCK/pid"
  touch -t 202001010000 "$LOCK"
  FAKE_BOOT_TIME="$(date +%s)" in_lib "runner_take_lock '$LOCK' 0"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "took over $LOCK: it is older than the last boot" || fail "output: $output"
}

@test "runner_take_lock takes over a lock with no process id a minute on, with a boot time or without, and waits on a fresh one" {
  for boot in 1 ""; do
    rm -rf "$LOCK"
    mkdir -p "$LOCK"
    touch -t 202001010000 "$LOCK"
    FAKE_BOOT_TIME="$boot" in_lib "runner_take_lock '$LOCK' 0"
    [ "$status" -eq 0 ] || fail "exited $status (boot time '$boot'): $output"
    contains "$output" "took over $LOCK: it holds no process id" || fail "boot time '$boot': $output"
  done
  rm -rf "$LOCK"
  mkdir -p "$LOCK"
  in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 1" || fail "a fresh lock with no process id was taken: $output"
}

@test "runner_take_lock waits on a stale lock another waiter moved first" {
  mkdir -p "$LOCK"
  touch -t 202001010000 "$LOCK"
  stub_cmd mv 'exit 1'
  in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 1" || fail "output: $output"
  not_contains "$output" "took over" || fail "took a lock it could not move: $output"
}

# The fake mv plays another waiter, once, just before the real move: it took
# the stale lock over first and made its own.
@test "runner_take_lock gives back the live lock another waiter made first" {
  dead_pid
  mkdir -p "$LOCK"
  echo "$dead" >"$LOCK/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$W/rival-done"
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : >"$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" >"$1/pid"
fi
exec /bin/mv "$@"'
  in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 1" || fail "output: $output"
  contains "$output" "gave $LOCK back: another hook took the stale lock over first" || fail "output: $output"
  not_contains "$output" "took over" || fail "took over a live lock: $output"
  [ "$(cat "$LOCK/pid")" = "$RIVAL_PID" ] || fail "the other waiter's lock was not given back"
  ! ls -d "$LOCK".stale.* >/dev/null 2>&1 || fail "a lock was left aside"
}

@test "runner_take_lock leaves aside, and names, a live lock it cannot give back" {
  dead_pid
  mkdir -p "$LOCK"
  echo "$dead" >"$LOCK/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$W/rival-done"
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : >"$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" >"$1/pid"
  exec /bin/mv "$@"
fi
/bin/mkdir -p "$2" && echo "$RIVAL_PID" >"$2/pid"
exit 1'
  in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 1" || fail "output: $output"
  contains "$output" "could not give $LOCK back to the hook that took it over first; it is left at $LOCK.stale." || fail "output: $output"
}

@test "runner_take_lock returns 2 when there is no place for the lock" {
  printf 'not a directory\n' >"$W/state"
  in_lib "runner_take_lock '$LOCK' 0 || echo \"status \$?\""
  contains "$output" "status 2" || fail "output: $output"
}

@test "runner_size_slots shares the machine less 2 cores and 8 GB between the slots, at least 1 each" {
  in_lib "runner_size_slots 1 12 32; runner_size_slots 2 12 32; runner_size_slots 2 4 12"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "10 24
5 12
1 2" ] || fail "output: $output"
}

@test "runner_size_slots fails naming the machine when even the smallest slots do not fit" {
  in_lib "runner_size_slots 4 2 32"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "4 slots of 1 CPUs and 6 GB do not fit in 2 cores and 32 GB, 4 of them kept for the system" || fail "output: $output"
  in_lib "runner_size_slots 2 12 5"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "2 slots of 5 CPUs and 1 GB do not fit in 12 cores and 5 GB" || fail "output: $output"
}

@test "runner_size_slots refuses a malformed or zero input" {
  local arguments
  for arguments in "x 12 32" "1 '' 32" "1 12 3.5" "0 12 32"; do
    in_lib "runner_size_slots $arguments"
    [ "$status" -eq 1 ] || fail "$arguments: exited $status: $output"
    contains "$output" "runner_size_slots: the slot count must be at least 1, and it, the cores and the memory whole numbers" ||
      fail "$arguments: $output"
  done
}
@test "runner_busy is true for a fresh busy mark in the platform's state directory, newer than the last boot" {
  mkdir -p "$W/state/busy"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy 1 || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "no mark: $output"
  echo "4242 0" >"$W/state/busy/1"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy 1 && echo busy"
  [ "$output" = busy ] || fail "a fresh mark, no boot time: $output"
  FAKE_BOOT_TIME=1 in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy 1 && echo busy"
  [ "$output" = busy ] || fail "a mark newer than the boot: $output"
  FAKE_BOOT_TIME=$(($(date +%s) + 3600)) in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy 1 || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "a mark older than the boot: $output"
  touch -t 202001010000 "$W/state/busy/1"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy 1 || echo \"status \$?\""
  [ "$output" = "status 1" ] || fail "a mark over a day old: $output"
}

@test "runner_busy_clear deletes one runner's mark, or every mark, and is fine with none" {
  mkdir -p "$W/state/busy"
  printf '1 2\n' >"$W/state/busy/1"
  printf '1 2\n' >"$W/state/busy/2"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy_clear 1"
  [ "$status" -eq 0 ] && [ ! -e "$W/state/busy/1" ] && [ -f "$W/state/busy/2" ] || fail "one: $status $output"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy_clear"
  [ "$status" -eq 0 ] && [ ! -e "$W/state/busy" ] || fail "every one: $status $output"
  in_lib "PLATFORM_STATE_DIR='$W/state'; runner_busy_clear 3; runner_busy_clear"
  [ "$status" -eq 0 ] || fail "none: $status $output"
}
