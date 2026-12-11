#!/usr/bin/env bash
# Bring the app to the foreground and prove Metro actually served it. A
# dev-client build is launched through its deep link with the Metro URL baked
# in: launching the app plainly lands on the dev-client launcher screen, where
# every flow would then have to tap through a list of servers. With dev-client
# off - a Release build, or a bare React Native app, which has no dev-client
# launcher at all - the app is launched plainly and loads its bundle itself.
# Nothing here needs expo: the identifiers come from the native stack's
# app-config (scripts/lib/native-stack.sh).
# Needs: app installed, Metro running (metro-wait.sh).
# Usage: app-launch.sh <ios|android>
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/e2e-env.sh"

# Taps through the "Open in <app>?" confirmation, if iOS raised one. A one-shot
# maestro flow because nothing else on a runner can touch the screen: simctl
# cannot tap, and the suite's own flows do not start until this script returns.
workflows_confirm_ios_open() { # <app id>
  local flow
  command -v maestro >/dev/null 2>&1 || { log "maestro not on PATH - skipping the open-in-app tap"; return 0; }
  flow="$(mktemp -t workflows-open-XXXXXX).yaml"
  cat >"$flow" <<YAML
appId: $1
---
- tapOn:
    text: '^Open$'
    optional: true
YAML
  maestro test "$flow" >/dev/null 2>&1 || log "no open-in-app prompt to confirm (or maestro could not reach it)"
  rm -f "$flow"
}

# A bare debug build asks for Metro on the port it was built with (8081 unless
# RCT_METRO_PORT was set at build time), at 10.0.2.2 on an emulator, which `adb
# reverse` never sees. When this run's Metro listens elsewhere - a checkout's own
# port from `ports`, with one build serving every checkout - tell the app where:
# React Native reads its dev server host from the debug_http_host preference, the
# one its dev menu's "Change bundle location" writes. On an emulator that host is
# 10.0.2.2, the host's loopback, reached directly: Maestro clears `adb reverse` when it
# sets up its driver, so a flow that restarts the app would otherwise lose Metro. A
# USB device has no such alias and gets localhost, carried by the reverse. The app's
# other preferences are kept; it must not be running, or it writes its own copy back
# over this one.
workflows_point_android_at_metro() { # <app id>
  local prefs="shared_prefs/$1_preferences.xml" current host=localhost
  [ "$(adb shell getprop ro.kernel.qemu 2>/dev/null | tr -d '\r')" = 1 ] && host=10.0.2.2
  current="$(adb shell "run-as $1 cat $prefs 2>/dev/null" | tr -d '\r' || true)"
  current="$(printf '%s\n' "$current" | grep -v 'name="debug_http_host"' | grep -v '^<?xml' | grep -v '^</\?map' || true)"
  {
    printf '%s\n' "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>" '<map>'
    [ -z "$current" ] || printf '%s\n' "$current"
    printf '    <string name="debug_http_host">%s:%s</string>\n' "$host" "$WORKFLOWS_METRO_PORT"
    printf '%s\n' '</map>'
  } | adb shell "run-as $1 sh -c 'mkdir -p shared_prefs && cat > $prefs'"
  log "pointed $1 at Metro on $host:$WORKFLOWS_METRO_PORT (debug_http_host)"
}

platform="$(workflows_platform "${1:-}")"
app_id="$(workflows_app_id "$platform")"
log "launching $app_id on $platform (dev-client=$WORKFLOWS_DEV_CLIENT)"

# The bundle request Metro logs is the launch's receipt; anything before it can
# be an app that started and died on the launcher.
# A Release iOS build embeds its bundle and never asks Metro for one, so test-e2e.yml
# does not start Metro for it - there is no metro.log to read, and demanding one
# would fail the launch it is supposed to watch.
needs_metro=true
[ "$platform" = ios ] && [ "$WORKFLOWS_IOS_CONFIGURATION" = Release ] && needs_metro=false

# Metro a developer started themselves (`pnpm start`, an app's `make dev`) logs
# to their terminal, not to metro.log, so there is no receipt to read. It is
# still the Metro the deep link points at: when it answers on the port, launch
# without waiting for the receipt, and let the suite's first flow prove the app
# is up. Nothing answering is the broken pipeline this check has always caught.
metro_answers() {
  curl -s --max-time 5 "http://localhost:$WORKFLOWS_METRO_PORT/status" | grep -q packager-status:running
}

metro_log="$WORKFLOWS_OUT/metro.log"
before=1
receipt="$needs_metro"
if [ "$needs_metro" = true ]; then
  if [ -f "$metro_log" ]; then
    before=$(( $(wc -l < "$metro_log") + 1 ))
  elif metro_answers; then
    log "no $metro_log: Metro on port $WORKFLOWS_METRO_PORT was started outside metro-start.sh, so there is no bundle request to wait for"
    receipt=false
  else
    die "no $metro_log and no Metro answering on port $WORKFLOWS_METRO_PORT - run metro-start.sh first, or start Metro on that port"
  fi
fi

# The deep link needs the app's URL scheme. A bare app may declare none, and
# then there is no dev-client to open either: say so, not "open ://...".
dev_client_scheme() {
  local scheme
  scheme="$(workflows_scheme)" || return
  [ -n "$scheme" ] || die_fix "dev-client is on, but the app declares no URL scheme to deep-link the dev client through" \
    "pass dev-client: false (a bare React Native app has no dev-client launcher), or declare the scheme" "expo-or-bare"
  printf '%s\n' "$scheme"
}

# The ports this job's Metro and mock API listen on, as iOS launch arguments:
# `-KEY value` lands in the app's NSUserDefaults argument domain, which React
# Native's Settings.get('KEY') reads, so an app can call the mock API its own
# runner started (several runners on one Mac each add WORKFLOWS_PORT_OFFSET).
# The build cannot carry them: it may run on another runner than this job.
# A debug app launched plainly also gets RCT_jsLocation, which
# RCTBundleURLProvider reads from NSUserDefaults as the packager's host:port,
# so it loads its bundle from this job's Metro. That holds for a bare app and
# for an Expo app built without the dev client alike: Expo's AppDelegate asks
# the same provider, which would otherwise guess port 8081, another runner's
# Metro or none. A deep link (the dev client) takes no launch arguments; its
# URL carries the Metro port. Nothing here resolves the native stack.
ios_launch_arguments() {
  local js_location=false
  [ "$needs_metro" != true ] || [ "$WORKFLOWS_DEV_CLIENT" = true ] || js_location=true
  workflows_ios_launch_arguments "$js_location"
}

# From Android 37 the local network is a runtime permission, and Expo's dev
# launcher (SDK 58) asks for it before it follows the link to Metro: the
# dialog waits for a tap nobody makes in CI, and the app never asks for its
# bundle. Grant it before the launch, as Maestro's launchApp grants an app's
# permissions. pm refuses it for an app that does not declare it (an older
# dev launcher, most release builds), which changes nothing, so that is only
# logged. An emulator older than 37 has no such permission and is not asked.
android_grant_local_network() {
  local sdk out
  sdk="$(adb shell getprop ro.build.version.sdk | tr -d '\r')"
  case "$sdk" in
    '' | *[!0-9]*) ;;
    *) [ "$sdk" -ge 37 ] || return 0 ;;
  esac
  if out="$(adb shell pm grant "$app_id" android.permission.ACCESS_LOCAL_NETWORK 2>&1)"; then
    log "granted $app_id android.permission.ACCESS_LOCAL_NETWORK, which the dev launcher would otherwise ask for on screen"
  else
    log "did not grant $app_id android.permission.ACCESS_LOCAL_NETWORK, which it does not declare: $(printf '%s' "$out" | tr -d '\r' | tail -1)"
  fi
}

if [ "$platform" = ios ]; then
  udid="$(workflows_sim_udid)"
  ios_launch_arguments
  if [ "$WORKFLOWS_DEV_CLIENT" = "true" ]; then
    scheme="$(dev_client_scheme)"
    url="$scheme://expo-development-client/?url=http%3A%2F%2Flocalhost%3A$WORKFLOWS_METRO_PORT"
    # iOS asks "Open in <app>?" for a URL arriving from elsewhere, and on a
    # simulator that has never been asked - every fresh runner - the prompt sits
    # there unanswered until the bundle wait below times out. A developer's
    # simulator answered it once and remembers, which is why this only ever
    # failed in CI. Foregrounding the app first does NOT avoid it: verified on a
    # runner, the prompt appears over the dev client's own launcher.
    #
    # So answer it. maestro is installed by this point and is the only thing
    # here that can tap; the flow is optional, so it is a no-op on a simulator
    # that does not ask.
    log "opening $url"
    xcrun simctl openurl "$udid" "$url"
    workflows_confirm_ios_open "$app_id"
  else
    # shellcheck disable=SC2154 # set by workflows_ios_launch_arguments (scripts/lib/e2e-ports.sh)
    xcrun simctl launch "$udid" "$app_id" ${launch_arguments[@]+"${launch_arguments[@]}"}
  fi
else
  if [ "$WORKFLOWS_DEV_CLIENT" = "true" ]; then
    scheme="$(dev_client_scheme)"
    # 10.0.2.2 is the emulator's alias for the host loopback; `adb reverse`
    # covers the app's own localhost traffic but not this launch URL.
    android_grant_local_network
    adb shell am start -a android.intent.action.VIEW \
      -d "$scheme://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A$WORKFLOWS_METRO_PORT"
  else
    # The launcher activity as the package declares it, not a guess: the
    # activity class lives in the app's namespace, which need not be its
    # applicationId (sv.blink.terminal's is com.blinkterminalapp.MainActivity).
    # Read on its own line: set -e does not reach a failure inside `$(...)`
    # used as an argument.
    component="$(adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$app_id" | tr -d '\r' | tail -1)"
    case "$component" in
      "$app_id"/*) ;;
      *) die "$app_id has no launcher activity on the device (resolve-activity said: ${component:-nothing}). Is the debug build installed?" ;;
    esac
    [ "$WORKFLOWS_METRO_PORT" = 8081 ] || workflows_point_android_at_metro "$app_id"
    android_grant_local_network
    adb shell am start -n "$component"
  fi
fi

# The bundle request is the receipt that the app really loaded, and it only
# exists when the JS comes from Metro. A Release iOS build has it embedded and
# never asks, so waiting would time out on a launch that worked.
#
# Keyed on the configuration and not on dev-client: a Debug build with
# dev-client off still loads from Metro, just without the deep link, so the
# receipt is real there and worth waiting for.
#
# `simctl launch` already failed the script if the app did not start, and the
# suite's first flow asserts the app is on screen - a stronger check than this.
if [ "$needs_metro" = false ]; then
  log "$app_id launched (Release build - the bundle is embedded, Metro is not asked)"
  exit 0
fi
if [ "$receipt" = false ]; then
  log "$app_id launched against the Metro already running on port $WORKFLOWS_METRO_PORT"
  exit 0
fi

# The iOS dev client asks Metro for the app's manifest before its bundle, and
# gives that request 10 seconds (expo-dev-launcher's fixed timeout). Expo's
# server answers it only after `expo-updates runtimeversion:resolve` has run,
# which, for an app whose runtime version is its fingerprint, hashes the
# project again on every request: 7.6s on a hosted macOS runner at rest, past
# 10s while maestro starts its driver to tap the open prompt beside it. The
# launcher then shows "The request timed out" and never asks again. So when no
# bundle has been asked for after REOPEN_AFTER seconds, open the link again,
# up to REOPENS times: by then maestro is idle and the request fits.
REOPEN_AFTER=30
REOPENS=2
reopened=0
group "Wait for the app to request its bundle"
for i in $(seq 1 60); do
  # "iOS Bundled 1479ms .../entry.js" is what Expo's Metro logs per request;
  # the React Native CLI's Metro logs "BUNDLE  ./index.js", and older ones
  # "Bundling" or a raw ".bundle" URL.
  if tail -n "+$before" "$metro_log" | grep -qE 'Bundled|Bundling|BUNDLE|\.bundle'; then
    log "Metro served a bundle after $((i * 2))s - app is up"
    endgroup
    exit 0
  fi
  if [ "$platform" = ios ] && [ "$WORKFLOWS_DEV_CLIENT" = true ] && [ "$reopened" -lt "$REOPENS" ] &&
    [ $((i * 2 % REOPEN_AFTER)) -eq 0 ]; then
    reopened=$((reopened + 1))
    log "no bundle asked for after $((i * 2))s: the dev client's manifest request to Metro may have timed out (10s), so opening $url again ($reopened of $REOPENS)"
    xcrun simctl openurl "$udid" "$url"
    workflows_confirm_ios_open "$app_id"
  fi
  sleep 2
done
log "--- tail of $metro_log ---"
tail -50 "$metro_log" >&2 || true
[ "$reopened" -eq 0 ] || log "the dev client's link was opened $((reopened + 1)) times, and none of them asked for a bundle"
die "$app_id did not request a bundle within 120s of launch"
