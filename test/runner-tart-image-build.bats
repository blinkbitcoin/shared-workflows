#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/image-build.sh: the image name from the Xcode archive and
# the input files, the Packer plugin and build with the base image pinned by
# digest alone, the work directory removed after, and every refusal, against a
# fake packer on PATH. The template itself, scripts/runner/tart/runner.pkr.hcl,
# is held to `packer fmt` and `packer validate -syntax-only` with the pinned
# Packer.

load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/tart/image-build.sh"
  W="$BATS_TEST_TMPDIR"
  mkdir -p "$W/downloads"
  echo archive > "$W/downloads/Xcode_26.1.xip"
  echo "ssh-ed25519 AAAA host" > "$W/key.pub"
  stub_cmd packer - << 'BODY'
[ "$1" != build ] || [ -z "${BUILD_FAILS:-}" ] || exit 1
[ "$1" != plugins ] || [ -z "${PLUGIN_FAILS:-}" ] || exit 1
pwd > "$BATS_TEST_TMPDIR/packer-cwd"
BODY
}

build() { run bash "$SCRIPT" --xip "$W/downloads/Xcode_26.1.xip" --host-key "$W/key.pub" --work "$W/work" "$@"; }

@test "builds from the base image by digest alone and prints the image's name last" {
  build
  [ "$status" -eq 0 ] || fail "failed: $output"
  source "$REPO_ROOT/scripts/lib/versions.sh"
  calls="$(stub_calls packer)"
  contains "$calls" "plugins install github.com/cirruslabs/tart $PACKER_TART_PLUGIN_VERSION" || fail "no plugin install: $calls"
  contains "$calls" "-var base_image=$RUNNER_BASE_IMAGE@sha256:$RUNNER_BASE_IMAGE_SHA256 " || fail "not by digest: $calls"
  not_contains "$RUNNER_BASE_IMAGE" ":" || fail "the base image name carries a tag: $RUNNER_BASE_IMAGE"
  contains "$calls" "-var scripts=$REPO_ROOT/scripts " || fail "wrong scripts root: $calls"
  contains "$calls" "-var xcode_xip=$W/downloads/Xcode_26.1.xip -var xcode_version=26.1 " || fail "wrong Xcode: $calls"
  contains "$calls" "-var host_ssh_pubkey=ssh-ed25519 AAAA host $REPO_ROOT/scripts/runner/tart/runner.pkr.hcl" || fail "wrong key or template: $calls"
  last="$(printf '%s\n' "$output" | tail -n 1)"
  [[ "$last" =~ ^RUNNER_IMAGE=macos-runner-26\.1-[0-9]{8}-[0-9a-f]{7}$ ]] || fail "wrong last line: $last"
  contains "$calls" "-var vm_name=${last#RUNNER_IMAGE=} " || fail "the printed name is not the built one: $calls"
  [ "$(cat "$W/packer-cwd")" = "$W/work" ] || fail "packer did not run in the work directory"
  [ ! -e "$W/work" ] || fail "the work directory was left"
  traced "$output" "Packer plugin" && traced "$output" "Build image ${last#RUNNER_IMAGE=}" || fail "phases not traced: $output"
}

@test "the same input files on the same day give the same name" {
  build
  first="$(printf '%s\n' "$output" | tail -n 1)"
  build
  [ "$(printf '%s\n' "$output" | tail -n 1)" = "$first" ] || fail "the name moved without a change"
}

@test "a relative archive path is made absolute for Packer" {
  cd "$W"
  run bash "$SCRIPT" --xip downloads/Xcode_26.1.xip --host-key key.pub --work work
  [ "$status" -eq 0 ] || fail "failed: $output"
  contains "$(stub_calls packer)" "-var xcode_xip=$W/downloads/Xcode_26.1.xip " || fail "not absolute: $(stub_calls packer)"
}

@test "a missing archive, a name without the version, and a missing or empty key die with the fix" {
  run bash "$SCRIPT" --xip "$W/none.xip" --host-key "$W/key.pub" --work "$W/work"
  [ "$status" -ne 0 ] && contains "$output" "download Xcode_<version>.xip from https://developer.apple.com/download/all/" || fail "missing: $output"
  echo x > "$W/Xcode.xip"
  run bash "$SCRIPT" --xip "$W/Xcode.xip" --host-key "$W/key.pub" --work "$W/work"
  [ "$status" -ne 0 ] && contains "$output" "keep Apple's file name, Xcode_<version>.xip" || fail "unnamed: $output"
  build_key() { run bash "$SCRIPT" --xip "$W/downloads/Xcode_26.1.xip" --host-key "$1" --work "$W/work"; }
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
  [ "$status" -ne 0 ] && contains "$output" "packer build failed for macos-runner-26.1-" || fail "build: $output"
  [ ! -e "$W/work" ] || fail "the work directory was left"
}

@test "usage: a missing flag, a flag without a value and an unknown argument die" {
  run bash "$SCRIPT" --xip "$W/downloads/Xcode_26.1.xip"
  [ "$status" -ne 0 ] && contains "$output" "--xip, --host-key and --work are all required" || fail "missing: $output"
  run bash "$SCRIPT" --work
  [ "$status" -ne 0 ] && contains "$output" "--work needs a value" || fail "no value: $output"
  run bash "$SCRIPT" --bogus
  [ "$status" -ne 0 ] && contains "$output" "unknown argument: --bogus" || fail "unknown: $output"
}

@test "the Packer template is formatted and valid with the pinned Packer" {
  rm "$BATS_TEST_TMPDIR/stub-bin/packer"
  require_cmd packer
  run packer fmt -check "$REPO_ROOT/scripts/runner/tart/runner.pkr.hcl"
  [ "$status" -eq 0 ] || fail "not formatted: $output"
  run packer validate -syntax-only "$REPO_ROOT/scripts/runner/tart/runner.pkr.hcl"
  [ "$status" -eq 0 ] || fail "not valid: $output"
}
