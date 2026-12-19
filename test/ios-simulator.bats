#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/ios-simulator.sh: every subcommand the iOS end-to-end job runs
# against the simulator - pick, wait, install, record start|stop, shutdown - and
# the usage refusals for anything else. Covered: which simulator pick prefers
# and where it records the choice, install from a bundle and from a tar and its
# URL-scheme pre-approval, the recording and the unified log that runs beside
# it, and each refusal (no xcrun, no plutil, no simulator, no bundle). With
# WORKFLOWS_SIM_NAME set, pick takes that device alone, booted or not, and
# refuses naming it when it is missing.
# What the unified-log predicate matches is e2e-ios.bats' question: it
# is a function of scripts/lib/e2e-ios.sh.
#
# xcrun and plutil are stubbed. xcrun records its arguments, answers the device
# list from STUB_DEVICES and, for the two long-running commands, sleeps so the
# script has a real pid to signal. plutil answers from STUB_BUNDLE_ID and
# STUB_URL_TYPES and fails like plutil does on a missing key.
load test_helper

SCRIPT="$REPO_ROOT/scripts/e2e/ios-simulator.sh"

setup() {
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out"
  export GITHUB_ENV="$BATS_TEST_TMPDIR/ghenv"
  : > "$GITHUB_ENV"
  mkdir -p "$WORKFLOWS_OUT"
  export WORKFLOWS_SIM_UDID=SIM-UDID
  unset WORKFLOWS_SIM_NAME
  export WORKFLOWS_APP_ID=com.example.app
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"name":"App","scheme":"myapp","ios":{"bundleIdentifier":"com.example.app"}}\n' > "$EXPO_CONFIG_JSON"
  app="$BATS_TEST_TMPDIR/App.app"
  mkdir -p "$app"
  : > "$app/Info.plist"
  bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  CALLS="$BATS_TEST_TMPDIR/calls"
  export CALLS
  : > "$CALLS"
  cat > "$bin/xcrun" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$CALLS"
case "\$*" in
  # Like simctl and log stream: catch SIGINT and exit cleanly. Not
  # \`exec sleep\`, and not a bash trap: a background job of a non-interactive
  # shell starts with SIGINT ignored, which sleep keeps and bash may not undo,
  # so the stop's interrupt was never seen and the tests waited out the sleep.
  # It notes when its handler is in, so a test can stop it only after that.
  *recordVideo*|*"log stream"*) exec perl -e '\$SIG{INT} = sub { exit 0 }; open my \$f, ">>", "$CALLS.ready"; print \$f "ready\\n"; close \$f; sleep 30' ;;
  "simctl list -j devices available") none='{"devices":{}}'; printf '%s\n' "\${STUB_DEVICES:-\$none}" ;;
  "simctl list devices available") printf 'the plain device list\n' ;;
  "simctl boot "*|"simctl bootstatus "*|"simctl shutdown "*) exit "\${STUB_SIMCTL_STATUS:-0}" ;;
esac
STUB
  # plutil stub: answers the two extracts the script makes from the test's
  # STUB_BUNDLE_ID / STUB_URL_TYPES, and fails like plutil does on a missing key.
  cat > "$bin/plutil" <<'STUB'
#!/usr/bin/env bash
case "$2" in
  CFBundleIdentifier) [ -n "${STUB_BUNDLE_ID:-}" ] || exit 1; printf '%s\n' "$STUB_BUNDLE_ID" ;;
  CFBundleURLTypes) [ -n "${STUB_URL_TYPES:-}" ] || exit 1; printf '%s\n' "$STUB_URL_TYPES" ;;
  *) exit 1 ;;
esac
STUB
  chmod +x "$bin/xcrun" "$bin/plutil"
  PATH="$bin:$PATH"
  export PATH
  export STUB_BUNDLE_ID=com.example.app
}

sim() { bash "$REPO_ROOT/scripts/e2e/ios-simulator.sh" "$@"; }

install_app() { run bash "$REPO_ROOT/scripts/e2e/ios-simulator.sh" install "${1:-$app}"; }

approval() { # <scheme>
  printf 'simctl spawn SIM-UDID defaults write com.apple.launchservices.schemeapproval com.apple.CoreSimulator.CoreSimulatorBridge-->%s -string com.example.app' "$1"
}

# A device list in simctl's shape, from "udid:name:state" triples, all on the
# pinned iOS SDK's runtime; with RUNTIME set, on that one instead.
devices() {
  local entry udid name state rows="" pinned
  pinned="$(. "$REPO_ROOT/scripts/lib/versions.sh" && printf '%s' "${IOS_SDK_VERSION//./-}")"
  for entry in "$@"; do
    IFS=: read -r udid name state <<< "$entry"
    rows="$rows${rows:+,}{\"udid\":\"$udid\",\"name\":\"$name\",\"state\":\"$state\",\"isAvailable\":true}"
  done
  printf '{"devices":{"com.apple.CoreSimulator.SimRuntime.%s":[%s]}}' "${RUNTIME:-iOS-$pinned}" "$rows"
}

# A PATH holding only the named tools, linked from the real PATH, plus any
# stubs from this file's bin directory named with a "stub:" prefix. A stub
# needs bash on the PATH too: it starts with `#!/usr/bin/env bash`.
only_path() {
  local only="$BATS_TEST_TMPDIR/only" tool
  mkdir -p "$only"
  for tool in "$@"; do
    case "$tool" in
      stub:*) ln -sf "$bin/${tool#stub:}" "$only/${tool#stub:}" ;;
      *) ln -sf "$(command -v "$tool")" "$only/$tool" ;;
    esac
  done
  printf '%s\n' "$only"
}

# --- pick --------------------------------------------------------------------

@test "pick prefers a booted iPhone, and records it everywhere the later steps read it" {
  export STUB_DEVICES
  STUB_DEVICES="$(devices "NEW-1:iPhone 16:Shutdown" "OLD-1:iPhone 11:Booted" "PAD-1:iPad Pro:Booted")"
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/github-output"
  : > "$GITHUB_OUTPUT"
  export GITHUB_OUTPUT
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: iPhone 11 (OLD-1)" || fail "did not prefer the booted iPhone: $output"
  [ "$(cat "$WORKFLOWS_OUT/sim-udid")" = "OLD-1" ] || fail "sim-udid holds: $(cat "$WORKFLOWS_OUT/sim-udid")"
  grep -qx "udid=OLD-1" "$GITHUB_OUTPUT" || fail "no udid step output: $(cat "$GITHUB_OUTPUT")"
  grep -qx "WORKFLOWS_SIM_UDID=OLD-1" "$GITHUB_ENV" || fail "no WORKFLOWS_SIM_UDID for later steps: $(cat "$GITHUB_ENV")"
  grep -qx "simctl boot OLD-1" "$CALLS" || fail "the chosen simulator was not booted: $(cat "$CALLS")"
  traced "$output" "Boot simulator" || fail "the boot was not timed: $output"
}

@test "with none booted, pick prefers an iPhone 15 or later over an older one" {
  export STUB_DEVICES
  STUB_DEVICES="$(devices "OLD-1:iPhone 11:Shutdown" "PAD-1:iPad Pro:Booted" "NEW-1:iPhone 16 Pro:Shutdown")"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: iPhone 16 Pro (NEW-1)" || fail "did not prefer the recent iPhone: $output"
  grep -qx "simctl boot NEW-1" "$CALLS" || fail "calls: $(cat "$CALLS")"
}

@test "with only older iPhones, pick takes the first of them" {
  export STUB_DEVICES
  STUB_DEVICES="$(devices "PAD-1:iPad Pro:Shutdown" "OLD-1:iPhone 11:Shutdown" "OLD-2:iPhone 12:Shutdown")"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: iPhone 11 (OLD-1)" || fail "did not fall back to an older iPhone: $output"
}

@test "pick without GITHUB_OUTPUT prints the udid output on standard output" {
  export STUB_DEVICES
  STUB_DEVICES="$(devices "NEW-1:iPhone 16:Shutdown")"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "udid=NEW-1" || fail "no udid line outside a runner: $output"
}

@test "a simulator that is already booted does not fail pick" {
  # simctl boot fails on a booted device; that is the state pick wants.
  export STUB_DEVICES STUB_SIMCTL_STATUS=149
  STUB_DEVICES="$(devices "NEW-1:iPhone 16:Booted")"
  run sim pick
  [ "$status" -eq 0 ] || fail "a failed boot failed pick: status $status; output: $output"
  grep -qx "simctl boot NEW-1" "$CALLS" || fail "calls: $(cat "$CALLS")"
}

@test "a machine with no iPhone simulator is refused, and the device list is shown" {
  export STUB_DEVICES
  STUB_DEVICES="$(devices "PAD-1:iPad Pro:Booted")"
  run sim pick
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::no available iPhone simulator on iOS" || fail "output: $output"
  contains "$output" "the plain device list" || fail "the device list was not shown: $output"
  [ ! -f "$WORKFLOWS_OUT/sim-udid" ] || fail "a udid was recorded: $(cat "$WORKFLOWS_OUT/sim-udid")"
  ! grep -q "simctl boot" "$CALLS" || fail "something was booted: $(cat "$CALLS")"
}

@test "pick takes only the pinned iOS SDK's runtime: an iPhone booted on an older iOS is passed over" {
  local pinned older newer
  pinned="$(. "$REPO_ROOT/scripts/lib/versions.sh" && printf '%s' "${IOS_SDK_VERSION//./-}")"
  older="$(RUNTIME=iOS-1-0 devices "OLD-1:iPhone 16:Booted")"
  newer="$(RUNTIME="iOS-$pinned-1" devices "NEW-1:iPhone 16:Shutdown")"
  export STUB_DEVICES
  STUB_DEVICES="$(jq -cn --argjson a "$older" --argjson b "$newer" '{devices: ($a.devices + $b.devices)}')"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: iPhone 16 (NEW-1)" || fail "a patch of the pinned runtime counts, an older one does not: $output"
}

@test "with iPhones only on an older iOS, pick is refused naming the runtime it needs" {
  export STUB_DEVICES
  STUB_DEVICES="$(RUNTIME=iOS-1-0 devices "OLD-1:iPhone 16:Booted")"
  run sim pick
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "the pinned iOS SDK's runtime (com.apple.CoreSimulator.SimRuntime.iOS-" || fail "output: $output"
  contains "$output" "setup/ios.sh --boot" || fail "output: $output"
}

@test "with WORKFLOWS_SIM_NAME, pick takes that device even when another iPhone is booted" {
  export STUB_DEVICES WORKFLOWS_SIM_NAME=mac-one-2
  STUB_DEVICES="$(devices "OTHER-1:mac-one-1:Booted" "NEW-1:iPhone 16:Booted" "MINE-1:mac-one-2:Shutdown")"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: mac-one-2 (MINE-1)" || fail "did not take the named simulator: $output"
  [ "$(cat "$WORKFLOWS_OUT/sim-udid")" = "MINE-1" ] || fail "sim-udid holds: $(cat "$WORKFLOWS_OUT/sim-udid")"
  grep -qx "simctl boot MINE-1" "$CALLS" || fail "the named simulator was not booted: $(cat "$CALLS")"
  ! grep -q "simctl boot OTHER-1\|simctl boot NEW-1" "$CALLS" || fail "another runner's simulator was booted: $(cat "$CALLS")"
}

@test "with WORKFLOWS_SIM_NAME naming no available device, pick is refused naming it, and falls back to none" {
  export STUB_DEVICES WORKFLOWS_SIM_NAME=mac-one-3
  STUB_DEVICES="$(devices "NEW-1:iPhone 16:Booted" "OTHER-1:mac-one-1:Shutdown")"
  run sim pick
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "no available simulator named 'mac-one-3' on iOS" || fail "output: $output"
  contains "$output" "the plain device list" || fail "the device list was not shown: $output"
  [ ! -f "$WORKFLOWS_OUT/sim-udid" ] || fail "a udid was recorded: $(cat "$WORKFLOWS_OUT/sim-udid")"
  ! grep -q "simctl boot" "$CALLS" || fail "something was booted: $(cat "$CALLS")"
}

@test "an empty WORKFLOWS_SIM_NAME picks as if it were unset" {
  export STUB_DEVICES WORKFLOWS_SIM_NAME=
  STUB_DEVICES="$(devices "NEW-1:iPhone 16:Shutdown" "OLD-1:iPhone 11:Booted")"
  run sim pick
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Using simulator: iPhone 11 (OLD-1)" || fail "did not pick as before: $output"
}

@test "with WORKFLOWS_SIM_NAME, a device of that name on an older iOS is passed over" {
  export STUB_DEVICES WORKFLOWS_SIM_NAME=mac-one-2
  STUB_DEVICES="$(RUNTIME=iOS-1-0 devices "OLD-1:mac-one-2:Booted")"
  run sim pick
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "no available simulator named 'mac-one-2' on iOS" || fail "output: $output"
  contains "$output" "the pinned iOS SDK's runtime (com.apple.CoreSimulator.SimRuntime.iOS-" || fail "output: $output"
}

@test "a runner without xcrun is refused before any subcommand runs" {
  local only
  only="$(only_path dirname mkdir jq)"
  run env PATH="$only" "$BASH" "$SCRIPT" pick
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::missing command: xcrun" || fail "output: $output"
}

# --- wait ----------------------------------------------------------------

@test "wait blocks on the picked simulator's boot, read from the recorded udid" {
  unset WORKFLOWS_SIM_UDID
  printf 'PICKED-1\n' > "$WORKFLOWS_OUT/sim-udid"
  run sim wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -qx "simctl bootstatus PICKED-1 -b" "$CALLS" || fail "calls: $(cat "$CALLS")"
  traced "$output" "Wait for the simulator to finish booting" || fail "the wait was not timed: $output"
}

@test "wait fails when the simulator never finishes booting" {
  STUB_SIMCTL_STATUS=3 run sim wait
  [ "$status" -eq 3 ] || fail "expected bootstatus's exit 3, got $status: $output"
}

@test "wait before pick names the missing step" {
  unset WORKFLOWS_SIM_UDID
  run sim wait
  contains "$output" "::error::no simulator selected - run ios-simulator.sh pick first" || fail "output: $output"
}

# A failing `$(...)` inside a command's arguments does not stop a `set -e`
# script: before this was fixed, each subcommand below printed the error and
# then called simctl with an empty udid anyway, and its status was simctl's.
@test "wait before pick fails, and never calls simctl with an empty udid" {
  unset WORKFLOWS_SIM_UDID
  run sim wait
  [ "$status" -ne 0 ] || fail "wait before pick succeeded: $output"
  [ ! -s "$CALLS" ] || fail "simctl ran without a simulator: $(cat "$CALLS")"
}

@test "install before pick fails before installing anything" {
  unset WORKFLOWS_SIM_UDID
  install_app
  [ "$status" -ne 0 ] || fail "install before pick succeeded: $output"
  contains "$output" "no simulator selected" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "simctl ran without a simulator: $(cat "$CALLS")"
}

@test "record start before pick fails, and starts no recording" {
  unset WORKFLOWS_SIM_UDID
  run sim record start
  [ "$status" -ne 0 ] || fail "record start before pick succeeded: $output"
  contains "$output" "no simulator selected" || fail "output: $output"
  not_contains "$output" "recording to" || fail "it claimed a recording: $output"
  [ ! -e "$WORKFLOWS_OUT/ios-record.pid" ] && [ ! -e "$WORKFLOWS_OUT/ios-unified-log.pid" ] ||
    fail "a pid file was written: $(ls "$WORKFLOWS_OUT")"
  sleep 0.2
  [ ! -s "$CALLS" ] || fail "simctl ran without a simulator: $(cat "$CALLS")"
}

# --- install -------------------------------------------------------------
#
# install pre-approves every URL scheme the app declares, so `simctl openurl`
# never raises iOS's "Open in <app>?" alert. That alert is what killed the
# XCTest driver mid-suite (run 36049645029 in react-native-mobile-template) and
# queued unanswerable alerts for the retry; these cases pin that each declared
# scheme gets its approval, and that an app with none is not an error.

@test "install pre-approves every scheme across every URL type" {
  export STUB_URL_TYPES='[{"CFBundleURLSchemes":["myapp","com.example.app"]},{"CFBundleURLSchemes":["exp+my-app"]}]'
  install_app
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -qx "simctl install SIM-UDID $app" "$CALLS" || fail "app not installed: $(cat "$CALLS")"
  for scheme in myapp com.example.app exp+my-app; do
    grep -qxF "$(approval "$scheme")" "$CALLS" || fail "no approval for $scheme: $(cat "$CALLS")"
  done
  [ "$(grep -c schemeapproval "$CALLS")" -eq 3 ] || fail "expected 3 approvals: $(cat "$CALLS")"
  contains "$output" "pre-approved URL schemes for com.example.app: myapp com.example.app exp+my-app" ||
    fail "output: $output"
  traced "$output" "Install app on simulator" || fail "the install was not timed: $output"
}

# Approving before installing would be approving for an app LaunchServices has
# never seen; the order is part of the fix.
@test "the approvals are written after the install" {
  export STUB_URL_TYPES='[{"CFBundleURLSchemes":["myapp"]}]'
  install_app
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(sed -n 1p "$CALLS")" = "simctl install SIM-UDID $app" ] || fail "calls: $(cat "$CALLS")"
  [ "$(sed -n 2p "$CALLS")" = "$(approval myapp)" ] || fail "calls: $(cat "$CALLS")"
}

@test "an app with no URL types installs and writes no approval" {
  unset STUB_URL_TYPES
  install_app
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  ! grep -q schemeapproval "$CALLS" || fail "wrote an approval: $(cat "$CALLS")"
  contains "$output" "declares no URL schemes" || fail "output: $output"
}

@test "a URL type without schemes is skipped, not an error" {
  export STUB_URL_TYPES='[{"CFBundleURLName":"no-schemes"},{"CFBundleURLSchemes":["myapp"]}]'
  install_app
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep -c schemeapproval "$CALLS")" -eq 1 ] || fail "expected 1 approval: $(cat "$CALLS")"
  grep -qxF "$(approval myapp)" "$CALLS" || fail "calls: $(cat "$CALLS")"
}

@test "an Info.plist without a bundle id fails the install step" {
  unset STUB_BUNDLE_ID
  export STUB_URL_TYPES='[{"CFBundleURLSchemes":["myapp"]}]'
  install_app
  [ "$status" -ne 0 ] || fail "a missing bundle id passed; output: $output"
  contains "$output" "no CFBundleIdentifier" || fail "output: $output"
  ! grep -q schemeapproval "$CALLS" || fail "wrote an approval: $(cat "$CALLS")"
}

# The CI path: build-ios.yml ships the app as a tar, and the approval has to
# read the Info.plist of the extracted copy, not the tar.
@test "an app installed from a tar is pre-approved from the extracted bundle" {
  export STUB_URL_TYPES='[{"CFBundleURLSchemes":["myapp"]}]'
  tar -C "$BATS_TEST_TMPDIR" -cf "$BATS_TEST_TMPDIR/app.tar" App.app
  install_app "$BATS_TEST_TMPDIR/app.tar"
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -qx "simctl install SIM-UDID $WORKFLOWS_OUT/app/App.app" "$CALLS" || fail "calls: $(cat "$CALLS")"
  grep -qxF "$(approval myapp)" "$CALLS" || fail "calls: $(cat "$CALLS")"
}

@test "installing from a tar replaces what an earlier install extracted" {
  mkdir -p "$WORKFLOWS_OUT/app/Old.app"
  tar -C "$BATS_TEST_TMPDIR" -cf "$BATS_TEST_TMPDIR/app.tar" App.app
  install_app "$BATS_TEST_TMPDIR/app.tar"
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ ! -e "$WORKFLOWS_OUT/app/Old.app" ] || fail "the earlier extraction survived"
  contains "$output" "installed $WORKFLOWS_OUT/app/App.app" || fail "output: $output"
}

@test "install without a path is a usage error" {
  run sim install
  [ "$status" -ne 0 ] || fail "install with no path passed: $output"
  contains "$output" "usage: ios-simulator.sh install <app.tar|App.app>" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "xcrun was called: $(cat "$CALLS")"
}

@test "install of a path that does not exist is refused, naming it" {
  run sim install "$BATS_TEST_TMPDIR/missing.tar"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::no such app bundle or tar: $BATS_TEST_TMPDIR/missing.tar" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "xcrun was called: $(cat "$CALLS")"
}

@test "a tar with no .app at its top is refused, naming the tar" {
  mkdir -p "$BATS_TEST_TMPDIR/pack/Payload"
  : > "$BATS_TEST_TMPDIR/pack/Payload/readme"
  tar -C "$BATS_TEST_TMPDIR/pack" -cf "$BATS_TEST_TMPDIR/empty.tar" Payload
  run sim install "$BATS_TEST_TMPDIR/empty.tar"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::no .app inside $BATS_TEST_TMPDIR/empty.tar" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "xcrun was called: $(cat "$CALLS")"
}

@test "an install on a runner without plutil is refused after the install, before any approval" {
  local only
  only="$(only_path dirname mkdir jq bash stub:xcrun)"
  run env PATH="$only" "$BASH" "$SCRIPT" install "$app"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::missing command: plutil" || fail "output: $output"
  ! grep -q schemeapproval "$CALLS" || fail "wrote an approval: $(cat "$CALLS")"
}

# --- record --------------------------------------------------------------
#
# `record start|stop` also streams the simulator's unified log next to the
# video. It exists because a deep link that reached the app ~40s late could
# only be *inferred* from Maestro screenshots; SpringBoard's alert lifecycle and
# FrontBoard's UIOpenURLAction hand-off are what actually explain it, and they
# live in this log.

# Both backgrounded xcrun calls have logged their line: the stub writes each
# whole line in one append, so a match is the call, not half of one.
both_called() { grep -q "recordVideo" "$CALLS" && grep -q "spawn SIM-UDID log stream" "$CALLS"; }

@test "record start streams the unified log beside the video, with its own pid file" {
  run sim record start
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  # Both xcrun calls are backgrounded, so the stub may not have logged its
  # arguments by the time the script returns. With every core busy that took
  # 1.6 to 4 seconds, and under a parallel `make check` more than 5, which the
  # old 5-second bound turned into a failure. The wait returns at the second
  # call, so only a run that is really broken waits out the 60 seconds.
  wait_for 60 "both backgrounded xcrun calls in $CALLS" both_called
  grep -q "recordVideo" "$CALLS" || fail "no recordVideo call: $(cat "$CALLS")"
  grep -q "spawn SIM-UDID log stream" "$CALLS" || fail "no log stream call: $(cat "$CALLS")"
  [ -f "$WORKFLOWS_OUT/ios-record.pid" ] || fail "no recording pid file"
  [ -f "$WORKFLOWS_OUT/ios-unified-log.pid" ] || fail "no unified-log pid file"
  kill "$(cat "$WORKFLOWS_OUT/ios-record.pid")" "$(cat "$WORKFLOWS_OUT/ios-unified-log.pid")" 2>/dev/null || true
}

# Both long-running stubs have written their ready line: their SIGINT handler is in.
both_ready() { [ -f "$CALLS.ready" ] && [ "$(grep -c . "$CALLS.ready")" -ge 2 ]; }
# The process PID has exited.
gone() { ! kill -0 "$1" 2>/dev/null; }

@test "record stop ends both and removes both pid files" {
  sim record start >/dev/null
  rec="$(cat "$WORKFLOWS_OUT/ios-record.pid")"
  logp="$(cat "$WORKFLOWS_OUT/ios-unified-log.pid")"
  # Stop only once both stubs have their SIGINT handler in: before that they
  # still ignore the signal (a background job starts with it ignored), and the
  # stop would wait out its loop for a reason that is the test's, not the script's.
  wait_for 60 "both stubs to install their SIGINT handler" both_ready
  local started=$SECONDS
  run sim record stop
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  # The stub exits on SIGINT, so a stop that interrupts it returns at once. One
  # that waits out its 30-second loop sent nothing the recorder heard; anything
  # under 20 seconds is the interrupt, with room for a machine too busy to start
  # the script quickly.
  [ $((SECONDS - started)) -lt 20 ] || fail "stop took $((SECONDS - started))s: the recorder never saw the interrupt"
  contains "$output" "unified log stopped" || fail "output: $output"
  [ ! -f "$WORKFLOWS_OUT/ios-record.pid" ] || fail "recording pid file survived"
  [ ! -f "$WORKFLOWS_OUT/ios-unified-log.pid" ] || fail "unified-log pid file survived"
  # Poll rather than sleep a fixed second: under a parallel run a killed process
  # can take longer than that to go.
  wait_for 60 "the recording (pid $rec) to exit" gone "$rec"
  wait_for 60 "the log stream (pid $logp) to exit" gone "$logp"
  ! kill -0 "$rec" 2>/dev/null || fail "recording (pid $rec) still running"
  ! kill -0 "$logp" 2>/dev/null || fail "log stream (pid $logp) still running"
}

# A stop with no recording in progress must stay a no-op, log stream included.
@test "record stop without a start is a no-op" {
  run sim record stop
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "no recording in progress" || fail "output: $output"
}

@test "record stop with a recording but no unified log stops the recording alone" {
  # A recording started before the unified log existed, or whose log stream
  # never started, leaves only the recording's pid file. The fake recorder
  # writes down the signal it gets: simctl finalises the mp4 only on SIGINT.
  local signals="$BATS_TEST_TMPDIR/signals"
  SIGNALS="$signals" perl -e '
    for my $s (qw(INT TERM)) { $SIG{$s} = sub { open my $f, ">>", $ENV{SIGNALS}; print $f "$s\n"; close $f; exit 0 } }
    sleep 30' &
  local rec=$!
  printf '%s\n' "$rec" > "$WORKFLOWS_OUT/ios-record.pid"
  # Give perl a moment to install its handlers before the stop arrives.
  sleep 0.5
  local started=$SECONDS
  run sim record stop
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ $((SECONDS - started)) -lt 10 ] || fail "stop took $((SECONDS - started))s: the recorder never saw the interrupt"
  [ "$(cat "$signals" 2>/dev/null)" = "INT" ] || fail "the recorder got '$(cat "$signals" 2>/dev/null)', not a lone SIGINT"
  contains "$output" "recording stopped ($WORKFLOWS_OUT/ios.mp4)" || fail "output: $output"
  not_contains "$output" "unified log stopped" || fail "it reported a log it never had: $output"
  [ ! -f "$WORKFLOWS_OUT/ios-record.pid" ] || fail "recording pid file survived"
  ! kill -0 "$rec" 2>/dev/null || fail "recording (pid $rec) still running"
}

@test "record with anything but start or stop is a usage error" {
  local verb
  for verb in "" pause; do
    run sim record $verb
    [ "$status" -eq 1 ] || fail "record '$verb': expected exit 1, got $status: $output"
    contains "$output" "::error::usage: ios-simulator.sh record start|stop" || fail "record '$verb': $output"
  done
}

# --- shutdown and usage --------------------------------------------------

@test "shutdown shuts the selected simulator down" {
  run sim shutdown
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -qx "simctl shutdown SIM-UDID" "$CALLS" || fail "calls: $(cat "$CALLS")"
}

@test "shutdown of a simulator that is already down still succeeds" {
  # It runs under `if: always()` after the suite; its failure would only hide
  # the result that matters.
  STUB_SIMCTL_STATUS=149 run sim shutdown
  [ "$status" -eq 0 ] || fail "a failed shutdown failed the step: status $status; output: $output"
}

@test "shutdown before pick has nothing to shut down, says so, and succeeds" {
  unset WORKFLOWS_SIM_UDID
  run sim shutdown
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "no simulator selected - nothing to shut down" || fail "output: $output"
  not_contains "$output" "::error::" || fail "an error annotation for a no-op: $output"
  [ ! -s "$CALLS" ] || fail "simctl ran without a simulator: $(cat "$CALLS")"
}

@test "no subcommand, or an unknown one, is a usage error naming all of them" {
  local verb
  for verb in "" boot; do
    run sim $verb
    [ "$status" -eq 1 ] || fail "'$verb': expected exit 1, got $status: $output"
    contains "$output" "::error::usage: ios-simulator.sh pick | wait | install <app.tar|App.app> | record start|stop | shutdown" ||
      fail "'$verb': $output"
  done
  [ ! -s "$CALLS" ] || fail "xcrun was called: $(cat "$CALLS")"
}

@test "a tar of thousands of bundles installs the first one find lists" {
  # More than a pipe holds (64 KiB) of find output: a `| head -1` leaves find
  # writing into a closed pipe, and pipefail fails the install with 141.
  export STUB_URL_TYPES='[{"CFBundleURLSchemes":["myapp"]}]'
  local many="$BATS_TEST_TMPDIR/many"
  mkdir -p "$many"
  awk -v p="$many" 'BEGIN { for (i = 0; i < 1500; i++) printf "%s/Bundle-with-a-rather-long-name-to-fill-the-pipe-%05d.app\n", p, i }' | xargs mkdir -p
  find "$many" -maxdepth 1 -name '*.app' | sed 's|$|/Info.plist|' | xargs touch
  tar -C "$many" -cf "$BATS_TEST_TMPDIR/many.tar" .
  install_app "$BATS_TEST_TMPDIR/many.tar"
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -q "^simctl install SIM-UDID $WORKFLOWS_OUT/app/Bundle-with-a-rather-long-name-to-fill-the-pipe-" "$CALLS" || fail "calls: $(cat "$CALLS")"
}
