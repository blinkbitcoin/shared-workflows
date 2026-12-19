#!/usr/bin/env bash
# Debug APK for the emulator. x86_64 only: the CI emulator is x86_64, and
# building the other three ABIs quadruples the NDK work for nothing. Override
# with WORKFLOWS_ANDROID_ABIS=arm64-v8a to run against an Apple-silicon emulator
# locally (an x86_64 APK fails there with INSTALL_FAILED_NO_MATCHING_ABIS).
# --no-daemon because the runner is thrown away after the job.
# Needs: prebuild.sh android.
# Output: android/app/build/outputs/apk/debug/app-debug.apk, the one debug APK;
# ABI splits on for a debug build fail here, naming the APKs they wrote.
# Usage: android-build.sh
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/e2e-env.sh"

root="$(consumer_root)"
[ -x "$root/android/gradlew" ] || die "no android/gradlew in $root - run prebuild.sh android first"
cd "$root/android"

group "gradlew :app:assembleDebug"
./gradlew :app:assembleDebug \
  -PreactNativeArchitectures="${WORKFLOWS_ANDROID_ABIS:-x86_64}" --no-daemon --build-cache
endgroup

apk="$root/$WORKFLOWS_ANDROID_APK"
if [ ! -f "$apk" ]; then
  # One APK is the contract: the cache, the artifact and the install all take
  # app-debug.apk. A bare app with ABI splits on writes app-<abi>-debug.apk and
  # app-universal-debug.apk instead, and "missing" alone sent the reader after
  # the build rather than the splits block. nullglob, so a directory with no
  # other APK lists nothing rather than the pattern itself.
  dir="$(dirname "$apk")"
  shopt -s nullglob
  others=("$dir"/*-debug.apk)
  shopt -u nullglob
  if [ "${#others[@]}" -gt 0 ]; then
    names="$(for other in "${others[@]}"; do basename "$other"; done | tr '\n' ' ')"
    die_fix \
      "assembleDebug wrote ${names% } in $dir, not app-debug.apk: ABI splits are on for the debug build, and the E2E build installs one app-debug.apk" \
      "turn ABI splits off for debug builds in android/app/build.gradle, e.g. splits { abi { enable !gradle.startParameter.taskNames.any { it.toLowerCase().contains(\"debug\") } } }, so the debug build writes app-debug.apk alone; a release build keeps its splits" \
      "a-bare-apps-e2e-build"
  fi
  die "assembleDebug succeeded but $apk is missing"
fi
log "built $apk"
gh_output apk "$apk"
