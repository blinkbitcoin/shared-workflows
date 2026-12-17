#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/avd-warm.sh: on a self-hosted runner the virtual device stays on
# the machine between jobs, so the Android job asks the disk, not the Actions
# cache, whether the snapshot still has to be baked. A device is warm only
# when it was made for the same cache key (native-cache-version, API level,
# target, arch) and the emulator saved its boot snapshot; anything else is
# removed so android-emulator-runner, which never recreates a device that
# exists, makes it afresh. Covered here: warm, a device without its snapshot,
# a device made for another key, no device at all, a refusal for each
# missing variable, a device that cannot be removed, and standard output as
# the channel when there is no GITHUB_OUTPUT.

load test_helper

setup() {
  export HOME="$BATS_TEST_TMPDIR/home"
  avd_home="$HOME/.android/avd"
  mkdir -p "$HOME"
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  : > "$GITHUB_OUTPUT"
  export GITHUB_OUTPUT
  export WORKFLOWS_AVD_NAME=test-5556
  export WORKFLOWS_AVD_KEY=avd-v1-37.0-x86_64-default-hidedialogs
  # The action exports ANDROID_AVD_HOME as ~/.android/avd for every later
  # step; a runner's own value must not move where the device is looked for.
  export ANDROID_AVD_HOME="$BATS_TEST_TMPDIR/elsewhere"
}

# A device as the action and the emulator leave it: NAME.ini beside NAME.avd,
# the boot snapshot under snapshots/default_boot, and the key this script
# recorded when it last decided to bake.
make_device() {
  local key="$1" snapshot="$2"
  mkdir -p "$avd_home/$WORKFLOWS_AVD_NAME.avd"
  printf 'path=%s\n' "$avd_home/$WORKFLOWS_AVD_NAME.avd" > "$avd_home/$WORKFLOWS_AVD_NAME.ini"
  printf '%s\n' "$key" > "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key"
  if [ "$snapshot" = yes ]; then
    mkdir -p "$avd_home/$WORKFLOWS_AVD_NAME.avd/snapshots/default_boot"
    : > "$avd_home/$WORKFLOWS_AVD_NAME.avd/snapshots/default_boot/snapshot.pb"
  fi
}

@test "a device made for this key with its boot snapshot is warm and left alone" {
  make_device "$WORKFLOWS_AVD_KEY" yes
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=true" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ -f "$avd_home/$WORKFLOWS_AVD_NAME.avd/snapshots/default_boot/snapshot.pb" ] || fail "the warm snapshot was removed"
  [ -f "$avd_home/$WORKFLOWS_AVD_NAME.ini" ] || fail "the warm device's ini was removed"
  contains "$output" "warm" || fail "the decision is not logged: $output"
}

@test "a device without its boot snapshot is removed and baked again" {
  # A bake that never saved its snapshot (the job was cancelled, the emulator
  # crashed) must not leave every later job booting cold.
  make_device "$WORKFLOWS_AVD_KEY" no
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ ! -e "$avd_home/$WORKFLOWS_AVD_NAME.avd" ] || fail "the device was kept, so the action reuses it"
  [ ! -e "$avd_home/$WORKFLOWS_AVD_NAME.ini" ] || fail "the device's ini was kept"
  [ "$(cat "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key")" = "$WORKFLOWS_AVD_KEY" ] || fail "the key was not recorded"
}

@test "a device made for another key is removed, so a bumped native-cache-version reaches it" {
  # The hosted cache is invalidated by its key; the device on disk has no key
  # but the one recorded here. Without this a stale device survives the bump
  # that was meant to clear it, and an API level change keeps the old image.
  make_device "avd-v1-36.0-x86_64-default-hidedialogs" yes
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ ! -e "$avd_home/$WORKFLOWS_AVD_NAME.avd" ] || fail "the stale device was kept"
  [ "$(cat "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key")" = "$WORKFLOWS_AVD_KEY" ] || fail "the new key was not recorded"
  contains "$output" "avd-v1-36.0-x86_64-default-hidedialogs" || fail "the old key is not named: $output"
}

@test "a device with a snapshot but no recorded key is removed" {
  make_device "" yes
  rm "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key"
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ ! -e "$avd_home/$WORKFLOWS_AVD_NAME.avd" ] || fail "a device of unknown origin was kept"
}

@test "no device at all is baked, its key recorded and other runners' devices untouched" {
  mkdir -p "$avd_home/test.avd/snapshots/default_boot"
  printf 'x\n' > "$avd_home/test.ini"
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ "$(cat "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key")" = "$WORKFLOWS_AVD_KEY" ] || fail "the key was not recorded"
  [ -d "$avd_home/test.avd/snapshots/default_boot" ] && [ -f "$avd_home/test.ini" ] ||
    fail "another runner's device was removed"
  [ ! -e "$BATS_TEST_TMPDIR/elsewhere" ] || fail "ANDROID_AVD_HOME was used, but the action ignores it"
}

@test "a missing device name or key is refused, naming both" {
  unset WORKFLOWS_AVD_NAME WORKFLOWS_AVD_KEY
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "WORKFLOWS_AVD_NAME" || fail "the name is not named: $output"
  contains "$output" "WORKFLOWS_AVD_KEY" || fail "the key is not named: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a decision was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "a device name that is a path is refused" {
  # The name ends up in an rm -rf; a slash would reach outside the device home.
  WORKFLOWS_AVD_NAME=../avd run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::WORKFLOWS_AVD_NAME" || fail "the refusal does not name the variable: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a decision was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "a device that cannot be removed fails the step instead of baking over it" {
  make_device "avd-v1-36.0-x86_64-default-hidedialogs" yes
  chmod 500 "$avd_home"
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  chmod 700 "$avd_home"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::cannot remove the virtual device $WORKFLOWS_AVD_NAME" || fail "the failure is not named: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a decision was published after a failure: $(cat "$GITHUB_OUTPUT")"
}

@test "without GITHUB_OUTPUT the decision is printed on standard output" {
  unset GITHUB_OUTPUT
  make_device "$WORKFLOWS_AVD_KEY" yes
  run bash -c 'bash "$1" 2>/dev/null' _ "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "warm=true" ] || fail "expected the decision on standard output: $output"
}
