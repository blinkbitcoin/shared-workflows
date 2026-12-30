#!/usr/bin/env bash
# self-integration.yml's scenario step: run one set of the integration scenarios
# from the recording store actions/cache/restore restored.
#
# Usage: nightly.sh
#
# A store recorded for these inputs is replayed. Any other (a miss, a restore of
# other inputs' store, or one whose recorded TUF metadata, sigstore's or
# GitHub's, has expired, about seven days after a recording) needs recording:
#   on a push     one pass that records only what the store lacks. Every
#                 scenario is judged in it as in a replay.
#   every night   (INTEGRATION_PROVE=true) a full recording and then a replay of
#                 it, which is what proves a store. Once both passed it writes
#                 recorded=true to $GITHUB_OUTPUT, and the workflow saves the
#                 store under this run's key. No other run saves one: an unproven
#                 store would fail a later replay for no fault of its commit.
#
# Env: CACHE_PRIMARY_KEY - actions/cache/restore's cache-primary-key output,
# integration-recordings-v3-<set>-<hash of the inputs>-<run id> (required).
# CACHE_MATCHED_KEY - its cache-matched-key output, the key of the store it
# restored, empty on a miss. The store is these inputs' when the two keys
# agree once the run id is taken off.
# SET, INTEGRATION_PART - the scenarios to run (scripts/integration/run.sh).
#
# Exit: what the first failing make exits; 0 when every run passed.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
set="${SET:-default}"
store="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration/proxy"

require_env "CACHE_PRIMARY_KEY:the cache-primary-key output of actions/cache/restore"
matched="${CACHE_MATCHED_KEY:-}"

record=""
if [ -z "$matched" ] || [ "${matched%-*}" != "${CACHE_PRIMARY_KEY%-*}" ]; then
  log "integration nightly: no recording store for this key; recording"
  record=1
elif [ ! -d "$store" ]; then
  log "integration nightly: the restored store has no $store; recording"
  record=1
else
  expires="$(node "$root/scripts/integration/package-proxy.mjs" --mode tuf-expiry --cache "$store")" ||
    die "could not read the recorded sigstore metadata under $store"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "$expires" ] && [[ "$expires" < "$now" ]]; then
    log "integration nightly: the recorded sigstore metadata expired on $expires; recording"
    record=1
  fi
fi

if [ -z "$record" ]; then
  make -C "$root" test-integration SET="$set"
elif [ "${INTEGRATION_PROVE:-}" = true ]; then
  make -C "$root" test-integration SET="$set" ARGS=--record
  make -C "$root" test-integration SET="$set"
  gh_output recorded true
else
  make -C "$root" test-integration SET="$set" ARGS=--record-missing
fi
