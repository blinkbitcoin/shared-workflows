#!/usr/bin/env bash
# Runs one part of the app's user stories with story-contract, in Jest, in a browser or on
# the emulator that is up, and leaves what the run summary reads
# (stories-summary.mjs) in $STORIES_OUT: the run's report and part.json.
#
# In: STORIES_ADAPTER           jest, browser or emulator
#     STORIES_SIZE              smoke or full
#     STORIES_SHARD             its part, as 2/4 (default 1/1)
#     STORIES_PHONE             jest: android or ios; empty runs both
#     STORIES_CONFIG            the story-contract configuration, consumer-relative
#     STORIES_WITHOUT           requirements whose stories are left out, space separated
#     STORIES_SECRETS           NAME=value lines, given to this run alone
#     STORIES_SERVICES_SCRIPT   consumer-relative script that names each outside service the
#                               stories need and that does not answer, one line each, and
#                               fails if there is one; run before the stories, and again
#                               when any was red, so an outage is not taken for a bug
#     STORIES_OUT               default $WORKFLOWS_OUT/forensics/stories
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/e2e-env.sh"
require_cmd pnpm jq
require_env STORIES_ADAPTER:jest STORIES_SIZE:full STORIES_CONFIG:user-stories/story-contract.config.mts

out="${STORIES_OUT:-$WORKFLOWS_OUT/forensics/stories}"
shard="${STORIES_SHARD:-1/1}"
root="$(consumer_root)"
mkdir -p "$out"
cd "$root"

args=(run --config "$STORIES_CONFIG" --shard "$shard" --reports "$out")
case "$STORIES_ADAPTER" in
  jest)
    args+=(--jest)
    [ -z "${STORIES_PHONE:-}" ] || args+=(--phone "$STORIES_PHONE")
    ;;
  browser) args+=(--web --shots) ;;
  emulator) [ -z "${ANDROID_SERIAL:-}" ] || args+=(--device "$ANDROID_SERIAL") ;;
  *) die "STORIES_ADAPTER is '$STORIES_ADAPTER': jest, browser or emulator" ;;
esac
case "$STORIES_SIZE" in
  smoke) args+=(--smoke) ;;
  full) ;;
  *) die "STORIES_SIZE is '$STORIES_SIZE': smoke or full" ;;
esac
[ -z "${STORIES_SERVICES_SCRIPT:-}" ] || [ -f "$STORIES_SERVICES_SCRIPT" ] \
  || die "STORIES_SERVICES_SCRIPT points at a missing file: $root/$STORIES_SERVICES_SCRIPT"
for need in ${STORIES_WITHOUT:-}; do args+=(--without "$need"); done

# The secrets reach the stories and the services script, and nothing else in the job.
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [[ "$line" =~ ^[A-Z][A-Z0-9_]*= ]] || die "a line of stories-secrets is not NAME=value"
  [ -z "${GITHUB_ACTIONS:-}" ] || printf '::add-mask::%s\n' "${line#*=}"
  export "${line?}"
done <<<"${STORIES_SECRETS:-}"

# part STATE [DOWN] - what this machine did, for the summary
part() {
  jq -n --arg adapter "$STORIES_ADAPTER" --arg shard "$shard" --arg phone "${STORIES_PHONE:-}" \
    --arg state "$1" --arg down "${2:-}" \
    '{adapter: $adapter, shard: $shard, phone: $phone, state: $state, down: ($down | split("\n") | map(select(. != "")))}' \
    >"$out/part.json"
}

# down - the services that do not answer, one line each; nothing when all do
down() {
  [ -n "${STORIES_SERVICES_SCRIPT:-}" ] || return 0
  local said
  if said="$(bash "$STORIES_SERVICES_SCRIPT" 2>&1)"; then return 0; fi
  printf '%s\n' "${said:-$STORIES_SERVICES_SCRIPT failed and named no service}"
}

missing="$(down)"
if [ -n "$missing" ]; then
  part not-run "$missing"
  die "no story ran, for what they need does not answer: $missing"
fi

part started
status=0
group "Stories ($STORIES_ADAPTER${STORIES_PHONE:+, $STORIES_PHONE}, $shard)"
pnpm exec story-contract "${args[@]}" || status=$?
endgroup

missing=""
[ "$status" -eq 0 ] || missing="$(down)"
[ -z "$missing" ] || warn "a service the stories need stopped answering during the run: $missing"
part finished "$missing"
exit "$status"
