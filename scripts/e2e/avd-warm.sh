#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

# Whether a self-hosted runner's virtual device is still warm, published as
# the `warm` output (true or false) that decides the Android job's
# `Bake AVD snapshot` step.
#
# On a GitHub-hosted runner the device comes from the Actions cache and a
# cache hit skips the bake. A self-hosted runner keeps the device on the
# machine between jobs instead, and its cache steps are skipped, so the disk
# answers: the device is warm when it was made for the same key as the cache's
# (native-cache-version, API level, arch, target) and the emulator saved its
# boot snapshot. Anything else is removed, because android-emulator-runner
# never recreates a device that exists (force-avd-creation: false): a device
# for an older API level would boot the old image, and a native-cache-version
# bump would never reach it. The key is recorded beside the device before the
# bake; a bake that saves no snapshot is caught by the snapshot check next job.
#
# The device lives under ~/.android/avd, not ANDROID_AVD_HOME: the action
# exports ANDROID_AVD_HOME=~/.android/avd before it creates or boots one,
# whatever the runner set. Run only on a self-hosted runner: a device restored
# from the cache carries no recorded key and would be thrown away.
#
# Env: WORKFLOWS_AVD_NAME (the device's name, emulator-port.sh's `avd-name`),
#      WORKFLOWS_AVD_KEY  (the AVD cache key it is made for).
require_env "WORKFLOWS_AVD_NAME:the Emulator port step's avd-name" "WORKFLOWS_AVD_KEY:the Restore AVD step's key"
name="$WORKFLOWS_AVD_NAME"
case "$name" in
  */* | . | ..) die "WORKFLOWS_AVD_NAME is '$name': a device name, not a path" ;;
  *) ;;
esac

avd_home="$HOME/.android/avd"
device="$avd_home/$name.avd"
marker="$avd_home/$name.workflows-key"
recorded=""
[ -f "$marker" ] && recorded="$(cat "$marker")"

if [ "$recorded" = "$WORKFLOWS_AVD_KEY" ] && [ -d "$device/snapshots/default_boot" ]; then
  log "avd-warm: $name is warm for $WORKFLOWS_AVD_KEY; no bake"
  gh_output warm true
  exit 0
fi

if [ -z "$recorded" ]; then
  why="no key recorded"
elif [ "$recorded" != "$WORKFLOWS_AVD_KEY" ]; then
  why="made for $recorded"
else
  why="no boot snapshot"
fi
rm -rf "${device:?}" "$avd_home/$name.ini" "$marker" 2>/dev/null ||
  die "cannot remove the virtual device $name under $avd_home ($why); remove it by hand"
mkdir -p "$avd_home"
printf '%s\n' "$WORKFLOWS_AVD_KEY" > "$marker"
log "avd-warm: $name is not warm ($why); baking it for $WORKFLOWS_AVD_KEY"
gh_output warm false
