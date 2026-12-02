#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/nightly.sh: self-integration.yml's step. make and node
# are fakes that record their calls.
#
# Covered: a cache hit with live sigstore metadata replays only; a miss, a
# restore from an older key, a restored cache without the store and a store
# whose sigstore metadata has expired each record first and then replay; a
# store with no sigstore metadata recorded replays; metadata that cannot be
# read exits 1, naming the store; INTEGRATION_NIGHTLY_SET runs each set; a
# failing record stops before the replay, with its exit.

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/nightly.sh"

setup() {
  export XDG_CACHE_HOME="$BATS_TEST_TMPDIR/cache"
  STORE="$XDG_CACHE_HOME/shared-workflows-integration/proxy"
  mkdir -p "$STORE"
  stub_cmd make 'case " $* " in *" ARGS=--record "*) exit "${FAKE_RECORD_STATUS:-0}" ;; esac; exit 0'
  stub_cmd node 'printf "%s\n" "${FAKE_TUF_EXPIRES-2999-01-01T00:00:00Z}"; exit "${FAKE_NODE_STATUS:-0}"'
}

makes() { stub_calls make | sed "s|-C $REPO_ROOT ||"; }

@test "a cache hit whose sigstore metadata is live replays only" {
  CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default" ] || fail "make: $(makes)"
  contains "$(stub_calls node)" "--mode tuf-expiry --cache $STORE" || fail "node: $(stub_calls node)"
}

@test "a miss or a restore from an older key records first, then replays" {
  for hit in "" false; do
    : > "$(stub_log make)"
    CACHE_HIT="$hit" run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "CACHE_HIT=$hit: exit $status: $output"
    [ "$(makes | paste -sd';' -)" = "test-integration SET=default ARGS=--record;test-integration SET=default" ] || fail "CACHE_HIT=$hit: make: $(makes)"
    contains "$output" "no recording store for this key; recording first" || fail "CACHE_HIT=$hit: not said: $output"
  done
}

@test "a restored cache without the store records first" {
  rm -rf "$STORE"
  CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | head -1)" = "test-integration SET=default ARGS=--record" ] || fail "make: $(makes)"
  contains "$output" "the restored store has no $STORE" || fail "not said: $output"
}

@test "a store whose sigstore metadata expired records first; one with none recorded replays" {
  FAKE_TUF_EXPIRES=2026-01-01T00:00:00Z CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | paste -sd';' -)" = "test-integration SET=default ARGS=--record;test-integration SET=default" ] || fail "make: $(makes)"
  contains "$output" "expired on 2026-01-01T00:00:00Z; recording first" || fail "not said: $output"
  : > "$(stub_log make)"
  FAKE_TUF_EXPIRES="" CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default" ] || fail "make: $(makes)"
}

@test "sigstore metadata that cannot be read exits 1, naming the store, and runs nothing" {
  FAKE_NODE_STATUS=1 CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exit $status: $output"
  contains "$output" "could not read the recorded sigstore metadata under $STORE" || fail "not named: $output"
  [ -z "$(makes)" ] || fail "make ran: $(makes)"
}

@test "INTEGRATION_NIGHTLY_SET runs each set it names, in order" {
  INTEGRATION_NIGHTLY_SET="default slow" CACHE_HIT=true run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(makes | paste -sd';' -)" = "test-integration SET=default;test-integration SET=slow" ] || fail "make: $(makes)"
}

@test "a failing record stops before the replay, with its exit" {
  FAKE_RECORD_STATUS=3 run bash "$SCRIPT"
  [ "$status" -eq 3 ] || fail "exit $status: $output"
  [ "$(makes)" = "test-integration SET=default ARGS=--record" ] || fail "make: $(makes)"
}
