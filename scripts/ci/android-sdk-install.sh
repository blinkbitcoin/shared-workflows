#!/usr/bin/env bash
# Installs Android SDK packages, retrying a download that lands corrupt.
#
# ReactiveCircus/android-emulator-runner installs the packages it needs itself
# and has no retry, so one bad download takes the whole Android E2E job down
# before Maestro ever runs ("An error occurred while preparing SDK package
# Android Emulator: Error on ZipFile unknown archive", then adb failing to
# reach an emulator that never started). Pre-installing here makes the action's
# own sdkmanager call a no-op - it skips a package already at the current
# revision, the same property the system-image cache in test-e2e.yml relies on - so
# a corrupt archive costs a retry instead of the job.
#
# On a self-hosted runner (RUNNER_ENVIRONMENT=self-hosted, unless
# WORKFLOWS_FORCE_RUNNER_SCRIPTS=1), every runner on the machine shares one SDK,
# and sdkmanager takes no lock: two jobs installing at once share its
# download directories, and one's purge below deletes the other's download in
# flight. There the installs and purges run holding flock on
# <sdk>/.workflows-sdk.lock, and, with WORKFLOWS_ANDROID_API_LEVEL set, also
# install under it what android-emulator-runner will ask for: emulator,
# system-images;android-<api>;<WORKFLOWS_ANDROID_TARGET>;<WORKFLOWS_ANDROID_ARCH>,
# platform-tools and platforms;android-<api>. The action's own unlocked
# sdkmanager calls then find them current and do nothing. GitHub-hosted
# runners, whose SDK is the job's alone, take no lock and install only what
# they are asked for.
#
# Usage: android-sdk-install.sh <sdk-package>...   (ANDROID_SDK_RETRIES: 2)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

# Exit 2, not die's 1: a call that names no package is the caller's bug, not a
# failed install, and the two must be distinguishable from a workflow step.
[ "$#" -gt 0 ] || { printf '::error::usage: %s <sdk-package>...\n' "$0" >&2; exit 2; }

retries="${ANDROID_SDK_RETRIES:-2}"
sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$sdk_root" ] || die "neither ANDROID_HOME nor ANDROID_SDK_ROOT is set"

# sdkmanager is not on PATH on the GitHub runners - it ships inside the SDK
# itself, and which directory holds it depends on how the SDK was laid down
# (cmdline-tools/latest on the hosted images, a versioned sibling or the
# retired tools/bin elsewhere). Resolve it here: a missing binary is a broken
# runner image, not a bad download, so it must fail loudly instead of being
# retried - a bare `sdkmanager` dies with "command not found" in milliseconds
# and the retry loop buries the cause.
sdkmanager=""
for candidate in "$sdk_root"/cmdline-tools/latest/bin/sdkmanager \
  "$sdk_root"/cmdline-tools/*/bin/sdkmanager \
  "$sdk_root"/tools/bin/sdkmanager; do
  if [ -x "$candidate" ]; then
    sdkmanager="$candidate"
    break
  fi
done
[ -n "$sdkmanager" ] || die "no sdkmanager under $sdk_root (looked in cmdline-tools/*/bin and tools/bin)"

packages=("$@")
if [ "${WORKFLOWS_FORCE_RUNNER_SCRIPTS:-}" != "1" ] && [ "${RUNNER_ENVIRONMENT:-}" = "self-hosted" ]; then
  api="${WORKFLOWS_ANDROID_API_LEVEL:-}"
  if [ -n "$api" ]; then
    require_env WORKFLOWS_ANDROID_TARGET:"android-emulator-runner's target, from the step's env in test-e2e.yml" \
      WORKFLOWS_ANDROID_ARCH:"android-emulator-runner's arch, from the step's env in test-e2e.yml"
    for package in emulator "system-images;android-$api;$WORKFLOWS_ANDROID_TARGET;$WORKFLOWS_ANDROID_ARCH" \
      platform-tools "platforms;android-$api"; do
      case " ${packages[*]} " in *" $package "*) ;; *) packages+=("$package") ;; esac
    done
  fi
  command -v flock >/dev/null 2>&1 ||
    die "flock is not on this self-hosted runner's PATH: it keeps two jobs from installing into the machine's one Android SDK at once. Install util-linux (setup-linux-runner does)"
  lock="$sdk_root/.workflows-sdk.lock"
  # Held on file descriptor 9 until this script exits, so every install and
  # purge below runs under it.
  exec 9>>"$lock" || die "could not open the shared Android SDK's lock $lock"
  log "taking the shared Android SDK's lock ($lock): a job installing into it makes this one wait"
  flock 9 || die "could not take the shared Android SDK's lock $lock"
fi

group "Install Android SDK packages (${packages[*]})"
attempt=0
while :; do
  # --channel=0 (stable) is what the action asks for, so the revision resolved
  # here is the one it then finds installed. stdin is closed so an unaccepted
  # license fails instead of waiting for a prompt that will never come; stdout
  # is dropped (progress bars only) and stderr kept - that is where sdkmanager
  # reports the archive it could not read.
  if "$sdkmanager" --install "${packages[@]}" --channel=0 < /dev/null > /dev/null; then
    printf 'Installed: %s\n' "${packages[*]}"
    endgroup
    exit 0
  fi

  if [ "$attempt" -ge "$retries" ]; then
    die "sdkmanager could not install '${packages[*]}' in $((attempt + 1)) attempts"
  fi
  attempt=$((attempt + 1))

  # The half-written archive is cached and replayed, so every later attempt
  # fails identically until the cache is gone.
  rm -rf "$sdk_root/.downloadIntermediates" "$HOME/.android/cache"
  log "sdkmanager failed; purged the download cache, retry $attempt of $retries"
done
