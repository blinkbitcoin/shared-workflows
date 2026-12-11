#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/nightly.sh: self-integration.yml's step. make and node
# are fakes that record their calls.
#
# Covered: a store of these inputs (an earlier run's key) with live sigstore
# metadata replays only and writes no recorded output; a miss, a restore of
# other inputs' store, a restored cache without the store and a store whose
# sigstore metadata has expired each record first, replay, and write
# recorded=true for the save step; a store with no sigstore metadata recorded
# replays; metadata that cannot be read exits 1, naming the store; a missing
# CACHE_PRIMARY_KEY exits 1, naming it; INTEGRATION_NIGHTLY_SET runs each set;
# a failing record stops before the replay, with its exit, and a failing
# replay after a record writes no recorded output.

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/nightly.sh"

setup() {
  export XDG_CACHE_HOME="$BATS_TEST_TMPDIR/cache"
  STORE="$XDG_CACHE_HOME/shared-workflows-integration/proxy"
  mkdir -p "$STORE"
  stub_cmd make 'case " $* " in *" ARGS=--record "*) exit "${FAKE_RECORD_STATUS:-0}" ;; esac; exit 0'
  stub_cmd node 'printf "%s\n" "${FAKE_TUF_EXPIRES-2999-01-01T00:00:00Z}"; exit "${FAKE_NODE_STATUS:-0}"'
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/github-output"
  : > "$GITHUB_OUTPUT"
  export CACHE_PRIMARY_KEY=integration-recordings-v2-abc123-900
  # An earlier night's store of the same inputs: a hit.
  export CACHE_MATCHED_KEY=integration-recordings-v2-abc123-800
}

makes() { stub_calls make | sed "s|-C $REPO_ROOT ||"; }

@test "a store of these inputs whose sigstore metadata is live replays only, and is not saved again" {
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default" ] || fail "make: $(makes)"
  contains "$(stub_calls node)" "--mode tuf-expiry --cache $STORE" || fail "node: $(stub_calls node)"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a replay-only night asked for a save: $(cat "$GITHUB_OUTPUT")"
}

@test "a miss or a restore of other inputs' store records first, replays, and asks for a save" {
  for matched in "" integration-recordings-v2-def456-800 integration-recordings-v1-abc123; do
    : > "$(stub_log make)"
    : > "$GITHUB_OUTPUT"
    CACHE_MATCHED_KEY="$matched" run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "CACHE_MATCHED_KEY=$matched: exit $status: $output"
    [ "$(makes | paste -sd';' -)" = "test-integration SET=default ARGS=--record;test-integration SET=default" ] || fail "CACHE_MATCHED_KEY=$matched: make: $(makes)"
    contains "$output" "no recording store for this key; recording first" || fail "CACHE_MATCHED_KEY=$matched: not said: $output"
    [ "$(cat "$GITHUB_OUTPUT")" = "recorded=true" ] || fail "CACHE_MATCHED_KEY=$matched: no save asked for: $(cat "$GITHUB_OUTPUT")"
  done
}

@test "a missing CACHE_PRIMARY_KEY exits 1, naming it, and runs nothing" {
  CACHE_PRIMARY_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exit $status: $output"
  contains "$output" "CACHE_PRIMARY_KEY" || fail "not named: $output"
  [ -z "$(makes)" ] || fail "make ran: $(makes)"
}

@test "a failing replay after a record exits with it and asks for no save" {
  stub_cmd make 'case " $* " in *" ARGS=--record "*) exit 0 ;; esac; exit 4'
  CACHE_MATCHED_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 4 ] || fail "exit $status: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a red night asked for a save: $(cat "$GITHUB_OUTPUT")"
}

@test "a restored cache without the store records first" {
  rm -rf "$STORE"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | head -1)" = "test-integration SET=default ARGS=--record" ] || fail "make: $(makes)"
  contains "$output" "the restored store has no $STORE" || fail "not said: $output"
}

@test "a store whose sigstore metadata expired records first; one with none recorded replays" {
  FAKE_TUF_EXPIRES=2026-01-01T00:00:00Z run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | paste -sd';' -)" = "test-integration SET=default ARGS=--record;test-integration SET=default" ] || fail "make: $(makes)"
  contains "$output" "expired on 2026-01-01T00:00:00Z; recording first" || fail "not said: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "recorded=true" ] || fail "the re-record is not saved: $(cat "$GITHUB_OUTPUT")"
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

@test "INTEGRATION_NIGHTLY_SET runs each set it names, in order" {
  INTEGRATION_NIGHTLY_SET="default slow" run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | paste -sd';' -)" = "test-integration SET=default;test-integration SET=slow" ] || fail "make: $(makes)"
}

@test "a failing record stops before the replay, with its exit" {
  FAKE_RECORD_STATUS=3 CACHE_MATCHED_KEY="" run bash "$SCRIPT"
  [ "$status" -eq 3 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default ARGS=--record" ] || fail "make: $(makes)"
}
