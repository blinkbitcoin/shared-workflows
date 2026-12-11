#!/usr/bin/env bash
# Prune the integration harness's caches under
# ${XDG_CACHE_HOME:-~/.cache}/shared-workflows-integration, which no run ever
# shrinks (scripts/integration/run.sh's header names each one):
#
# - actcache/<scenario>: removed when the scenario no longer exists, or when no
#   run has used it for DAYS (its .used, which each run stamps, or else the
#   directory itself, is older);
# - proxy/<key>: a recorded answer neither served nor recorded for DAYS (the
#   package proxy stamps an entry's modification time on every hit). A replay
#   that still needs one misses it and says to record again;
# - actions/<owner>/<repository>/<commit>: a checkout that no actions.txt of a
#   run under RUNS names; a run makes it again from the mirror;
# - consumer/pinned/<key>: a pinned consumer not reused for DAYS (consumer.sh
#   stamps the entry on every reuse); a run pins again;
# - android-sdk: the Android SDK, when no run has mounted it for DAYS (its
#   .used, which each run that mounts it stamps, or else the directory itself,
#   is older); a run that needs it provisions it again.
#
# The mirror, the template's clone and the test CA are left alone: small, and
# fetched again only at a cost. Refused while any integration run holds its
# lock, since a run reads every one of these. Prints what each rule freed.
#
# Usage: prune-caches.sh
#
# Env: INTEGRATION_PRUNE_DAYS - the days unused before an entry goes (14);
# WORKFLOWS_INTEGRATION_SCENARIOS - the scenarios directory;
# WORKFLOWS_INTEGRATION_RUNS - the runs whose actions.txt keep a checkout.
#
# Exit: 0 pruned, or nothing to prune; 1 a run is in progress; 2 a usage error.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
[ "$#" -eq 0 ] || { printf '::error::usage: prune-caches.sh (it takes no arguments)\n' >&2; exit 2; }
days="${INTEGRATION_PRUNE_DAYS:-14}"
[[ "$days" =~ ^[1-9][0-9]*$ ]] || { printf '::error::INTEGRATION_PRUNE_DAYS=%s: the days unused before an entry goes, a whole number from 1\n' "$days" >&2; exit 2; }
cache="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration"
scenarios_dir="${WORKFLOWS_INTEGRATION_SCENARIOS:-$root/test/integration/scenarios}"
runs="${WORKFLOWS_INTEGRATION_RUNS:-$root/.integration}"
[ -d "$cache" ] || { log "integration caches: nothing under $cache"; exit 0; }

for lock in "$cache"/*.lock; do
  [ -f "$lock" ] || continue
  holder="$(cat "$lock" 2> /dev/null)" || holder=""
  if [[ "$holder" =~ ^[1-9][0-9]*$ ]] && kill -0 "$holder" 2> /dev/null; then
    die "an integration run is in progress (pid $holder, $lock); prune once it ends"
  fi
done

# kib PATH - PATH's size in KiB.
kib() { du -sk "$1" 2> /dev/null | cut -f1; }
# recent PATH... - whether any PATH that exists was modified within DAYS.
recent() { [ -n "$(find "$@" -maxdepth 0 -mtime -"$days" 2> /dev/null)" ]; }

total=0
# freed RULE KIB COUNT - print what RULE freed and add it to the total.
freed() {
  log "integration caches: $1: $3 removed, $(($2 / 1024)) MiB freed"
  total=$((total + $2))
}

# remove PATH - remove PATH, adding its size to the rule's tally; a warning if it stays.
rule_kib=0
rule_count=0
remove() {
  local size
  size="$(kib "$1")" || size=0
  if rm -rf "$1"; then
    rule_kib=$((rule_kib + ${size:-0}))
    rule_count=$((rule_count + 1))
  else
    warn "could not remove $1"
  fi
}

if [ -d "$cache/actcache" ]; then
  for dir in "$cache/actcache"/*/; do
    [ -d "$dir" ] || continue
    dir="${dir%/}"
    scenario="${dir##*/}"
    if [ ! -d "$scenarios_dir/$scenario" ]; then
      remove "$dir"
    elif ! recent "$dir/.used" && { [ -e "$dir/.used" ] || ! recent "$dir"; }; then
      remove "$dir"
    fi
  done
fi
freed "act caches of scenarios gone or unused for $days days" "$rule_kib" "$rule_count"

rule_kib=0
rule_count=0
if [ -d "$cache/proxy" ]; then
  stale="$(find "$cache/proxy" -type f -mtime +"$((days - 1))")" || die "could not list the proxy entries under $cache/proxy"
  while IFS= read -r entry; do
    [ -z "$entry" ] || remove "$entry"
  done <<< "$stale"
fi
freed "proxy entries not served or recorded for $days days" "$rule_kib" "$rule_count"

rule_kib=0
rule_count=0
if [ -d "$cache/actions" ]; then
  named=""
  for list in "$runs"/*/actions.txt; do
    [ -f "$list" ] || continue
    # `owner/repository[/path]@ref commit`: the checkout is owner/repository/commit.
    named+="$(awk '{ split($1, at, "@"); split(at[1], part, "/"); print part[1] "/" part[2] "/" $2 }' "$list")"$'\n'
  done
  checkouts="$(find "$cache/actions" -mindepth 3 -maxdepth 3 -type d)" || die "could not list the action checkouts under $cache/actions"
  while IFS= read -r checkout; do
    [ -n "$checkout" ] || continue
    grep -qxF "${checkout#"$cache/actions/"}" <<< "$named" || remove "$checkout"
  done <<< "$checkouts"
  # An owner or repository left with no checkout goes too.
  find "$cache/actions" -mindepth 1 -maxdepth 2 -type d -empty -delete 2> /dev/null || true
fi
freed "action checkouts no actions.txt under $runs names" "$rule_kib" "$rule_count"

rule_kib=0
rule_count=0
if [ -d "$cache/consumer/pinned" ]; then
  for entry in "$cache/consumer/pinned"/*/ "$cache/consumer/pinned"/.*.*/; do
    [ -d "$entry" ] || continue
    entry="${entry%/}"
    case "${entry##*/}" in . | ..) continue ;; esac
    recent "$entry" || remove "$entry"
  done
fi
freed "pinned consumers not reused for $days days" "$rule_kib" "$rule_count"

rule_kib=0
rule_count=0
sdk="$cache/android-sdk"
if [ -d "$sdk" ] && ! recent "$sdk/.used" && { [ -e "$sdk/.used" ] || ! recent "$sdk"; }; then
  remove "$sdk"
fi
freed "the Android SDK, when no run has mounted it for $days days" "$rule_kib" "$rule_count"

log "integration caches: $((total / 1024)) MiB freed in all"
