#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/prune-caches.sh: prunes the harness's caches under
# $XDG_CACHE_HOME/shared-workflows-integration.
#
# Covered: an act cache whose scenario is gone goes, one whose .used is older
# than the days goes, one stamped recently stays, one with no .used goes or
# stays by the directory's own age; a proxy entry older than the days goes, a
# recent one stays; an action checkout no actions.txt under the runs names
# goes, with its emptied owner directory, a named one stays; a pinned consumer,
# or a partial one, older than the days goes, a recent one stays; the mirror,
# the template and the CA are never touched; INTEGRATION_PRUNE_DAYS moves the
# age; each rule and the total are printed with what they freed; a live run's
# lock refuses with exit 1 and removes nothing, a stale lock does not; a
# missing cache prunes nothing; the Android SDK goes when no run mounted it
# for the days, by its .used or else its own age; a path that cannot be
# removed is warned about; and the usage errors (an argument, a bad
# INTEGRATION_PRUNE_DAYS), exit 2.

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/prune-caches.sh"

setup() {
  export XDG_CACHE_HOME="$BATS_TEST_TMPDIR/cache"
  export WORKFLOWS_INTEGRATION_SCENARIOS="$BATS_TEST_TMPDIR/scenarios"
  export WORKFLOWS_INTEGRATION_RUNS="$BATS_TEST_TMPDIR/runs"
  CACHE="$XDG_CACHE_HOME/shared-workflows-integration"
  mkdir -p "$WORKFLOWS_INTEGRATION_SCENARIOS"/{hello,check,idle,bare} "$WORKFLOWS_INTEGRATION_RUNS/20261201T000000Z"
  # Act caches: hello used now, check used long ago, gone for a scenario that
  # no longer exists, idle with no .used and an old directory, bare with no
  # .used and a new directory.
  for scenario in hello check gone idle bare; do
    mkdir -p "$CACHE/actcache/$scenario"
    head -c 1048576 /dev/zero > "$CACHE/actcache/$scenario/bolt.db"
  done
  touch "$CACHE/actcache/hello/.used"
  touch -t 202601010000 "$CACHE/actcache/check/.used"
  touch -t 202601010000 "$CACHE/actcache/idle"
  # Proxy entries: one served now, one last served long ago.
  mkdir -p "$CACHE/proxy"
  head -c 2097152 /dev/zero > "$CACHE/proxy/served"
  head -c 2097152 /dev/zero > "$CACHE/proxy/stale"
  touch -t 202601010000 "$CACHE/proxy/stale"
  # Action checkouts: one actions.txt names, two it does not.
  mkdir -p "$CACHE/actions/actions/checkout/aaa" "$CACHE/actions/actions/checkout/bbb" "$CACHE/actions/jdx/mise-action/ccc"
  printf 'actions/checkout@v7 aaa\nactions/cache@v6 ddd\n' > "$WORKFLOWS_INTEGRATION_RUNS/20261201T000000Z/actions.txt"
  # Pinned consumers: one reused now, one long ago, one partial long ago.
  mkdir -p "$CACHE/consumer/pinned/fresh" "$CACHE/consumer/pinned/old" "$CACHE/consumer/pinned/.half.123"
  touch -t 202601010000 "$CACHE/consumer/pinned/old" "$CACHE/consumer/pinned/.half.123"
  # Never pruned.
  mkdir -p "$CACHE/mirror/actions/checkout.git" "$CACHE/consumer/blinkbitcoin/template.git" "$CACHE/ca"
  touch -t 202601010000 "$CACHE/mirror/actions/checkout.git" "$CACHE/consumer/blinkbitcoin/template.git" "$CACHE/ca"
}

@test "each rule removes what it names, keeps the rest, and prints what it freed" {
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  for kept in actcache/hello actcache/bare proxy/served actions/actions/checkout/aaa consumer/pinned/fresh \
    mirror/actions/checkout.git consumer/blinkbitcoin/template.git ca; do
    [ -e "$CACHE/$kept" ] || fail "$kept was removed: $output"
  done
  for gone in actcache/gone actcache/check actcache/idle proxy/stale actions/actions/checkout/bbb actions/jdx \
    consumer/pinned/old consumer/pinned/.half.123; do
    [ ! -e "$CACHE/$gone" ] || fail "$gone was kept: $output"
  done
  contains "$output" "act caches of scenarios gone or unused for 14 days: 3 removed, 3 MiB freed" || fail "act caches: $output"
  contains "$output" "proxy entries not served or recorded for 14 days: 1 removed, 2 MiB freed" || fail "proxy: $output"
  contains "$output" "action checkouts no actions.txt under $WORKFLOWS_INTEGRATION_RUNS names: 2 removed" || fail "actions: $output"
  contains "$output" "pinned consumers not reused for 14 days: 2 removed" || fail "consumers: $output"
  contains "$output" "5 MiB freed in all" || fail "no total: $output"
}

@test "INTEGRATION_PRUNE_DAYS moves the age: a cache used two days ago goes at 1 and stays at the default" {
  touch -t "$(date -v-2d +%Y%m%d%H%M 2> /dev/null || date -d '2 days ago' +%Y%m%d%H%M)" "$CACHE/proxy/served" "$CACHE/actcache/hello/.used"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ -e "$CACHE/proxy/served" ] || fail "an entry two days old went at 14 days"
  [ -e "$CACHE/actcache/hello" ] || fail "an act cache two days old went at 14 days"
  INTEGRATION_PRUNE_DAYS=1 run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ ! -e "$CACHE/proxy/served" ] || fail "an entry two days old stayed at 1 day"
  [ ! -e "$CACHE/actcache/hello" ] || fail "an act cache two days old stayed at 1 day"
  contains "$output" "unused for 1 days" || fail "the days are not named: $output"
}

@test "with no runs, every action checkout goes" {
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ -z "$(ls -A "$CACHE/actions")" ] || fail "left: $(find "$CACHE/actions")"
}

@test "a live run's lock refuses with exit 1 and removes nothing; a stale lock does not stop it" {
  sleep 300 &
  local holder="$!"
  printf '%s\n' "$holder" > "$CACHE/123.lock"
  run bash "$SCRIPT"
  kill "$holder" 2> /dev/null || true
  [ "$status" -eq 1 ] || fail "exit $status: $output"
  contains "$output" "an integration run is in progress (pid $holder" || fail "the run is not named: $output"
  [ -e "$CACHE/proxy/stale" ] || fail "a refused prune removed an entry"
  wait "$holder" 2> /dev/null || true
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "a stale lock stopped it: $status $output"
  [ ! -e "$CACHE/proxy/stale" ] || fail "the stale entry stayed"
}

@test "no cache directory prunes nothing and says so" {
  rm -rf "$CACHE"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  contains "$output" "nothing under $CACHE" || fail "not said: $output"
}

@test "an empty cache directory frees nothing under every rule" {
  rm -rf "$CACHE"
  mkdir -p "$CACHE"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  contains "$output" "0 MiB freed in all" || fail "no total: $output"
}

@test "a path that cannot be removed is warned about, and the rest still go" {
  [ "$(id -u)" != 0 ] || skip "root removes any file"
  mkdir -p "$CACHE/actcache/gone/locked"
  touch "$CACHE/actcache/gone/locked/file"
  chmod 0500 "$CACHE/actcache/gone/locked"
  run bash "$SCRIPT"
  chmod 0700 "$CACHE/actcache/gone/locked"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  contains "$output" "::warning::could not remove $CACHE/actcache/gone" || fail "no warning: $output"
  [ ! -e "$CACHE/proxy/stale" ] || fail "the other rules stopped"
}

@test "usage errors: an argument, and an INTEGRATION_PRUNE_DAYS that is not a whole number from 1, exit 2" {
  run bash "$SCRIPT" now
  [ "$status" -eq 2 ] || fail "an argument exited $status: $output"
  contains "$output" "it takes no arguments" || fail "no usage: $output"
  for bad in 0 -3 fortnight; do
    INTEGRATION_PRUNE_DAYS="$bad" run bash "$SCRIPT"
    [ "$status" -eq 2 ] || fail "INTEGRATION_PRUNE_DAYS=$bad exited $status: $output"
    contains "$output" "INTEGRATION_PRUNE_DAYS=$bad: the days unused before an entry goes" || fail "$bad: $output"
  done
  [ -e "$CACHE/proxy/stale" ] || fail "a usage error removed an entry"
}

@test "the Android SDK goes when no run has mounted it for the days, and stays when one has" {
  mkdir -p "$CACHE/android-sdk/platform-tools"
  head -c 1048576 /dev/zero > "$CACHE/android-sdk/platform-tools/adb"
  touch "$CACHE/android-sdk/.used"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ -d "$CACHE/android-sdk" ] || fail "an SDK mounted now was removed: $output"
  contains "$output" "the Android SDK, when no run has mounted it for 14 days: 0 removed" || fail "the rule is not printed: $output"
  touch -t 202601010000 "$CACHE/android-sdk/.used"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ ! -e "$CACHE/android-sdk" ] || fail "an SDK unused for 14 days was kept: $output"
  contains "$output" "the Android SDK, when no run has mounted it for 14 days: 1 removed, 1 MiB freed" || fail "output: $output"
  # Never stamped: the directory's own age decides.
  mkdir -p "$CACHE/android-sdk"
  run bash "$SCRIPT"
  [ -d "$CACHE/android-sdk" ] || fail "a new SDK without .used was removed: $output"
  touch -t 202601010000 "$CACHE/android-sdk"
  run bash "$SCRIPT"
  [ ! -e "$CACHE/android-sdk" ] || fail "an old SDK without .used was kept: $output"
}
