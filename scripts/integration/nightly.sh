#!/usr/bin/env bash
# self-integration.yml's scenario step: replay the integration scenarios from
# the recording store actions/cache/restore restored, recording first when that
# store is not one of these inputs.
#
# Usage: nightly.sh
#
# Env: CACHE_PRIMARY_KEY - actions/cache/restore's cache-primary-key output,
# integration-recordings-v2-<hash of the inputs>-<run id> (required).
# CACHE_MATCHED_KEY - its cache-matched-key output, the key of the store it
# restored, empty on a miss. The store is these inputs' when the two keys
# agree once the run id is taken off. Anything else (a miss, or a restore of
# other inputs' store) records first: `make test-integration ARGS=--record`,
# then replays it, which is what proves the store a later night restores. A
# store whose recorded TUF metadata (sigstore's or GitHub's) has expired is recorded again too:
# run.sh refuses to replay it (about seven days after a recording, whatever
# the key). A night that recorded writes recorded=true to $GITHUB_OUTPUT once
# every replay passed, and the workflow then saves the store under this run's
# key, which no earlier night holds.
# INTEGRATION_NIGHTLY_SET - the sets the night runs, one SET a word ("default"
# today: the slow set, publish-internal and the Android E2E scenario that
# needs KVM, is run by hand for its cost; self-integration.yml says what the
# night therefore does not cover).
#
# Exit: what the first failing make exits; 0 when every run passed.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
sets="${INTEGRATION_NIGHTLY_SET:-default}"
store="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration/proxy"

require_env "CACHE_PRIMARY_KEY:the cache-primary-key output of actions/cache/restore"
matched="${CACHE_MATCHED_KEY:-}"

record=""
if [ -z "$matched" ] || [ "${matched%-*}" != "${CACHE_PRIMARY_KEY%-*}" ]; then
  log "integration nightly: no recording store for this key; recording first"
  record=1
elif [ ! -d "$store" ]; then
  log "integration nightly: the restored store has no $store; recording first"
  record=1
else
  expires="$(node "$root/scripts/integration/package-proxy.mjs" --mode tuf-expiry --cache "$store")" ||
    die "could not read the recorded sigstore metadata under $store"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "$expires" ] && [[ "$expires" < "$now" ]]; then
    log "integration nightly: the recorded sigstore metadata expired on $expires; recording first"
    record=1
  fi
fi

for set in $sets; do
  if [ -n "$record" ]; then
    make -C "$root" test-integration SET="$set" ARGS=--record
  fi
  make -C "$root" test-integration SET="$set"
done

if [ -n "$record" ]; then
  gh_output recorded true
fi
