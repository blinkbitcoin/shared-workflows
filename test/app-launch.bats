#!/usr/bin/env bats
# app-launch.sh is the most-rewritten script in the iOS E2E path, and until now
# nothing covered it. Every regression it has had was the same shape: a
# precondition that held only because some other step happened to run first.
# The Release path is exactly that - it shares a script with a launch that does
# need Metro - so both branches are pinned here.
load test_helper

setup() {
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out"
  mkdir -p "$WORKFLOWS_OUT"
  export WORKFLOWS_SIM_UDID=SIM-UDID
  export WORKFLOWS_APP_ID=com.example.app
  bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  CALLS="$BATS_TEST_TMPDIR/calls"
  export CALLS
  : > "$CALLS"
  for tool in xcrun adb maestro; do
    cat > "$bin/$tool" <<STUB
#!/usr/bin/env bash
printf '%s %s\n' "$tool" "\$*" >> "$CALLS"
STUB
    chmod +x "$bin/$tool"
  done
  # The launcher component adb resolves for the package: ADB_LAUNCHER when set,
  # else <package>/.MainActivity, the shape a package whose namespace is its
  # applicationId resolves to.
  cat >> "$bin/adb" <<'STUB'
case "$*" in
  *"getprop ro.build.version.sdk"*) printf '%s\r\n' "${ADB_SDK:-}" ;;
  *"pm grant"*)
    if [ -n "${ADB_GRANT_REFUSED:-}" ]; then
      printf 'Exception occurred while executing grant:\r\njava.lang.SecurityException: Package %s has not requested permission android.permission.ACCESS_LOCAL_NETWORK\r\n' "$4" >&2
      exit 255
    fi ;;
  *"resolve-activity"*)
    if [ -n "${ADB_LAUNCHER+x}" ]; then printf '%s\r\n' "$ADB_LAUNCHER"; else printf 'priority=0 preferredOrder=0\r\n%s/.MainActivity\r\n' "${!#}"; fi ;;
esac
STUB
  # Metro's /status, as the fake curl answers it: METRO_STATUS when set, else a
  # refused connection - so no Metro on this machine's real port can leak in.
  cat > "$bin/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "$CALLS"
[ -n "${METRO_STATUS:-}" ] || exit 7
printf '%s' "$METRO_STATUS"
STUB
  chmod +x "$bin/curl"
  PATH="$bin:$PATH"
  export PATH
  # The Expo stack unless a case says otherwise: these cases were written for
  # it, and a run from this checkout would otherwise detect the bare stack.
  export WORKFLOWS_NATIVE_STACK_INPUT=expo
}

launch() { run bash "$REPO_ROOT/scripts/e2e/app-launch.sh" "$@"; }

# feed_receipt_after_launch LINE - append LINE to metro.log in the background,
# but only once the script has started the app. The script counts the log's
# lines before it launches and reads only what follows, so a line appended
# before that count would be taken for old output and never seen. Polls for
# the launch call, never a fixed sleep: a busy machine overruns any fixed wait.
feed_receipt_after_launch() {
  local line="$1"
  (
    wait_for 30 "the script to launch the app" grep -qE 'simctl launch|adb shell am start -n' "$CALLS" || exit 1
    printf '%b' "$line" >> "$WORKFLOWS_OUT/metro.log"
  ) &
}

# The bug this file was written for: test-e2e.yml stopped starting Metro for a
# Release build (it embeds its bundle and never asks for one), and the launch
# died on a metro.log that nothing had any reason to create.
@test "a Release iOS launch needs no metro.log" {
  WORKFLOWS_IOS_CONFIGURATION=Release WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Metro is not asked" || fail "output: $output"
  grep -q 'xcrun simctl launch SIM-UDID com.example.app' "$CALLS" ||
    fail "did not launch the app: $(cat "$CALLS")"
}

# ...and it must not silently swallow the other direction: a Debug launch reads
# metro.log to confirm the app really asked for a bundle, so a missing one is a
# broken job, not a thing to shrug at.
@test "a Debug iOS launch still demands metro.log" {
  WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -ne 0 ] || fail "a missing metro.log passed; output: $output"
  contains "$output" "run metro-start.sh first" || fail "output: $output"
  contains "$output" "no Metro answering on port 8081" || fail "output: $output"
}

@test "an Android launch still demands metro.log whatever the iOS configuration says" {
  WORKFLOWS_IOS_CONFIGURATION=Release WORKFLOWS_DEV_CLIENT=false launch android
  [ "$status" -ne 0 ] || fail "a missing metro.log passed; output: $output"
  contains "$output" "run metro-start.sh first" || fail "output: $output"
}

@test "a Debug iOS launch reports the bundle Metro served" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch 'iOS Bundled 500ms index.js\n'
  WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "app is up" || fail "output: $output"
  traced "$output" "Wait for the app to request its bundle" || fail "the wait was not timed: $output"
}

# The dev client's manifest request times out after 10s, and Expo's server can
# take longer on a busy runner (it fingerprints the project for each one): the
# launcher then shows its error and never asks again. The launch opens the link
# again, every 30s while no bundle has been asked for, up to twice. Here the
# fake maestro, which runs after each opening, has Metro serve the bundle on
# the second one; sleep is a no-op so the 30s pass at once.
@test "an iOS dev client that asks for no bundle has its link opened again, and the second opening is the receipt" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"myapp"}\n' > "$EXPO_CONFIG_JSON"
  stub_cmd sleep
  cat >> "$bin/maestro" <<STUB
[ "\$(grep -c '^maestro ' "$CALLS")" -lt 2 ] || printf 'iOS Bundled 500ms entry.js\n' >> "$WORKFLOWS_OUT/metro.log"
STUB
  WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep -c 'simctl openurl SIM-UDID myapp://expo-development-client/' "$CALLS")" -eq 2 ] ||
    fail "the link was not opened exactly twice: $(cat "$CALLS")"
  contains "$output" "no bundle asked for after 30s" || fail "the reopening was not said: $output"
  contains "$output" "(1 of 2)" || fail "the attempt was not counted: $output"
  contains "$output" "app is up" || fail "output: $output"
}

@test "an iOS dev client that never asks for a bundle has its link opened three times in all, then fails naming that" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"myapp"}\n' > "$EXPO_CONFIG_JSON"
  stub_cmd sleep
  WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -ne 0 ] || fail "a launch with no bundle passed: $output"
  [ "$(grep -c 'simctl openurl SIM-UDID myapp://expo-development-client/' "$CALLS")" -eq 3 ] ||
    fail "the link was not opened three times: $(cat "$CALLS")"
  contains "$output" "(2 of 2)" || fail "output: $output"
  contains "$output" "opened 3 times, and none of them asked for a bundle" || fail "output: $output"
  contains "$output" "did not request a bundle within 120s" || fail "output: $output"
}

@test "a launch without the dev client is never reopened: there is no link to open" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  stub_cmd sleep
  WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -ne 0 ] || fail "a launch with no bundle passed: $output"
  ! grep -q 'simctl openurl' "$CALLS" || fail "a plain launch opened a link: $(cat "$CALLS")"
  [ "$(grep -c 'simctl launch' "$CALLS")" -eq 1 ] || fail "the app was launched again: $(cat "$CALLS")"
  ! contains "$output" "opened" || fail "a reopening was reported: $output"
}

# Metro a developer started in their own terminal writes no metro.log, but it is
# the Metro the deep link points at: the launch goes ahead without a receipt.
@test "a Debug iOS launch against a Metro started elsewhere opens the deep link on its port" {
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"exampleapp"}\n' > "$EXPO_CONFIG_JSON"
  METRO_STATUS=packager-status:running WORKFLOWS_METRO_PORT=8091 \
    WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "Metro on port 8091 was started outside metro-start.sh" || fail "output: $output"
  contains "$output" "com.example.app launched against the Metro already running on port 8091" || fail "output: $output"
  grep -q 'curl -s --max-time 5 http://localhost:8091/status' "$CALLS" || fail "did not ask Metro: $(cat "$CALLS")"
  grep -q 'xcrun simctl openurl SIM-UDID exampleapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8091' "$CALLS" ||
    fail "did not open the deep link: $(cat "$CALLS")"
}

@test "an Android launch against a Metro started elsewhere opens the deep link through the host loopback" {
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"exampleapp"}\n' > "$EXPO_CONFIG_JSON"
  METRO_STATUS=packager-status:running WORKFLOWS_DEV_CLIENT=true launch android
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "launched against the Metro already running on port 8081" || fail "output: $output"
  grep -q 'adb shell am start -a android.intent.action.VIEW -d exampleapp://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081' "$CALLS" ||
    fail "did not open the deep link: $(cat "$CALLS")"
}

@test "on Android 37 the app is granted the local network before the dev client launches, so no dialog waits for a tap" {
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"exampleapp"}\n' > "$EXPO_CONFIG_JSON"
  ADB_SDK=37 METRO_STATUS=packager-status:running WORKFLOWS_DEV_CLIENT=true launch android
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "granted com.example.app android.permission.ACCESS_LOCAL_NETWORK" || fail "output: $output"
  local grant start
  grant="$(grep -n 'adb shell pm grant com.example.app android.permission.ACCESS_LOCAL_NETWORK' "$CALLS" | cut -d: -f1)"
  start="$(grep -n 'adb shell am start' "$CALLS" | cut -d: -f1)"
  [ -n "$grant" ] && [ -n "$start" ] && [ "$grant" -lt "$start" ] || fail "not granted before the launch: $(cat "$CALLS")"
}

@test "an app that does not declare the local network permission still launches, and the refusal is logged" {
  ADB_SDK=37 ADB_GRANT_REFUSED=1 METRO_STATUS=packager-status:running WORKFLOWS_DEV_CLIENT=false launch android
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "did not grant com.example.app android.permission.ACCESS_LOCAL_NETWORK, which it does not declare: java.lang.SecurityException" ||
    fail "output: $output"
  grep -q 'adb shell am start -n com.example.app/.MainActivity' "$CALLS" || fail "did not launch: $(cat "$CALLS")"
}

@test "an emulator older than Android 37 is not asked for the local network permission, and one whose level is unreadable is" {
  ADB_SDK=36 METRO_STATUS=packager-status:running WORKFLOWS_DEV_CLIENT=false launch android
  [ "$status" -eq 0 ] || fail "36: status $status; output: $output"
  not_contains "$(cat "$CALLS")" "pm grant" || fail "36: asked anyway: $(cat "$CALLS")"
  : > "$CALLS"
  ADB_SDK='' METRO_STATUS=packager-status:running WORKFLOWS_DEV_CLIENT=false launch android
  [ "$status" -eq 0 ] || fail "unreadable: status $status; output: $output"
  grep -q 'adb shell pm grant com.example.app android.permission.ACCESS_LOCAL_NETWORK' "$CALLS" || fail "unreadable: not asked: $(cat "$CALLS")"
}

@test "something else answering on the Metro port is not Metro" {
  METRO_STATUS='<html>not metro</html>' WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -ne 0 ] || fail "launched against a server that is not Metro; output: $output"
  contains "$output" "no Metro answering on port 8081" || fail "output: $output"
  not_contains "$(cat "$CALLS")" "xcrun" || fail "launched anyway: $(cat "$CALLS")"
}

@test "with no curl to ask, a missing metro.log still fails" {
  rm "$bin/curl"
  mkdir -p "$BATS_TEST_TMPDIR/nocurl"
  for tool in bash dirname cat mkdir grep wc seq tail sleep mktemp rm pwd sed; do
    real="$(command -v "$tool")" && ln -s "$real" "$BATS_TEST_TMPDIR/nocurl/$tool"
  done
  PATH="$bin:$BATS_TEST_TMPDIR/nocurl" WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false \
    run "$BATS_TEST_TMPDIR/nocurl/bash" "$REPO_ROOT/scripts/e2e/app-launch.sh" ios
  [ "$status" -ne 0 ] || fail "a missing metro.log passed without curl; output: $output"
  contains "$output" "no Metro answering on port 8081" || fail "output: $output"
}

# --- the bare native stack ---------------------------------------------------
#
# A bare React Native app has no dev-client launcher and no expo: it is
# launched plainly, its identifiers come from the committed native projects,
# and the React Native CLI's Metro logs its receipt as "BUNDLE".

@test "a bare app is launched plainly on iOS, and the CLI Metro's BUNDLE line is the receipt" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  WORKFLOWS_NATIVE_STACK_INPUT=bare WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "app is up" || fail "output: $output"
  grep -q 'xcrun simctl launch SIM-UDID com.example.app' "$CALLS" || fail "not a plain launch: $(cat "$CALLS")"
  not_contains "$(cat "$CALLS")" "openurl" || fail "a deep link was opened: $(cat "$CALLS")"
}

@test "the bare fixture's Android app is launched by its applicationId, with no expo anywhere" {
  unset WORKFLOWS_APP_ID WORKFLOWS_NATIVE_STACK_INPUT
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  GITHUB_WORKSPACE="$FIXTURES/consumer-bare" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$output" "launching com.example.bare on android (dev-client=false)" || fail "output: $output"
  grep -q 'adb shell am start -n com.example.bare/.MainActivity' "$CALLS" || fail "not a plain launch: $(cat "$CALLS")"
}

# The bug: the launch guessed <applicationId>/.MainActivity, which does not
# exist when the activity lives in another namespace (blink-terminal-app's
# sv.blink.terminal runs com.blinkterminalapp.MainActivity).
@test "a bare Android launch starts the activity the package declares, whatever its namespace" {
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  ADB_LAUNCHER=com.example.app/com.other.namespace.MainActivity WORKFLOWS_NATIVE_STACK_INPUT=bare \
    GITHUB_WORKSPACE="$FIXTURES/consumer-bare" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -q 'adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER com.example.app' "$CALLS" ||
    fail "did not ask for the launcher activity: $(cat "$CALLS")"
  grep -q 'adb shell am start -n com.example.app/com.other.namespace.MainActivity' "$CALLS" ||
    fail "did not start the declared activity: $(cat "$CALLS")"
}

@test "a package with no launcher activity on the device fails with the fix, before any start" {
  METRO_STATUS=packager-status:running ADB_LAUNCHER="No activity found" WORKFLOWS_NATIVE_STACK_INPUT=bare \
    GITHUB_WORKSPACE="$FIXTURES/consumer-bare" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  [ "$status" -ne 0 ] || fail "launched nothing and passed; output: $output"
  contains "$output" "com.example.app has no launcher activity on the device" || fail "output: $output"
  contains "$output" "Is the debug build installed?" || fail "no fix: $output"
  not_contains "$(cat "$CALLS")" "am start" || fail "started anyway: $(cat "$CALLS")"
}

@test "dev-client on for an app with no URL scheme fails with the fix, before any launch" {
  METRO_STATUS=packager-status:running WORKFLOWS_NATIVE_STACK_INPUT=bare \
    GITHUB_WORKSPACE="$FIXTURES/consumer-bare" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=true launch android
  [ "$status" -ne 0 ] || fail "launched with no scheme; output: $output"
  contains "$output" "dev-client is on, but the app declares no URL scheme" || fail "output: $output"
  contains "$output" "pass dev-client: false" || fail "no fix: $output"
  not_contains "$(cat "$CALLS")" "adb" || fail "launched anyway: $(cat "$CALLS")"
}

@test "dev-client on for a bare app that declares a scheme opens the deep link with it" {
  app="$BATS_TEST_TMPDIR/app"
  mkdir -p "$app/android/app/src/main"
  printf '<manifest><data android:scheme="bareapp"/></manifest>\n' > "$app/android/app/src/main/AndroidManifest.xml"
  METRO_STATUS=packager-status:running WORKFLOWS_NATIVE_STACK_INPUT=bare \
    GITHUB_WORKSPACE="$app" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -q 'xcrun simctl openurl SIM-UDID bareapp://expo-development-client/' "$CALLS" || fail "$(cat "$CALLS")"
}

# One debug build serves every checkout: it keeps the default Metro port, and a run
# whose Metro listens elsewhere tells the app where before starting it.
point_at_metro_stub() {
  cat >> "$bin/adb" <<'STUB'
case "$*" in
  *"run-as"*"cat > "*) cat > "$BATS_TEST_TMPDIR/prefs-written" ;;
  *"getprop ro.kernel.qemu"*) printf '%s\r\n' "${ADB_QEMU:-0}" ;;
  *"run-as"*"cat shared_prefs"*) printf '%s\r\n' "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>" '<map>' '    <boolean name="fps_debug" value="true" />' '    <string name="debug_http_host">localhost:9999</string>' '</map>' ;;
esac
STUB
}

@test "a bare Android launch on Metro's default port leaves the app's preferences alone" {
  point_at_metro_stub
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  WORKFLOWS_NATIVE_STACK_INPUT=bare GITHUB_WORKSPACE="$FIXTURES/consumer-bare" WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  ! grep -q 'run-as' "$CALLS" || fail "the preferences were touched on the default port: $(cat "$CALLS")"
}

@test "a bare Android launch on a checkout's own Metro port points the app at it, keeping its other preferences" {
  point_at_metro_stub
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  WORKFLOWS_METRO_PORT=33631 WORKFLOWS_NATIVE_STACK_INPUT=bare GITHUB_WORKSPACE="$FIXTURES/consumer-bare" \
    WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  written="$(cat "$BATS_TEST_TMPDIR/prefs-written")"
  contains "$written" '<string name="debug_http_host">localhost:33631</string>' || fail "written: $written"
  contains "$written" '<boolean name="fps_debug" value="true" />' || fail "another preference was lost: $written"
  [ "$(grep -c debug_http_host <<<"$written")" -eq 1 ] || fail "the old host was kept beside the new one: $written"
  write_line="$(grep -n 'cat > shared_prefs' "$CALLS" | cut -d: -f1)"
  start_line="$(grep -n 'am start -n' "$CALLS" | cut -d: -f1)"
  [ "$write_line" -lt "$start_line" ] || fail "the app started before it was pointed at Metro: $(cat "$CALLS")"
}

@test "on an emulator the app is pointed at the host's loopback alias, which needs no reverse" {
  point_at_metro_stub
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  ADB_QEMU=1 WORKFLOWS_METRO_PORT=33631 WORKFLOWS_NATIVE_STACK_INPUT=bare GITHUB_WORKSPACE="$FIXTURES/consumer-bare" \
    WORKING_DIRECTORY=. WORKFLOWS_DEV_CLIENT=false launch android
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  contains "$(cat "$BATS_TEST_TMPDIR/prefs-written")" '<string name="debug_http_host">10.0.2.2:33631</string>' \
    || fail "written: $(cat "$BATS_TEST_TMPDIR/prefs-written")"
}

# --- the ports, at launch ----------------------------------------------------
#
# The build and the test job can run on different runners, so the app is told
# this job's ports when it is launched: `-KEY value` launch arguments, which
# land in NSUserDefaults' argument domain where React Native's Settings.get
# reads them. A hosted runner (offset 0) gets them too, with the base ports.

@test "a hosted iOS launch carries the base ports as launch arguments, exactly" {
  unset WORKFLOWS_PORT_OFFSET WORKFLOWS_MOCK_API_PORT WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED
  WORKFLOWS_IOS_CONFIGURATION=Release WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_MOCK_API_PORT 8082 -WORKFLOWS_METRO_PORT 8081" ] ||
    fail "launch: $(cat "$CALLS")"
}

@test "with an offset the launch arguments are the moved ports, and the mock API port follows its setting" {
  unset WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED
  WORKFLOWS_PORT_OFFSET=100 WORKFLOWS_MOCK_API_PORT=9000 WORKFLOWS_IOS_CONFIGURATION=Release WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_MOCK_API_PORT 9100 -WORKFLOWS_METRO_PORT 8181" ] ||
    fail "launch: $(cat "$CALLS")"
}

@test "with no mock API port the launch carries no mock API argument" {
  unset WORKFLOWS_PORT_OFFSET WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED
  WORKFLOWS_MOCK_API_PORT='' WORKFLOWS_IOS_CONFIGURATION=Release WORKFLOWS_DEV_CLIENT=false launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_METRO_PORT 8081" ] ||
    fail "launch: $(cat "$CALLS")"
}

# RCTBundleURLProvider reads RCT_jsLocation (host:port) from NSUserDefaults as
# the packager's location, so a debug app launched plainly loads its bundle
# from this job's Metro on the moved port, bare or Expo. A dev client opened by
# its deep link is told Metro's port in the URL instead.
@test "a bare debug launch also points RCT_jsLocation at this job's Metro" {
  unset WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED WORKFLOWS_MOCK_API_PORT
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  WORKFLOWS_PORT_OFFSET=200 WORKFLOWS_NATIVE_STACK_INPUT=bare WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_MOCK_API_PORT 8282 -WORKFLOWS_METRO_PORT 8281 -RCT_jsLocation localhost:8281" ] ||
    fail "launch: $(cat "$CALLS")"
}

# The bug: only a bare app got RCT_jsLocation, so an Expo app built without the
# dev client asked port 8081 on a runner whose Metro was on 8181, and found
# another runner's Metro or none.
@test "an Expo debug launch without the dev client also gets RCT_jsLocation, and a dev client deep link carries Metro's port in its URL alone" {
  unset WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED WORKFLOWS_MOCK_API_PORT
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch 'Bundled 100ms\n'
  WORKFLOWS_PORT_OFFSET=100 WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_MOCK_API_PORT 8182 -WORKFLOWS_METRO_PORT 8181 -RCT_jsLocation localhost:8181" ] ||
    fail "launch: $(cat "$CALLS")"
  : > "$CALLS"
  rm "$WORKFLOWS_OUT/metro.log"
  export EXPO_CONFIG_JSON="$BATS_TEST_TMPDIR/expo.json"
  printf '{"scheme":"exampleapp"}\n' > "$EXPO_CONFIG_JSON"
  METRO_STATUS=packager-status:running WORKFLOWS_PORT_OFFSET=100 WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=true launch ios
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl openurl SIM-UDID exampleapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8181" ] ||
    fail "deep link: $(cat "$CALLS")"
}

# On a hosted runner (offset 0) the value is React Native's own default, so a
# plain Debug launch is told exactly what it would have guessed.
@test "a hosted bare debug launch at offset 0 carries the base ports and RCT_jsLocation, exactly" {
  unset WORKFLOWS_PORT_OFFSET WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED WORKFLOWS_MOCK_API_PORT
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch ' BUNDLE  ./index.js\n'
  WORKFLOWS_NATIVE_STACK_INPUT=bare WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  [ "$(grep '^xcrun ' "$CALLS")" = "xcrun simctl launch SIM-UDID com.example.app -WORKFLOWS_MOCK_API_PORT 8082 -WORKFLOWS_METRO_PORT 8081 -RCT_jsLocation localhost:8081" ] ||
    fail "launch: $(cat "$CALLS")"
}

# The launch arguments do not depend on the native stack, so the launch never
# resolves it: a stack that cannot be resolved does not stop a launch that
# does not need it.
@test "an iOS launch does not resolve the native stack" {
  unset WORKFLOWS_PORT_OFFSET WORKFLOWS_METRO_PORT WORKFLOWS_PORTS_RESOLVED WORKFLOWS_MOCK_API_PORT
  printf 'metro started\n' > "$WORKFLOWS_OUT/metro.log"
  feed_receipt_after_launch 'Bundled 100ms\n'
  WORKFLOWS_NATIVE_STACK_INPUT=neither WORKFLOWS_IOS_CONFIGURATION=Debug WORKFLOWS_DEV_CLIENT=false launch ios
  wait
  [ "$status" -eq 0 ] || fail "status $status; output: $output"
  grep -q '^xcrun simctl launch SIM-UDID com.example.app .*-RCT_jsLocation localhost:8081$' "$CALLS" ||
    fail "launch: $(cat "$CALLS")"
}
