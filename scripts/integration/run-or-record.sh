#!/usr/bin/env bash
# Run the integration scenarios (run.sh), and when a replay lacks a recorded
# download, fetch it and run the scenarios that lacked it again. What the
# recordings of one machine hold goes stale for reasons that are no fault of the
# change under test: the template moved to a version this machine never
# downloaded, a cache was pruned, sigstore's metadata expired. So none of them
# fails a local run.
#
# Usage: run-or-record.sh [run.sh's arguments]
#
# The first run is an ordinary replay, with no route out: a machine whose
# recordings are complete needs no network. Only the scenarios that lacked a
# recording run again, with --record-missing, and that run judges them as a
# replay does. Any other failure still fails.
#
# On GitHub (GITHUB_ACTIONS=true) this is run.sh alone: nightly.sh decides there
# what is recorded, and a replay that misses must fail, since that is what proves
# a store before it is saved.
#
# Env: what run.sh reads, passed on; WORKFLOWS_INTEGRATION_RUN_PROGRAM - the
# program run in place of run.sh (for the tests).
#
# Exit: run.sh's own; after a second run that passed, the first's when something
# else failed in it too.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

program="${WORKFLOWS_INTEGRATION_RUN_PROGRAM:-$(dirname "$0")/run.sh}"
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  exec bash "$program" "$@"
fi

failures="$(mktemp)"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -f "$failures"'

status=0
INTEGRATION_FAILURES_FILE="$failures" bash "$program" "$@" || status=$?
unrecorded=()
while read -r kind scenario; do
  [ "$kind" != unrecorded ] || unrecorded+=("$scenario")
done < "$failures"
if [ "$status" -eq 0 ] || [ "${#unrecorded[@]}" -eq 0 ]; then
  exit "$status"
fi

log "integration: this machine lacks downloads for ${unrecorded[*]} - fetching them and running again"
# No load limit: the load now is the first run's own.
again=0
INTEGRATION_MAX_LOAD=0 bash "$program" --record-missing "${unrecorded[@]}" || again=$?
[ "$again" -eq 0 ] || exit "$again"

others="$(sed -n 's/^failed //p' "$failures" | paste -sd, - | sed 's/,/, /g')"
if [ -n "$others" ]; then
  log "::error::integration: ${unrecorded[*]} passed once the downloads were there; still failed in the first run: $others"
  exit "$status"
fi
exit 0
