#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/ota/smoke.sh: fetching the published manifest for a channel the way a
# client would, and failing when the update server does not serve it. Covers the
# request headers (runtime version and platform, set and unset), the skip when
# no manifest URL is configured, and every way it fails: a missing channel, no
# curl, a failed request, a non-200 answer and an empty one - with the fetched
# body cleaned up on both outcomes - and the retries: a dropped connection or a
# 5xx is asked again, three times in all, while any other answer is final.
# A 200 has to carry a manifest part for the runtime version and platform asked
# for, and, with eoas's update metadata and a full rollout, the update just
# published; a noUpdateAvailable directive (200 under protocol 1), another
# directive, an answer with neither part, a manifest that is not JSON and a
# metadata file that is not JSON all fail. The expo-app-id header is sent from
# OTA_APP_ID or EXPO_APP_ID, and left out when neither is set. Every platform
# published is checked under its own runtime version: both by default, a
# platform missing from the baseline is fatal unless the publish skipped it, and
# an explicit runtime version applies to all.
load test_helper

setup() {
  STUB="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$STUB"
  export WORKFLOWS_TEST_LOG="$BATS_TEST_TMPDIR/cmd.log"
  : > "$WORKFLOWS_TEST_LOG"
  export PATH="$STUB:$PATH"
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out" RUNNER_TEMP="$BATS_TEST_TMPDIR/tmp"
  export WORKFLOWS_OTA_DIR="$BATS_TEST_TMPDIR/ota" WORKFLOWS_ASSETS_DIR="$BATS_TEST_TMPDIR/assets"
  mkdir -p "$RUNNER_TEMP"
  # The retries run without their 5-second wait.
  export WORKFLOWS_RETRY_DELAY_SECONDS=0
  unset GITHUB_ENV OTA_MANIFEST_URL OTA_RUNTIME_VERSION OTA_SMOKE_PLATFORMS OTA_BASELINE_BUILD_INFO OTA_APP_ID EXPO_APP_ID OTA_ROLLOUT OTA_UPDATE_METADATA
  # The older cases look at one platform; the default of both is covered below.
  export OTA_SMOKE_PLATFORMS=ios
}

stub_curl() {
  cat > "$STUB/curl" <<'SH'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "$WORKFLOWS_TEST_LOG"
calls="$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")"
prev=""; out=""; rtv=""; plat=""
for a in "$@"; do
  [ "$prev" = "-o" ] && out="$a"
  case "$a" in
    "expo-runtime-version: "*) rtv="${a#*: }" ;;
    "expo-platform: "*) plat="${a#*: }" ;;
  esac
  prev="$a"
done
# By default the manifest part a protocol 1 server sends for what was asked:
# this runtime version, a launch asset for this platform, update id
# $WORKFLOWS_TEST_UPDATE_ID.
manifest="$(printf -- '--b\r\nContent-Disposition: form-data; name="manifest"\r\nContent-Type: application/json\r\n\r\n{"id":"%s","runtimeVersion":"%s","launchAsset":{"url":"https://u.example.test/assets?asset=bundle&runtimeVersion=%s&platform=%s"}}\r\n--b--\r\n' \
  "${WORKFLOWS_TEST_UPDATE_ID:-0193-update}" "$rtv" "$rtv" "$plat")"
# A server with nothing for $WORKFLOWS_TEST_NOUPDATE_PLATFORM answers it with a
# noUpdateAvailable directive, still a 200.
[ "$plat" = "${WORKFLOWS_TEST_NOUPDATE_PLATFORM:-}" ] &&
  manifest="$(printf -- '--b\r\nContent-Disposition: form-data; name="directive"\r\nContent-Type: application/json\r\n\r\n{"type":"noUpdateAvailable"}\r\n--b--\r\n')"
[ -n "$out" ] && printf '%s' "${WORKFLOWS_TEST_MANIFEST-$manifest}" > "$out"
[ "${WORKFLOWS_TEST_CURL_FAIL:-}" = "true" ] && exit 7
# The first WORKFLOWS_TEST_FAIL_FIRST calls fail: no answer (exit 7), or the
# status in WORKFLOWS_TEST_FAIL_CODE when it is set.
if [ "$calls" -le "${WORKFLOWS_TEST_FAIL_FIRST:-0}" ]; then
  [ -n "${WORKFLOWS_TEST_FAIL_CODE:-}" ] || exit 7
  printf '%s' "$WORKFLOWS_TEST_FAIL_CODE"
  exit 0
fi
printf '%s' "${WORKFLOWS_TEST_CODE:-200}"
exit 0
SH
  as_fakes "$STUB/curl"
}

smoke() { run bash "$REPO_ROOT/scripts/ota/smoke.sh" "$@"; }

@test "smoke fetches the manifest with the headers a client sends" {
  stub_curl
  OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=1.0.0 smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  contains "$argv" "expo-channel-name: beta" || fail "no channel header: $argv"
  contains "$argv" "expo-platform: ios" || fail "no platform header: $argv"
  contains "$argv" "expo-runtime-version: 1.0.0" || fail "no runtime header: $argv"
  contains "$argv" "https://u.example.test/manifest" || fail "wrong url: $argv"
}

@test "an unset runtime version contributes no header at all" {
  stub_curl
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-runtime-version" \
    || fail "an empty runtime version became a header"
}

@test "an empty manifest url skips the check instead of failing" {
  stub_curl
  smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -s "$WORKFLOWS_TEST_LOG" ] || fail "called curl anyway: $(cat "$WORKFLOWS_TEST_LOG")"
}

# A publish that "succeeded" but serves nothing looks exactly like a working one
# until a user opens the app.
@test "a non-200 manifest is fatal, and a 4xx is not asked again" {
  stub_curl
  WORKFLOWS_TEST_CODE=404 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "accepted HTTP 404: $output"
  contains "$output" "returned HTTP 404" || fail "unexpected message: $output"
  [ "$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")" -eq 1 ] || fail "a 404 was retried: $(cat "$WORKFLOWS_TEST_LOG")"
}

@test "a dropped connection is asked again, and the second answer counts" {
  stub_curl
  WORKFLOWS_TEST_FAIL_FIRST=1 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "one dropped connection failed the smoke: $output"
  [ "$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")" -eq 2 ] || fail "expected two requests: $(cat "$WORKFLOWS_TEST_LOG")"
  contains "$output" "attempt 1 of 3 failed with exit status 1: fetch_manifest - retrying in 0s" || fail "the retry was not logged: $output"
  contains "$output" "manifest for beta is being served" || fail "unexpected message: $output"
}

@test "a 5xx is asked again, and the second answer counts" {
  stub_curl
  WORKFLOWS_TEST_FAIL_FIRST=1 WORKFLOWS_TEST_FAIL_CODE=503 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "one 503 failed the smoke: $output"
  [ "$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")" -eq 2 ] || fail "expected two requests: $(cat "$WORKFLOWS_TEST_LOG")"
  contains "$output" "HTTP 503" || fail "the 503 was not logged: $output"
}

@test "a 5xx on every attempt is fatal after three requests, naming the status" {
  stub_curl
  WORKFLOWS_TEST_FAIL_FIRST=99 WORKFLOWS_TEST_FAIL_CODE=502 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "accepted HTTP 502: $output"
  [ "$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")" -eq 3 ] || fail "expected three requests: $(cat "$WORKFLOWS_TEST_LOG")"
  contains "$output" "attempt 3 of 3 failed with exit status 1: fetch_manifest - giving up" || fail "the last attempt was not logged: $output"
  contains "$output" "returned HTTP 502" || fail "unexpected message: $output"
}

@test "an empty 200 manifest is fatal" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST='' OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "accepted an empty manifest: $output"
  contains "$output" "came back empty" || fail "unexpected message: $output"
}

@test "a request that fails on every attempt is fatal after three requests" {
  stub_curl
  WORKFLOWS_TEST_CURL_FAIL=true OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "a failed request was ignored: $output"
  [ "$(grep -c '^curl ' "$WORKFLOWS_TEST_LOG")" -eq 3 ] || fail "expected three requests: $(cat "$WORKFLOWS_TEST_LOG")"
  contains "$output" "::error::manifest request to https://u.example.test/manifest failed" || fail "unexpected message: $output"
}

@test "the smoke body does not survive the run" {
  stub_curl
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -f "$RUNNER_TEMP/workflows-ota-manifest" ] || fail "left the manifest body behind"
}

@test "a served manifest is reported as served" {
  stub_curl
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [[ "$output" =~ HTTP\ 200,\ [0-9]+\ bytes ]] || fail "the response was not summarised: $output"
  contains "$output" "manifest for beta is being served" || fail "unexpected message: $output"
}

@test "OTA_SMOKE_PLATFORMS chooses the platforms the manifest is fetched for" {
  stub_curl
  OTA_SMOKE_PLATFORMS=android OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  contains "$argv" "expo-platform: android" || fail "the platform was not passed on: $argv"
  not_contains "$argv" "expo-platform: ios" || fail "the default platform was sent as well: $argv"
}

@test "the smoke body does not survive a failed check either" {
  stub_curl
  WORKFLOWS_TEST_CODE=500 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "accepted HTTP 500: $output"
  [ ! -f "$RUNNER_TEMP/workflows-ota-manifest" ] || fail "left the manifest body behind after a failure"
}

@test "a missing channel is fatal, with the usage" {
  stub_curl
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke
  [ "$status" -ne 0 ] || fail "ran without a channel: $output"
  contains "$output" "usage: smoke.sh CHANNEL" || fail "unexpected message: $output"
  [ ! -s "$WORKFLOWS_TEST_LOG" ] || fail "called curl anyway: $(cat "$WORKFLOWS_TEST_LOG")"
}

@test "without curl on PATH a configured smoke is fatal, and names the command" {
  # A PATH of symlinks to exactly what the script runs before its curl check:
  # macOS and the runner images both ship a curl in /usr/bin.
  nocurl="$BATS_TEST_TMPDIR/nocurl"
  mkdir -p "$nocurl"
  for c in bash dirname mkdir; do
    p="$(command -v "$c")" && ln -sf "$p" "$nocurl/$c"
  done
  PATH="$nocurl" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "ran without curl: $output"
  contains "$output" "missing command: curl" || fail "unexpected message: $output"
}

# The channel's baseline, as baseline.sh leaves it for the smoke step.
baseline_file() {
  export OTA_BASELINE_BUILD_INFO="$BATS_TEST_TMPDIR/build-info.json"
  printf '%s' "$1" > "$OTA_BASELINE_BUILD_INFO"
}

@test "with no runtime version, the baseline's iOS fingerprint is sent" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios","android":"fingerprint-android"}}'
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-runtime-version: fingerprint-ios" || fail "the baseline fingerprint was not sent"
  contains "$output" "runtime version: the baseline's ios fingerprint, fingerprint-ios" || fail "the source was not logged: $output"
}

@test "the baseline fingerprint follows OTA_SMOKE_PLATFORMS" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios","android":"fingerprint-android"}}'
  OTA_SMOKE_PLATFORMS=android OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  contains "$argv" "expo-runtime-version: fingerprint-android" || fail "the android fingerprint was not sent: $argv"
  not_contains "$argv" "fingerprint-ios" || fail "the iOS fingerprint was sent for android: $argv"
}

@test "an explicit runtime version wins over the baseline" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios"}}'
  OTA_RUNTIME_VERSION=1.0.0 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  contains "$argv" "expo-runtime-version: 1.0.0" || fail "the explicit version was not sent: $argv"
  not_contains "$argv" "fingerprint-ios" || fail "the baseline overrode the explicit version: $argv"
}

@test "with no baseline file, no runtime header is sent" {
  stub_curl
  OTA_BASELINE_BUILD_INFO="$BATS_TEST_TMPDIR/absent.json" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status with no baseline file: $output"
  not_contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-runtime-version" || fail "sent a header with no baseline file"
}

@test "a baseline with no fingerprint for a platform is fatal, naming it" {
  stub_curl
  baseline_file '{"fingerprint":{"android":"fingerprint-android"}}'
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "accepted a baseline with no iOS fingerprint: $output"
  contains "$output" "has no fingerprint.ios" || fail "the platform was not named: $output"
  [ -z "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" ] || fail "asked the server anyway"
}

@test "a platform the publish skipped needs no fingerprint, and is not asked for" {
  stub_curl
  baseline_file '{"fingerprint":{"android":"fingerprint-android"}}'
  mkdir -p "$WORKFLOWS_OTA_DIR"
  printf '[{"id":"0193-update","platform":"android"}]\n' > "$WORKFLOWS_OTA_DIR/xprem-update-metadata.json"
  OTA_SMOKE_PLATFORMS="ios android" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "skipping ios" || fail "the skip was not logged: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  not_contains "$argv" "expo-platform: ios" || fail "asked for the skipped platform: $argv"
  contains "$argv" "expo-platform: android" || fail "did not ask for android: $argv"
}

@test "by default both platforms are checked, each under its own fingerprint" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios","android":"fingerprint-android"}}'
  OTA_SMOKE_PLATFORMS="" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  [ "$(printf '%s\n' "$argv" | wc -l | tr -d ' ')" -eq 2 ] || fail "not one request per platform: $argv"
  printf '%s\n' "$argv" | grep -q 'expo-platform: ios.*expo-runtime-version: fingerprint-ios' || fail "iOS was not asked under its fingerprint: $argv"
  printf '%s\n' "$argv" | grep -q 'expo-platform: android.*expo-runtime-version: fingerprint-android' || fail "Android was not asked under its fingerprint: $argv"
}

@test "an Android update that is not served fails the check, naming Android, while iOS is fine" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios","android":"fingerprint-android"}}'
  WORKFLOWS_TEST_NOUPDATE_PLATFORM=android OTA_SMOKE_PLATFORMS="ios android" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "a missing Android update passed: $output"
  contains "$output" "noUpdateAvailable for channel beta, platform android, runtime version fingerprint-android" || fail "Android was not named: $output"
  contains "$output" "manifest for beta is being served" || fail "iOS was not checked first: $output"
}

@test "an explicit runtime version is the runtime version of every platform" {
  stub_curl
  baseline_file '{"fingerprint":{"ios":"fingerprint-ios","android":"fingerprint-android"}}'
  OTA_SMOKE_PLATFORMS="ios android" OTA_RUNTIME_VERSION=1.0.0 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  argv="$(grep '^curl ' "$WORKFLOWS_TEST_LOG")"
  [ "$(printf '%s\n' "$argv" | grep -c 'expo-runtime-version: 1.0.0')" -eq 2 ] || fail "the override was not sent for both: $argv"
  not_contains "$argv" "fingerprint-" || fail "a baseline fingerprint overrode it: $argv"
}

@test "a baseline that is not JSON is fatal" {
  stub_curl
  baseline_file '{not json'
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -ne 0 ] || fail "accepted an unreadable baseline: $output"
  contains "$output" "could not read fingerprint.ios from $OTA_BASELINE_BUILD_INFO" || fail "unexpected message: $output"
}

# multipart NAME JSON - a protocol 1 answer with one part.
multipart() {
  printf -- '--b\r\nContent-Disposition: form-data; name="%s"\r\nContent-Type: application/json\r\n\r\n%s\r\n--b--\r\n' "$1" "$2"
}

@test "the expo-app-id header comes from OTA_APP_ID, else EXPO_APP_ID, and is left out without either" {
  stub_curl
  OTA_APP_ID=from-ota EXPO_APP_ID=from-expo OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-app-id: from-ota" || fail "OTA_APP_ID was not sent: $(cat "$WORKFLOWS_TEST_LOG")"
  : > "$WORKFLOWS_TEST_LOG"
  EXPO_APP_ID=from-expo OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-app-id: from-expo" || fail "EXPO_APP_ID was not sent: $(cat "$WORKFLOWS_TEST_LOG")"
  : > "$WORKFLOWS_TEST_LOG"
  OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$(grep '^curl ' "$WORKFLOWS_TEST_LOG")" "expo-app-id" || fail "an empty app id became a header"
  contains "$output" "no OTA_APP_ID or EXPO_APP_ID" || fail "the missing app id was not reported: $output"
}

# Protocol 1: a known channel with nothing for this runtime version answers 200.
@test "a noUpdateAvailable directive is a failure, with the fix" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart directive '{"type":"noUpdateAvailable"}')" \
    OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=fp-1 smoke beta
  [ "$status" -eq 1 ] || fail "a noUpdateAvailable answer passed: $output"
  contains "$output" "answered noUpdateAvailable for channel beta, platform ios, runtime version fp-1" || fail "unexpected message: $output"
  contains "$output" "Fix: check that the publish went to the branch" || fail "no fix: $output"
}

@test "any other directive is a failure, naming it" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart directive '{"type":"rollBackToEmbedded"}')" \
    OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "a rollback directive passed: $output"
  contains "$output" "answered a 'rollBackToEmbedded' directive for channel beta, platform ios, not a manifest" || fail "unexpected message: $output"
}

@test "a directive that is not JSON is a failure" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart directive '{nope')" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "a broken directive passed: $output"
  contains "$output" "the directive the server answered for channel beta, platform ios is not JSON" || fail "unexpected message: $output"
}

@test "a 200 with neither a manifest nor a directive part is a failure" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="manifest bytes" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "a body with no manifest part passed: $output"
  contains "$output" "has neither a manifest nor a directive part" || fail "unexpected message: $output"
}

@test "a manifest that is not JSON is a failure" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart manifest '{nope')" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "a broken manifest passed: $output"
  contains "$output" "the manifest served for channel beta, platform ios is not JSON" || fail "unexpected message: $output"
}

@test "a manifest for another runtime version is a failure" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart manifest '{"id":"u1","runtimeVersion":"fp-old","launchAsset":{"url":"https://u.example.test/a?platform=ios"}}')" \
    OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=fp-1 smoke beta
  [ "$status" -eq 1 ] || fail "a manifest for another runtime version passed: $output"
  contains "$output" "runtime version fp-1 is for runtime version 'fp-old'" || fail "unexpected message: $output"
}

@test "a manifest for another platform is a failure" {
  stub_curl
  WORKFLOWS_TEST_MANIFEST="$(multipart manifest '{"id":"u1","runtimeVersion":"fp-1","launchAsset":{"url":"https://u.example.test/a?platform=android&x=1"}}')" \
    OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=fp-1 smoke beta
  [ "$status" -eq 1 ] || fail "a manifest for android passed as ios: $output"
  contains "$output" "is not for ios: its launch asset is 'https://u.example.test/a?platform=android&x=1'" || fail "unexpected message: $output"
}

@test "with eoas's update metadata and a full rollout, the served update must be the one just published" {
  stub_curl
  mkdir -p "$WORKFLOWS_OTA_DIR"
  printf '[{"id":"0193-UPDATE","platform":"ios"},{"id":"other","platform":"android"}]\n' > "$WORKFLOWS_OTA_DIR/xprem-update-metadata.json"
  OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=fp-1 smoke beta
  [ "$status" -eq 0 ] || fail "the update just published (another case) failed: $output"
  contains "$output" "the served manifest is the update just published (0193-update)" || fail "unexpected message: $output"
  WORKFLOWS_TEST_UPDATE_ID=older OTA_MANIFEST_URL=https://u.example.test/manifest OTA_RUNTIME_VERSION=fp-1 smoke beta
  [ "$status" -eq 1 ] || fail "an older update passed: $output"
  contains "$output" "is update 'older', not '0193-UPDATE', the one just published" || fail "unexpected message: $output"
}

@test "the update id is not checked for a staged rollout, an unchanged platform, or without metadata" {
  stub_curl
  mkdir -p "$WORKFLOWS_OTA_DIR"
  printf '[{"id":"new","platform":"ios"}]\n' > "$WORKFLOWS_OTA_DIR/xprem-update-metadata.json"
  WORKFLOWS_TEST_UPDATE_ID=older OTA_ROLLOUT=25 OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "a staged rollout was held to the id: $output"
  contains "$output" "a staged rollout (25%) may serve the previous update" || fail "unexpected message: $output"
  WORKFLOWS_TEST_UPDATE_ID=older OTA_SMOKE_PLATFORMS=android OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "an unchanged platform was held to an id: $output"
  contains "$output" "eoas published no new android update" || fail "unexpected message: $output"
  WORKFLOWS_TEST_UPDATE_ID=older OTA_UPDATE_METADATA="$BATS_TEST_TMPDIR/none.json" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 0 ] || fail "no metadata failed: $output"
  contains "$output" "no update metadata at $BATS_TEST_TMPDIR/none.json" || fail "unexpected message: $output"
}

@test "update metadata that is not JSON is a failure" {
  stub_curl
  printf '{nope' > "$BATS_TEST_TMPDIR/bad.json"
  OTA_UPDATE_METADATA="$BATS_TEST_TMPDIR/bad.json" OTA_MANIFEST_URL=https://u.example.test/manifest smoke beta
  [ "$status" -eq 1 ] || fail "broken metadata passed: $output"
  contains "$output" "could not read the published update ids from $BATS_TEST_TMPDIR/bad.json" || fail "unexpected message: $output"
}
