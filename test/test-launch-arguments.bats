#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/self/test-launch-arguments.sh (make test-launch-arguments) builds a
# one-file iOS app, boots a simulator of its own and reads back with Maestro
# what the launch arguments put into the app's NSUserDefaults. Here it runs
# against fakes of xcrun, swiftc, codesign and maestro that log every call to
# one file, in order; jq is the real one. The real run is the make target's.
load test_helper

setup() {
  require_cmd jq
  source "$REPO_ROOT/scripts/lib/versions.sh"
  export CALLS="$BATS_TEST_TMPDIR/calls" FLOWS="$BATS_TEST_TMPDIR/flows"
  export RUNTIMES_JSON="$BATS_TEST_TMPDIR/runtimes.json"
  export FAKE_MAESTRO_VERSION="$MAESTRO_VERSION"
  # Maestro's own directory goes first on PATH: point it at nothing, so a real
  # ~/.maestro/bin on this machine cannot stand in for the fake.
  export MAESTRO_DIR="$BATS_TEST_TMPDIR/no-maestro"
  export TMPDIR="$BATS_TEST_TMPDIR/tmp"
  mkdir -p "$TMPDIR" "$FLOWS"
  : >"$CALLS"
  unset WORKFLOWS_PORTS_RESOLVED WORKFLOWS_PORT_OFFSET WORKFLOWS_METRO_PORT WORKFLOWS_MOCK_API_PORT
  # Two iOS 27.2 runtimes, one made for a single device with no numbered
  # iPhone, an older iOS and a newer tvOS: the pick is iOS-27-2 and its
  # newest numbered iPhone, whatever order simctl lists them in.
  cat >"$RUNTIMES_JSON" <<'JSON'
{ "runtimes": [
  { "platform": "iOS", "isAvailable": true, "version": "27.2", "identifier": "com.apple.CoreSimulator.SimRuntime.iOS-27-2",
    "supportedDeviceTypes": [
      { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-11" },
      { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-17" },
      { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro" },
      { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-9" },
      { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPad-Air" } ] },
  { "platform": "iOS", "isAvailable": true, "version": "27.2", "identifier": "com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4",
    "supportedDeviceTypes": [ { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo" } ] },
  { "platform": "iOS", "isAvailable": true, "version": "26.10", "identifier": "com.apple.CoreSimulator.SimRuntime.iOS-26-10",
    "supportedDeviceTypes": [ { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-18" } ] },
  { "platform": "tvOS", "isAvailable": true, "version": "28.0", "identifier": "com.apple.CoreSimulator.SimRuntime.tvOS-28-0",
    "supportedDeviceTypes": [ { "identifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-99" } ] }
] }
JSON
  # FAKE_XCRUN_FAIL: the start of the arguments of the one call that fails.
  stub_cmd xcrun - <<'SH'
printf 'xcrun %s\n' "$*" >>"$CALLS"
if [ -n "${FAKE_XCRUN_FAIL:-}" ] && [[ "$*" == "$FAKE_XCRUN_FAIL"* ]]; then exit 1; fi
case "$1 $2" in
  "--sdk iphonesimulator") shift 2; exec "$@" ;;
  "simctl list") cat "$RUNTIMES_JSON" ;;
  "simctl create") echo FAKE-UDID ;;
esac
exit 0
SH
  stub_cmd swiftc 'printf "swiftc %s\n" "$*" >>"$CALLS"; exit "${FAKE_SWIFTC_EXIT:-0}"'
  stub_cmd codesign 'printf "codesign %s\n" "$*" >>"$CALLS"; exit "${FAKE_CODESIGN_EXIT:-0}"'
  # FAKE_MAESTRO_FAIL: the flow that fails, leaving a screen hierarchy in which
  # the app shows FAKE_SHOWN, as real Maestro leaves one in --debug-output.
  stub_cmd maestro - <<'SH'
printf 'maestro %s\n' "$*" >>"$CALLS"
if [ "$1" = --version ]; then printf '%s\n' "$FAKE_MAESTRO_VERSION"; exit 0; fi
flow="$2" name="${2##*/}" debug=""
name="${name%.yaml}"
cp "$flow" "$FLOWS/"
while [ "$#" -gt 0 ]; do [ "$1" != --debug-output ] || debug="$2"; shift; done
if [ "$name" = "${FAKE_MAESTRO_FAIL:-}" ]; then
  mkdir -p "$debug/$name/screen-hierarchy"
  printf '{"attributes":{},"children":[{"attributes":{"resource-id":"ports","accessibilityText":"%s"},"children":[]}]}\n' "${FAKE_SHOWN:-}" \
    >"$debug/$name/screen-hierarchy/step-002-assertCondition.json"
  exit 1
fi
exit 0
SH
}

launch_test() { run bash "$REPO_ROOT/scripts/self/test-launch-arguments.sh" "$@"; }

# The calls, in order, with the temporary directory as WORK, the device's
# unique name as NAME, the checkout as REPO and the machine's architecture as ARCH.
calls() {
  sed -E -e "s#$TMPDIR/launch-arguments\.[A-Za-z0-9]+#WORK#g" -e 's#launch-arguments-[0-9]+-[0-9]+#NAME#g' \
    -e "s#$REPO_ROOT#REPO#g" -e "s#$(uname -m)-apple#ARCH-apple#g" "$CALLS"
}

no_work_left() { [ -z "$(ls -A "$TMPDIR")" ]; }

@test "the happy path builds, boots, installs, runs the three legs and cleans up, in that order" {
  launch_test
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local expected
  expected="$(
    cat <<'CALLS'
maestro --version
xcrun --sdk iphonesimulator swiftc -parse-as-library -target ARCH-apple-ios17.0-simulator -o WORK/LaunchArguments.app/LaunchArguments REPO/scripts/self/../../test/fixtures/launch-arguments-app/LaunchArgumentsApp.swift
swiftc -parse-as-library -target ARCH-apple-ios17.0-simulator -o WORK/LaunchArguments.app/LaunchArguments REPO/scripts/self/../../test/fixtures/launch-arguments-app/LaunchArgumentsApp.swift
codesign --force --sign - WORK/LaunchArguments.app
xcrun simctl list -j runtimes available
xcrun simctl create NAME com.apple.CoreSimulator.SimDeviceType.iPhone-17 com.apple.CoreSimulator.SimRuntime.iOS-27-2
xcrun simctl bootstatus FAKE-UDID -b
xcrun simctl install FAKE-UDID WORK/LaunchArguments.app
xcrun simctl launch FAKE-UDID test.launcharguments -WORKFLOWS_MOCK_API_PORT 8182 -WORKFLOWS_METRO_PORT 8181 -RCT_jsLocation localhost:8181
maestro test WORK/leg-1.yaml --platform ios --udid FAKE-UDID --debug-output WORK/debug/leg-1.yaml
maestro test WORK/leg-2.yaml --platform ios --udid FAKE-UDID --debug-output WORK/debug/leg-2.yaml -e WORKFLOWS_MOCK_API_PORT=8182 -e WORKFLOWS_METRO_PORT=8181
xcrun simctl terminate FAKE-UDID test.launcharguments
xcrun simctl launch FAKE-UDID test.launcharguments -WORKFLOWS_METRO_PORT 8181 -RCT_jsLocation localhost:8181
maestro test WORK/leg-3-launch.yaml --platform ios --udid FAKE-UDID --debug-output WORK/debug/leg-3-launch.yaml
maestro test WORK/leg-3-flow.yaml --platform ios --udid FAKE-UDID --debug-output WORK/debug/leg-3-flow.yaml -e WORKFLOWS_MOCK_API_PORT= -e WORKFLOWS_METRO_PORT=8181
xcrun simctl shutdown FAKE-UDID
xcrun simctl delete FAKE-UDID
CALLS
  )"
  [ "$(calls)" = "$expected" ] || fail "calls:
$(calls)"
  no_work_left || fail "the temporary directory was left: $(ls -A "$TMPDIR")"
  local phase
  for phase in "Build the app" "Create and boot a simulator" "Install the app" \
    "Leg 1: simctl launch with app-launch.sh's arguments" \
    "Leg 2: a flow's launchApp forwards maestro-suite.sh's variables" \
    "Leg 3: the mock API off leaves its port empty"; do
    traced "$output" "$phase" || fail "phase not traced: $phase
$output"
  done
  contains "$output" "every leg passed on com.apple.CoreSimulator.SimDeviceType.iPhone-17" || fail "output: $output"
}

@test "leg 1 only asserts, and legs 2 and 3 relaunch exactly as the consumer guide documents" {
  launch_test
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local leg1
  leg1="$(cat "$FLOWS/leg-1.yaml")"
  [ "$leg1" = 'appId: test.launcharguments
---
- assertVisible:
    id: ports
    text: "mock=8182 metro=8181 js=localhost:8181"' ] || fail "leg 1 flow: $leg1"
  local relaunch='- launchApp:
    clearState: true
    arguments:
      WORKFLOWS_MOCK_API_PORT: ${WORKFLOWS_MOCK_API_PORT}
      WORKFLOWS_METRO_PORT: ${WORKFLOWS_METRO_PORT}'
  [ "$(cat "$FLOWS/leg-2.yaml")" = "appId: test.launcharguments
---
$relaunch
- assertVisible:
    id: ports
    text: \"mock=8182 metro=8181 js=\"" ] || fail "leg 2 flow: $(cat "$FLOWS/leg-2.yaml")"
  contains "$(cat "$FLOWS/leg-3-launch.yaml")" 'text: "mock= metro=8181 js=localhost:8181"' || fail "leg 3 launch: $(cat "$FLOWS/leg-3-launch.yaml")"
  not_contains "$(cat "$FLOWS/leg-3-launch.yaml")" launchApp || fail "leg 3's simctl launch relaunched"
  contains "$(cat "$FLOWS/leg-3-flow.yaml")" "$relaunch" || fail "leg 3 flow: $(cat "$FLOWS/leg-3-flow.yaml")"
  contains "$(cat "$FLOWS/leg-3-flow.yaml")" 'text: "mock= metro=8181 js="' || fail "leg 3 flow: $(cat "$FLOWS/leg-3-flow.yaml")"
}

@test "a missing tool stops it before anything is built" {
  rm -f "$BATS_TEST_TMPDIR/stub-bin/maestro"
  PATH="$BATS_TEST_TMPDIR/stub-bin:/usr/bin:/bin" launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "missing command: maestro" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "it went on: $(calls)"
}

@test "a Maestro that is not the pinned version stops it, naming how to install the pinned one" {
  FAKE_MAESTRO_VERSION=1.39.0 launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "maestro is 1.39.0, not the pinned $MAESTRO_VERSION" || fail "output: $output"
  contains "$output" "bash scripts/ci/maestro-install.sh" || fail "no install hint: $output"
  [ "$(calls)" = "maestro --version" ] || fail "it went on: $(calls)"
  FAKE_MAESTRO_VERSION="not a version" launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "maestro is of no version it would tell" || fail "output: $output"
}

@test "Maestro's own directory goes first on PATH" {
  mkdir -p "$MAESTRO_DIR/bin"
  printf '#!/bin/bash\necho 0.0.1\n' >"$MAESTRO_DIR/bin/maestro"
  as_fakes "$MAESTRO_DIR/bin/maestro"
  launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "maestro is 0.0.1" || fail "the fake on PATH was used, not MAESTRO_DIR's: $output"
}

@test "it takes no arguments" {
  launch_test --udid X
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "takes no arguments (got: --udid X)" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "it went on: $(calls)"
}

@test "a failing build stops before any simulator exists, and leaves no temporary directory" {
  FAKE_SWIFTC_EXIT=1 launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "swiftc could not build" || fail "output: $output"
  not_contains "$(calls)" "simctl" || fail "a simulator was touched: $(calls)"
  no_work_left || fail "the temporary directory was left"
  FAKE_CODESIGN_EXIT=1 launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "codesign could not sign" || fail "output: $output"
  no_work_left || fail "the temporary directory was left"
}

@test "no runtime with an iPhone, or one simctl will not list, stops before a device is created" {
  printf '{"runtimes":[{"platform":"iOS","isAvailable":true,"version":"27.2","identifier":"x","supportedDeviceTypes":[{"identifier":"a.iPhone-Duo"}]}]}\n' >"$RUNTIMES_JSON"
  launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "no iOS simulator runtime with an iPhone" || fail "output: $output"
  contains "$output" "xcodebuild -downloadPlatform iOS" || fail "no fix: $output"
  not_contains "$(calls)" "simctl create" || fail "a device was created: $(calls)"
  printf 'not json\n' >"$RUNTIMES_JSON"
  launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "jq could not read the runtimes" || fail "output: $output"
  : >"$CALLS"
  FAKE_XCRUN_FAIL="simctl list" launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "xcrun simctl could not list the runtimes" || fail "output: $output"
  not_contains "$(calls)" "simctl delete" || fail "deleted a device it never created: $(calls)"
}

@test "each failing simctl step stops it, and a device it created is still shut down and deleted" {
  local step message
  while IFS='|' read -r step message; do
    : >"$CALLS"
    FAKE_XCRUN_FAIL="$step" launch_test
    [ "$status" -eq 1 ] || fail "$step: status $status: $output"
    contains "$output" "$message" || fail "$step: output: $output"
    no_work_left || fail "$step: the temporary directory was left"
    if [ "$step" = "simctl create" ]; then
      not_contains "$(calls)" "simctl delete" || fail "deleted a device it never created: $(calls)"
    else
      [ "$(calls | tail -2)" = "xcrun simctl shutdown FAKE-UDID
xcrun simctl delete FAKE-UDID" ] || fail "$step: the device was not cleaned up: $(calls)"
    fi
  done <<'STEPS'
simctl create|xcrun simctl could not create launch-arguments-
simctl bootstatus|did not boot
simctl install|xcrun simctl could not install
simctl launch|xcrun simctl could not launch test.launcharguments
STEPS
}

@test "a failing leg names what the app showed, stops there, and the device is still deleted" {
  FAKE_MAESTRO_FAIL=leg-3-flow FAKE_SHOWN="mock=undefined metro=8181 js=" launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "Leg 3 (launchApp): failed - expected 'mock= metro=8181 js=', the app showed 'mock=undefined metro=8181 js='" ||
    fail "output: $output"
  contains "$output" "Leg 3 (simctl launch): passed" || fail "output: $output"
  [ "$(calls | tail -2)" = "xcrun simctl shutdown FAKE-UDID
xcrun simctl delete FAKE-UDID" ] || fail "the device was not cleaned up: $(calls)"
  no_work_left || fail "the temporary directory was left"
  : >"$CALLS"
  FAKE_MAESTRO_FAIL=leg-1 FAKE_SHOWN="mock= metro= js=" launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "Leg 1: failed - expected 'mock=8182 metro=8181 js=localhost:8181', the app showed 'mock= metro= js='" || fail "output: $output"
  not_contains "$(calls)" "leg-2" || fail "it ran on after a failed leg: $(calls)"
}

@test "a leg that fails before Maestro saves a screen says it could not read the app" {
  stub_cmd maestro 'printf "maestro %s\n" "$*" >>"$CALLS"; [ "$1" != --version ] || { echo "$FAKE_MAESTRO_VERSION"; exit 0; }; exit 1'
  launch_test
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "Leg 1: failed - expected 'mock=8182 metro=8181 js=localhost:8181', the app showed 'nothing Maestro could read'" ||
    fail "output: $output"
}

@test "a device simctl will not delete is named, and the run's own status kept" {
  FAKE_XCRUN_FAIL="simctl delete" launch_test
  [ "$status" -eq 0 ] || fail "a failed delete after a passing run changed the status to $status: $output"
  contains "$output" "could not delete the simulator" || fail "output: $output"
  contains "$output" "xcrun simctl delete FAKE-UDID" || fail "no fix: $output"
}

@test "a Maestro that prints thousands of numbers is read at its first one" {
  # More than a pipe holds (64 KiB) of numbers: a `| head -1` leaves grep writing
  # into a closed pipe, and `|| maestro_version=""` then calls it of no version.
  awk -v pin="$MAESTRO_VERSION" 'BEGIN { print pin; for (i = 0; i < 20000; i++) print "9.9.9" }' > "$BATS_TEST_TMPDIR/versions"
  export VERSIONS="$BATS_TEST_TMPDIR/versions"
  stub_cmd maestro 'printf "maestro %s\n" "$*" >>"$CALLS"; [ "$1" != --version ] || cat "$VERSIONS"; exit 0'
  launch_test
  [ "$status" -eq 0 ] || fail "status $status: $output"
}
