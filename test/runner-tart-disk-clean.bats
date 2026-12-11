#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/disk-clean.sh: each cleaner (orphan machines, images,
# Tart's cache, the shared cache caps, emptied with the marker up while no slot
# is busy and the marker kept up while one is, build leftovers, Homebrew, snapshots),
# that one failing never stops the rest, its usage errors and a state
# directory it cannot make, against fake
# tart, du, df, brew and tmutil on PATH.

load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/tart/disk-clean.sh"
  HOME_DIR="$BATS_TEST_TMPDIR/home"
  CONFIG="$HOME_DIR/runner.env"
  mkdir -p "$HOME_DIR/cache/pnpm-store" "$HOME_DIR/cache/cocoapods" "$HOME_DIR/state"
  cat > "$CONFIG" << 'EOF'
RUNNER_URL=https://github.com/example
RUNNER_NAME=mini
RUNNER_LABELS=macos-runner
RUNNER_IMAGE=macos-runner-current
RUNNER_APP_ID=4242
RUNNER_APP_INSTALLATION_ID=7
RUNNER_PNPM_STORE_CAP_GB=20
RUNNER_COCOAPODS_CAP_GB=10
EOF
  export STATE="$HOME_DIR/state" VMS_JSON="$BATS_TEST_TMPDIR/vms.json" ORDER="$BATS_TEST_TMPDIR/order.log"
  : > "$ORDER"
  cat > "$VMS_JSON" << 'JSON'
[
  {"Name":"slot1-1-1-1","Running":false},
  {"Name":"slot2-2-2-2","Running":true},
  {"Name":"macos-runner-current","Running":false,"Accessed":"2026-12-01T00:00:00Z"},
  {"Name":"macos-runner-old","Running":false,"Accessed":"2026-10-01T00:00:00Z"},
  {"Name":"macos-runner-older","Running":false,"Accessed":"2026-09-01T00:00:00Z"},
  {"Name":"macos-runner-undated","Running":false},
  {"Name":"someone-else","Running":false}
]
JSON
  stub_cmd tart - << 'BODY'
case "$1" in
  list)
    [ -z "${LIST_FAILS:-}" ] || exit 1
    [ ! -e "$STATE/cache-cleaning" ] || echo "list with the marker" >> "$ORDER"
    cat "$VMS_JSON" ;;
  delete) echo "delete $2" >> "$ORDER"; [ "$2" != "${DELETE_FAILS:-}" ] || exit 1 ;;
  prune) echo "prune $*" >> "$ORDER"; exit "${PRUNE_STATUS:-0}" ;;
esac
BODY
  # du reports PNPM_GB for the pnpm store and PODS_GB for CocoaPods.
  stub_cmd du - << 'BODY'
case "$2" in
  */pnpm-store) gb="${PNPM_GB:-1}" ;;
  */cocoapods) gb="${PODS_GB:-1}" ;;
  *) gb=0 ;;
esac
printf '%s\t%s\n' "$((gb * 1048576))" "$2"
BODY
  stub_cmd df 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n" "$((321 * 1048576))"'
  stub_cmd brew 'echo "brew $*" >> "$ORDER"'
  stub_cmd tmutil 'echo "tmutil $1" >> "$ORDER"; [ "$1" != listlocalsnapshots ] || printf "%s" "${SNAPSHOTS:-}"'
}

clean() { run bash "$SCRIPT" --config "$CONFIG"; }

@test "a quiet host: orphans and old images go, the current and newest other image stay, every cleaner runs" {
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  order="$(cat "$ORDER")"
  contains "$order" "delete slot1-1-1-1" || fail "the stopped orphan stayed: $order"
  not_contains "$order" "delete slot2-2-2-2" || fail "a running machine was deleted: $order"
  contains "$order" "delete macos-runner-older" && contains "$order" "delete macos-runner-undated" || fail "old images stayed: $order"
  not_contains "$order" "delete macos-runner-current" && not_contains "$order" "delete macos-runner-old"$'\n' ||
    fail "a kept image was deleted: $order"
  [ "$(grep -c '^delete macos-runner-old$' "$ORDER")" -eq 0 ] || fail "the newest other image was deleted: $order"
  not_contains "$order" "someone-else" || fail "a machine that is not the runner's was touched: $order"
  contains "$order" "prune prune --entries caches --space-budget 150" || fail "no Tart cache prune: $order"
  contains "$order" "brew cleanup --prune=all" && contains "$order" "tmutil thinlocalsnapshots" || fail "no Homebrew or snapshots: $order"
  for phase in "Orphan VMs" Images "Tart cache" "Shared cache" "Build leftovers" Homebrew Snapshots; do
    traced "$output" "$phase" || fail "phase $phase not traced: $output"
  done
  contains "$output" "free: 321 GB" || fail "no free space: $output"
}

@test "an orphan a live slot still owns is kept" {
  printf 'pid=%s vm=slot1-1-1-1\n' "$$" > "$STATE/slot1"
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "keeping slot1-1-1-1: its slot's process is alive" || fail "no keep line: $output"
  ! grep -q '^delete slot1-' "$ORDER" || fail "deleted a live slot's machine: $(cat "$ORDER")"
}

@test "a cache over its cap is emptied behind the marker when no slot is busy, and comes back writable" {
  printf '[]' > "$VMS_JSON"
  echo keep > "$HOME_DIR/cache/cocoapods/x"
  echo gone > "$HOME_DIR/cache/pnpm-store/x"
  # rm records whether the marker was up while it emptied the store: a slot
  # that came by mid-way would otherwise take a job on a half-emptied cache.
  stub_cmd rm 'case "$*" in *cache/pnpm-store*) if [ -e "$STATE/cache-cleaning" ]; then echo "rm store with the marker" >> "$ORDER"; else echo "rm store without the marker" >> "$ORDER"; fi ;; esac
exec /bin/rm "$@"'
  PNPM_GB=25 clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "pnpm-store: 25 GB, over its cap of 20 GB: emptying it" || fail "no emptying: $output"
  grep -qx 'rm store with the marker' "$ORDER" && ! grep -q 'rm store without the marker' "$ORDER" ||
    fail "the store was emptied without the marker up: $(cat "$ORDER")"
  [ ! -e "$HOME_DIR/cache/pnpm-store/x" ] && [ -d "$HOME_DIR/cache/pnpm-store" ] || fail "the store was not emptied and remade"
  [ "$(stat -c %a "$HOME_DIR/cache/pnpm-store" 2> /dev/null || stat -f %Lp "$HOME_DIR/cache/pnpm-store")" = 777 ] || fail "the store is not writable by the guest"
  [ -e "$HOME_DIR/cache/cocoapods/x" ] || fail "the cache under its cap was emptied"
  [ ! -e "$STATE/cache-cleaning" ] || fail "the marker was left"
}

# A slot holds its claim while it waits in its machine for a job, so a busy
# slot is the usual case: the marker stays up, every slot finishing its job
# waits at it instead of taking another, and the slot that frees the last
# claim runs disk-clean.sh at its Gate, which then finds no slot busy.
@test "a cache over its cap is left alone while a slot is busy, with the marker kept up for the slots to drain; and when busy cannot be told" {
  echo stays > "$HOME_DIR/cache/pnpm-store/x"
  PNPM_GB=25 clean
  [ "$status" -eq 0 ] || fail "busy failed: $output"
  contains "$output" "pnpm-store over its cap of 20 GB, deferred: a job is running; the slots take no new job until it is emptied" || fail "no deferral: $output"
  [ -e "$HOME_DIR/cache/pnpm-store/x" ] || fail "emptied while busy"
  # The marker is up while the cleaner looks for a busy slot: a slot claims
  # first and looks for it second.
  grep -q '^list with the marker$' "$ORDER" || fail "looked for a busy slot before writing the marker: $(cat "$ORDER")"
  [ -e "$STATE/cache-cleaning" ] || fail "the marker was taken down after the deferral"
  # Once no slot is busy, the next run empties it and takes the marker down.
  printf '[]' > "$VMS_JSON"
  PNPM_GB=25 clean
  [ "$status" -eq 0 ] || fail "idle failed: $output"
  [ ! -e "$HOME_DIR/cache/pnpm-store/x" ] || fail "not emptied once idle: $output"
  [ ! -e "$STATE/cache-cleaning" ] || fail "the marker was left after the emptying"
  # tart list fails: busy cannot be told, so the cleaner fails, the marker
  # comes down rather than hold the slots on a guess, and the rest still run.
  echo stays > "$HOME_DIR/cache/pnpm-store/x"
  LIST_FAILS=1 PNPM_GB=25 clean
  [ "$status" -eq 0 ] || fail "undecided failed the script: $output"
  contains "$output" "cannot tell whether a job is running, pnpm-store over its cap of 20 GB, deferred" || fail "no undecided line: $output"
  contains "$output" "failed: Orphan VMs, Images, Shared cache" || fail "failures not named: $output"
  [ -e "$HOME_DIR/cache/pnpm-store/x" ] || fail "emptied while undecided"
  [ ! -e "$STATE/cache-cleaning" ] || fail "the marker was left while busy could not be told"
}

@test "a cache that cannot be emptied fails its cleaner and clears the marker" {
  printf '[]' > "$VMS_JSON"
  stub_cmd rm 'case "$*" in *pnpm-store*) exit 1 ;; *) exec /bin/rm "$@" ;; esac'
  PNPM_GB=25 clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "Shared cache cleaner failed" || fail "not named: $output"
  [ ! -e "$STATE/cache-cleaning" ] || fail "the marker was left"
}

@test "a du failure fails the shared cache cleaner" {
  stub_cmd du 'exit 1'
  clean
  contains "$output" "failed: Shared cache" || fail "not named: $output"
}

@test "a missing current image deletes no image and names the configuration" {
  sed -i.bak 's/^RUNNER_IMAGE=.*/RUNNER_IMAGE=macos-runner-gone/' "$CONFIG"
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "the current image macos-runner-gone (RUNNER_IMAGE in $CONFIG) is not among the local images" || fail "no warning: $output"
  ! grep -q '^delete macos-runner' "$ORDER" || fail "deleted an image: $(cat "$ORDER")"
}

@test "failing deletes, prune, brew and snapshots are each named, and the free space still printed" {
  DELETE_FAILS=slot1-1-1-1 PRUNE_STATUS=1 clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "could not delete slot1-1-1-1" || fail "no orphan warning: $output"
  contains "$output" "failed: Orphan VMs, Tart cache" || fail "not named: $output"
  DELETE_FAILS=macos-runner-older clean
  contains "$output" "failed: Images" || fail "image delete not named: $output"
  stub_cmd brew 'exit 1'
  stub_cmd tmutil 'exit 1'
  clean
  contains "$output" "failed: Homebrew, Snapshots" && contains "$output" "free: 321 GB" || fail "not named: $output"
}

@test "remaining snapshots are a warning; no Homebrew is skipped" {
  SNAPSHOTS="com.apple.TimeMachine.1" clean
  contains "$output" "local snapshots remain: com.apple.TimeMachine.1" || fail "no warning: $output"
  stub_cmd tmutil 'case "$1" in listlocalsnapshots) exit 1 ;; esac'
  rm "$BATS_TEST_TMPDIR/stub-bin/brew"
  PATH="$BATS_TEST_TMPDIR/stub-bin:$(dirname "$(type -P node)"):/usr/bin:/bin" clean
  contains "$output" "no Homebrew, skipping" || fail "Homebrew not passed over: $output"
  contains "$output" "failed: Snapshots" || fail "listing failure not named: $output"
}

@test "build directories older than a day go, a running build's stays" {
  mkdir -p "$HOME_DIR/build/old" "$HOME_DIR/build/new"
  touch -t 202001010000 "$HOME_DIR/build/old"
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ ! -e "$HOME_DIR/build/old" ] && [ -d "$HOME_DIR/build/new" ] || fail "wrong leftovers removed: $(ls "$HOME_DIR/build")"
}

@test "a failing df dies after the cleaners" {
  stub_cmd df 'exit 1'
  clean
  [ "$status" -ne 0 ] && contains "$output" "could not read the free space" || fail "no failure: $output"
}

@test "usage: no --config, a bare --config and an unknown argument die" {
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] && contains "$output" "no --config" || fail "no config: $output"
  run bash "$SCRIPT" --config
  [ "$status" -ne 0 ] && contains "$output" "--config needs a file" || fail "bare: $output"
  run bash "$SCRIPT" --bogus
  [ "$status" -ne 0 ] && contains "$output" "unknown argument: --bogus" || fail "unknown: $output"
  ! grep -q . "$ORDER" || fail "did something: $(cat "$ORDER")"
}

@test "a run that finds a live run's lock leaves the disk to it, and a dead run's lock is taken over and removed" {
  mkdir -p "$STATE/disk-clean.lock"
  echo "$$" > "$STATE/disk-clean.lock/pid"
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "another disk-clean.sh (process $$) is running; leaving the disk to it" || fail "no message: $output"
  ! grep -q '^delete' "$ORDER" || fail "cleaned beside a live run: $(cat "$ORDER")"
  [ "$(cat "$STATE/disk-clean.lock/pid")" = "$$" ] || fail "the live run's lock was touched"
  # A lock made a moment ago and not yet written is a run starting.
  rm "$STATE/disk-clean.lock/pid"
  clean
  contains "$output" "another disk-clean.sh is starting" || fail "an unwritten fresh lock was taken: $output"
  # A process that has exited.
  sleep 0 & dead=$!
  wait "$dead"
  echo "$dead" > "$STATE/disk-clean.lock/pid"
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "taking over the lock of a disk-clean.sh that is gone (process $dead)" || fail "no takeover: $output"
  grep -q '^delete slot1-1-1-1$' "$ORDER" || fail "did not clean: $(cat "$ORDER")"
  [ ! -e "$STATE/disk-clean.lock" ] || fail "the lock was left"
  ! ls "$STATE"/disk-clean.lock.stale.* > /dev/null 2>&1 || fail "the stale lock was left aside"
}

# Two runs taking over one dead run's lock at once: the other run moves it
# aside and makes its own lock just before this one's move, which carries off
# that live lock instead. The fake mv plays the other run, once.
@test "of two runs taking over a dead run's lock at once, the second gives back the live lock it moved" {
  mkdir -p "$STATE/disk-clean.lock"
  sleep 0 & dead=$!
  wait "$dead"
  echo "$dead" > "$STATE/disk-clean.lock/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$BATS_TEST_TMPDIR/rival-done"
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : > "$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" > "$1/pid"
fi
exec /bin/mv "$@"'
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ -e "$RIVAL_DONE" ] || fail "the other run never ran"
  contains "$output" "another disk-clean.sh took the lock over first; gave it back and left the disk to it" || fail "output: $output"
  ! grep -q '^delete' "$ORDER" || fail "cleaned beside the other run: $(cat "$ORDER")"
  [ "$(cat "$STATE/disk-clean.lock/pid")" = "$RIVAL_PID" ] || fail "the other run's lock was not given back"
  ! ls "$STATE"/disk-clean.lock.stale.* > /dev/null 2>&1 || fail "a lock was left aside"
}

@test "a live lock that cannot be given back is left aside and named, and the disk left alone" {
  mkdir -p "$STATE/disk-clean.lock"
  sleep 0 & dead=$!
  wait "$dead"
  echo "$dead" > "$STATE/disk-clean.lock/pid"
  export RIVAL_PID="$$" RIVAL_DONE="$BATS_TEST_TMPDIR/rival-done"
  # The first move plays the other run; the give-back finds a third run's
  # lock there first.
  stub_cmd mv 'if [ ! -e "$RIVAL_DONE" ]; then
  : > "$RIVAL_DONE"
  /bin/mv "$1" "$1.stale.rival" && /bin/rm -rf "$1.stale.rival"
  /bin/mkdir "$1" && echo "$RIVAL_PID" > "$1/pid"
  exec /bin/mv "$@"
fi
/bin/mkdir -p "$2" && echo "$RIVAL_PID" > "$2/pid"
exit 1'
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "could not give it back, it is left at $STATE/disk-clean.lock.stale." || fail "output: $output"
  ! grep -q '^delete' "$ORDER" || fail "cleaned without the lock: $(cat "$ORDER")"
}

@test "a lock that cannot be moved aside leaves the disk alone" {
  mkdir -p "$STATE/disk-clean.lock"
  touch -t 202001010000 "$STATE/disk-clean.lock"
  stub_cmd mv 'exit 1'
  clean
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$output" "taking over the lock of a disk-clean.sh that is gone" || fail "no attempt: $output"
  ! grep -q '^delete' "$ORDER" || fail "cleaned without the lock: $(cat "$ORDER")"
}

@test "a state directory that cannot be created dies naming it, before anything is cleaned" {
  rm -rf "$STATE"
  echo "a file, not a directory" > "$STATE"
  clean
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "cannot create $STATE" || fail "output: $output"
  ! grep -q . "$ORDER" || fail "cleaned without the lock: $(cat "$ORDER")"
}
