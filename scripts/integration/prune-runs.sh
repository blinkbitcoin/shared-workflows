#!/usr/bin/env bash
# Keep the newest integration runs under RUNS and remove the rest: each run
# leaves gigabytes under .integration/<run id> (its repositories, artifacts and
# act logs), and nothing else ever removes one.
#
# Usage: prune-runs.sh RUNS KEEP [CURRENT]
#
# A run is a directory whose name is a run id, YYYYMMDDTHHMMSSZ (UTC), so the
# names sort oldest first; nothing else under RUNS is touched. The KEEP newest
# stay. Never removed, whatever their age: CURRENT, the run calling this, and a
# run another process is still writing, one whose .running file names a live
# process (run.sh writes it when a run starts and removes it when the run
# ends; a run killed outright leaves a pid that is gone, and is removed). Prints
# what it removed and the space that freed.
#
# Exit: 0 pruned, or nothing to prune; 2 a usage error.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: prune-runs.sh RUNS KEEP [CURRENT]"
[ "$#" -ge 2 ] || { printf '::error::missing RUNS or KEEP: the directory of runs and how many to keep (%s)\n' "$usage" >&2; exit 2; }
runs="$1"
keep="$2"
current="${3:-}"
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { printf '::error::KEEP=%s: how many runs to keep, a whole number from 1 (%s)\n' "$keep" "$usage" >&2; exit 2; }
[ -d "$runs" ] || exit 0

# writing RUN - whether a live process other than this one is writing RUN.
writing() {
  local pid
  [ -f "$1/.running" ] || return 1
  pid="$(cat "$1/.running" 2> /dev/null)" || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  kill -0 "$pid" 2> /dev/null
}

listed="$(find "$runs" -mindepth 1 -maxdepth 1 -type d -name '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z' -exec basename {} \; | env LC_ALL=C sort -r)" ||
  { printf '::error::could not list the runs under %s\n' "$runs" >&2; exit 2; }
kept=0
removed=0
freed_kib=0
for run in $listed; do
  if [ "$kept" -lt "$keep" ]; then
    kept=$((kept + 1))
    continue
  fi
  if [ "$run" = "$current" ] || writing "$runs/$run"; then
    log "integration: keeping $run, still being written"
    continue
  fi
  size="$(du -sk "$runs/$run" | cut -f1)" || size=0
  if rm -rf "${runs:?}/$run"; then
    removed=$((removed + 1))
    freed_kib=$((freed_kib + size))
  else
    warn "could not remove the run $runs/$run"
  fi
done
[ "$removed" -eq 0 ] || log "integration: removed $removed runs older than the newest $keep under $runs, $((freed_kib / 1024)) MiB freed"
