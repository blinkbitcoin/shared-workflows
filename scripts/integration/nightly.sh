#!/usr/bin/env bash
# self-integration.yml's one step: replay the integration scenarios from the
# recording store actions/cache restored, recording first when that store is
# not the one the key asks for.
#
# Usage: nightly.sh
#
# Env: CACHE_HIT - actions/cache's cache-hit output, "true" when the store
# restored is the key's exactly. Anything else (a miss, or a restore from an
# older key's prefix) records first: `make test-integration ARGS=--record`,
# then replays it, which is what proves the store a later night restores. A
# store whose recorded sigstore metadata has expired is recorded again too:
# run.sh refuses to replay it (about seven days after a recording, whatever
# the key), and the key does not move with time.
# INTEGRATION_NIGHTLY_SET - the sets the night runs, one SET a word ("default"
# today; add "slow" once the Android E2E scenario that needs KVM exists).
#
# Exit: what the first failing make exits; 0 when every run passed.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
sets="${INTEGRATION_NIGHTLY_SET:-default}"
store="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration/proxy"

record=""
if [ "${CACHE_HIT:-}" != true ]; then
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
