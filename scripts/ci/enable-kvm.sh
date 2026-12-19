#!/usr/bin/env bash
# Enable KVM acceleration for the Android emulator on a Linux GitHub-hosted
# runner. Guarded on GITHUB_ACTIONS+RUNNER_OS (not just `uname -s`) so this
# never touches udev rules or requires sudo on a developer's own machine by
# accident; a workflow author who wires an Android emulator job to a
# non-Linux runner still finds out (the emulator step itself will be
# catastrophically slow without KVM) but this script itself just skips.
# Set WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 to bypass the guard for deliberate
# local testing.
#
# A self-hosted runner (RUNNER_ENVIRONMENT=self-hosted) is never changed: a
# udev rule there would open /dev/kvm to every user of the machine for good,
# and its jobs have no sudo. Its setup puts the runner's user in the kvm group
# (setup-linux-runner does), so here the device is only checked, and a job
# that cannot use it fails naming that fix instead of an emulator that crawls.
# WORKFLOWS_KVM_DEVICE overrides the device's path, for the tests.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

export_sdk_dir() {
  local sdk_dir="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  [ -n "$sdk_dir" ] || die "neither ANDROID_HOME nor ANDROID_SDK_ROOT is set"
  gh_env ANDROID_SDK_DIR "$sdk_dir"
}

if [ "${WORKFLOWS_FORCE_RUNNER_SCRIPTS:-}" != "1" ] &&
   { [ "${GITHUB_ACTIONS:-}" != "true" ] || [ "${RUNNER_OS:-}" != "Linux" ]; }; then
  log "enable-kvm: not a Linux GitHub Actions runner (GITHUB_ACTIONS=${GITHUB_ACTIONS:-}, RUNNER_OS=${RUNNER_OS:-}); nothing to do, skipping"
  exit 0
fi
if [ "${RUNNER_ENVIRONMENT:-}" = "self-hosted" ]; then
  device="${WORKFLOWS_KVM_DEVICE:-/dev/kvm}"
  [ -e "$device" ] ||
    die "enable-kvm: $device is missing on this self-hosted runner: the Android emulator needs KVM (on the machine itself, or nested virtualisation turned on), and the runner's user in the kvm group"
  { [ -r "$device" ] && [ -w "$device" ]; } ||
    die "enable-kvm: this runner's user cannot use $device: add it to the device's kvm group (setup-linux-runner does), then restart the runner"
  log "enable-kvm: $device is usable on this self-hosted runner; nothing to change"
  export_sdk_dir
  exit 0
fi
require_cmd sudo udevadm

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' |
  sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm

export_sdk_dir
