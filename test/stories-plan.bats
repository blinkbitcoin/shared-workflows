#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/stories-plan.sh: which adapters test-stories.yml runs, over how many machines,
# and what a fork's pull request leaves out.
load test_helper

setup() {
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/output"
  : >"$GITHUB_OUTPUT"
  export STORIES_JEST=none STORIES_BROWSER=none STORIES_EMULATOR=none
  export STORIES_JEST_SHARDS=1 STORIES_BROWSER_SHARDS=1 STORIES_EMULATOR_SHARDS=1
  export STORIES_NEEDS_SECRETS="" STORIES_SECRETS="" STORIES_FROM_FORK=false STORIES_PULL_REQUEST=false
}

plan() { run bash "$REPO_ROOT/scripts/e2e/stories-plan.sh"; }
out() { sed -n "s/^$1=//p" "$GITHUB_OUTPUT"; }

@test "an adapter that is off has no parts" {
  plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out jest-shards)$(out browser-shards)$(out emulator-shards)" = "[][][]" ] || fail "$(cat "$GITHUB_OUTPUT")"
  grep -qx 'without=' "$GITHUB_OUTPUT" || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "a full run is split over its machines, and a smoke run never is" {
  STORIES_JEST=full STORIES_JEST_SHARDS=3 STORIES_EMULATOR=smoke STORIES_EMULATOR_SHARDS=20 plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out jest-shards)" = '["1/3","2/3","3/3"]' ] || fail "jest: $(out jest-shards)"
  [ "$(out emulator-shards)" = '["1/1"]' ] || fail "emulator: $(out emulator-shards)"
}

@test "affected picks stories on a pull request, over all the machines" {
  STORIES_JEST=affected STORIES_JEST_SHARDS=2 STORIES_PULL_REQUEST=true plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out jest-size)" = affected ] || fail "$(cat "$GITHUB_OUTPUT")"
  [ "$(out jest-shards)" = '["1/2","2/2"]' ] || fail "jest: $(out jest-shards)"
}

@test "affected runs and records every story where there is no pull request" {
  STORIES_JEST=affected STORIES_JEST_SHARDS=2 plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out jest-size)" = record ] || fail "$(cat "$GITHUB_OUTPUT")"
  [ "$(out jest-shards)" = '["1/2","2/2"]' ] || fail "jest: $(out jest-shards)"
}

@test "the other sizes stay what they are on a pull request, and affected is for Jest alone" {
  for size in none smoke full; do
    : >"$GITHUB_OUTPUT"
    STORIES_JEST=$size STORIES_PULL_REQUEST=true plan
    [ "$(out jest-size)" = "$size" ] || fail "$size became $(out jest-size)"
  done
  STORIES_BROWSER=affected STORIES_PULL_REQUEST=true plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "browser is 'affected', which is not a size" || fail "$output"
  STORIES_JEST=record plan
  [ "$status" -eq 1 ] || fail "a caller asked for record, and got $status: $output"
}

@test "a word that is no size fails, naming the adapter and the three that are" {
  STORIES_BROWSER=smokey plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "browser is 'smokey', which is not a size" || fail "$output"
  contains "$output" "none, smoke or full" || fail "$output"
}

@test "no machines at all, or a count that is no number, fails" {
  STORIES_JEST=full STORIES_JEST_SHARDS=0 plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "jest-shards is 0" || fail "$output"
  STORIES_JEST=full STORIES_JEST_SHARDS=many plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "STORIES_JEST_SHARDS" || fail "$output"
}

@test "a fork's pull request leaves out what needs a secret, and says so" {
  STORIES_JEST=full STORIES_NEEDS_SECRETS=credentials:payments STORIES_FROM_FORK=true plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out without)" = credentials:payments ] || fail "$(cat "$GITHUB_OUTPUT")"
  contains "$output" "::warning::a pull request from a fork has no secrets" || fail "$output"
}

@test "a missing secret anywhere else fails instead of leaving stories out" {
  STORIES_BROWSER=smoke STORIES_NEEDS_SECRETS=credentials:payments plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "the stories-secrets secret is empty" || fail "$output"
  contains "$output" "Dependabot secrets" || fail "$output"
}

@test "a line whose value is empty is a secret that is not there, and is named" {
  export STORIES_JEST=full STORIES_NEEDS_SECRETS=credentials:payments STORIES_SECRETS=$'PAY_KEY=\nMAP_KEY=not-shown-here\nBANK_KEY= '
  plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "cannot run: PAY_KEY in stories-secrets is empty, BANK_KEY in stories-secrets is empty" || fail "$output"
  not_contains "$output" "not-shown-here" || fail "printed a value: $output"
  STORIES_FROM_FORK=true plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(out without)" = credentials:payments ] || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "with the secret there, or with only the emulator on, nothing is asked for or left out" {
  STORIES_JEST=full STORIES_NEEDS_SECRETS=credentials:payments STORIES_SECRETS=PAY_KEY=x plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  STORIES_EMULATOR=full STORIES_NEEDS_SECRETS=credentials:payments plan
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! grep -q '^without=.' "$GITHUB_OUTPUT" || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "a setting that is not passed is named" {
  unset STORIES_JEST
  plan
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "STORIES_JEST" || fail "$output"
}
