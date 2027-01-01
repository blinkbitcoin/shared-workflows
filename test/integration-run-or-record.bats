#!/usr/bin/env bats
# scripts/integration/run-or-record.sh: a local integration run that lacks a
# recorded download fetches it and runs again, and every other failure still
# fails. run.sh is a fake that records its calls and plays one answer a call:
# the lines it adds to INTEGRATION_FAILURES_FILE and its exit status. What the
# real run.sh writes there is test/integration-run.bats'.
load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/run-or-record.sh"

setup() {
  unset GITHUB_ACTIONS INTEGRATION_FAILURES_FILE INTEGRATION_MAX_LOAD
  export CALLS="$BATS_TEST_TMPDIR/calls" ANSWERS="$BATS_TEST_TMPDIR/answers" TMPDIR="$BATS_TEST_TMPDIR/tmp"
  mkdir -p "$ANSWERS" "$TMPDIR"
  : > "$CALLS"
  export WORKFLOWS_INTEGRATION_RUN_PROGRAM="$BATS_TEST_TMPDIR/run.sh"
  cat > "$WORKFLOWS_INTEGRATION_RUN_PROGRAM" <<'RUN'
printf '%s|load=%s|file=%s\n' "$*" "${INTEGRATION_MAX_LOAD-unset}" "${INTEGRATION_FAILURES_FILE:+given}" >> "$CALLS"
n="$(wc -l < "$CALLS" | tr -d ' ')"
[ ! -f "$ANSWERS/$n.failures" ] || cat "$ANSWERS/$n.failures" >> "$INTEGRATION_FAILURES_FILE"
[ ! -f "$ANSWERS/$n.status" ] || exit "$(cat "$ANSWERS/$n.status")"
RUN
}

# answer N STATUS [LINE...] - what the Nth run exits with, and its failures.
answer() {
  local n="$1"
  printf '%s\n' "$2" > "$ANSWERS/$n.status"
  shift 2
  [ "$#" -eq 0 ] || printf '%s\n' "$@" > "$ANSWERS/$n.failures"
}
calls() { [ "$(cat "$CALLS")" = "$1" ] || fail "expected the calls:
$1
got:
$(cat "$CALLS")"; }

@test "a run that passes is run once, with its arguments, and leaves nothing behind" {
  run bash "$SCRIPT" --refresh-cache hello npm
  [ "$status" -eq 0 ] || fail "status $status: $output"
  calls '--refresh-cache hello npm|load=unset|file=given'
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind: $(ls -A "$TMPDIR")"
}

@test "the scenarios that lacked a download run again, alone, recording it, whatever load the first run left" {
  answer 1 1 'unrecorded check' 'unrecorded npm'
  INTEGRATION_MAX_LOAD=9 run bash "$SCRIPT" check hello npm
  [ "$status" -eq 0 ] || fail "status $status: $output"
  calls 'check hello npm|load=9|file=given
--record-missing check npm|load=0|file='
  [[ "$output" == *"this machine lacks downloads for check npm"* ]] || fail "does not say what it does: $output"
}

@test "a setup that lacked a download is run again too" {
  answer 1 2 'unrecorded check'
  run bash "$SCRIPT" check
  [ "$status" -eq 0 ] || fail "status $status: $output"
  calls 'check|load=unset|file=given
--record-missing check|load=0|file='
}

@test "a failure that is no missing download is not run again, and keeps its status" {
  answer 1 1 'failed hello'
  run bash "$SCRIPT" hello
  [ "$status" -eq 1 ] || fail "status $status: $output"
  calls 'hello|load=unset|file=given'
}

@test "an error before any scenario is not run again, and keeps its status" {
  answer 1 2
  run bash "$SCRIPT" nope
  [ "$status" -eq 2 ] || fail "status $status: $output"
  calls 'nope|load=unset|file=given'
}

@test "a real failure beside a missing download still fails, naming it, after the second run passed" {
  answer 1 1 'failed hello' 'unrecorded npm' 'failed (the time limit)'
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  calls '|load=unset|file=given
--record-missing npm|load=0|file='
  [[ "$output" == *"still failed in the first run: hello, (the time limit)"* ]] || fail "the failure is not named: $output"
}

@test "a second run that fails is the answer, and there is no third" {
  answer 1 1 'unrecorded npm'
  answer 2 2
  run bash "$SCRIPT" npm
  [ "$status" -eq 2 ] || fail "status $status: $output"
  calls 'npm|load=unset|file=given
--record-missing npm|load=0|file='
}

@test "on GitHub a missing download fails the run: the replay there proves the store" {
  answer 1 1
  GITHUB_ACTIONS=true run bash "$SCRIPT" npm
  [ "$status" -eq 1 ] || fail "status $status: $output"
  calls 'npm|load=unset|file='
}

@test "make test-integration runs it, with SET, ARGS and SCENARIO" {
  run grep -xF "	SET='\$(SET)' \$(MISE) bash scripts/integration/run-or-record.sh \$(ARGS) \$(SCENARIO)" "$REPO_ROOT/Makefile"
  [ "$status" -eq 0 ] || fail "make test-integration does not run run-or-record.sh"
}
