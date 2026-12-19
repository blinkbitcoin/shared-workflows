#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/ios-configuration.sh: the Xcode configuration of the iOS E2E app.
# Covered: a named configuration taken as given (Debug, Release and a bare
# app's own name) without asking the stack; an empty input choosing Release
# for an Expo app and Debug for a bare one, both by the stack's own rule from
# the app's files; and a stack that cannot be resolved failing with the fix.
# Each case reads back the step output and the job environment it publishes.
load test_helper

setup() {
  APP="$BATS_TEST_TMPDIR/app"
  mkdir -p "$APP"
  export GITHUB_WORKSPACE="$APP" WORKING_DIRECTORY=.
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/output" GITHUB_ENV="$BATS_TEST_TMPDIR/env"
  : > "$GITHUB_OUTPUT"
  : > "$GITHUB_ENV"
  unset WORKFLOWS_NATIVE_STACK_INPUT WORKFLOWS_NATIVE_STACK WORKFLOWS_IOS_CONFIGURATION_INPUT
}

choose() { run bash "$REPO_ROOT/scripts/e2e/ios-configuration.sh"; }

# published CONFIGURATION - the step output and the job environment both say it.
published() {
  grep -qx "configuration=$1" "$GITHUB_OUTPUT" || fail "output: $(cat "$GITHUB_OUTPUT")"
  grep -qx "WORKFLOWS_IOS_CONFIGURATION=$1" "$GITHUB_ENV" || fail "environment: $(cat "$GITHUB_ENV")"
}

@test "a named configuration is taken as given, and the stack is not asked" {
  for value in Debug Release Staging; do
    : > "$GITHUB_OUTPUT"
    : > "$GITHUB_ENV"
    # An invalid stack input: asking the stack would fail the script.
    WORKFLOWS_NATIVE_STACK_INPUT=neither WORKFLOWS_IOS_CONFIGURATION_INPUT="$value" choose
    [ "$status" -eq 0 ] || fail "$value: exited $status: $output"
    contains "$output" "iOS E2E configuration: $value (the ios-configuration input)" || fail "$value: $output"
    published "$value"
  done
}

@test "an empty input builds an Expo app as Release, whose dev client a hosted runner does not answer in time" {
  printf '{"dependencies":{"expo":"58.1.2"}}\n' > "$APP/package.json"
  choose
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "native stack: expo" || fail "the stack was not asked: $output"
  contains "$output" "iOS E2E configuration: Release (an Expo app" || fail "output: $output"
  contains "$output" "decision 0029" || fail "the reason does not cite the decision: $output"
  published Release
}

@test "an empty input builds a bare app as Debug, which loads its bundle from Metro with no dev client" {
  printf '{"dependencies":{"react-native":"0.88.2"}}\n' > "$APP/package.json"
  choose
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "native stack: bare" || fail "the stack was not asked: $output"
  contains "$output" "iOS E2E configuration: Debug (a bare app" || fail "output: $output"
  published Debug
}

@test "an empty input and a stack that cannot be resolved fail with the fix, publishing nothing" {
  WORKFLOWS_NATIVE_STACK_INPUT=neither choose
  [ "$status" -ne 0 ] || fail "an unresolved stack passed: $output"
  contains "$output" "could not resolve the app's native stack" || fail "output: $output"
  contains "$output" "pass ios-configuration: Debug or Release" || fail "the fix is not named: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "an output was published: $(cat "$GITHUB_OUTPUT")"
  [ ! -s "$GITHUB_ENV" ] || fail "an environment variable was published: $(cat "$GITHUB_ENV")"
}
