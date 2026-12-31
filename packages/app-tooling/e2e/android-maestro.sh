#!/usr/bin/env bash
# The whole on-device half of the Android E2E job in one file: install, wire,
# record, launch, run the suite, collect forensics. It is a single file on
# purpose - reactivecircus/android-emulator-runner executes each line of its
# `script:` input as its own `sh -c`, so multi-step shell cannot live inline.
# The suite run itself is maestro-suite.sh's, shared with ios-maestro.sh.
# Needs: emulator up, debug APK built, Metro running.
# Output: $WORKFLOWS_OUT/maestro/junit.xml, $WORKFLOWS_OUT/forensics/*
# Usage: android-maestro.sh [MAESTRO-TEST-ARGUMENTS...] (appended to `maestro test`, e.g. a
#        local `--include-tags smoke`)
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/../lib/common.sh"
source "$HERE/../lib/e2e-env.sh"
# A maestro already on PATH wins: CI's pinned install, or a developer's toolchain
# (a dev shell). ~/.maestro/bin, where maestro-install.sh puts it, is only the
# fallback, so a stale personal copy there never shadows the one the project chose.
command -v maestro >/dev/null 2>&1 || export PATH="$PATH:$HOME/.maestro/bin"
# shellcheck source=scripts/e2e/maestro-suite.sh
. "$HERE/maestro-suite.sh"
require_cmd maestro adb

prepare_maestro_suite

bash "$HERE/android-emulator.sh" prepare || die "android-emulator.sh prepare failed"
bash "$HERE/android-emulator.sh" record start || true

# Before the suite's one retry: an adb reconnect during the failed attempt drops the
# port reverses, and an app restarted without them cannot reach Metro.
workflows_before_retry() { bash "$HERE/android-emulator.sh" reverse; }

# shellcheck disable=SC2329  # invoked by the EXIT trap below
cleanup() {
  bash "$HERE/android-emulator.sh" record stop || true
  bash "$HERE/collect-forensics.sh" android || true
  workflows_run_hook WORKFLOWS_E2E_TEARDOWN_SCRIPT || true
}
at_exit cleanup

workflows_run_hook WORKFLOWS_E2E_SETUP_SCRIPT || die "WORKFLOWS_E2E_SETUP_SCRIPT failed"
bash "$HERE/app-launch.sh" android || die "app-launch.sh android failed"

# An app whose flows another program runs (test-stories.yml's stories) names it.
if [ -n "${WORKFLOWS_SUITE_COMMAND:-}" ]; then
  run_suite_command
  exit "$?"
fi

# Several self-hosted Linux runners on one machine each boot an emulator, and
# the machine's one adb server sees them all, so the runner's .env names its
# own with ANDROID_SERIAL (emulator-<port>). adb reads it itself; Maestro is
# told, as ios-maestro.sh tells it the simulator. Unset (a GitHub-hosted runner, a
# developer's machine), Maestro picks the one emulator it finds.
device=()
[ -n "${ANDROID_SERIAL:-}" ] && device=(--device "$ANDROID_SERIAL")
run_maestro_suite android Android ${device[@]+"${device[@]}"} -- "$@"
exit "$?"
