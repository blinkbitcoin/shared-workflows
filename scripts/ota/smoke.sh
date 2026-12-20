#!/usr/bin/env bash
# Fetch the published manifest for a channel and assert the update server
# actually serves it.
#
# A publish that "succeeded" but serves nothing is indistinguishable from a
# working one until a user opens the app, so this fetches the manifest the
# client would fetch, with the same expo-* headers, and fails when it does not
# come back.
#
# Every platform the publish produced is checked, ios and android, one after the
# other: eoas publishes both, and an update that is broken for one would pass a
# check of the other.
#
# With no OTA_RUNTIME_VERSION, each platform's runtime version is its own
# fingerprint in OTA_BASELINE_BUILD_INFO, the channel's baseline: the fingerprint
# gate only lets an update through when this commit fingerprints the same, and
# that fingerprint is the runtime version the update is served under. A baseline
# file with no fingerprint for a platform is an error naming it, unless eoas's
# update metadata is there and lists no update for that platform (the publish
# skipped it), which skips the platform. OTA_RUNTIME_VERSION, when set, is the
# runtime version of every platform.
#
# A 200 is not enough. Under expo-updates protocol 1 a server that knows the
# channel but has no update for that runtime version and platform answers 200
# with a `noUpdateAvailable` directive, so the answer has to be a manifest part,
# for the runtime version asked for (its runtimeVersion) and the platform (the
# platform= of its launch asset's URL, as xprem v3.2.8 builds it). When the
# publish wrote eoas's update metadata (--emitMetadata) and the rollout was 100,
# the manifest's id must also be the update just published for the platform; a
# staged rollout may serve the previous update to this request, so it is not
# held to the id.
#
# eoas 3.x servers route a request by its `expo-app-id` header, which the app
# sends from updates.requestHeaders; this sends the same, from OTA_APP_ID, else
# EXPO_APP_ID (the name environment-variables carries for the app config).
#
# Usage: smoke.sh CHANNEL
# Env: OTA_MANIFEST_URL (empty skips the smoke), OTA_RUNTIME_VERSION,
#      OTA_BASELINE_BUILD_INFO, OTA_SMOKE_PLATFORMS (default "ios android"), OTA_APP_ID or
#      EXPO_APP_ID, OTA_ROLLOUT (default 100), OTA_UPDATE_METADATA (default
#      $WORKFLOWS_OTA_DIR/xprem-update-metadata.json).
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/release-env.sh"

channel="${1:?usage: smoke.sh CHANNEL}"
url="${OTA_MANIFEST_URL:-}"
if [ -z "$url" ]; then
  log "OTA_MANIFEST_URL is empty - skipping the manifest smoke check"
  exit 0
fi
require_cmd curl yq

platforms="${OTA_SMOKE_PLATFORMS:-ios android}"
body="${RUNNER_TEMP:-/tmp}/workflows-ota-manifest"
part_file="$body.part"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -f "$body" "$part_file"'

app_args=()
app_id="${OTA_APP_ID:-${EXPO_APP_ID:-}}"
if [ -n "$app_id" ]; then
  app_args=(-H "expo-app-id: $app_id")
else
  log "no OTA_APP_ID or EXPO_APP_ID - asking without an expo-app-id header, which an eoas 3 server answers only through its single-app fallback"
fi

# One request for the manifest, setting `code`. It fails only for what asking
# again can fix: no answer at all, or a 5xx from a server that is restarting or
# overloaded. Any other status is the server's answer, judged below. Its
# failures are explicit returns, because retry_command runs it where `set -e`
# does not apply.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
fetch_manifest() {
  code="$(curl -sS -o "$body" -w '%{http_code}' \
    -H "expo-channel-name: $channel" \
    -H "expo-platform: $platform" \
    -H "expo-protocol-version: 1" \
    -H "expo-api-version: 1" \
    "${runtime_args[@]+"${runtime_args[@]}"}" \
    "${app_args[@]+"${app_args[@]}"}" \
    -H 'accept: multipart/mixed' \
    "$url")" || { code=""; log "manifest request to $url failed"; return 1; }
  log "HTTP $code, $(wc -c < "$body" | tr -d ' ') bytes"
  case "$code" in 5??) return 1 ;; esac
}

metadata="${OTA_UPDATE_METADATA:-${WORKFLOWS_OTA_DIR:-}/xprem-update-metadata.json}"
rollout="${OTA_ROLLOUT:-100}"
baseline="${OTA_BASELINE_BUILD_INFO:-}"
# metadata_id PLATFORM - the update id eoas published for PLATFORM, empty when it
# published none; fails when the metadata is not JSON.
metadata_id() {
  yq -p json -o yaml -r ".[] | select(.platform == \"$1\") | .id // \"\"" "$metadata"
}

check_platform() {
  platform="$1"
  runtime="${OTA_RUNTIME_VERSION:-}"
  if [ -z "$runtime" ] && [ -n "$baseline" ] && [ -f "$baseline" ]; then
    runtime="$(yq -r ".fingerprint.$platform // \"\"" "$baseline")" || die "could not read fingerprint.$platform from $baseline"
    [ "$runtime" != "null" ] || runtime=""
    if [ -n "$runtime" ]; then
      log "runtime version: the baseline's $platform fingerprint, $runtime"
    elif [ -f "$metadata" ] && published="$(metadata_id "$platform")" && [ -z "$published" ]; then
      log "eoas published no $platform update and the baseline has no $platform fingerprint - skipping $platform"
      return 0
    else
      die "the baseline $baseline has no fingerprint.$platform: the $platform update cannot be asked for under its runtime version"
    fi
  fi
  runtime_args=()
  [ -z "$runtime" ] || runtime_args=(-H "expo-runtime-version: $runtime")

  # Three attempts, 5 seconds apart: enough to ride out a dropped connection or a
  # server restart, short enough that a manifest that is really missing fails
  # fast. A GET of the manifest changes nothing on the server, so repeating it is
  # safe.
  group "ota manifest smoke ($channel, $platform)"
  code=""
  if ! retry_command 3 5 -- fetch_manifest; then
    [ -n "$code" ] || die "manifest request to $url failed"
  fi
  endgroup

  [ "$code" = "200" ] || die "manifest for $channel returned HTTP $code (expected 200)"
  [ -s "$body" ] || die "manifest for $channel came back empty"

  # part NAME - write the body of the multipart part named NAME (its
  # Content-Disposition's name="...") to $part_file; empty when there is none.
  part() {
    awk -v want="$1" '
      { sub(/\r$/, "") }
      /^--/ { name = ""; inbody = 0; next }
      inbody { if (name == want) print; next }
      tolower($0) ~ /^content-disposition:/ { if (match($0, /name="[^"]*"/)) name = substr($0, RSTART + 6, RLENGTH - 7); next }
      $0 == "" { inbody = 1 }
    ' "$body" > "$part_file"
  }
  # field EXPRESSION - one value of the JSON in $part_file, empty when absent.
  field() { yq -p json -o yaml -r "$1 // \"\"" "$part_file"; }
  what="channel $channel, platform $platform${runtime:+, runtime version $runtime}"

  part directive
  if [ -s "$part_file" ]; then
    directive="$(field .type)" || die "the directive the server answered for $what is not JSON"
    if [ "$directive" = "noUpdateAvailable" ]; then
      die_fix "the update server answered noUpdateAvailable for $what: nothing it serves there is the update just published" \
        "check that the publish went to the branch this channel maps to and under the runtime version the store build reports (the fingerprint gate's), and that environment-variables gives publish-ota the build's app configuration" \
        "publish-otayml"
    fi
    die "the update server answered a '$directive' directive for $what, not a manifest"
  fi

  part manifest
  [ -s "$part_file" ] || die "the 200 answer for $what has neither a manifest nor a directive part - not an expo-updates protocol 1 response"
  served_id="$(field .id)" || die "the manifest served for $what is not JSON"
  served_runtime="$(field .runtimeVersion)"
  launch_url="$(field .launchAsset.url)"
  if [ -n "$runtime" ] && [ "$served_runtime" != "$runtime" ]; then
    die "the manifest served for $what is for runtime version '$served_runtime'"
  fi
  case "$launch_url" in
    *[?\&]platform="$platform"\&* | *[?\&]platform="$platform") ;;
    *) die "the manifest served for $what is not for $platform: its launch asset is '$launch_url'" ;;
  esac

  if [ "$rollout" != "100" ]; then
    log "a staged rollout ($rollout%) may serve the previous update to this request - the update id is not checked"
  elif [ -f "$metadata" ]; then
    expected_id="$(metadata_id "$platform")" ||
      die "could not read the published update ids from $metadata"
    if [ -z "$expected_id" ]; then
      log "eoas published no new $platform update (no change since the last one) - the update id is not checked"
    else
      expected_lower="$(printf '%s' "$expected_id" | tr '[:upper:]' '[:lower:]')"
      served_lower="$(printf '%s' "$served_id" | tr '[:upper:]' '[:lower:]')"
      [ "$served_lower" = "$expected_lower" ] ||
        die "the manifest served for $what is update '$served_id', not '$expected_id', the one just published"
      log "the served manifest is the update just published ($served_id)"
    fi
  else
    log "no update metadata at $metadata - the update id is not checked"
  fi
  log "manifest for $channel is being served (update $served_id)"
}

for platform in $platforms; do
  check_platform "$platform"
done
exit
