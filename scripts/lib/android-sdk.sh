# The Android SDK a local Linux run of build-android.yml builds against.
# GitHub's ubuntu runners ship one and act's runner image has none, so
# scripts/self/smoke-local.sh (a Docker volume) and scripts/integration/run.sh
# (a directory in its cache) each keep one, provisioned once by
# scripts/self/smoke-android-sdk.sh in an amd64 JDK container, and mount it into
# every job at android_sdk_dir. Not GitHub's /usr/local/lib/android/sdk:
# free-disk.sh removes all but the newest NDK there. Source it; do not execute.
# shellcheck shell=bash

# Where a job sees the SDK; the callers set ANDROID_HOME and ANDROID_SDK_ROOT to it.
android_sdk_dir=/opt/android-sdk
# The image the SDK is provisioned in (smoke-android-sdk.sh says why): the
# linux/amd64 manifest of eclipse-temurin:21-jdk, pinned by its own digest, not
# the multi-platform index's. Docker keeps one platform per reference, so an
# index digest already pulled for arm64 refuses the amd64 pull ("cannot
# overwrite digest").
android_sdk_jdk_image="eclipse-temurin:21-jdk@sha256:442a743d9272be15c9872915eab0f7a1b6bb45b7c16c613acf172e2d7483061d"

# android_sdk_ready SOURCE - whether SOURCE, a Docker volume or a host
# directory, holds a provisioned SDK: the command-line tools and a licence.
android_sdk_ready() {
  docker run --rm --platform linux/amd64 -v "$1:$android_sdk_dir" "$android_sdk_jdk_image" \
    test -f "$android_sdk_dir/licenses/android-sdk-license" -a -x "$android_sdk_dir/cmdline-tools/latest/bin/android" > /dev/null 2>&1
}

# android_sdk_provision SOURCE SCRIPTS CONSENT_VARIABLE RESTART - provision
# the SDK into SOURCE unless it is there already, running SCRIPTS (a
# scripts/ directory)/self/smoke-android-sdk.sh. The licences are the
# developer's to accept, once per machine: CONSENT_VARIABLE=1 agrees, or a y
# at the terminal; anything else stops here. RESTART is the command that
# starts a failed provisioning over, named in its error.
android_sdk_provision() {
  local source="$1" scripts="$2" consent_variable="$3" restart="$4" answer=""
  android_sdk_ready "$source" && return 0
  local question="Install the Android SDK into $source, accepting its licences (https://developer.android.com/studio/terms)"
  if [ "${!consent_variable:-0}" != 1 ]; then
    if [ -t 0 ]; then
      printf '%s [y/N] ' "$question" >&2
      read -r answer || answer=""
    fi
    case "$answer" in
      y | Y | yes | YES) ;;
      *) die "not confirmed: $question. Answer y in a terminal, or set $consent_variable=1 to agree non-interactively." ;;
    esac
  fi
  log "android sdk: provisioning the Android SDK in $source (once; about 4.5 GB with what the first build adds)"
  docker run --rm --platform linux/amd64 -e "ANDROID_HOME=$android_sdk_dir" -v "$source:$android_sdk_dir" \
    -v "$scripts:/workflows-scripts:ro" "$android_sdk_jdk_image" \
    bash /workflows-scripts/self/smoke-android-sdk.sh ||
    die "could not provision the Android SDK in $source ($restart starts it over)"
}
