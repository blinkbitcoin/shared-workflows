#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/lib/android-sdk.sh, sourced by smoke-local.sh and the integration
# run.sh: the readiness check and the provisioning, against a fake docker that
# records its calls. FAKE_SDK_READY=1 makes the check pass; FAKE_PROVISION_EXIT
# is the provisioning container's exit status.

load test_helper

LIB="$REPO_ROOT/scripts/lib/android-sdk.sh"

setup() {
  stub_cmd docker - <<'BODY'
case " $* " in
  *" test -f "*) [ "${FAKE_SDK_READY:-0}" = 1 ] ;;
  *smoke-android-sdk.sh*) exit "${FAKE_PROVISION_EXIT:-0}" ;;
esac
BODY
}

# provision [ARG...] - android_sdk_provision in a shell that sourced the lib.
provision() {
  bash -c 'set -euo pipefail; source "$1"; source "$2"; shift 2; android_sdk_provision "$@"' _ \
    "$REPO_ROOT/scripts/lib/common.sh" "$LIB" "$@"
}

@test "the SDK is mounted at /opt/android-sdk, never GitHub's path, which free-disk.sh prunes" {
  source "$LIB"
  [ "$android_sdk_dir" = /opt/android-sdk ] || fail "android_sdk_dir is $android_sdk_dir"
  [[ "$android_sdk_jdk_image" =~ ^eclipse-temurin:21-jdk@sha256:[0-9a-f]{64}$ ]] || fail "the JDK image is not pinned by digest: $android_sdk_jdk_image"
}

@test "a provisioned SDK is left as it is, checked in the amd64 JDK image, and nothing is asked" {
  FAKE_SDK_READY=1 run provision my-sdk /scripts AGREE "docker volume rm my-sdk" < /dev/null
  [ "$status" -eq 0 ] || fail "status $status: $output"
  source "$LIB"
  stub_calls docker | grep -qx "run --rm --platform linux/amd64 -v my-sdk:/opt/android-sdk $android_sdk_jdk_image test -f /opt/android-sdk/licenses/android-sdk-license -a -x /opt/android-sdk/cmdline-tools/latest/bin/android" ||
    fail "the check is not as expected: $(stub_calls docker)"
  ! stub_calls docker | grep -q smoke-android-sdk.sh || fail "a provisioned SDK was provisioned again"
}

@test "with nobody to ask and no agreement, it stops before installing anything, naming the variable that agrees" {
  run provision /cache/android-sdk /scripts INTEGRATION_ACCEPT_ANDROID_LICENSES "rm -rf /cache/android-sdk" < /dev/null
  [ "$status" -ne 0 ] || fail "it went on: $output"
  contains "$output" "not confirmed: Install the Android SDK into /cache/android-sdk, accepting its licences" || fail "output: $output"
  contains "$output" "INTEGRATION_ACCEPT_ANDROID_LICENSES=1" || fail "the variable is not named: $output"
  ! stub_calls docker | grep -q smoke-android-sdk.sh || fail "it provisioned without agreement"
}

@test "agreed through its variable, it provisions once, in the JDK image, with the given scripts" {
  AGREE=1 run provision /cache/android-sdk /checkout/scripts AGREE "rm -rf /cache/android-sdk" < /dev/null
  [ "$status" -eq 0 ] || fail "status $status: $output"
  source "$LIB"
  stub_calls docker | grep -qx "run --rm --platform linux/amd64 -e ANDROID_HOME=/opt/android-sdk -v /cache/android-sdk:/opt/android-sdk -v /checkout/scripts:/workflows-scripts:ro $android_sdk_jdk_image bash /workflows-scripts/self/smoke-android-sdk.sh" ||
    fail "the provisioning is not as expected: $(stub_calls docker)"
  contains "$output" "provisioning the Android SDK in /cache/android-sdk" || fail "output: $output"
}

@test "another value of the variable is no agreement" {
  AGREE=yes run provision my-sdk /scripts AGREE "docker volume rm my-sdk" < /dev/null
  [ "$status" -ne 0 ] || fail "AGREE=yes was taken as agreement: $output"
  ! stub_calls docker | grep -q smoke-android-sdk.sh || fail "it provisioned"
}

@test "a y at the terminal agrees, and anything else refuses" {
  command -v python3 > /dev/null || skip "python3 is not installed"
  ask() {
    printf '%s\n' "$1" | python3 -c 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)' \
      bash -c 'set -euo pipefail; source "$1"; source "$2"; android_sdk_provision my-sdk /scripts AGREE "docker volume rm my-sdk"' _ \
      "$REPO_ROOT/scripts/lib/common.sh" "$LIB"
  }
  run ask y
  [ "$status" -eq 0 ] || fail "y was refused: $output"
  contains "$output" "[y/N]" || fail "nothing was asked: $output"
  stub_calls docker | grep -q smoke-android-sdk.sh || fail "y did not provision"
  : > "$(stub_log docker)"
  run ask n
  [ "$status" -ne 0 ] || fail "n was taken as agreement: $output"
  ! stub_calls docker | grep -q smoke-android-sdk.sh || fail "n provisioned"
}

@test "a failed provisioning stops, naming the command that starts it over" {
  AGREE=1 FAKE_PROVISION_EXIT=1 run provision /cache/android-sdk /scripts AGREE "rm -rf /cache/android-sdk" < /dev/null
  [ "$status" -ne 0 ] || fail "a failed provisioning passed: $output"
  contains "$output" "could not provision the Android SDK in /cache/android-sdk (rm -rf /cache/android-sdk starts it over)" || fail "output: $output"
}
