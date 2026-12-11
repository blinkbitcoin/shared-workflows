#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/image-build.sh: the image name from the Xcode archive and
# the input files, the Packer plugin and build with the base image pinned by
# digest alone, the work directory removed after, and every refusal (an
# archive of another Xcode than the pinned one, input files that cannot be
# hashed and a work directory that cannot be made among them), against a fake
# packer on PATH. The template itself, scripts/runner/tart/runner.pkr.hcl, is
# held to `packer fmt` and `packer validate -syntax-only` with the pinned
# Packer, its update check off and its home a temporary one.

load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/tart/image-build.sh"
  W="$BATS_TEST_TMPDIR"
  source "$REPO_ROOT/scripts/lib/versions.sh"
  # The archive of the pinned Xcode, the one every iOS job selects.
  XIP="Xcode_$IOS_XCODE_VERSION.xip"
  mkdir -p "$W/downloads"
  echo archive > "$W/downloads/$XIP"
  echo "ssh-ed25519 AAAA host" > "$W/key.pub"
  stub_cmd packer - << 'BODY'
[ "$1" != build ] || [ -z "${BUILD_FAILS:-}" ] || exit 1
[ "$1" != plugins ] || [ -z "${PLUGIN_FAILS:-}" ] || exit 1
pwd > "$BATS_TEST_TMPDIR/packer-cwd"
BODY
}

build() { run bash "$SCRIPT" --xip "$W/downloads/$XIP" --host-key "$W/key.pub" --work "$W/work" "$@"; }

@test "builds from the base image by digest alone and prints the image's name last" {
  build
  [ "$status" -eq 0 ] || fail "failed: $output"
  calls="$(stub_calls packer)"
  contains "$calls" "plugins install github.com/cirruslabs/tart $PACKER_TART_PLUGIN_VERSION" || fail "no plugin install: $calls"
  contains "$calls" "-var base_image=$RUNNER_BASE_IMAGE@sha256:$RUNNER_BASE_IMAGE_SHA256 " || fail "not by digest: $calls"
  not_contains "$RUNNER_BASE_IMAGE" ":" || fail "the base image name carries a tag: $RUNNER_BASE_IMAGE"
  contains "$calls" "-var scripts=$REPO_ROOT/scripts " || fail "wrong scripts root: $calls"
  contains "$calls" "-var xcode_xip=$W/downloads/$XIP -var xcode_version=$IOS_XCODE_VERSION " || fail "wrong Xcode: $calls"
  contains "$calls" "-var host_ssh_pubkey=ssh-ed25519 AAAA host $REPO_ROOT/scripts/runner/tart/runner.pkr.hcl" || fail "wrong key or template: $calls"
  last="$(printf '%s\n' "$output" | tail -n 1)"
  [[ "$last" =~ ^RUNNER_IMAGE=macos-runner-${IOS_XCODE_VERSION//./\\.}-[0-9]{8}-[0-9a-f]{7}$ ]] || fail "wrong last line: $last"
  contains "$calls" "-var vm_name=${last#RUNNER_IMAGE=} " || fail "the printed name is not the built one: $calls"
  [ "$(cat "$W/packer-cwd")" = "$W/work" ] || fail "packer did not run in the work directory"
  [ ! -e "$W/work" ] || fail "the work directory was left"
  traced "$output" "Packer plugin" && traced "$output" "Build image ${last#RUNNER_IMAGE=}" || fail "phases not traced: $output"
}

@test "the same input files on the same day give the same name" {
  build
  [ "$status" -eq 0 ] || fail "the first build failed: $output"
  first="$(printf '%s\n' "$output" | tail -n 1)"
  build
  [ "$status" -eq 0 ] || fail "the second build failed: $output"
  [ "$(printf '%s\n' "$output" | tail -n 1)" = "$first" ] || fail "the name moved without a change"
}

# An image of another Xcode is hours of work every iOS job then rejects:
# scripts/native/select-xcode.sh looks for /Applications/Xcode_<pin>.app.
@test "an archive of another Xcode than the pinned one is refused, naming the pin, before Packer runs" {
  echo archive > "$W/downloads/Xcode_1.0.xip"
  run bash "$SCRIPT" --xip "$W/downloads/Xcode_1.0.xip" --host-key "$W/key.pub" --work "$W/work"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode_1.0.xip is Xcode 1.0, and the iOS jobs select Xcode $IOS_XCODE_VERSION, the pinned one (ios.xcode in packages/app-tooling/versions.json): build from Xcode_$IOS_XCODE_VERSION.xip" ||
    fail "message: $output"
  [ -z "$(stub_calls packer)" ] || fail "packer ran: $(stub_calls packer)"
}

@test "a relative archive path is made absolute for Packer" {
  cd "$W"
  run bash "$SCRIPT" --xip "downloads/$XIP" --host-key key.pub --work work
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$(stub_calls packer)" "-var xcode_xip=$W/downloads/$XIP " || fail "not absolute: $(stub_calls packer)"
}

@test "a missing archive, a name without the version, and a missing or empty key die with the fix" {
  run bash "$SCRIPT" --xip "$W/none.xip" --host-key "$W/key.pub" --work "$W/work"
  [ "$status" -ne 0 ] && contains "$output" "download Xcode_<version>.xip from https://developer.apple.com/download/all/" || fail "missing: $output"
  echo x > "$W/Xcode.xip"
  run bash "$SCRIPT" --xip "$W/Xcode.xip" --host-key "$W/key.pub" --work "$W/work"
  [ "$status" -ne 0 ] && contains "$output" "keep Apple's file name, Xcode_<version>.xip" || fail "unnamed: $output"
  build_key() { run bash "$SCRIPT" --xip "$W/downloads/$XIP" --host-key "$1" --work "$W/work"; }
  build_key "$W/none.pub"
  [ "$status" -ne 0 ] && contains "$output" "no host public key at $W/none.pub" || fail "no key: $output"
  : > "$W/empty.pub"
  build_key "$W/empty.pub"
  [ "$status" -ne 0 ] && contains "$output" "is empty" || fail "empty key: $output"
  [ -z "$(stub_calls packer)" ] || fail "packer ran: $(stub_calls packer)"
}

@test "a failing plugin install or build dies naming it, and removes the work directory" {
  PLUGIN_FAILS=1 build
  [ "$status" -ne 0 ] && contains "$output" "could not install the Packer Tart plugin" || fail "plugin: $output"
  BUILD_FAILS=1 build
  [ "$status" -ne 0 ] && contains "$output" "packer build failed for macos-runner-$IOS_XCODE_VERSION-" || fail "build: $output"
  [ ! -e "$W/work" ] || fail "the work directory was left"
}

@test "usage: a missing flag, a flag without a value and an unknown argument die" {
  run bash "$SCRIPT" --xip "$W/downloads/$XIP"
  [ "$status" -ne 0 ] && contains "$output" "--xip, --host-key and --work are all required" || fail "missing: $output"
  run bash "$SCRIPT" --work
  [ "$status" -ne 0 ] && contains "$output" "--work needs a value" || fail "no value: $output"
  run bash "$SCRIPT" --bogus
  [ "$status" -ne 0 ] && contains "$output" "unknown argument: --bogus" || fail "unknown: $output"
}

@test "the Packer template is formatted and valid with the pinned Packer" {
  rm "$BATS_TEST_TMPDIR/stub-bin/packer"
  require_cmd packer
  # The real Packer, kept off the network and the user's home: its update check
  # calls HashiCorp and writes ~/.config/packer.
  export CHECKPOINT_DISABLE=1 HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME"
  run packer fmt -check "$REPO_ROOT/scripts/runner/tart/runner.pkr.hcl"
  [ "$status" -eq 0 ] || fail "not formatted: $output"
  run packer validate -syntax-only "$REPO_ROOT/scripts/runner/tart/runner.pkr.hcl"
  [ "$status" -eq 0 ] || fail "not valid: $output"
}

@test "the image's input files failing to hash dies naming it, before Packer runs" {
  stub_cmd shasum 'exit 1'
  build
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not hash the image's input files" || fail "output: $output"
  [ -z "$(stub_calls packer)" ] || fail "packer ran: $(stub_calls packer)"
}

@test "a work directory that cannot be created dies naming it, before Packer runs" {
  echo "a file, not a directory" > "$W/blocker"
  run bash "$SCRIPT" --xip "$W/downloads/$XIP" --host-key "$W/key.pub" --work "$W/blocker/work"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "cannot create $W/blocker/work" || fail "output: $output"
  [ -z "$(stub_calls packer)" ] || fail "packer ran: $(stub_calls packer)"
  [ -f "$W/blocker" ] || fail "the blocking file was removed"
}
