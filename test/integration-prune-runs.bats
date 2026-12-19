#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/prune-runs.sh: keeps the KEEP newest runs under RUNS.
#
# Covered: the newest KEEP stay and the older go, with what that freed printed;
# a directory that is not named as a run id is never touched; the current run
# and a run whose .running names a live process stay however old; a .running
# naming a process that is gone, or holding no pid, does not protect its run;
# fewer runs than KEEP, or no RUNS directory, removes nothing and prints
# nothing; a run that cannot be removed is warned about and the rest still go;
# and the usage errors (no arguments, a KEEP that is not a whole number from 1).

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/prune-runs.sh"

setup() {
  RUNS="$BATS_TEST_TMPDIR/runs"
  mkdir -p "$RUNS"
  for run in 20261101T000000Z 20261102T000000Z 20261103T000000Z 20261104T000000Z 20261105T000000Z; do
    mkdir -p "$RUNS/$run/check"
    head -c 2097152 /dev/zero > "$RUNS/$run/check/act.jsonl"
  done
}

runs_left() { find "$RUNS" -mindepth 1 -maxdepth 1 -exec basename {} \; | env LC_ALL=C sort | paste -sd, -; }

@test "the newest KEEP runs stay and the older are removed, with what that freed" {
  run bash "$SCRIPT" "$RUNS" 2
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(runs_left)" = "20261104T000000Z,20261105T000000Z" ] || fail "left: $(runs_left)"
  contains "$output" "removed 3 runs older than the newest 2 under $RUNS, 6 MiB freed" || fail "no summary: $output"
}

@test "a directory not named as a run id is never touched" {
  mkdir -p "$RUNS/notes" "$RUNS/2026" "$RUNS/latest"
  run bash "$SCRIPT" "$RUNS" 1
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(runs_left)" = "2026,20261105T000000Z,latest,notes" ] || fail "left: $(runs_left)"
}

@test "the current run and a run a live process is writing stay, however old" {
  sleep 300 &
  local writer="$!"
  printf '%s\n' "$writer" > "$RUNS/20261102T000000Z/.running"
  run bash "$SCRIPT" "$RUNS" 1 20261101T000000Z
  kill "$writer" 2> /dev/null || true
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(runs_left)" = "20261101T000000Z,20261102T000000Z,20261105T000000Z" ] || fail "left: $(runs_left)"
  contains "$output" "keeping 20261101T000000Z, still being written" || fail "the current run was not named: $output"
  contains "$output" "keeping 20261102T000000Z, still being written" || fail "the written run was not named: $output"
}

@test "a .running naming a process that is gone, or no pid at all, does not protect its run" {
  bash -c 'exit 0' &
  local gone="$!"
  wait "$gone" || true
  printf '%s\n' "$gone" > "$RUNS/20261101T000000Z/.running"
  printf 'not a pid\n' > "$RUNS/20261102T000000Z/.running"
  run bash "$SCRIPT" "$RUNS" 3
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(runs_left)" = "20261103T000000Z,20261104T000000Z,20261105T000000Z" ] || fail "left: $(runs_left)"
}

@test "fewer runs than KEEP, or no runs directory, removes nothing and says nothing" {
  run bash "$SCRIPT" "$RUNS" 10
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ -z "$output" ] || fail "printed: $output"
  [ "$(runs_left | tr ',' '\n' | wc -l | tr -d ' ')" = "5" ] || fail "left: $(runs_left)"
  run bash "$SCRIPT" "$BATS_TEST_TMPDIR/absent" 1
  [ "$status" -eq 0 ] || fail "exit $status for an absent directory: $output"
  [ -z "$output" ] || fail "printed for an absent directory: $output"
}

@test "a run that cannot be removed is warned about, and the others still go" {
  [ "$(id -u)" != 0 ] || skip "root removes any file"
  chmod 0500 "$RUNS/20261101T000000Z/check"
  run bash "$SCRIPT" "$RUNS" 3
  chmod 0700 "$RUNS/20261101T000000Z/check"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  contains "$output" "::warning::could not remove the run $RUNS/20261101T000000Z" || fail "no warning: $output"
  contains "$output" "removed 1 runs older than the newest 3" || fail "the other run was not removed: $output"
  [ ! -d "$RUNS/20261102T000000Z" ] || fail "20261102T000000Z is still there"
}

@test "usage errors: no arguments, and a KEEP that is not a whole number from 1" {
  run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "no arguments exited $status: $output"
  contains "$output" "::error::missing RUNS or KEEP" || fail "no error line: $output"
  contains "$output" "usage: prune-runs.sh RUNS KEEP [CURRENT]" || fail "no usage: $output"
  run bash "$SCRIPT" "$RUNS"
  [ "$status" -eq 2 ] || fail "no KEEP exited $status: $output"
  contains "$output" "::error::missing RUNS or KEEP" || fail "no error line without KEEP: $output"
  for keep in 0 -1 ten 1.5; do
    run bash "$SCRIPT" "$RUNS" "$keep"
    [ "$status" -eq 2 ] || fail "KEEP=$keep exited $status: $output"
    contains "$output" "KEEP=$keep: how many runs to keep, a whole number from 1" || fail "KEEP=$keep: $output"
  done
  [ "$(runs_left | tr ',' '\n' | wc -l | tr -d ' ')" = "5" ] || fail "a usage error removed runs: $(runs_left)"
}
