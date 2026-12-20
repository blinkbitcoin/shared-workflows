#!/usr/bin/env bash
# Prove, on a real iOS simulator with the pinned Maestro, that the E2E ports
# reach an iOS app at launch (make test-launch-arguments; not part of check).
#
# The unit tests of app-launch.sh and maestro-suite.sh pin the exact arguments
# against fakes. What they cannot show is that real simctl and real Maestro
# deliver them into the app's NSUserDefaults, which is all React Native's
# Settings.get reads on iOS. So this builds a one-file SwiftUI app
# (test/fixtures/launch-arguments-app) that shows those values, on a simulator
# of its own, and reads them back with Maestro:
#
#   Leg 1  simctl launch with the arguments app-launch.sh builds
#          (workflows_ios_launch_arguments, a plain debug launch), read back by
#          a flow that does not relaunch.
#   Leg 2  a flow that relaunches with launchApp (clearState) and forwards the
#          ports as the consumer guide documents, run with the variables
#          maestro-suite.sh passes (workflows_maestro_port_arguments).
#   Leg 3  the mock API off: both launches leave the mock API port empty.
#
# The ports are 8081 and 8082 moved by WORKFLOWS_PORT_OFFSET=100, as runner 2
# of a Mac has them, so a value that skipped the offset shows too.
#
# Needs: Xcode with an iOS simulator runtime, jq, and Maestro at the pinned
# MAESTRO_VERSION (scripts/ci/maestro-install.sh installs it into ~/.maestro,
# or MAESTRO_DIR, whose bin/ goes first on PATH here).
# Usage: test-launch-arguments.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/../lib/common.sh"
source "$here/../lib/versions.sh"
source "$here/../lib/e2e-ports.sh"
# shellcheck source=scripts/e2e/maestro-bound.sh
source "$here/../e2e/maestro-bound.sh"

[ "$#" -eq 0 ] || die "test-launch-arguments.sh takes no arguments (got: $*)"

app_id=test.launcharguments
min_ios=17.0
fixture="$here/../../test/fixtures/launch-arguments-app"
# How long one Maestro run may take: the first one installs its driver on the
# fresh simulator, which takes a minute or two.
maestro_bound=600

export PATH="${MAESTRO_DIR:-$HOME/.maestro}/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
require_cmd xcrun maestro jq

maestro_version="$(maestro --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | sed -n 1p)" || maestro_version=""
[ "$maestro_version" = "$MAESTRO_VERSION" ] ||
  die "maestro is ${maestro_version:-of no version it would tell}, not the pinned $MAESTRO_VERSION. Install the pinned one with: bash scripts/ci/maestro-install.sh (into ~/.maestro; MAESTRO_DIR=<directory> for another place, which this script then reads too)"

unset WORKFLOWS_PORTS_RESOLVED
WORKFLOWS_METRO_PORT=8081
WORKFLOWS_MOCK_API_PORT=8082
WORKFLOWS_PORT_OFFSET=100
workflows_resolve_ports

work="$(mktemp -d "${TMPDIR:-/tmp}/launch-arguments.XXXXXX")"
device_name="launch-arguments-$$-$(date +%s)"
udid=""
# shellcheck disable=SC2329 # at_exit runs it
cleanup() {
  local status=$?
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
    xcrun simctl delete "$udid" >/dev/null 2>&1 || warn "could not delete the simulator $device_name ($udid): xcrun simctl delete $udid"
  fi
  rm -rf "$work"
  exit "$status"
}
at_exit cleanup
trap 'exit 130' INT
trap 'exit 143' TERM

group "Build the app"
app="$work/LaunchArguments.app"
mkdir -p "$app"
cp "$fixture/Info.plist" "$app/Info.plist"
arch="$(uname -m)"
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "$arch-apple-ios$min_ios-simulator" \
  -o "$app/LaunchArguments" "$fixture/LaunchArgumentsApp.swift" ||
  die "swiftc could not build $fixture/LaunchArgumentsApp.swift"
codesign --force --sign - "$app" || die "codesign could not sign $app ad hoc"
endgroup

group "Create and boot a simulator"
# The newest available iOS runtime that runs a numbered iPhone, and the
# newest numbered iPhone it runs: a runtime made for one device only (the
# iOS-27-2-iPhone19-4 kind) has none, and simctl lists neither in order.
runtimes="$(xcrun simctl list -j runtimes available)" || die "xcrun simctl could not list the runtimes"
pick="$(jq -r '
  [ .runtimes[]
    | select(.platform == "iOS" and .isAvailable)
    | { id: .identifier,
        version: (.version | split(".") | map(tonumber)),
        types: [ .supportedDeviceTypes[]
                 | select(.identifier | test("\\.iPhone-[0-9]+$"))
                 | { id: .identifier, n: (.identifier | capture("-(?<n>[0-9]+)$").n | tonumber) } ] }
    | select(.types | length > 0) ]
  | if length == 0 then empty else max_by(.version) | "\(.id) \(.types | max_by(.n) | .id)" end
' <<<"$runtimes")" || die "jq could not read the runtimes simctl listed"
[ -n "$pick" ] || die "no iOS simulator runtime with an iPhone to run it on: install one with xcodebuild -downloadPlatform iOS"
runtime="${pick%% *}"
device_type="${pick#* }"
udid="$(xcrun simctl create "$device_name" "$device_type" "$runtime")" ||
  die "xcrun simctl could not create $device_name ($device_type on $runtime)"
log "created $device_name ($udid: $device_type on $runtime)"
xcrun simctl bootstatus "$udid" -b >/dev/null || die "the simulator $device_name did not boot"
endgroup

group "Install the app"
xcrun simctl install "$udid" "$app" || die "xcrun simctl could not install $app"
endgroup

# write_flow NAME [STEP...] - a flow file for the app, its steps one per line,
# then an assertVisible of what the app shows; prints its path.
write_flow() {
  local flow="$work/$1.yaml" expected="$2"
  shift 2
  {
    printf 'appId: %s\n---\n' "$app_id"
    [ "$#" -eq 0 ] || printf '%s\n' "$@"
    printf -- '- assertVisible:\n    id: ports\n    text: "%s"\n' "$expected"
  } >"$flow"
  printf '%s\n' "$flow"
}

# run_leg NAME EXPECTED FLOW [MAESTRO_TEST_ARGUMENT...] - run FLOW on the
# simulator; on failure, die naming what the app showed instead of EXPECTED,
# read from the screen hierarchy Maestro saved when the assertion failed.
run_leg() {
  local name="$1" expected="$2" flow="$3" debug hierarchy shown=""
  shift 3
  debug="$work/debug/${flow##*/}"
  if bounded_maestro "$maestro_bound" maestro test "$flow" --platform ios --udid "$udid" --debug-output "$debug" "$@"; then
    log "$name: passed - the app showed '$expected'"
    return 0
  fi
  hierarchy="$(find "$debug" -path '*screen-hierarchy*' -name '*.json' 2>/dev/null | tail -1)" || hierarchy=""
  if [ -n "$hierarchy" ]; then
    shown="$(jq -r 'first(.. | objects | select(.attributes?["resource-id"]? == "ports") | .attributes | (.accessibilityText // .text // "")) // ""' "$hierarchy")" || shown=""
  fi
  die "$name: failed - expected '$expected', the app showed '${shown:-nothing Maestro could read}'"
}

group "Leg 1: simctl launch with app-launch.sh's arguments"
workflows_ios_launch_arguments true
log "xcrun simctl launch $udid $app_id ${launch_arguments[*]}"
xcrun simctl launch "$udid" "$app_id" "${launch_arguments[@]}" >/dev/null || die "xcrun simctl could not launch $app_id"
expected="mock=$WORKFLOWS_MOCK_API_PORT metro=$WORKFLOWS_METRO_PORT js=localhost:$WORKFLOWS_METRO_PORT"
flow="$(write_flow leg-1 "$expected")"
run_leg "Leg 1" "$expected" "$flow"
endgroup

# The consumer guide's relaunch, word for word: ${...} is Maestro's, filled
# from the -e variables, not the shell's.
# shellcheck disable=SC2016
relaunch=(
  '- launchApp:'
  '    clearState: true'
  '    arguments:'
  '      WORKFLOWS_MOCK_API_PORT: ${WORKFLOWS_MOCK_API_PORT}'
  '      WORKFLOWS_METRO_PORT: ${WORKFLOWS_METRO_PORT}'
)

group "Leg 2: a flow's launchApp forwards maestro-suite.sh's variables"
workflows_maestro_port_arguments
expected="mock=$WORKFLOWS_MOCK_API_PORT metro=$WORKFLOWS_METRO_PORT js="
flow="$(write_flow leg-2 "$expected" "${relaunch[@]}")"
run_leg "Leg 2" "$expected" "$flow" "${maestro_port_arguments[@]}"
endgroup

group "Leg 3: the mock API off leaves its port empty"
WORKFLOWS_MOCK_API_PORT=""
xcrun simctl terminate "$udid" "$app_id" >/dev/null 2>&1 || true
workflows_ios_launch_arguments true
xcrun simctl launch "$udid" "$app_id" "${launch_arguments[@]}" >/dev/null || die "xcrun simctl could not launch $app_id"
expected="mock= metro=$WORKFLOWS_METRO_PORT js=localhost:$WORKFLOWS_METRO_PORT"
flow="$(write_flow leg-3-launch "$expected")"
run_leg "Leg 3 (simctl launch)" "$expected" "$flow"
workflows_maestro_port_arguments
expected="mock= metro=$WORKFLOWS_METRO_PORT js="
flow="$(write_flow leg-3-flow "$expected" "${relaunch[@]}")"
run_leg "Leg 3 (launchApp)" "$expected" "$flow" "${maestro_port_arguments[@]}"
endgroup

log "the ports reach the app: every leg passed on $device_type, $runtime"
exit
