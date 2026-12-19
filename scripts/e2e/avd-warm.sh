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
# There emulator-port.sh names the device by the runner's port and the first
# 8 hex digits of the key's SHA-256 (test-<port>-<hash>), so apps with
# different keys taking turns on one runner keep a device each instead of
# rebaking one on every switch. Each device is gigabytes, so a port keeps two:
# this one and the most recently used other, by the time of the key recorded
# beside each (touched on every use; a device without one, by its directory's).
# Removing an older one only warns when it fails: the job can still run.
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

# port_devices: the names of this port's other devices, one a line: the
# family test-<port> of this name, then 8 hex digits. None for a name without
# the hash, so nothing of another shape is ever removed.
port_devices() {
  local family path other
  [[ "$name" =~ ^(.+)-[0-9a-f]{8}$ ]] || return 0
  family="${BASH_REMATCH[1]}"
  for path in "$avd_home/$family"-*.avd; do
    other="${path##*/}"
    other="${other%.avd}"
    [ -d "$path" ] && [ "$other" != "$name" ] && [[ "${other#"$family"-}" =~ ^[0-9a-f]{8}$ ]] || continue
    printf '%s\n' "$other"
  done
}

# prune_port_devices: every other device of this port but the most recently
# used one removed, its .avd, .ini and recorded key.
prune_port_devices() {
  local others other stamp newest="" newest_stamp=""
  others="$(port_devices)"
  [ -n "$others" ] || return 0
  while IFS= read -r other; do
    stamp="$avd_home/$other.workflows-key"
    [ -f "$stamp" ] || stamp="$avd_home/$other.avd"
    if [ -z "$newest" ] || [ "$stamp" -nt "$newest_stamp" ]; then
      newest="$other"
      newest_stamp="$stamp"
    fi
  done <<<"$others"
  log "avd-warm: kept $newest, this port's most recently used other device"
  while IFS= read -r other; do
    [ "$other" != "$newest" ] || continue
    if rm -rf "${avd_home:?}/$other.avd" "$avd_home/$other.ini" "$avd_home/$other.workflows-key" 2>/dev/null; then
      log "avd-warm: removed $other, an older device of this port"
    else
      warn "cannot remove the older virtual device $other under $avd_home; remove it by hand to free its disk"
    fi
  done <<<"$others"
}

if [ "$recorded" = "$WORKFLOWS_AVD_KEY" ] && [ -d "$device/snapshots/default_boot" ]; then
  touch "$marker" 2>/dev/null ||
    warn "cannot mark $name as used ($marker): the next prune may take it for an older device"
  prune_port_devices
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
prune_port_devices
log "avd-warm: $name is not warm ($why); baking it for $WORKFLOWS_AVD_KEY"
gh_output warm false
