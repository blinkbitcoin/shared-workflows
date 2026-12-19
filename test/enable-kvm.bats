#!/usr/bin/env bats
load test_helper

setup() {
  stub_cmd sudo 'echo "sudo must not be invoked off a Linux GitHub Actions runner" >&2; exit 99'
  stub_cmd udevadm
  unset GITHUB_ACTIONS RUNNER_OS RUNNER_ENVIRONMENT WORKFLOWS_FORCE_RUNNER_SCRIPTS
}

@test "skips with a notice and never calls sudo when GITHUB_ACTIONS is unset" {
  run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"skipping"* ]] || fail "assertion failed; output: $output"
}

@test "skips with a notice and never calls sudo when RUNNER_OS is not Linux" {
  GITHUB_ACTIONS=true RUNNER_OS=macOS run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"skipping"* ]] || fail "assertion failed; output: $output"
}

@test "WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 bypasses the guard (and would hit the sudo stub)" {
  WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 99 ]
  [[ "$output" == *"sudo must not be invoked"* ]] || fail "assertion failed; output: $output"
}

# On a self-hosted runner: a device the test owns stands in for /dev/kvm.
self_hosted() {
  export GITHUB_ACTIONS=true RUNNER_OS=Linux RUNNER_ENVIRONMENT=self-hosted
  export WORKFLOWS_KVM_DEVICE="$BATS_TEST_TMPDIR/kvm"
  export ANDROID_HOME="$BATS_TEST_TMPDIR/sdk"
  export GITHUB_ENV="$BATS_TEST_TMPDIR/github-env"
  : > "$GITHUB_ENV"
}

@test "on a self-hosted runner with a usable KVM device it changes nothing and exports ANDROID_SDK_DIR" {
  self_hosted
  : > "$WORKFLOWS_KVM_DEVICE"
  run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo was called: $(stub_calls sudo)"
  [ -z "$(stub_calls udevadm)" ] || fail "udevadm was called: $(stub_calls udevadm)"
  grep -qx "ANDROID_SDK_DIR=$ANDROID_HOME" "$GITHUB_ENV" || fail "GITHUB_ENV: $(cat "$GITHUB_ENV")"
}

@test "on a self-hosted runner without a KVM device it fails naming the fix" {
  self_hosted
  run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [[ "$output" == *"kvm"*"group"* ]] || fail "no fix named: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo was called: $(stub_calls sudo)"
}

@test "on a self-hosted runner with a KVM device it cannot write it fails naming the fix" {
  self_hosted
  : > "$WORKFLOWS_KVM_DEVICE"
  chmod 400 "$WORKFLOWS_KVM_DEVICE"
  run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [[ "$output" == *"kvm"*"group"* ]] || fail "no fix named: $output"
}

@test "on a GitHub-hosted runner it opens the device with a udev rule and exports ANDROID_SDK_DIR" {
  stub_cmd sudo 'if [ "$1" = tee ]; then cat > /dev/null; fi'
  export GITHUB_ACTIONS=true RUNNER_OS=Linux RUNNER_ENVIRONMENT=github-hosted
  export ANDROID_HOME="$BATS_TEST_TMPDIR/sdk" GITHUB_ENV="$BATS_TEST_TMPDIR/github-env"
  : > "$GITHUB_ENV"
  run bash "$REPO_ROOT/scripts/ci/enable-kvm.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls sudo)" "tee /etc/udev/rules.d/99-kvm4all.rules" || fail "sudo calls: $(stub_calls sudo)"
  grep -qx "ANDROID_SDK_DIR=$ANDROID_HOME" "$GITHUB_ENV" || fail "GITHUB_ENV: $(cat "$GITHUB_ENV")"
}
