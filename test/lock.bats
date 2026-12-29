#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/lib/lock.sh: a lock file holding its holder's pid, linked into place
# whole, taken over from a dead holder by one process alone.
#
# Covered: a free lock taken with this process's pid and its directory made,
# then released; a lock held by a running process waited for, said once, and
# failing with 1 naming its holder after the wait (at once with no wait); a
# wait that starts just before the clock's next second lasting in full; a
# holder that releases during the wait leaving the lock to the waiter; a stale
# lock (its pid gone), and an empty one, cleared, said, and taken; two
# processes taking one stale lock at once, exactly one winning; a lock another
# process replaced between the two reads left alone, failing with 1 naming
# the new holder; one another process is clearing left to it even where mkdir
# says yes to both; a takeover file a killed process left failing with 2
# after the wait, naming it, the lock as it was; a lock released between the
# link and the read taken at once; lock_release leaving another process's
# lock; lock_release_all from an EXIT trap releasing every lock held when the
# process fails; and each way the lock cannot be taken (3): a directory in its
# place, its directory not writable or not creatable, no hard links, a stale
# lock that cannot be removed, a wait that is no number. A takeover file
# that cannot be removed is warned about and the lock is still taken.

bats_require_minimum_version 1.5.0
load test_helper

setup() {
  LOCK="$BATS_TEST_TMPDIR/cache/thing.lock"
  STATE="$BATS_TEST_TMPDIR/state"
  mkdir -p "$STATE"
  # The taker: takes LOCK ($1) with the wait $2, prints what lock_acquire
  # set, then holds the lock while $HOLD exists, and exits with its status
  # (releasing every lock it holds through the EXIT trap).
  TAKER="$BATS_TEST_TMPDIR/taker.sh"
  cat > "$TAKER" << EOF
set -euo pipefail
source "$REPO_ROOT/scripts/lib/common.sh"
source "$REPO_ROOT/scripts/lib/lock.sh"
trap lock_release_all EXIT
status=0
lock_acquire "\$1" "\$2" test-lock || status=\$?
printf 'pid=%s status=%s holder=%s takeover=%s error=%s\n' "\$\$" "\$status" "\$lock_holder" "\$lock_takeover" "\$lock_error"
if [ "\$status" = 0 ] && [ -n "\${HOLD:-}" ]; then
  while [ -e "\$HOLD" ]; do sleep 0.05; done
fi
exit "\$status"
EOF
}

# dead_pid - the pid of a process that has ended.
dead_pid() {
  local dead
  bash -c 'exit 0' &
  dead=$!
  wait "$dead"
  printf '%s\n' "$dead"
}

# in_background NAME [ENV...] -- ARGS... - the taker in the background, its
# stdout, stderr and status in NAME.out, NAME.err and NAME.status.
in_background() {
  local name="$1" vars=()
  shift
  while [ "$1" != -- ]; do
    vars+=("$1")
    shift
  done
  shift
  (
    status=0
    env ${vars[@]+"${vars[@]}"} bash "$TAKER" "$@" > "$STATE/$name.out" 2> "$STATE/$name.err" || status=$?
    printf '%s\n' "$status" > "$STATE/$name.status"
  ) 3>&- &
}

@test "a free lock is taken with this process's pid, its directory made, and released" {
  run bash -c '
    set -euo pipefail
    source "$1/scripts/lib/common.sh"
    source "$1/scripts/lib/lock.sh"
    lock_acquire "$2" 0 test-lock
    printf "held=%s\n" "$(cat "$2")"
    lock_release "$2"
    [ ! -e "$2" ] && echo released
    printf "remaining=[%s]\n" "$lock_held"
    ls -a "${2%/*}"
  ' _ "$REPO_ROOT" "$LOCK"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "held=" || fail "nothing read: $output"
  [[ "$output" =~ held=([0-9]+) ]] || fail "the lock holds no pid: $output"
  contains "$output" released || fail "the lock was not released: $output"
  contains "$output" "remaining=[]" || fail "the lock is still listed as held: $output"
  not_contains "$output" "thing.lock." || fail "a pid file or a takeover was left: $output"
}

@test "a lock held by a running process is waited for, said once, then fails with 1 naming the holder" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  run --separate-stderr bash "$TAKER" "$LOCK" 1
  [ "$status" -eq 1 ] || fail "status $status: $output $stderr"
  contains "$output" "holder=$$ takeover= " || fail "the holder is not given: $output"
  [ "$(grep -c "test-lock: waiting for the lock $LOCK, held by pid $$" <<< "$stderr")" -eq 1 ] || fail "the wait is not said once: $stderr"
  [ "$(cat "$LOCK")" = "$$" ] || fail "the holder's lock was changed: $(cat "$LOCK")"
}

@test "a wait that starts just before the clock's next second still lasts as long as asked for" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  # A clock of the test's own: an unset SECONDS is an ordinary variable, and
  # each look at the holder is a second later, the first one included.
  cat > "$STATE/clock.sh" << EOF
source "$REPO_ROOT/scripts/lib/common.sh"
source "$REPO_ROOT/scripts/lib/lock.sh"
unset SECONDS
SECONDS=0
looks=0
kill() { looks=\$((looks + 1)); SECONDS=\$((SECONDS + 1)); builtin kill "\$@"; }
sleep() { :; }
status=0
lock_acquire "$LOCK" 1 test-lock || status=\$?
echo "status=\$status looks=\$looks"
EOF
  run --separate-stderr bash "$STATE/clock.sh"
  [ "$output" = "status=1 looks=2" ] || fail "the wait ended early: $output $stderr"
  contains "$stderr" "test-lock: waiting for the lock $LOCK, held by pid $$" || fail "the wait is not said: $stderr"
}

@test "with no wait, a held lock fails at once, without saying it waits" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 1 ] || fail "status $status: $output $stderr"
  contains "$output" "holder=$$" || fail "the holder is not given: $output"
  not_contains "$stderr" "waiting" || fail "said it waits: $stderr"
}

@test "a holder that releases the lock during the wait leaves it to the waiter" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  in_background waiter -- "$LOCK" 20
  wait_for 20 "the waiter to say it waits" grep -qF "waiting for the lock $LOCK" "$STATE/waiter.err" || return
  rm -f "$LOCK"
  wait_for 20 "the waiter to end" test -e "$STATE/waiter.status" || return
  [ "$(cat "$STATE/waiter.status")" = 0 ] || fail "the waiter: $(cat "$STATE/waiter.out" "$STATE/waiter.err")"
  [ ! -e "$LOCK" ] || fail "the waiter's lock was not released on exit"
}

@test "a stale lock, whose pid is gone, is cleared, said, and taken" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  : > "$STATE/hold"
  in_background taker HOLD="$STATE/hold" -- "$LOCK" 0
  wait_for 20 "the taker to take the lock" grep -q "status=0" "$STATE/taker.out" || return
  contains "$(cat "$STATE/taker.err")" "test-lock: clearing the stale lock $LOCK of pid $dead, which is no longer running" || fail "the stale lock is not named: $(cat "$STATE/taker.err")"
  [[ "$(cat "$STATE/taker.out")" =~ pid=([0-9]+) ]] || fail "no pid: $(cat "$STATE/taker.out")"
  [ "$(cat "$LOCK")" = "${BASH_REMATCH[1]}" ] || fail "the lock does not hold the taker's pid: $(cat "$LOCK")"
  [ ! -e "$LOCK.takeover-$dead" ] || fail "the takeover was left"
  rm -f "$STATE/hold"
  wait_for 20 "the taker to end" test -e "$STATE/taker.status" || return
  [ ! -e "$LOCK" ] || fail "the lock was not released on exit"
}

@test "an empty lock is stale: cleared and taken" {
  mkdir -p "${LOCK%/*}"
  : > "$LOCK"
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  contains "$stderr" "clearing the stale lock $LOCK of pid unknown" || fail "the empty lock is not named: $stderr"
  [ ! -e "$LOCK.takeover-unknown" ] || fail "the takeover was left"
}

@test "two processes taking one stale lock at once: exactly one wins, the other leaves its lock alone" {
  local dead winner loser
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  # Each taker's first read of the lock waits until both have read it, so
  # both read the same dead holder before either takes the lock over.
  stub_cmd cat "if [ \"\$*\" = $(printf '%q' "$LOCK") ] && mkdir \"$STATE/read-\$WHO\" 2>/dev/null; then
  n=0
  until [ -d $(printf '%q' "$STATE/read-a") ] && [ -d $(printf '%q' "$STATE/read-b") ]; do
    n=\$((n + 1)); [ \"\$n\" -lt 400 ] || exit 1; sleep 0.05
  done
fi
exec /bin/cat \"\$@\""
  : > "$STATE/hold"
  in_background a WHO=a HOLD="$STATE/hold" -- "$LOCK" 0
  in_background b WHO=b HOLD="$STATE/hold" -- "$LOCK" 0
  wait_for 30 "one taker to win and the other to end" bash -c '{ grep -q status=0 "$1/a.out" && [ -e "$1/b.status" ]; } || { grep -q status=0 "$1/b.out" && [ -e "$1/a.status" ]; }' _ "$STATE" || return
  if grep -q status=0 "$STATE/a.out"; then winner=a loser=b; else winner=b loser=a; fi
  [ -d "$STATE/read-a" ] && [ -d "$STATE/read-b" ] || fail "the takers did not both read the stale lock: $(stub_calls cat)"
  [ "$(cat "$STATE/$loser.status")" != 0 ] || fail "both took the lock: $(cat "$STATE/a.out" "$STATE/b.out")"
  [[ "$(cat "$STATE/$winner.out")" =~ pid=([0-9]+) ]] || fail "no pid: $(cat "$STATE/$winner.out")"
  [ "$(/bin/cat "$LOCK")" = "${BASH_REMATCH[1]}" ] || fail "the lock is not the winner's: $(/bin/cat "$LOCK")"
  [ "$(cat "$STATE/a.err" "$STATE/b.err" | grep -c "clearing the stale lock")" -eq 1 ] || fail "the stale lock was not cleared exactly once: $(cat "$STATE/a.err" "$STATE/b.err")"
  rm -f "$STATE/hold"
  wait_for 20 "the winner to end" test -e "$STATE/$winner.status" || return
  [ ! -e "$LOCK" ] || fail "the winner's lock was not released"
  [ -z "$(find "${LOCK%/*}" -name 'thing.lock.*')" ] || fail "a pid file or a takeover was left: $(ls -a "${LOCK%/*}")"
}

# uutils' mkdir, Ubuntu 26.04's, can tell two processes that each made one
# directory. This one always says so, so a takeover claimed with it is no claim.
@test "a stale lock another process is clearing is left to it where mkdir says yes to both" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  : > "$LOCK.takeover-$dead"
  stub_cmd mkdir 'case "$*" in *.takeover-*) exit 0 ;; esac; exec /bin/mkdir "$@"'
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 2 ] || fail "status $status: $output $stderr"
  not_contains "$stderr" "clearing the stale lock" || fail "both cleared the lock: $stderr"
  [ "$(cat "$LOCK")" = "$dead" ] || fail "the lock was changed: $(cat "$LOCK")"
  [ -f "$LOCK.takeover-$dead" ] || fail "the other process's takeover was removed"
}

@test "a stale lock replaced by a live one between the two reads is left alone: 1, naming the new holder" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  # The first read still sees the dead holder, as one made just before
  # another process cleared and replaced the lock would.
  stub_cmd cat "if [ \"\$*\" = $(printf '%q' "$LOCK") ] && mkdir $(printf '%q' "$STATE/once") 2>/dev/null; then echo $dead; exit 0; fi
exec /bin/cat \"\$@\""
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 1 ] || fail "status $status: $output $stderr"
  [ -d "$STATE/once" ] || fail "the taker never read the dead holder"
  contains "$output" "holder=$$" || fail "the new holder is not given: $output"
  not_contains "$stderr" "clearing the stale lock" || fail "the live lock was cleared: $stderr"
  [ "$(/bin/cat "$LOCK")" = "$$" ] || fail "the live lock was taken over: $(/bin/cat "$LOCK")"
  [ ! -e "$LOCK.takeover-$dead" ] || fail "the takeover was left"
}

@test "a takeover file a killed process left fails with 2 after the wait, naming it, the lock as it was" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  : > "$LOCK.takeover-$dead"
  run --separate-stderr bash "$TAKER" "$LOCK" 1
  [ "$status" -eq 2 ] || fail "status $status: $output $stderr"
  contains "$output" "holder=$dead takeover=$LOCK.takeover-$dead " || fail "the takeover is not given: $output"
  [ "$(cat "$LOCK")" = "$dead" ] || fail "the lock was changed: $(cat "$LOCK")"
  [ -f "$LOCK.takeover-$dead" ] || fail "the takeover was removed"
}

@test "a lock released between the link and the read is taken at once" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  stub_cmd cat "if [ \"\$*\" = $(printf '%q' "$LOCK") ] && mkdir $(printf '%q' "$STATE/once") 2>/dev/null; then /bin/rm -f \"\$1\"; exit 1; fi
exec /bin/cat \"\$@\""
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ -d "$STATE/once" ] || fail "the release was never staged"
  not_contains "$stderr" "clearing" || fail "a released lock was cleared as stale: $stderr"
}

@test "lock_release leaves a lock another process holds" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  run bash -c 'source "$1/scripts/lib/common.sh"; source "$1/scripts/lib/lock.sh"; lock_release "$2"' _ "$REPO_ROOT" "$LOCK"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$LOCK")" = "$$" ] || fail "another process's lock was removed"
}

@test "lock_release_all in the EXIT trap releases every lock held when the process fails" {
  run bash -c '
    set -euo pipefail
    source "$1/scripts/lib/common.sh"
    source "$1/scripts/lib/lock.sh"
    trap lock_release_all EXIT
    lock_acquire "$2" 0 test-lock
    lock_acquire "$3" 0 test-lock
    false
  ' _ "$REPO_ROOT" "$LOCK" "$BATS_TEST_TMPDIR/other/second.lock"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ ! -e "$LOCK" ] || fail "the first lock was left"
  [ ! -e "$BATS_TEST_TMPDIR/other/second.lock" ] || fail "the second lock was left"
}

@test "a directory in the lock's place (an older run's lock) cannot be taken: 3, naming its fix" {
  mkdir -p "$LOCK"
  run bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "the lock $LOCK is a directory" || fail "the directory is not named: $output"
  contains "$output" "rm -rf $LOCK" || fail "the fix is not given: $output"
  [ -z "$(ls -A "$LOCK")" ] || fail "something was linked into the directory: $(ls -A "$LOCK")"
}

@test "a lock directory that cannot be written: 3, naming the file it could not write" {
  mkdir -p "${LOCK%/*}"
  chmod 0500 "${LOCK%/*}"
  run bash "$TAKER" "$LOCK" 0
  chmod 0700 "${LOCK%/*}"
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "could not write $LOCK." || fail "the pid file is not named: $output"
}

@test "a lock directory that cannot be made: 3, naming it" {
  mkdir -p "$BATS_TEST_TMPDIR/cache"
  : > "$BATS_TEST_TMPDIR/cache/file"
  run bash "$TAKER" "$BATS_TEST_TMPDIR/cache/file/thing.lock" 0
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "could not create $BATS_TEST_TMPDIR/cache/file for the lock" || fail "the directory is not named: $output"
}

@test "a file system without hard links: 3, saying so, no pid file left" {
  stub_cmd ln "exit 1"
  run bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "could not link $LOCK." || fail "the link is not named: $output"
  contains "$output" "hard links" || fail "the cause is not given: $output"
  [ "$(stub_calls ln | grep -c .)" -eq 3 ] || fail "not tried three times: $(stub_calls ln)"
  [ -z "$(ls -A "${LOCK%/*}")" ] || fail "something was left: $(ls -A "${LOCK%/*}")"
}

@test "a stale lock that cannot be removed: 3, naming it, its takeover removed" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  stub_cmd rm "if [ \"\$*\" = $(printf '%q' "-f $LOCK") ]; then exit 1; fi
exec /bin/rm \"\$@\""
  run bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "could not remove the stale lock $LOCK of pid $dead" || fail "the lock is not named: $output"
  [ ! -e "$LOCK.takeover-$dead" ] || fail "the takeover was left"
}

@test "a takeover file that cannot be removed is warned about, and the lock is still taken" {
  local dead
  dead="$(dead_pid)"
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$dead" > "$LOCK"
  stub_cmd rm "case \"\$*\" in *.takeover-*) exit 1 ;; esac; exec /bin/rm \"\$@\""
  run --separate-stderr bash "$TAKER" "$LOCK" 0
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  contains "$stderr" "::warning::could not remove $LOCK.takeover-$dead - remove it by hand" || fail "the takeover is not named: $stderr"
}

@test "a wait that is no whole number of seconds: 3, naming it" {
  run bash "$TAKER" "$LOCK" soon
  [ "$status" -eq 3 ] || fail "status $status: $output"
  contains "$output" "no whole number of seconds: soon" || fail "the wait is not named: $output"
}
