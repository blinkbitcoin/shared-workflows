#!/usr/bin/env bash
# Runs one part of the app's user stories with story-contract, in Jest, in a browser or on
# the emulator that is up, and leaves what the run summary reads
# (stories-summary.mjs) in $STORIES_OUT: the run's report and part.json. No secret is in what
# it leaves: that is uploaded, and an artifact has no masks as a log has.
#
# Usage: run-stories.sh          run them
#        run-stories.sh begin    only say which part this machine is given, before its setup,
#                                so a setup that fails is not taken for the last attempt's run
#
# In: STORIES_ADAPTER           jest, browser or emulator
#     STORIES_SIZE              smoke or full; Jest also affected (the stories the change can
#                               affect) or record (full, and note which files each story runs)
#     STORIES_RECORD            affected: the record of the last recorded run; when there is
#                               none, or its commit cannot be had, every story runs
#     STORIES_SHARD             its part, as 2/4 (default 1/1)
#     STORIES_PHONE             jest: android or ios; empty runs both
#     STORIES_JEST_CACHE        jest: the folder Jest keeps the code it compiled in, for the next
#                               run; removed when a secret got into it. Empty: Jest's own
#     STORIES_CONFIG            the story-contract configuration, consumer-relative
#     STORIES_WITHOUT           requirements whose stories are left out, space separated; the
#                               services script sees it too, and need not ask what they use
#     STORIES_SECRETS           NAME=value lines, given to this run alone
#     STORIES_SERVICES_SCRIPT   consumer-relative script that names each outside service the
#                               stories need and that does not answer, one line each, and
#                               fails if there is one; run before the stories, and again
#                               when any was red, so an outage is not taken for a bug
#     STORIES_OUT               default $WORKFLOWS_OUT/forensics/stories
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/e2e-env.sh"
require_cmd jq
require_env STORIES_ADAPTER:jest

out="${STORIES_OUT:-$WORKFLOWS_OUT/forensics/stories}"
shard="${STORIES_SHARD:-1/1}"
mkdir -p "$out"

# part DIRECTORY STATE [DOWN] - what this machine did, for the summary
part() {
  jq -n --arg adapter "$STORIES_ADAPTER" --arg shard "$shard" --arg phone "${STORIES_PHONE:-}" \
    --arg state "$2" --arg down "${3:-}" \
    '{adapter: $adapter, shard: $shard, phone: $phone, state: $state, down: ($down | split("\n") | map(select(. != "")))}' \
    >"$1/part.json"
}

case "${1:-}" in
  begin) part "$out" given; exit 0 ;;
  "") ;;
  *) die "usage: run-stories.sh [begin]" ;;
esac
require_cmd pnpm perl
require_env STORIES_SIZE:full STORIES_CONFIG:user-stories/story-contract.config.mts

root="$(consumer_root)"
cd "$root"

# Everything is written here first, and only what holds no secret reaches $out.
work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/stories.XXXXXX")"
hidden=""
# shellcheck disable=SC2329  # invoked by at_exit below
publish() {
  # shellcheck disable=SC2016  # perl reads its own variables
  [ -z "$hidden" ] || find "$work" -type f -exec env HIDDEN="$hidden" perl -0777 -pi -e '
    BEGIN { $any = join "|", map quotemeta, sort { length $b <=> length $a } grep length, split /\n/, $ENV{HIDDEN} }
    s/$any/***/g' {} +
  if [ -n "$hidden" ] && grep -rqF -f <(printf '%s' "$hidden") "$work"; then
    warn "the reports are not kept: the secrets could not be taken out of them"
  else
    cp -R "$work/." "$out/"
  fi
  rm -rf "${work:?}"
}
at_exit publish

args=(run --config "$STORIES_CONFIG" --shard "$shard" --reports "$work")
case "$STORIES_ADAPTER" in
  jest)
    args+=(--jest)
    [ -z "${STORIES_PHONE:-}" ] || args+=(--phone "$STORIES_PHONE")
    [ -z "${STORIES_JEST_CACHE:-}" ] || args+=(--cache "$STORIES_JEST_CACHE")
    ;;
  browser) args+=(--web --shots) ;;
  emulator) [ -z "${ANDROID_SERIAL:-}" ] || args+=(--device "$ANDROID_SERIAL") ;;
  *) die "STORIES_ADAPTER is '$STORIES_ADAPTER': jest, browser or emulator" ;;
esac
case "$STORIES_SIZE" in
  smoke) args+=(--smoke) ;;
  full) ;;
  record) args+=(--record) ;;
  affected)
    require_env STORIES_RECORD:stories-files-run/files-run.json
    args+=(--affected "$STORIES_RECORD")
    ;;
  *) die "STORIES_SIZE is '$STORIES_SIZE': smoke or full, and for Jest affected or record" ;;
esac
[ -z "${STORIES_SERVICES_SCRIPT:-}" ] || [ -f "$STORIES_SERVICES_SCRIPT" ] \
  || die "STORIES_SERVICES_SCRIPT points at a missing file: $root/$STORIES_SERVICES_SCRIPT"
for need in ${STORIES_WITHOUT:-}; do args+=(--without "$need"); done

# The change is what differs from the recorded commit, which a shallow checkout does not have.
# Without it story-contract runs every story and says why, so a failure here is no more than that.
if [ "$STORIES_SIZE" = affected ] && [ -f "$STORIES_RECORD" ]; then
  commit="$(jq -r '.commit | strings | select(test("^[0-9a-f]{40}$"))' "$STORIES_RECORD" || true)"
  [ -z "$commit" ] || git cat-file -e "$commit^{commit}" 2>/dev/null \
    || git fetch --quiet --no-tags --depth=1 origin "$commit" \
    || warn "the commit of the last recorded run, $commit, could not be fetched"
fi

# The secrets reach the stories and the services script, and nothing else in the job.
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [[ "$line" =~ ^[A-Z][A-Z0-9_]*= ]] || die "a line of stories-secrets is not NAME=value"
  value="${line#*=}"
  if [ -z "$value" ]; then
    # The plan left out the stories that need it, and said so.
    [ -z "${STORIES_WITHOUT:-}" ] || continue
    die "${line%%=*} in stories-secrets is empty"
  fi
  # Shorter, it would be blanked out of every number and word that holds it.
  [ "${#value}" -ge 8 ] || die "${line%%=*} in stories-secrets is shorter than 8 characters: a setting that is no secret goes in environment-variables"
  # As it is, and as a report or an address writes it.
  forms="$(VALUE="$value" jq -rn 'env.VALUE | ., (@json | .[1:-1]), @uri')"
  hidden="$hidden$forms"$'\n'
  [ -z "${GITHUB_ACTIONS:-}" ] || while IFS= read -r form; do printf '::add-mask::%s\n' "$form"; done <<<"$forms"
  export "${line?}"
done <<<"${STORIES_SECRETS:-}"

# down - the services that do not answer, one line each; nothing when all do
down() {
  [ -n "${STORIES_SERVICES_SCRIPT:-}" ] || return 0
  local said
  if said="$(bash "$STORIES_SERVICES_SCRIPT" 2>&1)"; then return 0; fi
  printf '%s\n' "${said:-$STORIES_SERVICES_SCRIPT failed and named no service}"
}

missing="$(down)"
if [ -n "$missing" ]; then
  part "$work" not-run "$missing"
  die "no story ran, for what they need does not answer: $missing"
fi

part "$work" started
status=0
group "Stories ($STORIES_ADAPTER${STORIES_PHONE:+, $STORIES_PHONE}, $shard)"
pnpm exec story-contract "${args[@]}" || status=$?
endgroup

# A compiler can write a variable's value into the code, and pull requests read this folder.
compiled="${STORIES_JEST_CACHE:-}"
if [ -n "$compiled" ] && [ -n "$hidden" ] && grep -rqF -f <(printf '%s' "$hidden") "$compiled" 2>/dev/null; then
  rm -rf "${compiled:?}"
  warn "what Jest compiled is not kept: a secret is written into it"
fi

missing=""
[ "$status" -eq 0 ] || missing="$(down)"
[ -z "$missing" ] || warn "a service the stories need stopped answering during the run: $missing"
part "$work" finished "$missing"
exit "$status"
