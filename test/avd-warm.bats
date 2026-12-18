#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/avd-warm.sh: on a self-hosted runner the virtual device stays on
# the machine between jobs, so the Android job asks the disk, not the Actions
# cache, whether the snapshot still has to be baked. A device is warm only
# when it was made for the same cache key (native-cache-version, API level,
# target, arch) and the emulator saved its boot snapshot; anything else is
# removed so android-emulator-runner, which never recreates a device that
# exists, makes it afresh. The device is named by emulator-port.sh from the
# runner's port and a hash of the key (test-<port>-<8 hex>), so apps with
# different keys on one runner keep a device each; of a port's devices the
# two most recently used stay, by the time of the key recorded beside each,
# which is touched on every use. Covered here: warm, a device without its
# snapshot, a device made for another key, no device at all, the pruning of
# a port's older devices on a bake and on a warm start, a device that cannot
# be pruned or a key that cannot be touched (a warning), a name without the
# hash (nothing pruned), a refusal for each missing variable, a device that
# cannot be removed, and standard output as the channel when there is no
# GITHUB_OUTPUT.

load test_helper

setup() {
  export HOME="$BATS_TEST_TMPDIR/home"
  avd_home="$HOME/.android/avd"
  mkdir -p "$HOME"
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  : > "$GITHUB_OUTPUT"
  export GITHUB_OUTPUT
  export WORKFLOWS_AVD_NAME=test-5556-2dc5c61b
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
  mkdir -p "$avd_home/test-5554-2dc5c61b.avd/snapshots/default_boot"
  printf 'x\n' > "$avd_home/test-5554-2dc5c61b.ini"
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ "$(cat "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key")" = "$WORKFLOWS_AVD_KEY" ] || fail "the key was not recorded"
  [ -d "$avd_home/test-5554-2dc5c61b.avd/snapshots/default_boot" ] && [ -f "$avd_home/test-5554-2dc5c61b.ini" ] ||
    fail "another runner's device was removed"
  [ ! -e "$BATS_TEST_TMPDIR/elsewhere" ] || fail "ANDROID_AVD_HOME was used, but the action ignores it"
}

# Another app's device on this runner's port, NAME, last used at STAMP
# ([[CC]YY]MMDDhhmm, touch -t): its .avd, .ini and recorded key, all dated.
other_device() {
  local name="$1" stamp="$2"
  mkdir -p "$avd_home/$name.avd/snapshots/default_boot"
  : > "$avd_home/$name.ini"
  printf 'avd-v0-%s\n' "$name" > "$avd_home/$name.workflows-key"
  touch -t "$stamp" "$avd_home/$name.workflows-key"
}
gone() { [ ! -e "$avd_home/$1.avd" ] && [ ! -e "$avd_home/$1.ini" ] && [ ! -e "$avd_home/$1.workflows-key" ]; }
kept() { [ -d "$avd_home/$1.avd/snapshots/default_boot" ] && [ -f "$avd_home/$1.ini" ]; }

@test "a bake keeps the port's most recently used other device and removes the older ones" {
  # Three apps took turns on this runner: the new one, the one before it, and
  # two older. Every device is gigabytes, so two stay and the rest go. A
  # device with no recorded key (a bake cut short) is dated by its directory.
  other_device test-5556-11111111 202601010000
  other_device test-5556-22222222 202603010000
  other_device test-5556-33333333 202602010000
  mkdir -p "$avd_home/test-5556-44444444.avd"
  touch -t 202601150000 "$avd_home/test-5556-44444444.avd"
  other_device test-5558-55555555 202501010000
  other_device test-5556-old 202501010000
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=false" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  kept test-5556-22222222 || fail "the most recently used other device was removed"
  gone test-5556-11111111 && gone test-5556-33333333 && gone test-5556-44444444 ||
    fail "an older device of the port stayed: $(ls "$avd_home")"
  kept test-5558-55555555 || fail "another runner's device was removed"
  kept test-5556-old || fail "a device not named by emulator-port.sh was removed"
  [ "$(cat "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key")" = "$WORKFLOWS_AVD_KEY" ] || fail "the key was not recorded"
  contains "$output" "removed test-5556-11111111" && contains "$output" "kept test-5556-22222222" ||
    fail "the pruning is not logged: $output"
}

@test "a warm start marks its device as used and prunes the port's older devices too" {
  make_device "$WORKFLOWS_AVD_KEY" yes
  touch -t 202501010000 "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key"
  : > "$BATS_TEST_TMPDIR/before"
  touch -t 202512010000 "$BATS_TEST_TMPDIR/before"
  other_device test-5556-11111111 202601010000
  other_device test-5556-22222222 202602010000
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=true" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  [ "$avd_home/$WORKFLOWS_AVD_NAME.workflows-key" -nt "$BATS_TEST_TMPDIR/before" ] ||
    fail "the warm device was not marked as used, so the next prune would take it"
  kept "$WORKFLOWS_AVD_NAME" || fail "the warm device was removed"
  kept test-5556-22222222 || fail "the most recently used other device was removed"
  gone test-5556-11111111 || fail "the older device stayed"
}

@test "a device that cannot be pruned, or a key that cannot be touched, is a warning, not a failed job" {
  make_device "$WORKFLOWS_AVD_KEY" yes
  other_device test-5556-11111111 202601010000
  other_device test-5556-22222222 202602010000
  stub_cmd touch 'exit 1'
  chmod 500 "$avd_home"
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  chmod 700 "$avd_home"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "warm=true" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  contains "$output" "::warning::cannot mark $WORKFLOWS_AVD_NAME as used" || fail "the touch is not warned: $output"
  contains "$output" "::warning::cannot remove the older virtual device test-5556-11111111" ||
    fail "the prune is not warned: $output"
}

@test "a device name without the key's hash prunes nothing" {
  # A name emulator-port.sh gives a GitHub-hosted runner; never pruned by
  # pattern, so nothing of another shape is ever matched.
  export WORKFLOWS_AVD_NAME=test-5556
  other_device test-5556-11111111 202601010000
  other_device test-5556-22222222 202602010000
  run bash "$REPO_ROOT/scripts/e2e/avd-warm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  kept test-5556-11111111 && kept test-5556-22222222 || fail "a device was pruned: $(ls "$avd_home")"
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
