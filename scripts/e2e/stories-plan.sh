#!/usr/bin/env bash
# What test-stories.yml runs: for each adapter that is not off, the list of parts its
# stories are split into, and what is left out because its secret is not there.
#
# In:  STORIES_JEST, STORIES_BROWSER, STORIES_EMULATOR      none, smoke or full; Jest also
#                                                           affected
#      STORIES_PULL_REQUEST                                 true or false
#      STORIES_<ADAPTER>_SHARDS                             how many machines each is split over
#      STORIES_NEEDS_SECRETS                                requirements, space separated, the
#                                                           stories need the stories-secrets for
#      STORIES_SECRETS                                      the NAME=value lines; a value that is
#                                                           empty is a secret that is not there
#      STORIES_FROM_FORK                                    true or false
# Out: jest-size                                            what each Jest machine is given:
#                                                           smoke, full, affected, or record,
#                                                           a full run that also notes which
#                                                           files each story runs
#      jest-shards, browser-shards, emulator-shards         JSON lists ("1/2", "2/2"); [] when off
#      without                                              requirements to leave out
#      without-why                                          why, for the summary
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

require_env STORIES_JEST:none STORIES_BROWSER:none STORIES_EMULATOR:none \
  STORIES_JEST_SHARDS:1 STORIES_BROWSER_SHARDS:1 STORIES_EMULATOR_SHARDS:1 \
  STORIES_FROM_FORK:false STORIES_PULL_REQUEST:false
require_uint STORIES_JEST_SHARDS STORIES_BROWSER_SHARDS STORIES_EMULATOR_SHARDS

# parts ADAPTER SIZE COUNT - the adapter's parts as a JSON list
parts() {
  local adapter="$1" size="$2" count="$3" list="" index
  case "$size" in
    none) printf '[]\n'; return 0 ;;
    smoke | full) ;;
    *) die_fix "$adapter is '$size', which is not a size" "set $adapter to none, smoke or full (jest also to affected) in your caller of test-stories.yml" test-storiesyml ;;
  esac
  [ "$count" -ge 1 ] || die_fix "$adapter-shards is $count, so no machine would run its stories" "set $adapter-shards to 1 or more, or $adapter to none" test-storiesyml
  # The smoke set is a few stories: one machine is up before a second would help.
  [ "$size" = full ] || count=1
  for ((index = 1; index <= count; index++)); do list="$list${list:+,}\"$index/$count\""; done
  printf '[%s]\n' "$list"
}

# Only a pull request has a change to pick stories by. Everywhere else they all run, and what
# they run is noted, for the pull requests that come after.
jest_size="$STORIES_JEST"
if [ "$STORIES_JEST" = affected ] && [ "$STORIES_PULL_REQUEST" != true ]; then jest_size=record; fi
case "$STORIES_JEST" in
  affected) jest="$(parts jest full "$STORIES_JEST_SHARDS")" || exit 1 ;;
  *) jest="$(parts jest "$STORIES_JEST" "$STORIES_JEST_SHARDS")" || exit 1 ;;
esac
browser="$(parts browser "$STORIES_BROWSER" "$STORIES_BROWSER_SHARDS")" || exit 1
emulator="$(parts emulator "$STORIES_EMULATOR" "$STORIES_EMULATOR_SHARDS")" || exit 1

# A caller that writes NAME=${{ secrets.NAME }} passes a line also when the secret is not there.
missing=""
[ -n "$(tr -d '[:space:]' <<<"${STORIES_SECRETS:-}")" ] || missing="the stories-secrets secret"
names=""
while IFS= read -r line; do
  [[ "$line" =~ ^([A-Z][A-Z0-9_]*)=[[:space:]]*$ ]] || continue
  names="${names:+$names, }${BASH_REMATCH[1]}"
done <<<"${STORIES_SECRETS:-}"
[ -z "$names" ] || missing="$names in stories-secrets"

without="" why=""
# The emulator never runs these stories, so on its own it needs no secret.
if [ -n "${STORIES_NEEDS_SECRETS:-}" ] && [ -n "$missing" ] && [ "$jest$browser" != "[][]" ]; then
  without="$STORIES_NEEDS_SECRETS"
  if [ "$STORIES_FROM_FORK" = true ]; then
    why="a pull request from a fork is given no secrets"
  else
    why="$missing was not provided (a repository secret; a Dependabot pull request reads the Dependabot secrets instead)"
  fi
  warn "leaving out the stories that need $without: $why"
fi

log "jest $jest_size $jest, browser $STORIES_BROWSER $browser, emulator $STORIES_EMULATOR $emulator"
gh_output jest-size "$jest_size"
gh_output jest-shards "$jest"
gh_output browser-shards "$browser"
gh_output emulator-shards "$emulator"
gh_output without "$without"
gh_output without-why "$why"
