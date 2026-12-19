#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/native/select-xcode.sh: the iOS jobs' Xcode, the caller's or the
# pinned one, published as DEVELOPER_DIR and the `version` output. The
# Applications folder is one of the test's own, with fake Xcode bundles in it.
load test_helper

setup() {
  source "$REPO_ROOT/scripts/lib/versions.sh"
  export WORKFLOWS_APPLICATIONS_DIR="$BATS_TEST_TMPDIR/Applications"
  export GITHUB_ENV="$BATS_TEST_TMPDIR/env" GITHUB_OUTPUT="$BATS_TEST_TMPDIR/output"
  : > "$GITHUB_ENV"
  : > "$GITHUB_OUTPUT"
  unset WORKFLOWS_XCODE_VERSION
}

xcode() { mkdir -p "$WORKFLOWS_APPLICATIONS_DIR/Xcode_$1.app/Contents/Developer"; }
select_xcode() { run bash "$REPO_ROOT/scripts/native/select-xcode.sh"; }

@test "with no xcode-version the pinned Xcode is selected, never the runner's default" {
  xcode "$IOS_XCODE_VERSION"
  xcode 99.0
  select_xcode
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx "DEVELOPER_DIR=$WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app/Contents/Developer" "$GITHUB_ENV" || fail "env: $(cat "$GITHUB_ENV")"
  grep -qx "version=$IOS_XCODE_VERSION" "$GITHUB_OUTPUT" || fail "output: $(cat "$GITHUB_OUTPUT")"
  contains "$output" "Xcode $IOS_XCODE_VERSION (" || fail "$output"
  ! contains "$output" "::warning::" || fail "no warning for the pin: $output"
}

@test "an empty xcode-version, as an unset repository variable passes it, is the pin too" {
  xcode "$IOS_XCODE_VERSION"
  WORKFLOWS_XCODE_VERSION='' select_xcode
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx "version=$IOS_XCODE_VERSION" "$GITHUB_OUTPUT" || fail "output: $(cat "$GITHUB_OUTPUT")"
}

@test "a newer xcode-version is taken as asked, without a warning" {
  xcode 99.1
  WORKFLOWS_XCODE_VERSION=99.1 select_xcode
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx "version=99.1" "$GITHUB_OUTPUT" || fail "output: $(cat "$GITHUB_OUTPUT")"
  ! contains "$output" "::warning::" || fail "$output"
}

@test "an older xcode-version is taken, with a warning that a release build made with it fails" {
  xcode 1.0
  WORKFLOWS_XCODE_VERSION=1.0 select_xcode
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::xcode-version 1.0 is older than the pinned Xcode $IOS_XCODE_VERSION" || fail "$output"
  contains "$output" "verify-ios fails a release build made with it" || fail "$output"
  grep -qx "DEVELOPER_DIR=$WORKFLOWS_APPLICATIONS_DIR/Xcode_1.0.app/Contents/Developer" "$GITHUB_ENV" || fail "env: $(cat "$GITHUB_ENV")"
}

@test "an Xcode the runner does not have fails naming what it has and the runner label that has the pin" {
  xcode 26.5
  xcode 26.6
  select_xcode
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::Xcode $IOS_XCODE_VERSION is not on this runner (it has: 26.5, 26.6)" || fail "$output"
  contains "$output" "set the macos-runner input to $IOS_RUNNER" || fail "$output"
  [ ! -s "$GITHUB_ENV" ] || fail "nothing is published: $(cat "$GITHUB_ENV")"
}

@test "a runner with no Xcode at all says none" {
  select_xcode
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "(it has: none)" || fail "$output"
}

@test "an xcode-version that is not a version number fails" {
  xcode beta
  WORKFLOWS_XCODE_VERSION=beta select_xcode
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::xcode-version 'beta' is not a version number such as $IOS_XCODE_VERSION" || fail "$output"
}
