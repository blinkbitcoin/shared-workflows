#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="${1:-$(consumer_root)}"
ver="${NATIVE_CACHE_VERSION:-v1}"
os="${RUNNER_OS:-}"
arch="${RUNNER_ARCH:-}"
xcode="${XCODE:-}"
[ -n "$xcode" ] || xcode="default"

hash=$(bash "$(dirname "$0")/native-hash.sh" "$root")

# Both E2E builds are made with build-env published: the iOS .app embeds
# EXPO_PUBLIC_* at bundle time, and the prebuild of either platform reads the
# app config under it. So two different build-env values must never share an
# iOS app or Android APK entry. native-hash.sh hashes file contents and cannot
# see a workflow input, so the digest is folded in here instead. An empty
# build-env leaves both keys exactly as they were, so a consumer that does not
# pass the input keeps its existing caches. The Pods stay unsuffixed: pod
# install reconciles whatever a prefix hit restores.
env_suffix=""
build_env="${BUILD_ENV:-}"
if [ -n "$build_env" ] && [ "$build_env" != "{}" ]; then
  env_suffix="-env$(printf '%s' "$build_env" | shasum -a 256 | cut -c1-8)"
fi

gh_output hash "$hash"
gh_output ios-key "ios-app-${ver}-${os}-${arch}-xcode${xcode}-${hash}${env_suffix}"
gh_output android-key "android-apk-${ver}-${hash}${env_suffix}"
# Pods carry the cache version and the Xcode version too, so a
# native-cache-version bump invalidates them with every other native cache.
# There is no restore prefix: Pods restored from another native fingerprint
# carry Local Podspecs of another React Native version, and React Native's own
# check then fails pod install on hermes-engine. Only the exact key restores.
gh_output pods-key "pods-${ver}-${os}-xcode${xcode}-${hash}"
