#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

# The Android job's emulator console port and virtual device name, published as
# the `port` and `avd-name` outputs for both android-emulator-runner steps.
#
# A self-hosted Linux runner's .env sets WORKFLOWS_EMULATOR_PORT (5554, 5556,
# 5558, ...: scripts/runner/platform/linux.sh), so two runners on one machine
# boot two emulators side by side. The .env is the runner's process
# environment, not the `env` expression context a `with:` can read, so this
# step hands it over, the way step-timeout.sh does for the suite bound.
#
# The device name goes with the port. android-emulator-runner exports
# ANDROID_AVD_HOME=~/.android/avd before it creates or boots a device, whatever
# the runner set, so two runners of one user share that directory; the second
# emulator would refuse a device the first has booted. The port is unique on
# the machine, so the name is made from it. 5554, a GitHub-hosted runner's
# only port, keeps the action's own name `test`, which the AVD cache holds.
#
# An empty value (no .env, a GitHub-hosted runner) takes 5554 before the
# integer check sees it.
WORKFLOWS_EMULATOR_PORT="${WORKFLOWS_EMULATOR_PORT:-5554}"
require_uint WORKFLOWS_EMULATOR_PORT

# Decimal even with a leading zero, which bash would read as octal.
port=$((10#$WORKFLOWS_EMULATOR_PORT))
# The console port is even and adb takes the one after it. The range is
# android-emulator-runner's (src/input-validator.ts): it refuses anything else,
# later and without saying where the port came from.
[ $((port % 2)) -eq 0 ] ||
  die "WORKFLOWS_EMULATOR_PORT is $port, an odd number: an emulator's console port is even, and adb takes the next one"
[ "$port" -ge 5554 ] && [ "$port" -le 5584 ] ||
  die "WORKFLOWS_EMULATOR_PORT is $port, outside 5554 to 5584, the ports android-emulator-runner accepts"

if [ "$port" -eq 5554 ]; then
  avd_name='test'
else
  avd_name="test-$port"
fi

log "emulator: console port $port, virtual device $avd_name"
gh_output port "$port"
gh_output avd-name "$avd_name"
