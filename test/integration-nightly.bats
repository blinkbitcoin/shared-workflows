#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/nightly.sh: self-integration.yml's step. make and node
# are fakes that record their calls.
#
# Covered: a store of these inputs (an earlier run's key) with live sigstore
# metadata replays only and writes no recorded output, on a push and at night;
# a miss, a restore of other inputs' store, a restored cache without the store
# and a store whose sigstore metadata has expired each record what is missing in
# one pass on a push, asking for no save, and at night (INTEGRATION_PROVE)
# record in full, replay, and write recorded=true for the save step; a store
# with no sigstore metadata recorded replays; metadata that cannot be read
# exits 1, naming the store; a missing CACHE_PRIMARY_KEY exits 1, naming it;
# SET is the set run; a failing pass exits with its status, at night before the
# replay, and nothing that failed asks for a save.

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/nightly.sh"

setup() {
  export XDG_CACHE_HOME="$BATS_TEST_TMPDIR/cache"
  STORE="$XDG_CACHE_HOME/shared-workflows-integration/proxy"
  mkdir -p "$STORE"
  stub_cmd make 'case " $* " in *" ARGS=--record"*) exit "${FAKE_RECORD_STATUS:-0}" ;; esac; exit 0'
  stub_cmd node 'printf "%s\n" "${FAKE_TUF_EXPIRES-2999-01-01T00:00:00Z}"; exit "${FAKE_NODE_STATUS:-0}"'
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/github-output"
  : > "$GITHUB_OUTPUT"
  export CACHE_PRIMARY_KEY=integration-recordings-v3-default-abc123-900
  # An earlier night's store of the same inputs: a hit.
  export CACHE_MATCHED_KEY=integration-recordings-v3-default-abc123-800
}

makes() { stub_calls make | sed "s|-C $REPO_ROOT ||"; }

@test "a store of these inputs whose sigstore metadata is live replays only, and is not saved again" {
  for prove in false true; do
    : > "$(stub_log make)"
    INTEGRATION_PROVE="$prove" run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "$prove: exit $status: $output"
    [ "$(makes)" = "test-integration SET=default" ] || fail "$prove: make: $(makes)"
    contains "$(stub_calls node)" "--mode tuf-expiry --cache $STORE" || fail "$prove: node: $(stub_calls node)"
    [ ! -s "$GITHUB_OUTPUT" ] || fail "$prove: a replay asked for a save: $(cat "$GITHUB_OUTPUT")"
  done
}

@test "on a push, a miss or other inputs' store records what is missing in one pass, and asks for no save" {
  for matched in "" integration-recordings-v3-default-def456-800 integration-recordings-v2-abc123; do
    : > "$(stub_log make)"
    CACHE_MATCHED_KEY="$matched" INTEGRATION_PROVE=false run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "CACHE_MATCHED_KEY=$matched: exit $status: $output"
    [ "$(makes)" = "test-integration SET=default ARGS=--record-missing" ] || fail "CACHE_MATCHED_KEY=$matched: make: $(makes)"
    [ ! -s "$GITHUB_OUTPUT" ] || fail "CACHE_MATCHED_KEY=$matched: a store no replay proved is saved: $(cat "$GITHUB_OUTPUT")"
  done
}

@test "at night, a miss or other inputs' store records in full, replays, and asks for a save" {
  export INTEGRATION_PROVE=true
  for matched in "" integration-recordings-v3-default-def456-800 integration-recordings-v2-abc123; do
    : > "$(stub_log make)"
    : > "$GITHUB_OUTPUT"
    CACHE_MATCHED_KEY="$matched" run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "CACHE_MATCHED_KEY=$matched: exit $status: $output"
    [ "$(makes | paste -sd';' -)" = "test-integration SET=default ARGS=--record;test-integration SET=default" ] || fail "CACHE_MATCHED_KEY=$matched: make: $(makes)"
    contains "$output" "no recording store for this key; recording" || fail "CACHE_MATCHED_KEY=$matched: not said: $output"
    [ "$(cat "$GITHUB_OUTPUT")" = "recorded=true" ] || fail "CACHE_MATCHED_KEY=$matched: no save asked for: $(cat "$GITHUB_OUTPUT")"
  done
}

@test "a missing CACHE_PRIMARY_KEY exits 1, naming it, and runs nothing" {
  CACHE_PRIMARY_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exit $status: $output"
  contains "$output" "CACHE_PRIMARY_KEY" || fail "not named: $output"
  [ -z "$(makes)" ] || fail "make ran: $(makes)"
}

@test "a failing pass exits with its status and asks for no save, and at night stops before the replay" {
  FAKE_RECORD_STATUS=3 CACHE_MATCHED_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 3 ] || fail "a push: exit $status: $output"
  : > "$(stub_log make)"
  FAKE_RECORD_STATUS=3 INTEGRATION_PROVE=true CACHE_MATCHED_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 3 ] || fail "the night: exit $status: $output"
  [ "$(makes)" = "test-integration SET=default ARGS=--record" ] || fail "make: $(makes)"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a red run asked for a save: $(cat "$GITHUB_OUTPUT")"
}

@test "a failing replay after a night's record exits with it and asks for no save" {
  stub_cmd make 'case " $* " in *" ARGS=--record "*) exit 0 ;; esac; exit 4'
  INTEGRATION_PROVE=true CACHE_MATCHED_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 4 ] || fail "exit $status: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a red night asked for a save: $(cat "$GITHUB_OUTPUT")"
}

@test "a restored cache without the store records" {
  rm -rf "$STORE"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default ARGS=--record-missing" ] || fail "make: $(makes)"
  contains "$output" "the restored store has no $STORE" || fail "not said: $output"
}

@test "a store whose sigstore metadata expired records; one with none recorded replays" {
  FAKE_TUF_EXPIRES=2026-01-01T00:00:00Z run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default ARGS=--record-missing" ] || fail "make: $(makes)"
  contains "$output" "expired on 2026-01-01T00:00:00Z; recording" || fail "not said: $output"
  : > "$(stub_log make)"
  FAKE_TUF_EXPIRES="" run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default" ] || fail "make: $(makes)"
}

@test "sigstore metadata that cannot be read exits 1, naming the store, and runs nothing" {
  FAKE_NODE_STATUS=1 run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exit $status: $output"
  contains "$output" "could not read the recorded sigstore metadata under $STORE" || fail "not named: $output"
  [ -z "$(makes)" ] || fail "make ran: $(makes)"
}

@test "SET is the set it runs" {
  SET=slow run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=slow" ] || fail "make: $(makes)"
}
