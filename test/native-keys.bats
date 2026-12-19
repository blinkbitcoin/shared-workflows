#!/usr/bin/env bats
load test_helper

@test "emits hash and formatted cache keys" {
  unset GITHUB_OUTPUT
  RUNNER_OS=Linux RUNNER_ARCH=X64 NATIVE_CACHE_VERSION=v1 XCODE='' \
    run bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ]
  hash=$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$FIXTURES/consumer")
  [[ "$output" == *"hash=$hash"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"ios-key=ios-app-v1-Linux-X64-xcodedefault-$hash"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"android-key=android-apk-v1-$hash"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"pods-key=pods-v1-Linux-xcodedefault-$hash"* ]] || fail "assertion failed; output: $output"
  [[ "$output" != *"pods-restore-key"* ]] || fail "a Pods restore prefix is emitted: $output"
}

@test "explicit xcode input and a different version/os/arch fold into the ios key" {
  unset GITHUB_OUTPUT
  RUNNER_OS=macOS RUNNER_ARCH=ARM64 NATIVE_CACHE_VERSION=v2 XCODE=16.1 \
    run bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ]
  [[ "$output" == *"ios-key=ios-app-v2-macOS-ARM64-xcode16.1-"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"pods-key=pods-v2-macOS-xcode16.1-"* ]] || fail "assertion failed; output: $output"
}

@test "defaults NATIVE_CACHE_VERSION to v1 when unset" {
  unset GITHUB_OUTPUT NATIVE_CACHE_VERSION
  RUNNER_OS=Linux RUNNER_ARCH=X64 XCODE='' \
    run bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ]
  [[ "$output" == *"android-key=android-apk-v1-"* ]] || fail "assertion failed; output: $output"
}

@test "writes to GITHUB_OUTPUT when set" {
  out="$BATS_TEST_TMPDIR/gh_output"
  : > "$out"
  GITHUB_OUTPUT="$out" RUNNER_OS=Linux RUNNER_ARCH=X64 NATIVE_CACHE_VERSION=v1 XCODE='' \
    run bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ]
  grep -q '^hash=' "$out"
  grep -q '^ios-key=ios-app-v1-Linux-X64-xcodedefault-' "$out"
  grep -q '^android-key=android-apk-v1-' "$out"
  grep -q '^pods-key=pods-v1-Linux-xcodedefault-' "$out"
  ! grep -q '^pods-restore-key=' "$out" || fail "a Pods restore prefix is written: $(cat "$out")"
}

# Both E2E builds are made with environment-variables published: the iOS .app
# embeds EXPO_PUBLIC_* at bundle time and either prebuild reads the app config
# under them. Without the suffix the E2E job restores a build made against a
# different API URL and the change that set it looks like it did nothing.
@test "environment-variables folds the same suffix into the ios and android keys and leaves the Pods alone" {
  unset GITHUB_OUTPUT
  RUNNER_OS=macOS RUNNER_ARCH=ARM64 NATIVE_CACHE_VERSION=v1 XCODE='' \
    BUILD_ENV='{"EXPO_PUBLIC_API_URL":"http://localhost:8082/graphql"}' \
    run bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ]
  hash=$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$FIXTURES/consumer")
  [[ "$output" =~ ios-key=ios-app-v1-macOS-ARM64-xcodedefault-$hash(-env[0-9a-f]{8}) ]] || fail "no env suffix on the ios key; output: $output"
  suffix="${BASH_REMATCH[1]}"
  printf '%s\n' "$output" | grep -qx "android-key=android-apk-v1-$hash$suffix" || fail "the android key does not carry $suffix; output: $output"
  printf '%s\n' "$output" | grep -qx "pods-key=pods-v1-macOS-xcodedefault-$hash" || fail "the Pods key changed; output: $output"
}

@test "a different environment-variables value produces a different ios and android key" {
  unset GITHUB_OUTPUT
  key_for() {
    RUNNER_OS=macOS RUNNER_ARCH=ARM64 XCODE='' BUILD_ENV="$1" \
      bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer" |
      grep "^$2-key="
  }
  for platform in ios android; do
    a=$(key_for '{"EXPO_PUBLIC_API_URL":"http://localhost:8082/graphql"}' "$platform")
    b=$(key_for '{"EXPO_PUBLIC_API_URL":"https://api.example.com/graphql"}' "$platform")
    [ "$a" != "$b" ] || fail "both values produced $a"
  done
}

# Consumers that never pass environment-variables must keep the keys they already have.
@test "an empty or {} environment-variables leaves the ios and android keys byte-identical" {
  unset GITHUB_OUTPUT
  keys_for() {
    RUNNER_OS=macOS RUNNER_ARCH=ARM64 XCODE='' BUILD_ENV="$1" \
      bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer" |
      grep -E '^(ios|android)-key='
  }
  base=$(env -u BUILD_ENV RUNNER_OS=macOS RUNNER_ARCH=ARM64 XCODE='' \
    bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer" | grep -E '^(ios|android)-key=')
  [ "$(printf '%s\n' "$base" | wc -l | tr -d ' ')" = 2 ] || fail "expected an ios and an android key: $base"
  [ "$(keys_for '')" = "$base" ] || fail "empty environment-variables changed a key"
  [ "$(keys_for '{}')" = "$base" ] || fail "{} environment-variables changed a key"
}

# The bump is documented as invalidating every native cache at once, so a
# cache-version or Xcode bump moves the Pods key.
@test "a cache-version or Xcode bump moves the Pods key" {
  unset GITHUB_OUTPUT
  pods_for() {
    RUNNER_OS=macOS RUNNER_ARCH=ARM64 NATIVE_CACHE_VERSION="$1" XCODE="$2" \
      bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer" | grep '^pods-key='
  }
  base="$(pods_for v1 16.4)"
  for other in "$(pods_for v2 16.4)" "$(pods_for v1 26.0)"; do
    [ "$base" != "$other" ] || fail "the Pods key did not move: $base"
  done
}

# No restore prefix for the Pods: an exact key only. Pods restored from another
# native fingerprint carry Local Podspecs of another React Native version, and
# React Native's own check then fails pod install on hermes-engine ("differs
# from the version stored in Pods/Local Podspecs") - after an app's React
# Native upgrade, and in Self smoke, where the template's and the bare app's
# Pods share one repository's caches. A miss costs a fresh pod install.
@test "the Pods cache has no restore prefix: only its exact key restores it" {
  unset GITHUB_OUTPUT
  run env RUNNER_OS=macOS RUNNER_ARCH=ARM64 NATIVE_CACHE_VERSION=v1 XCODE=16.4 \
    bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf '%s\n' "$output" | grep -q '^pods-key=pods-v1-macOS-xcode16.4-' || fail "no Pods key: $output"
  [[ "$output" != *"pods-restore-key"* ]] || fail "a Pods restore prefix is emitted: $output"
}

# The iOS key is a digest of environment-variables exactly as given: a port
# offset, or a value naming {mock-api-port}, never changes it, so a hosted
# runner's key is the one it always had and every runner on a Mac shares one
# .app. The expected key is computed the way native-keys.sh always has.
@test "the iOS key digests environment-variables as given, whatever the port offset" {
  unset GITHUB_OUTPUT WORKFLOWS_MOCK_API_PORT WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED
  hash=$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$FIXTURES/consumer")
  for json in '{"API_URL":"http://localhost:8082"}' '{"API_URL":"http://localhost:{mock-api-port}"}'; do
    digest="$(printf '%s' "$json" | shasum -a 256 | cut -c1-8)"
    for offset in '' 0 100 oops; do
      run env WORKFLOWS_PORT_OFFSET="$offset" RUNNER_OS=macOS RUNNER_ARCH=ARM64 XCODE='' BUILD_ENV="$json" \
        bash "$REPO_ROOT/scripts/ci/native-keys.sh" "$FIXTURES/consumer"
      [ "$status" -eq 0 ] || fail "offset '$offset' exited $status: $output"
      printf '%s\n' "$output" | grep -qx "ios-key=ios-app-v1-macOS-ARM64-xcodedefault-$hash-env$digest" ||
        fail "offset '$offset', $json: $output"
    done
  done
}
