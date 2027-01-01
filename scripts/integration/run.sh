#!/usr/bin/env bash
# Run the isolated integration scenarios: each scenario's caller workflow under
# act, inside a Docker network with no route out, where every outside host is a
# local fake or the resolver sink
# (docs/decisions/0027-integration-tests-sealed-network.md).
#
# Usage: run.sh [--record | --record-missing] [--refresh-cache] [SCENARIO...]
#
# A SCENARIO is a directory under test/integration/scenarios holding caller.yml
# (the workflow act runs; no top-level `name:`, see below), event.json and
# expect.json, and optionally sink-allowed: hosts, one per line, the scenario
# reaches on purpose (hello's seal probe). No SCENARIO runs every one.
# --record refreshes the recorded downloads instead of replaying them, and
# fetches the tags and branches of the mirrored actions again, and starts from
# empty act caches (below), so what it records is what a cold run asks for.
# --record-missing does the same, but downloads only what the recording lacks:
# what it holds is answered from it, and a listing (package-proxy.mjs's
# LISTINGS: package documents and indexes, release and version listings, API
# answers, sigstore's TUF metadata), which changes upstream, is asked again
# and kept only if it has changed. A dependency change records in minutes,
# not a gigabyte.
# --refresh-cache empties the act caches of the scenarios it runs, and nothing else.
#
# Each scenario keeps one act cache of its own across runs,
# ~/.cache/shared-workflows-integration/actcache/<scenario>: act's cache
# server (what actions/cache, setup-node's and mise-action's caches talk to)
# stores there, mounted into the cell's act container, so a second run finds
# the pnpm store, mise's tools and Gradle's caches warm, as CI's cache is. One
# per scenario, never shared: act 0.2.99's cache server keeps its index in a
# single bbolt database (bolt.db), which one process at a time holds locked;
# every checkout's runs reach the same caches, which the run lock, the
# machine's, keeps to one run at a time.
# Its actions/ is act's action cache (--action-cache-path), seeded before act
# starts with every repository the cell's fake GitHub serves
# (seed_action_cache): two jobs of one cell that run at once (the iOS and
# Android store listing jobs) otherwise fetch the same action into the one
# empty go-git repository together, and one reads it half written ("failed to
# read 'action.yml' from action ... with path ''"). Seeded, act's fetch finds
# every object there and writes none.
# act does not fetch the actions at all: every `owner/repository@ref`
# actions.txt names is handed to it as a checkout of that commit
# (--local-repository, action_resolutions), kept in the user's cache under
# ~/.cache/shared-workflows-integration/actions/<owner>/<repository>/<commit>.
# act 0.2.99's go-git fetch writes a branch of its own into the action cache
# on every fetch, opening the ref file truncated before writing it, and lists
# every ref of that repository while fetching; two jobs that fetch one action
# at once (check's five jobs and jdx/mise-action) let one read the other's
# ref while it is still empty, "GoGitActionCache failed to fetch ... ref file
# is empty", and that job runs without the action. Nothing written before act
# starts can stop that, so the fetch is not made; the seeded cache stays for an
# action the list does not name.
#
# Exit: 0 every scenario passed; 1 one failed; 2 a usage or setup error.
#
# What act runs is this working tree as it is on disk: snapshot.sh commits it
# (untracked files that are not ignored included) into the run's repositories,
# .integration/<run>/repos/, and each scenario runs in its own clone of that
# commit, whose origin is https://github.com/blinkbitcoin/shared-workflows, so
# act gives the jobs that repository and that commit as github.repository and
# github.sha. The caller is copied into the clone, never into the snapshot.
# mirror-actions.sh adds a bare mirror of every action that commit and the
# callers use, kept in the user's cache (~/.cache/shared-workflows-integration/
# mirror) and fetched from the real GitHub only for a ref it does not hold, or,
# with --record, for every tag and branch: a moving ref is frozen at its last
# recording until the next --record. actions.txt names each ref's commit.
#
# The fake GitHub (fake-github.mjs) serves those repositories as github.com,
# codeload.github.com, api.github.com and uploads.github.com, and forwards
# release downloads to the package proxy. Once it runs, consumer.sh derives the
# fixture consumer, the template at test/integration/consumer.json's commit
# with @blinkbitcoin/app-tooling pinned to the snapshot, into the same
# repositories (the template kept in the user's cache,
# ~/.cache/shared-workflows-integration/consumer); act gives the jobs its
# commit as vars.INTEGRATION_CONSUMER_SHA. A scenario with a consumer-files/
# directory gets those files committed over the consumer's main in its own
# cell's copy of the repositories (overlay_consumer_files), and that commit as
# vars.INTEGRATION_CONSUMER_SHA: copy the template keeps as a placeholder on
# purpose, such as the store listing prose its release lanes stop on, is
# supplied by the scenarios that reach those lanes, never by a migration.
#
# Each run writes .integration/<UTC run id>/ (gitignored): fakes/<name>.jsonl,
# one JSON line per request each fake saw, and per scenario <scenario>/ with
# act.jsonl (act --json), artifacts/ (act's artifact server),
# requests.jsonl (the fakes' lines from that scenario's run) and
# missed-bodies/, each body the package proxy missed in a replay, in the
# canonical form its key was made from, named by the proxy's line for it
# (`missedBody`). A scenario passes when its expect.json holds
# (assert-run.mjs: the jobs it names, and no line in its requests.jsonl the
# resolver sink's for a host its sink-allowed does not list, nothing the
# package proxy missed or refused, nothing the fake GitHub does not declare)
# and act exits 0. act exiting non-zero passes only when a job expect.json
# names failed, as it expects: a failed job expect.json does not name fails
# the scenario, naming it, and so does act failing with no named job failed.
#
# One run on the machine at a time, from any checkout: a second is refused at
# once (exit 2), naming the first's checkout and pid
# (~/.cache/shared-workflows-integration/run.lock and run.holder), and a lock
# whose run is gone is taken over, saying so. Every run shares the act caches,
# the containers of called workflows' jobs (act names them after the calling
# job, never the caller's file), the test authority's directory and the
# act-toolcache volume, so two at once would remove each other's under them.
#
# A caller, or a workflow it calls locally, with a job that declares
# `services:` is refused (exit 2): act would run that job off the sealed
# network. So is a reusable workflow called in the remote form, which act
# would fetch and run without that check, and a scenario name that is not
# lower-case letters, digits and dashes.
#
# A scenario's expect.json may say what it needs ("needs": android-sdk)
# and the platform its jobs run on ("platform": linux/amd64 or linux/arm64).
# There is no need a host can lack: a scenario that is skipped somewhere is one
# nobody sees broken. android-sdk: the Android SDK in ~/.cache/shared-workflows-integration/
# android-sdk, mounted into every job at $ANDROID_HOME (/opt/android-sdk), and
# linux/amd64 unless the scenario says otherwise, since Google's Linux
# build-tools and NDK are x86-64 only. The SDK is provisioned once, outside the
# seal, as the actions mirror is (scripts/lib/android-sdk.sh, which asks for
# the licences, INTEGRATION_ACCEPT_ANDROID_LICENSES=1 agreeing): on GitHub it
# is part of the runner image, not a job's download, so a replay reads it from
# disk and never fetches it. Without a platform a scenario runs on the host's.
# One run takes one platform: act mounts one act-toolcache volume into every
# job, filled from the first image to use it (and the run lock keeps another
# run's jobs from filling it first).
#
# Env: SET, INTEGRATION_PART, INTEGRATION_JOBS, INTEGRATION_MAX_LOAD, INTEGRATION_RUN_LIMIT_SECONDS,
# INTEGRATION_SCENARIO_TIMEOUT_SECONDS, INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS,
# INTEGRATION_KEEP_RUNS, INTEGRATION_ACCEPT_ANDROID_LICENSES and
# INTEGRATION_FAILURES_FILE, each described where it is read. When the run ends,
# prune-runs.sh keeps the newest INTEGRATION_KEEP_RUNS runs (10).
#
# Env (for the tests): WORKFLOWS_INTEGRATION_SCENARIOS - the scenarios
# directory; WORKFLOWS_INTEGRATION_RUNS - where runs are written;
# WORKFLOWS_INTEGRATION_REPOSITORY - the working tree snapshotted, whose
# .github/workflows a caller's local `uses:` names (default: this checkout);
# WORKFLOWS_INTEGRATION_UPSTREAM - where the action mirrors and the fixture
# consumer's template are fetched from (default: https://github.com);
# WORKFLOWS_INTEGRATION_CONSUMER - the consumer.json the fixture consumer is
# made from; WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM - the permissions
# resolver (default: scripts/integration/permissions.mjs); WORKFLOWS_INTEGRATION_POLL_SECONDS - how long the run sleeps
# between looks at a running act, a full queue or a cell it waits for (1, a
# second; the tests poll faster, since their fake act ends at once).
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/android-sdk.sh"
source "$(dirname "$0")/../lib/lock.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
usage="usage: run.sh [--record | --record-missing] [--refresh-cache] [SCENARIO...]"

# setup_error MESSAGE - a usage or setup error: exit 2, which a failed
# scenario's 1 never is.
setup_error() {
  printf '::error::%s\n' "$*" >&2
  exit 2
}

downloads=replay
refresh_cache=""
scenarios_wanted=()
for arg in "$@"; do
  case "$arg" in
    --record)
      downloads=record
      refresh_cache=1
      ;;
    --record-missing)
      downloads=record-missing
      refresh_cache=1
      ;;
    --refresh-cache) refresh_cache=1 ;;
    -*) setup_error "unknown option: $arg ($usage)" ;;
    *) scenarios_wanted+=("$arg") ;;
  esac
done

# A recording fetches over the machine's own connection, often a hundredth of
# a GitHub runner's, and the clients' timeouts are a whole request's, set for
# the runner: mise gives up on a download after 30 seconds (a 192 MB JDK at
# 2.5 MB/s takes 77) and pnpm on a request after 60, with the line shared by
# dozens. So a recording's jobs and its pin step get timeouts the cell's own
# limit bounds instead; a replay, from disk, keeps the clients' own, and its
# jobs are held to them.
fetch_timeout_ms=1800000
recording_env=()
if [ "$downloads" != replay ]; then
  recording_env=(--env MISE_HTTP_TIMEOUT=30m --env "PNPM_CONFIG_FETCH_TIMEOUT=$fetch_timeout_ms" --env "NPM_CONFIG_FETCH_TIMEOUT=$fetch_timeout_ms")
fi

# INTEGRATION_FAILURES_FILE: a file a failed replay adds to, a line for each
# scenario that did not pass: `unrecorded NAME` when a download it needs is not
# recorded, or is recorded and expired, and `failed NAME` for any other reason.
# run-or-record.sh reads it, to run the first kind again with --record-missing.
failures_file="${INTEGRATION_FAILURES_FILE:-}"
# note_failure KIND NAME... - add a line for each NAME, when there is a file.
note_failure() {
  local kind="$1" name
  shift
  [ "$downloads" = replay ] && [ -n "$failures_file" ] || return 0
  for name in "$@"; do
    printf '%s %s\n' "$kind" "$name" >> "$failures_file" || setup_error "could not write $failures_file"
  done
}

# A missing tool is a setup error (exit 2), like Docker not running.
for tool in docker cksum yq git node; do
  command -v "$tool" > /dev/null 2>&1 || setup_error "missing command: $tool, which an integration run needs (mise install gives the tools .mise.toml pins)"
done
# The permissions resolver: each job's GITHUB_TOKEN permissions, which the
# cell's fake GitHub judges every write by (run_cell).
permissions_program="${WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM:-$root/scripts/integration/permissions.mjs}"
[ -f "$permissions_program" ] ||
  setup_error "missing $permissions_program, the resolver of each job's GITHUB_TOKEN permissions the fake GitHub judges writes by (docs/decisions/0027-integration-tests-sealed-network.md)"

# SET picks the scenarios a run with none named takes: default, or slow for
# those whose expect.json says "set": "slow". A scenario named runs whatever its set.
scenario_set="${SET:-default}"
# INTEGRATION_PART=N/M: of that set only the scenarios of part N of M, dealt out
# in turn by name, for M machines side by side. A scenario named runs whatever the part.
part="${INTEGRATION_PART:-1/1}"
if ! [[ "$part" =~ ^([1-9][0-9]?)/([1-9][0-9]?)$ ]] || [ "${BASH_REMATCH[1]}" -gt "${BASH_REMATCH[2]}" ]; then
  setup_error "INTEGRATION_PART=$part: N/M, part N of the M a set is split over, such as 1/2"
fi
part_number="${part%/*}"
part_count="${part#*/}"
# A scenario is stopped after its set's ceiling, in seconds, or its
# expect.json's timeoutSeconds when that is lower; a slow-set scenario's
# timeoutSeconds, when it has one, is its limit whatever the slow ceiling
# (run_cell). The ceilings are for a warm
# act cache, one a run of the scenario has filled to its end (the cell writes
# .filled into it when act ended before its limit); a cold one (the first
# run, or after --refresh-cache or --record) gets the slow set's, since a job
# stopped at its limit never reaches the post steps that fill the cache, and
# the next run would be just as cold. A cold one keeps a higher timeoutSeconds
# of its own: the Android build alone takes longer than the slow ceiling.
# INTEGRATION_SCENARIO_TIMEOUT_SECONDS and INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS
# move the two ceilings, 450 and 1200 by default (unset or empty takes the
# default); the default set's is never above the slow one's. 450 leaves room
# over check's and check-security's 160-270 s on an 18-CPU Mac whose load from
# other work reached 13-18; at 30-55 they ran past 300. self-integration.yml
# reads both from repository variables of the same names when they are defined.
default_ceiling="${INTEGRATION_SCENARIO_TIMEOUT_SECONDS:-450}"
slow_ceiling="${INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS:-1200}"
[[ "$default_ceiling" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_SCENARIO_TIMEOUT_SECONDS=$default_ceiling: the most seconds a default-set scenario may run, a whole number from 1"
[[ "$slow_ceiling" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS=$slow_ceiling: the most seconds a slow-set or cold scenario may run, a whole number from 1"
[ "$default_ceiling" -le "$slow_ceiling" ] ||
  setup_error "INTEGRATION_SCENARIO_TIMEOUT_SECONDS=$default_ceiling is above INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS=$slow_ceiling: a cold act cache gets the slow ceiling, which must be the higher"
# INTEGRATION_STALL_SECONDS: a scenario whose act writes nothing to its log for
# this long is stopped and fails as stalled, naming the job and step it was in,
# however long its own limit: a hung build is caught in minutes, not at a
# 3000-second budget. 600 by default (unset or empty takes it): across 89 runs
# of every scenario the longest silence was 175 s, while a job set up its
# containers on a loaded Mac, and 177 s in publish-internal's warm Android build
# (Fastlane's Gradle run); real Android builds on GitHub go quiet for at most 84. self-integration.yml reads it from the repository
# variable of the same name when that is defined.
stall_seconds="${INTEGRATION_STALL_SECONDS:-600}"
[[ "$stall_seconds" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_STALL_SECONDS=$stall_seconds: the most seconds act may write nothing before its scenario is stopped as stalled, a whole number from 1"
# INTEGRATION_COLD_FACTOR: what a cold act cache multiplies each job's own
# limit (expect.json's jobTimeoutSeconds) by, since a first build takes several
# times as long: 3 by default (unset or empty takes it), publish-internal's
# cold run (2656 s) over its warm one (911 s). The nightly run on
# GitHub keeps no act cache, so every job there is held to its cold limit.
cold_factor="${INTEGRATION_COLD_FACTOR:-3}"
[[ "$cold_factor" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_COLD_FACTOR=$cold_factor: what a cold act cache multiplies each job's own limit by, a whole number from 1"
case "$scenario_set" in
  default | slow) ;;
  *) setup_error "SET=$scenario_set: the sets are default and slow" ;;
esac
# INTEGRATION_RUN_LIMIT_SECONDS: the most a replay of the whole default set may
# take, 600 by default, measured with four cells at once on an 18-CPU Mac; 0
# holds it to no limit. self-integration.yml sets 0: GitHub's 4-CPU runner
# runs one cell at a time with every act cache cold, and its job's
# timeout-minutes is the ceiling there.
run_limit="${INTEGRATION_RUN_LIMIT_SECONDS:-600}"
[[ "$run_limit" =~ ^(0|[1-9][0-9]*)$ ]] ||
  setup_error "INTEGRATION_RUN_LIMIT_SECONDS=$run_limit: the most seconds a replay of the default set may take, a whole number, 0 for no limit"
# INTEGRATION_KEEP_RUNS: how many runs, the newest, stay under the runs
# directory once a run ends (prune-runs.sh), 10 by default; each holds
# gigabytes. Checked now, not after a run of many minutes.
keep_runs="${INTEGRATION_KEEP_RUNS:-10}"
[[ "$keep_runs" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_KEEP_RUNS=$keep_runs: how many runs to keep, a whole number from 1"
# INTEGRATION_JOBS: the most cells to run at once (the default is worked out
# from Docker below, where the cells start). Checked now too.
[ -z "${INTEGRATION_JOBS:-}" ] || [[ "$INTEGRATION_JOBS" =~ ^[1-9][0-9]*$ ]] ||
  setup_error "INTEGRATION_JOBS=$INTEGRATION_JOBS: the most cells to run at once, a whole number from 1"
# INTEGRATION_MAX_LOAD: the host's 5-minute load average above which a run
# does not start (the default is half the host's CPUs, worked out where Docker
# is checked below); 0 starts whatever the load. Checked now too.
max_load="${INTEGRATION_MAX_LOAD:-}"
[ -z "$max_load" ] || [[ "$max_load" =~ ^(0|[1-9][0-9]*)$ ]] ||
  setup_error "INTEGRATION_MAX_LOAD=$max_load: the host's 5-minute load average above which a run does not start, a whole number, 0 for no limit"
poll="${WORKFLOWS_INTEGRATION_POLL_SECONDS:-1}"
[[ "$poll" =~ ^([1-9][0-9]*(\.[0-9]+)?|0\.[0-9]*[1-9][0-9]*)$ ]] ||
  setup_error "WORKFLOWS_INTEGRATION_POLL_SECONDS=$poll: the seconds between looks at a running cell, a number above 0"
scenario_set_of() {
  local expect="$1/expect.json"
  [ -f "$expect" ] || { printf 'default\n'; return 0; }
  yq -p json -o json -r '.set // "default"' "$expect" || setup_error "could not read the set of $expect"
}
scenarios_dir="${WORKFLOWS_INTEGRATION_SCENARIOS:-$root/test/integration/scenarios}"

# caller_event SCENARIO - the event act fires: the caller's one trigger, given
# as `on: push`, `on: [push]` or `on: {push: ...}`; a setup error otherwise.
caller_event() {
  local caller="$scenarios_dir/$1/caller.yml" kind count="" event=""
  kind="$(yq -r '.on | type' "$caller")" || setup_error "could not read the triggers of $caller"
  case "$kind" in
    '!!str') event="$(yq -r '.on' "$caller")" || setup_error "could not read the trigger of $caller" ;;
    '!!seq' | '!!map')
      count="$(yq -r '.on | length' "$caller")" || setup_error "could not read the triggers of $caller"
      if [ "$count" = 1 ]; then
        event="$(yq -r '.on | to_entries | .[0] | (select(.value | type == "!!str") | .value) // .key' "$caller")" ||
          setup_error "could not read the trigger of $caller"
      fi
      ;;
  esac
  [ -n "$event" ] ||
    setup_error "scenario $1: $caller needs exactly one trigger under on: (on: push, on: [push] or on: {push: ...}), the event act fires"
  printf '%s\n' "$event"
}

# scenario_needs SCENARIO - what its expect.json's "needs" lists, one per
# line; android-sdk is the one need there is, anything else a setup error.
scenario_needs() {
  local expect="$scenarios_dir/$1/expect.json" needs need
  [ -f "$expect" ] || return 0
  needs="$(yq -p json -o json -r '.needs // [] | .[]' "$expect")" || setup_error "could not read the needs of $expect"
  for need in $needs; do
    case "$need" in
      android-sdk) ;;
      *) setup_error "scenario $1: $expect needs $need, and android-sdk is the one need a scenario can have" ;;
    esac
  done
  printf '%s\n' "$needs"
}

# has_need NEEDS NEED - whether NEEDS (scenario_needs' lines) holds NEED.
has_need() { grep -qx -- "$2" <<< "$1"; }

case "$(uname -m)" in
  arm64 | aarch64) platform=linux/arm64 ;;
  *) platform=linux/amd64 ;;
esac

# scenario_platform SCENARIO - the platform its jobs run on: its expect.json's
# "platform", else linux/amd64 when it needs android-sdk, else the host's.
scenario_platform() {
  local expect="$scenarios_dir/$1/expect.json" own needs
  own=""
  if [ -f "$expect" ]; then
    own="$(yq -p json -o json -r '.platform // ""' "$expect")" || setup_error "could not read the platform of $expect"
  fi
  case "$own" in
    linux/amd64 | linux/arm64) printf '%s\n' "$own" ;;
    "")
      needs="$(scenario_needs "$1")" || exit 2
      if has_need "$needs" android-sdk; then printf 'linux/amd64\n'; else printf '%s\n' "$platform"; fi
      ;;
    *) setup_error "scenario $1: $expect's platform is $own, and linux/amd64 and linux/arm64 are the platforms a scenario can run on" ;;
  esac
}
if [ "${#scenarios_wanted[@]}" -eq 0 ]; then
  dealt=0
  for dir in "$scenarios_dir"/*/; do
    [ -f "$dir/caller.yml" ] || continue
    set_of="$(scenario_set_of "$dir")"
    [ "$set_of" = "$scenario_set" ] || continue
    [ "$((dealt % part_count + 1))" -ne "$part_number" ] || scenarios_wanted+=("$(basename "$dir")")
    dealt=$((dealt + 1))
  done
  [ "${#scenarios_wanted[@]}" -gt 0 ] || setup_error "no scenario in the $scenario_set set, part $part, under $scenarios_dir"
fi
for scenario in "${scenarios_wanted[@]}"; do
  # The name becomes a directory under .integration/<run>/ and part of
  # container and network names: `../x` would write outside the run, and a
  # `/` or a capital letter breaks a Docker name.
  [[ "$scenario" =~ ^[a-z0-9][a-z0-9-]*$ ]] ||
    setup_error "scenario $scenario: a scenario name is lower-case letters, digits and dashes, starting with a letter or a digit ($usage)"
  [ -f "$scenarios_dir/$scenario/caller.yml" ] ||
    setup_error "no scenario $scenario: $scenarios_dir/$scenario/caller.yml does not exist ($usage)"
  # act names the caller's own job containers after the workflow, and the
  # workflow after its file when it has no name of its own. The run gives each
  # caller a file name of its own, so two cells never share the container of a
  # caller's own job; a top-level name would undo that. It does nothing for a
  # called workflow's jobs, whose containers act names after the calling job
  # alone (job_containers): two cells of one run that share one take turns,
  # and two runs never overlap, since the run lock is the machine's (below).
  named="$(yq -r 'has("name")' "$scenarios_dir/$scenario/caller.yml")" ||
    setup_error "could not read $scenarios_dir/$scenario/caller.yml as YAML"
  if [ "$named" = true ]; then
    setup_error "$scenarios_dir/$scenario/caller.yml has a top-level name: act names its job containers after it, so two cells whose callers share it would share them - remove it"
  fi
  event="$(caller_event "$scenario")" || exit 2
  needs="$(scenario_needs "$scenario")" || exit 2
  cell_platform="$(scenario_platform "$scenario")" || exit 2
done


# refuse_services CALLER SOURCE - a setup error when CALLER, the copy of the
# scenario's caller.yml SOURCE in its clone that act runs, or a workflow under
# $repository's .github/workflows (the scenario's clone of the snapshot, where
# act resolves them too) it calls with a local `uses:` (directly or
# through another), has a job with `services:`. A message names the caller as
# SOURCE, the file to change, with the copy it read beside it. act 0.2.99 runs such a job on
# a network of its own, an ordinary bridge with a route out, ignoring
# --network: the job would leave the seal (docs/decisions/0027). A call in the
# remote form (`OWNER/REPOSITORY/.github/workflows/X.yml@REF`) is refused
# too: act would fetch it and run it without this scan.
refuse_services() {
  local queue=("$1") seen=" " file shown jobs uses use called
  while [ "${#queue[@]}" -gt 0 ]; do
    file="${queue[0]}"
    queue=("${queue[@]:1}")
    case "$seen" in *" $file "*) continue ;; esac
    seen="$seen$file "
    shown="$file"
    [ "$file" != "$1" ] || shown="$2 (copied to $1)"
    [ -f "$file" ] || setup_error "$2 calls $file, directly or through another workflow, which does not exist"
    jobs="$(yq -r '.jobs // {} | to_entries | .[] | select(.value.services != null) | .key' "$file")" ||
      setup_error "could not read the jobs of $shown"
    if [ -n "$jobs" ]; then
      setup_error "$shown: job $(printf '%s' "$jobs" | paste -sd, -) declares services:, which act 0.2.99 runs on a network of its own with a route out, so an integration run refuses it (docs/decisions/0027-integration-tests-sealed-network.md)"
    fi
    uses="$(yq -r '.jobs // {} | .[] | .uses // ""' "$file")" || setup_error "could not read the jobs of $shown"
    for use in $uses; do
      case "$use" in
        ./.github/workflows/*) queue+=("$repository/${use#./}") ;;
        */.github/workflows/*)
          called="${use#*/.github/workflows/}"
          setup_error "$shown calls $use, a reusable workflow in the remote form, which act would fetch and run without the services: check - call it as ./.github/workflows/${called%@*}, the snapshot's own (docs/decisions/0027-integration-tests-sealed-network.md)"
          ;;
      esac
    done
  done
}

# job_containers CALLER - one line for each job, in a workflow CALLER calls
# with a local `uses:` (directly or through another), that runs in a container:
# CALLING-JOB/WORKFLOW-NAME/JOB, sorted. That is all act 0.2.99 names a called
# job's container after (RunContext.String: the calling job's key, not the
# caller's file), so two cells that reach the same job through same-named
# calling jobs, such as build-prepare's `prepare` straight from its caller and
# through publish-production.yml, share one container name on the one Docker
# daemon, and the second to start removes the first's container under it
# ("RWLayer of container ... is unexpectedly nil"). The caller's own jobs are
# left out: their names hold the caller's file name, which is the cell's own.
job_containers() {
  local queue=("$1|") seen=" " item file via name entries key uses lines=()
  while [ "${#queue[@]}" -gt 0 ]; do
    item="${queue[0]}"
    queue=("${queue[@]:1}")
    case "$seen" in *" $item "*) continue ;; esac
    seen="$seen$item "
    file="${item%%|*}"
    via="${item#*|}"
    name="$(yq -r '.name // ""' "$file")" || setup_error "could not read the name of $file"
    [ -n "$name" ] || name="${file##*/}"
    entries="$(yq -r '.jobs // {} | to_entries | .[] | .key + " " + (.value.uses // "")' "$file")" ||
      setup_error "could not read the jobs of $file"
    while read -r key uses; do
      [ -n "$key" ] || continue
      case "$uses" in
        ./.github/workflows/*) queue+=("$repository/${uses#./}|$key") ;;
        *) [ -z "$via" ] || lines+=("$via/$name/$key") ;;
      esac
    done <<< "$entries"
  done
  [ "${#lines[@]}" -eq 0 ] || printf '%s\n' "${lines[@]}" | env LC_ALL=C sort -u
}

# declared_jobs CALLER - the jobs CALLER declares, and those of each local
# workflow it calls, nested, as {"ids": [...], "names": [...]} on stdout: each
# job's key, and its name: (its key when it has none). Each called workflow's
# own name: (its file name when it has none, as act 0.2.99's planner gives it)
# is among the names too, since act names a called job CALLING-JOB/WORKFLOW/JOB
# (`Upload Android/Publish store/Store`); the caller's own is not, as no path
# holds it. act writes no line for a job whose `if:` is false, so
# assert-run.mjs reads this to refuse a jobs key that names no job at all,
# which would otherwise pass as `skipped`.
declared_jobs() {
  local queue=("$1") seen=" " file ids="" names="" more
  while [ "${#queue[@]}" -gt 0 ]; do
    file="${queue[0]}"
    queue=("${queue[@]:1}")
    case "$seen" in *" $file "*) continue ;; esac
    seen="$seen$file "
    if [ "$file" != "$1" ]; then
      more="$(yq -r '.name // ""' "$file")" || setup_error "could not read the name of $file"
      [ -n "$more" ] || more="${file##*/}"
      names="$names$more"$'\n'
    fi
    more="$(yq -r '.jobs // {} | keys | .[]' "$file")" || setup_error "could not read the jobs of $file"
    ids="$ids$more"$'\n'
    more="$(yq -r '.jobs // {} | to_entries | .[] | (.value.name // .key)' "$file")" || setup_error "could not read the jobs of $file"
    names="$names$more"$'\n'
    more="$(yq -r '.jobs // {} | .[] | .uses // "" | select(test("^\\./\\.github/workflows/"))' "$file")" ||
      setup_error "could not read the jobs of $file"
    while read -r uses; do
      [ -z "$uses" ] || queue+=("$repository/${uses#./}")
    done <<< "$more"
  done
  IDS="$ids" NAMES="$names" yq -n -o json -I 0 \
    '{"ids": (strenv(IDS) | split("\n") | map(select(. != "")) | unique), "names": (strenv(NAMES) | split("\n") | map(select(. != "")) | unique)}'
}

# The working tree the run snapshots.
source_dir="${WORKFLOWS_INTEGRATION_REPOSITORY:-$root}"
docker info > /dev/null 2>&1 || setup_error "Docker is not running - the integration run needs a Docker daemon"

# host_load - the host's 5-minute load average, the second of the three
# uptime gives ("load average: 0.50, 0.40, 0.30" on Linux, "load averages:
# 0.50 0.40 0.30" on macOS); empty when uptime gives none.
host_load() {
  local text
  text="$(uptime 2> /dev/null)" || return 0
  printf '%s\n' "$text" | sed -n 's/.*load averages*: *//p' | tr -d ',' | awk '{ print $2 }'
}
# A busy host does not fail a run at once: it makes every container create and
# remove take minutes, and act gives a job container's removal 60 seconds, past
# which act exits 1 and the jobs after it never run. A replay failed so at a
# load of 18 on 18 CPUs (pr-closed, 2026-12-08: creates of 83 and 97 s, a
# removal over 60), green on the same tree once the host was quiet. Refused
# here, before the lock and the snapshot, the run says why in a second rather
# than failing a scenario twenty minutes in. The 5-minute average, not the
# 1-minute one: a spike that passes is not the load a run of many minutes meets.
if [ "$max_load" != 0 ]; then
  host_cpus="$(getconf _NPROCESSORS_ONLN 2> /dev/null)" || host_cpus=""
  limit_why="INTEGRATION_MAX_LOAD"
  if [ -z "$max_load" ] && [[ "$host_cpus" =~ ^[1-9][0-9]*$ ]]; then
    max_load=$(((host_cpus + 1) / 2))
    limit_why="half of its $host_cpus CPUs"
  fi
  load="$(host_load)"
  if [ -z "$max_load" ]; then
    warn "integration: the host's CPU count is unknown, so its load is not checked; set INTEGRATION_MAX_LOAD to check it"
  elif ! [[ "$load" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
    warn "integration: uptime gave no load average, so the host's load is not checked"
  # `average`, not `load`: gawk (Linux's awk) reserves `load` and exits 2,
  # which read here as "under the limit" and let a busy host start a run.
  elif awk -v average="$load" -v limit="$max_load" 'BEGIN { exit !(average > limit) }'; then
    setup_error "the host's 5-minute load average is $load, over the $max_load a run starts under ($limit_why): its cells' containers would take minutes to create and remove, and act fails a job whose container is not removed within 60 seconds. Wait for the load to fall (top names what is busy), or set INTEGRATION_MAX_LOAD to a higher limit, 0 for none"
  else
    log "integration: the host's 5-minute load average is $load, under the $max_load a run starts under ($limit_why)"
  fi
fi

# The hosts the run's TLS fakes answer for, all on one server certificate.
# Each fake joins the network under its own names as it starts.
github_hosts=(github.com api.github.com codeload.github.com uploads.github.com)
# tuf-repo-cdn.sigstore.dev serves the TUF metadata (the sigstore trusted root)
# that mise refreshes before it verifies a release's sigstore bundle, and
# tuf-repo.github.com GitHub's own, which mise loads to check a tool's GitHub
# artifact attestation.
# mise-versions.jdx.dev is mise's own copy of the GitHub release listings it
# reads before it falls back to api.github.com, and mise-java.jdx.dev its list
# of Java builds, whose downloads are GitHub release assets (Temurin's).
# reactnative.directory answers Expo health's package check, and
# storage.googleapis.com (Chrome for Testing alone, package-proxy.mjs's
# ALLOWED_PATHS) the chrome-headless-shell puppeteer fetches for mermaid-cli.
# api.expo.dev and exp.host answer Expo's doctor and health checks, and
# api.osv.dev osv-scanner's queries (a POST, kept by its body: cacheKey).
# plugins.gradle.org redirects a plugin's files to plugins-artifacts.gradle.org.
# repo.maven.apache.org redirects React Native's react-android artifacts to
# repo.reactnative.dev.
package_hosts=(
  registry.npmjs.org rubygems.org index.rubygems.org repo.maven.apache.org repo1.maven.org
  dl.google.com maven.google.com plugins.gradle.org plugins-artifacts.gradle.org
  repo.reactnative.dev services.gradle.org downloads.gradle.org
  objects.githubusercontent.com release-assets.githubusercontent.com nodejs.org mise.jdx.dev
  semgrep.dev pypi.org files.pythonhosted.org tuf-repo-cdn.sigstore.dev tuf-repo.github.com mise-versions.jdx.dev
  mise-java.jdx.dev reactnative.directory storage.googleapis.com api.expo.dev exp.host api.osv.dev
)
llm_hosts=(api.openai.com api.anthropic.com)
store_hosts=(
  api.appstoreconnect.apple.com androidpublisher.googleapis.com oauth2.googleapis.com
  connect-api.cloud.huawei.com connect-drcn.dbankcloud.cn
)
# The OTA update server a scenario's app config points updates.url at
# (scripts/integration/fake-ota.mjs), answering for the one app ota_app_id and
# accepting the publish token ota_token: a scenario's environment-variables
# and secrets.env give the same two.
ota_hosts=(updates.integration.test)
ota_app_id=rnmt-integration
ota_token=integration-ota-token

cache="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration"
# One number per checkout: it ends every network name and the caller's file
# name, so a run's leftovers are told from another checkout's.
checkout_id="$(printf '%s' "$root" | cksum | cut -d' ' -f1)"
# The run lock is the machine's, not the checkout's (below); run.holder beside
# it names the holder's pid and checkout for a run it refuses.
lock="$cache/run.lock"
lock_holder_file="$cache/run.holder"
actcache="$cache/actcache"
mkdir -p "$cache"

# remove_network NAME - every container on NAME, with the volumes act names
# after its job containers, then NAME itself.
remove_network() {
  local network="$1" ids id name
  ids="$(docker ps -aq --filter "network=$network")" || ids=""
  for id in $ids; do
    name="$(docker inspect --format '{{.Name}}' "$id" 2> /dev/null)" || name=""
    name="${name#/}"
    docker rm -f -v "$id" > /dev/null 2>&1 || true
    [ -z "$name" ] || docker volume rm -f "$name" "$name-env" > /dev/null 2>&1 || true
  done
  docker network rm "$network" > /dev/null 2>&1 || warn "could not remove the network $network - docker network rm $network"
}

# One run on the machine at a time, from whichever checkout. Every run shares
# what lives under $cache and in Docker by fixed names: each scenario's act
# cache (one bolt.db a single process may hold, and the action cache seeded
# into), the act job containers of called workflows (named after the calling
# job, not the caller's file: job_containers), the test authority's directory
# and the act-toolcache volume. Two runs at once would remove each other's
# containers and caches under them, so a second run is refused at once, naming
# the first's checkout and pid. A lock whose process is gone is stale: it is
# taken over, saying so, and the networks killed runs left, from any
# checkout, are removed before this run starts.
#
# The lock is scripts/lib/lock.sh's, taken without waiting: its pid is linked
# into place whole, so it never exists empty, and two runs starting right after
# a crash cannot both clear the same stale lock: only the one that makes
# <lock>.takeover-<dead pid> clears it, and only while it still holds that pid,
# so the other finds the new holder and stops as already running.
#
# holder_checkout PID - the checkout run.holder names for PID; empty when it
# names another (the holder has not written it yet) or there is none.
holder_checkout() {
  awk -v pid="$1" '$1 == pid { sub(/^[^ ]+ /, ""); print; exit }' "$lock_holder_file" 2> /dev/null || true
}
lock_status=0
lock_acquire "$lock" 0 integration || lock_status=$?
case "$lock_status" in
  0) ;;
  1)
    holder="$(holder_checkout "$lock_holder")"
    setup_error "an integration run is already running on this machine, from ${holder:-a checkout it has not named yet} (pid $lock_holder) - wait for it to end: runs share the act caches, the act job container names, the test authority and the act-toolcache volume, so only one runs at a time"
    ;;
  2) setup_error "another integration run is clearing the stale lock of pid $lock_holder - wait for it; if no run is going, one stopped while clearing it: remove $lock_takeover" ;;
  *) setup_error "$lock_error" ;;
esac

# remove_toolcache - act mounts a volume of one fixed name, act-toolcache, into
# every job of every run (nektos/act 0.2.99 has no option to name it), so each
# run removes it before it starts and after it ends: what a job finds there was
# put by a job of this run, never by one long gone (a run killed outright).
# No other run uses it meanwhile: the run lock is the machine's. It is not kept per
# scenario like the act cache: act fixes its name and mounts it itself (a
# second mount at /opt/hostedtoolcache collides with act's), and CI keeps
# nothing there between jobs either; what CI carries over is actions/cache's,
# which the act cache holds.
remove_toolcache() { docker volume rm act-toolcache > /dev/null 2>&1 || true; }

# remove_run_leftovers - every container named integration-<run>- and every
# network of the run (integration-<run>- and integration-egress-<run>-) still
# there once the networks the run knows of are gone: a container whose
# docker run was cut short by SIGTERM or SIGINT before it joined a network
# the run had recorded, or a network created just before the signal landed.
# shellcheck disable=SC2329  # invoked by cleanup, the EXIT trap below
remove_run_leftovers() {
  local names name
  # Nothing is named for the run before its first network is created.
  [ -n "$creating" ] || return 0
  names="$(docker ps -a --filter "name=integration-$run_id-" --format '{{.Names}}')" || names=""
  for name in $names; do
    case "$name" in
      integration-"$run_id"-*) docker rm -f -v "$name" > /dev/null 2>&1 || warn "could not remove the container $name - docker rm -f $name" ;;
    esac
  done
  names="$(docker network ls --filter "name=$run_id" --format '{{.Name}}')" || names=""
  for name in $names; do
    case "$name" in
      integration-"$run_id"-* | integration-egress-"$run_id"-*) remove_network "$name" ;;
    esac
  done
}

creating=""
network=""
egress=""
# The scenario cells: each one's network, and the pid of the subshell running it.
cell_networks=()
cell_pids=()
# shellcheck disable=SC2329  # invoked by the EXIT trap below
cleanup() {
  local pid cell removals
  # A background cell ignores SIGINT (bash gives asynchronous commands that),
  # so the run stops each one itself before it removes their networks.
  for pid in ${cell_pids[@]+"${cell_pids[@]}"}; do
    kill "$pid" 2> /dev/null || true
  done
  for pid in ${cell_pids[@]+"${cell_pids[@]}"}; do
    wait "$pid" 2> /dev/null || true
  done
  if [ -n "$network" ] || [ "${#cell_networks[@]}" -gt 0 ]; then
    group "Remove the networks"
    [ -z "$network" ] || remove_network "$network"
    # Each removal takes seconds, so the cells' networks go at the same time.
    # A cell that tore itself down (teardown_cell) is left alone.
    removals=()
    for cell in ${cell_networks[@]+"${!cell_networks[@]}"}; do
      [ ! -f "$run_dir/${scenarios_wanted[$cell]}/torn-down" ] || continue
      remove_network "${cell_networks[$cell]}" &
      removals+=("$!")
    done
    for pid in ${removals[@]+"${removals[@]}"}; do
      wait "$pid" || true
    done
    [ -z "$egress" ] || remove_network "$egress"
    remove_toolcache
    endgroup
  fi
  # On every exit path, a signal's included: whatever the run left by name,
  # and the marks its proxies shared of what they fetched (start_fakes).
  remove_run_leftovers
  if [ -n "${proxy_cache:-}" ] && [ -n "${run_id:-}" ]; then
    rm -rf "${proxy_cache:?}/.checked/$run_id" || warn "could not remove $proxy_cache/.checked/$run_id, the marks of what this run fetched"
  fi
  # This run is written; the newest INTEGRATION_KEEP_RUNS stay, and never one
  # another process is still writing.
  if [ -n "${run_dir:-}" ]; then
    rm -f "$run_dir/.running"
    bash "$root/scripts/integration/prune-runs.sh" "$runs" "$keep_runs" "$run_id" || warn "could not prune the old runs under $runs"
  fi
  [ "$(holder_checkout "$$")" != "$root" ] || rm -f "$lock_holder_file"
  lock_release_all
}
at_exit cleanup
# A holder file still here is a run's that ended without its EXIT trap (killed
# outright), whose stale lock lock_acquire has just cleared.
previous_holder="$(cat "$lock_holder_file" 2> /dev/null)" || previous_holder=""
if [ -n "$previous_holder" ]; then
  log "integration: took over the run lock of pid ${previous_holder%% *}, from ${previous_holder#* }, which ended without releasing it"
fi
# A run that reads it half written finds no line for the pid it holds, and
# says the holder has not named its checkout yet.
printf '%s %s\n' "$$" "$root" 2> /dev/null > "$lock_holder_file" ||
  setup_error "could not write $lock_holder_file, which names this run to another run that finds the lock held"
# Ctrl-C signals the terminal's whole process group, so it reaches the act
# containers too (docker run passes signals on); they stop their jobs and
# return, and only then does this exit, through the trap. A SIGINT sent to
# this process alone (`kill -INT PID`) reaches no container: bash runs the
# trap once the foreground command it is in returns (at once while it waits
# for the cells, after the step during setup), and cleanup then stops the
# cells and removes their containers by network.
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

runs="${WORKFLOWS_INTEGRATION_RUNS:-$root/.integration}"
mkdir -p "$runs" || setup_error "could not create $runs, where the runs are written"
# A run id is the second the run started, and names one run alone: a run that
# finds its second taken (another started in it, as a test's second run does
# on a fast host) waits for the next. mkdir without -p is the claim, so two
# runs starting together cannot both take one.
while :; do
  run_id="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir "$runs/$run_id" 2> /dev/null && break
  [ -d "$runs/$run_id" ] || setup_error "could not create $runs/$run_id, this run's directory"
  sleep 0.2
done
# The whole run is timed, setup included: the default set must end within 600 seconds.
run_started="$(date +%s)"
run_dir="$runs/$run_id"
fakes_dir="$run_dir/fakes"
repos_dir="$run_dir/repos"
mkdir -p "$fakes_dir"
# Read by prune-runs.sh: a run whose .running names a live process is never removed.
printf '%s\n' "$$" > "$run_dir/.running"

group "Snapshot the working tree"
snapshot="$(WORKFLOWS_INTEGRATION_REPOSITORY="$source_dir" bash "$root/scripts/integration/snapshot.sh" "$repos_dir")" ||
  setup_error "could not snapshot the working tree $source_dir"
log "integration: the snapshot of $source_dir is $snapshot"
endgroup

# act_workdir OUT - set workdir to OUT/work, a clone of the snapshot: the
# repository act runs in, whose origin and HEAD act gives the jobs as
# github.repository and github.sha (act 0.2.99 leaves job.workflow_repository
# and job.workflow_sha empty, and actions/checkout falls back to those).
act_workdir() {
  workdir="$1/work"
  rm -rf "$workdir"
  git clone -q "$repos_dir/blinkbitcoin/shared-workflows.git" "$workdir" ||
    setup_error "could not clone the snapshot into $workdir"
  git -C "$workdir" remote set-url origin https://github.com/blinkbitcoin/shared-workflows ||
    setup_error "could not point the origin of $workdir at github.com"
}

# Each scenario's clone, with its caller copied in under a file name of its
# own, and the services check over the same tree act will read. The clones
# are one commit and differ only in their callers: the first clone, and every
# other scenario's caller, are what the mirror reads.
first_clone=""
other_callers=()
for scenario in "${scenarios_wanted[@]}"; do
  act_workdir "$run_dir/$scenario"
  mkdir -p "$workdir/.github/workflows"
  caller_copy="$workdir/.github/workflows/$scenario-$run_id-$checkout_id.yml"
  cp "$scenarios_dir/$scenario/caller.yml" "$caller_copy"
  if [ -z "$first_clone" ]; then
    first_clone="$workdir"
  else
    other_callers+=("$caller_copy")
  fi
  repository="$workdir"
  refuse_services "$caller_copy" "$scenarios_dir/$scenario/caller.yml"
  job_containers "$caller_copy" > "$run_dir/$scenario/job-containers"
  declared_jobs "$caller_copy" > "$run_dir/$scenario/declared-jobs.json"
done

# Every action what act runs uses: the clone's workflows and composite
# actions and each scenario's caller. A tag or branch is fetched again only
# with --record, the run that is allowed the network; otherwise it stays at
# the commit it was last mirrored at, which the list names.
# The artifact actions act runs in place of the workflows' (see
# artifact_substitutions below) are mirrored as the uses of a file of the
# run's own, so a replay checks them out from the mirror and never the network.
refresh=()
[ "$downloads" != record ] || refresh=(--refresh)
printf 'jobs:\n  substitutes:\n    steps:\n      - uses: actions/upload-artifact@v4.6.2\n      - uses: actions/download-artifact@v4.3.0\n' \
  > "$run_dir/artifact-substitutes.yml"
group "Mirror the actions"
WORKFLOWS_INTEGRATION_REPOSITORY="$first_clone" bash "$root/scripts/integration/mirror-actions.sh" \
  ${refresh[@]+"${refresh[@]}"} "$cache/mirror" "$repos_dir" ${other_callers[@]+"${other_callers[@]}"} \
  "$run_dir/artifact-substitutes.yml" > "$run_dir/actions.txt" ||
  setup_error "could not mirror the actions the workflows use (the list so far: $run_dir/actions.txt)"
log "integration: $(grep -c . "$run_dir/actions.txt" || true) actions mirrored into $repos_dir (the list: $run_dir/actions.txt):"
sed 's/^/  /' "$run_dir/actions.txt" >&2
endgroup

# act's artifact server speaks the v4 artifact protocol and rejects the
# `mime_type` field upload-artifact@v7 sends (nektos/act #6022, #6114): act
# 0.2.99, the versions.json pin, still decodes CreateArtifact with a strict
# protojson.Unmarshal (pkg/artifacts/artifacts_v4.go). Revisit at the first act
# release after 0.2.99 that carries nektos/act #6115, the open fix; until
# then this stays. The workflows keep v7/v8, what runs on GitHub, and
# act runs the last v4 of each in their place (artifact_substitutions), from
# checkouts of the mirror's tags: never the network, in replay too. The same
# substitution the retired act smoke test made, cloned from the run's mirror
# and never from the network.
substitutes_dir="$run_dir/substitutes"
for substitute in upload-artifact@v4.6.2 download-artifact@v4.3.0; do
  git -c advice.detachedHead=false clone -q --branch "${substitute#*@}" \
    "$cache/mirror/actions/${substitute%@*}.git" "$substitutes_dir/${substitute%@*}" ||
    setup_error "could not check out actions/$substitute from the mirror into $substitutes_dir"
done

# Every action of actions.txt checked out at its commit, once, under the
# user's cache: a commit's checkout never changes, so it is made in a
# directory of its own and moved into place whole, and a later run, or a
# checkout an earlier run left half made, finds it there or not at all.
action_checkouts="$cache/actions"
group "Check out the actions"
while read -r ref commit; do
  [ -n "$ref" ] || continue
  owner_repository="${ref%@*}"
  checkout="$action_checkouts/$owner_repository/$commit"
  [ ! -d "$checkout" ] || continue
  mkdir -p "${checkout%/*}" || setup_error "could not make $action_checkouts/$owner_repository"
  partial="$(mktemp -d "$checkout.partial.XXXXXX")" || setup_error "could not make a directory to check out $ref in"
  env GIT_INDEX_FILE="$partial.index" git --git-dir="$cache/mirror/$owner_repository.git" --work-tree="$partial" \
    checkout -q -f "$commit" -- . ||
    setup_error "could not check out $ref ($commit) from $cache/mirror/$owner_repository.git into $partial"
  rm -f "$partial.index"
  mv "$partial" "$checkout" || setup_error "could not move the checkout of $ref into $checkout"
done < "$run_dir/actions.txt"
endgroup

# action_resolutions SUBSTITUTIONS - act's --local-repository flags, one word
# a line, giving every `owner/repository@ref` of actions.txt its checkout of
# that ref's commit, so act's LocalRepositoryCache answers each `uses:` and
# act's go-git fetch is never made (see the header). A ref the artifact
# SUBSTITUTIONS (artifact_substitutions' words) already hand act is left to
# them.
action_resolutions() {
  local substitutions="$1" ref commit
  while read -r ref commit; do
    [ -n "$ref" ] || continue
    case $'\n'"$substitutions" in
      *$'\n'"$ref="*) continue ;;
    esac
    printf -- '--local-repository\n%s=/integration/actions/%s/%s\n' "$ref" "${ref%@*}" "$commit"
  done < "$run_dir/actions.txt"
}

# artifact_substitutions WORKDIR - act's --local-repository flags, one word a
# line, for every ref of actions/upload-artifact and actions/download-artifact
# that WORKDIR's workflows and composite actions name: act matches a
# substitute on the exact `owner/repository@ref` a step names, so each ref gets
# its own, and a bumped pin cannot slip the real v7 past act.
artifact_substitutions() {
  local refs ref name
  refs="$(cat "$1"/.github/workflows/*.yml "$1"/.github/actions/*/action.yml 2> /dev/null |
    grep -oE 'actions/(upload|download)-artifact@[A-Za-z0-9._-]+' | env LC_ALL=C sort -u || true)"
  for ref in $refs; do
    name="${ref#actions/}"
    printf -- '--local-repository\n%s=/integration/substitutes/%s\n' "$ref" "${name%%@*}"
  done
}

# Every network a run makes is named integration-[egress-]<run id>-...-<checkout
# number>. The machine's lock is held, so no other run is going: each one there
# is a killed run's, from this checkout or any other, and goes with its
# containers. A network of another name, a run's or not, is left alone.
stale="$(docker network ls --filter name=integration- --format '{{.Name}}')" || stale=""
for name in $stale; do
  case "$name" in
    integration-[0-9]*T[0-9]*Z-*[0-9] | integration-egress-[0-9]*T[0-9]*Z-*[0-9])
      log "integration: removing $name, left by an earlier run"
      remove_network "$name"
      ;;
  esac
done

remove_toolcache

# The act caches outlive the run; --refresh-cache, --record and --record-missing empty the run's.
for scenario in "${scenarios_wanted[@]}"; do
  if [ -n "$refresh_cache" ]; then
    rm -rf "${actcache:?}/$scenario" || setup_error "could not empty the act cache $actcache/$scenario - remove it by hand"
  fi
  mkdir -p "$actcache/$scenario" || setup_error "could not make the act cache $actcache/$scenario"
  # Its last use, which prune-caches.sh reads: an act cache unused for two weeks goes.
  touch "$actcache/$scenario/.used" || setup_error "could not stamp the act cache $actcache/$scenario"
done

log "integration run $run_id: ${scenarios_wanted[*]} on $platform, downloads: $downloads, act caches: ${refresh_cache:+emptied, }$actcache, written to $run_dir"
log "integration: a scenario is stopped when its time is up, or stalled after ${stall_seconds}s without act output"

group "Create the network"
creating=1
docker network create --internal "integration-$run_id-$checkout_id" > /dev/null ||
  setup_error "could not create the network integration-$run_id-$checkout_id"
network="integration-$run_id-$checkout_id"
# Recording needs the real registries, which the sealed network cannot reach,
# so with --record or --record-missing the package proxy alone also joins an ordinary network of
# the run's own. A replay has none: nothing in it has a route out.
if [ "$downloads" != replay ]; then
  docker network create "integration-egress-$run_id-$checkout_id" > /dev/null ||
    setup_error "could not create the network integration-egress-$run_id-$checkout_id, which the package proxy records through"
  egress="integration-egress-$run_id-$checkout_id"
fi
endgroup

# The authority lives in the machine's cache, not the run, so the images that
# carry it are built once (test-ca.sh). Every checkout shares the directory,
# and the run lock keeps it to one writer. Its lines are kept in its log.
ca_dir="$cache/ca"
group "Make the test authority"
bash "$root/scripts/integration/test-ca.sh" "$ca_dir" \
  "${github_hosts[@]}" "${package_hosts[@]}" "${llm_hosts[@]}" "${store_hosts[@]}" "${ota_hosts[@]}" > "$run_dir/test-ca.log" ||
  setup_error "could not make the test authority in $ca_dir (its log: $run_dir/test-ca.log)"
endgroup

images="$(bash "$root/scripts/integration/build-images.sh" "$ca_dir/ca.pem")" ||
  setup_error "could not build the integration images"
runner_image="$(sed -n 1p <<< "$images")"
act_image="$(sed -n 2p <<< "$images")"
[ -n "$runner_image" ] && [ -n "$act_image" ] || setup_error "build-images.sh did not print the two image tags: $images"
# The fakes run on the host's platform; a scenario on another gets the runner
# image built for its own, `PLATFORM TAG` lines in runner_images.
runner_images="$platform $runner_image"
for scenario in "${scenarios_wanted[@]}"; do
  cell_platform="$(scenario_platform "$scenario")" || exit 2
  ! grep -q "^$cell_platform " <<< "$runner_images" || continue
  images="$(bash "$root/scripts/integration/build-images.sh" "$ca_dir/ca.pem" "$cell_platform")" ||
    setup_error "could not build the integration runner image for $cell_platform"
  runner_images+=$'\n'"$cell_platform $(sed -n 1p <<< "$images")"
done

user="$(id -u):$(id -g)"
sink_address=""

# fake_ready CONTAINER - the fake said `ready`; a fake that stopped is a setup
# error, naming it, with the end of its log.
# shellcheck disable=SC2329  # invoked through wait_until in start_fake
fake_ready() {
  local state
  state="$(docker inspect --format '{{.State.Status}}' "$1" 2> /dev/null)" || return 1
  if [ "$state" != running ]; then
    setup_error "the fake $1 is $state: $(docker logs --tail 20 "$1" 2>&1 | tr '\n' ' ')"
  fi
  docker logs "$1" 2> /dev/null | grep '^ready' > /dev/null
}

# start_fake NAME IMAGE [--volume HOST:CONTAINER]... [ALIAS...] -- COMMAND
# [ARGUMENT...] - start the fake NAME on the network under the host names
# ALIAS, running COMMAND as the host user (git refuses bind-mounted
# repositories owned by someone else), and wait until it prints `ready`. It
# sees this repository's scripts/integration at /integration/scripts, each
# --volume besides, and logs its requests to /integration/log/NAME.jsonl.
# Once the sink runs, every fake resolves through it.
start_fake() {
  local name="$1" image="$2" container="$network-$1" options=()
  shift 2
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    case "$1" in
      --volume)
        options+=(-v "$2")
        shift
        ;;
      *) options+=(--network-alias "$1") ;;
    esac
    shift
  done
  [ "$#" -ge 2 ] || setup_error "start_fake $name: no command (start_fake NAME IMAGE [--volume HOST:CONTAINER]... [ALIAS...] -- COMMAND...)"
  shift
  [ -z "$sink_address" ] || options+=(--dns "$sink_address")
  docker run -d --name "$container" --network "$network" ${options[@]+"${options[@]}"} \
    --user "$user" \
    -v "$root/scripts/integration:/integration/scripts:ro" \
    -v "$fakes_dir:/integration/log" \
    "$image" "$@" > /dev/null || setup_error "could not start the fake $name from $image"
  wait_until 60 1 fake_ready "$container" ||
    setup_error "the fake $name did not say ready within 60s: $(docker logs --tail 20 "$container" 2>&1 | tr '\n' ' ')"
}

# fake_address NAME - set address to the address of the fake NAME on the
# network, or fail the run naming it.
fake_address() {
  address="$(docker inspect --format "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$network-$1")" ||
    setup_error "could not read the address of the fake $1"
  [ -n "$address" ] || setup_error "the fake $1 has no address on $network"
}

# The package proxy answers as every package host: from the downloads recorded
# under the user's cache, or, with --record, from the real hosts as it records
# them, or with --record-missing, from either (scripts/integration/package-proxy.mjs). Its upstream lookups go to a
# public resolver, never Docker's, which would answer with the proxy itself.
# github.com is on its allow list but not among its names: the fake GitHub
# answers as github.com and forwards the release downloads to it, the only
# github.com paths the proxy answers.
proxy_cache="$cache/proxy"
mkdir -p "$proxy_cache"
# A replay answers sigstore's TUF timestamp.json (and GitHub's, from
# tuf-repo.github.com) as recorded, and a TUF client refuses it against the
# real clock once its signed.expires is past (about 7 days after it was
# issued): every job that runs mise's Setup would then fail with "error
# refreshing TUF metadata". Said once here instead, for the earlier of the two.
if [ "$downloads" = replay ]; then
  tuf_expires="$(node "$root/scripts/integration/package-proxy.mjs" --mode tuf-expiry --cache "$proxy_cache")" ||
    setup_error "could not read the recorded sigstore metadata under $proxy_cache"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "$tuf_expires" ] && [[ "$tuf_expires" < "$now" ]]; then
    note_failure unrecorded "${scenarios_wanted[@]}"
    setup_error "recorded sigstore metadata expired on $tuf_expires; record it again with ARGS=--record-missing"
  fi
fi
allow=(--allow github.com)
for host in "${package_hosts[@]}"; do
  allow+=(--allow "$host")
done
tls_volumes=(
  --volume "$ca_dir/server.pem:/integration/tls/server.pem:ro"
  --volume "$ca_dir/server-key.pem:/integration/tls/server-key.pem:ro"
)
tls_flags=(--cert /integration/tls/server.pem --key /integration/tls/server-key.pem)
# llm-stub.mjs, and through it stores-sink.mjs and fake-ota.mjs, import
# ../../packages/app-tooling/dist/lib/openai-stub.mjs.
openai_stub_volume=(--volume "$root/packages/app-tooling/dist/lib/openai-stub.mjs:/packages/app-tooling/dist/lib/openai-stub.mjs:ro")

# start_fakes REPOSITORIES [SEED] - on $network, logging into $fakes_dir: the
# resolver sink, the package proxy (every cell shares the one on-disk cache,
# whose writes are atomic) and the fake GitHub serving REPOSITORIES, with
# --seed SEED when SEED is not empty. A scenario cell, which passes SEED even
# empty, also gets the LLM fake, the stores sink and the OTA fake, and its
# fake GitHub judges the GITHUB_TOKEN by the job that sent it: the
# resolver's permissions.json and record_addresses' job-addresses, both in
# $fakes_dir, which it mounts at /integration/log.
start_fakes() {
  local repositories="$1" seed_volume=() seed_flag=() judge=()
  sink_address=""
  start_fake sink "$runner_image" -- node /integration/scripts/resolver-sink.mjs --log /integration/log/sink.jsonl
  fake_address sink
  sink_address="$address"

  # A replay keeps each body it missed beside the fakes' logs, in
  # missed-bodies/ of the cell's run directory (the setup cell's, the run's),
  # each named in its log line, for a key that no longer matches to be read.
  # osv-scanner asks osv.dev about the snapshot by its commit, which the proxy
  # keys without (--snapshot-commit), so a new snapshot replays the recording.
  local missed="${fakes_dir%/*}/missed-bodies"
  mkdir -p "$missed" || setup_error "could not make $missed, where the package proxy keeps the bodies it missed"
  # A recording's proxies, one per cell, share the run's marks of what one of
  # them already fetched upstream, so each entry is asked for once a run.
  local checked=()
  [ "$downloads" = replay ] || checked=(--checked-for "$run_id")
  start_fake proxy "$runner_image" --volume "$proxy_cache:/integration/cache" "${tls_volumes[@]}" \
    --volume "$missed:/integration/missed-bodies" "${package_hosts[@]}" -- \
    node /integration/scripts/package-proxy.mjs --mode "$downloads" --cache /integration/cache \
    --log /integration/log/proxy.jsonl --missed-bodies /integration/missed-bodies \
    --snapshot-commit "$snapshot" ${checked[@]+"${checked[@]}"} "${tls_flags[@]}" "${allow[@]}"
  if [ -n "$egress" ]; then
    docker network connect "$egress" "$network-proxy" > /dev/null ||
      setup_error "could not connect the package proxy to $egress, the network it records through"
  fi
  fake_address proxy
  proxy_address="$address"

  if [ -n "${2:-}" ]; then
    seed_volume=(--volume "$2:/integration/seed.json:ro")
    seed_flag=(--seed /integration/seed.json)
  fi
  [ "$#" -lt 2 ] || judge=(--permissions /integration/log/permissions.json --addresses /integration/log/job-addresses)
  # The fake GitHub serves REPOSITORIES (scripts/integration/fake-github.mjs);
  # the test authority is there for the run to read its state over HTTPS.
  start_fake github "$runner_image" --volume "$repositories:/integration/repos" "${tls_volumes[@]}" \
    --volume "$ca_dir/ca.pem:/integration/tls/ca.pem:ro" ${seed_volume[@]+"${seed_volume[@]}"} "${github_hosts[@]}" -- \
    node /integration/scripts/fake-github.mjs --repos /integration/repos --proxy "https://$proxy_address" \
    --log /integration/log/github.jsonl "${tls_flags[@]}" ${seed_flag[@]+"${seed_flag[@]}"} ${judge[@]+"${judge[@]}"}
  fake_address github
  github_address="$address"

  [ "$#" -ge 2 ] || return 0
  start_fake llm "$runner_image" "${tls_volumes[@]}" "${openai_stub_volume[@]}" "${llm_hosts[@]}" -- \
    node /integration/scripts/llm-stub.mjs --log /integration/log/llm.jsonl "${tls_flags[@]}"
  start_fake stores "$runner_image" "${tls_volumes[@]}" "${openai_stub_volume[@]}" "${store_hosts[@]}" -- \
    node /integration/scripts/stores-sink.mjs --log /integration/log/stores.jsonl "${tls_flags[@]}"
  # The test authority is there for the run to read its state over HTTPS, as
  # the fake GitHub's is.
  start_fake ota "$runner_image" "${tls_volumes[@]}" "${openai_stub_volume[@]}" \
    --volume "$ca_dir/ca.pem:/integration/tls/ca.pem:ro" "${ota_hosts[@]}" -- \
    node /integration/scripts/fake-ota.mjs --log /integration/log/ota.jsonl "${tls_flags[@]}" \
    --app-id "$ota_app_id" --token "$ota_token"
}

# The setup cell: the fakes the pin step needs, on the run's own network.
group "Start the setup cell"
start_fakes "$repos_dir"
endgroup

# mark_requests - one `file count` line per fake's log: how far each has got.
# requests_since MARKS OUT - write to OUT every line each fake logged after
# MARKS was taken: the setup cell's, for the pin step.
mark_requests() {
  local file count
  for file in "$fakes_dir"/*.jsonl; do
    [ -f "$file" ] || continue
    count="$(wc -l < "$file")"
    printf '%s %s\n' "${file##*/}" "${count// /}"
  done
}
requests_since() {
  local marks="$1" out="$2" file before
  : > "$out"
  for file in "$fakes_dir"/*.jsonl; do
    [ -f "$file" ] || continue
    before="$(awk -v name="${file##*/}" '$1 == name { print $2 }' "$marks")"
    tail -n "+$((${before:-0} + 1))" "$file" >> "$out"
  done
}

# unserved REQUESTS ALLOWED - one line for every request of REQUESTS no fake
# served, sorted and unique: `host NAME` for each line the resolver sink wrote
# whose host the file ALLOWED does not list, and `missed METHOD HOSTPATH` or
# `denied METHOD HOSTPATH` for each request the package proxy had not recorded
# or refused, and `undeclared METHOD HOSTPATH` for each request the fake
# GitHub does not declare. Every sink line counts: a host that is empty,
# missing or not a plain string is named `(no host)` and is never allowed, so
# it fails the scenario like any other. assert-run replaces it.
unserved() {
  local line host method target outcome
  # A value runs to the first quote not escaped, so a path holding `\"` is read whole.
  local host_pattern='"host":"(([^"\\]|\\.)+)"' method_pattern='"method":"(([^"\\]|\\.)*)"' path_pattern='"path":"(([^"\\]|\\.)*)"'
  local outcome_pattern='"outcome":"(missed|denied|undeclared)"'
  while IFS= read -r line || [ -n "$line" ]; do
    host='(no host)'
    if [[ "$line" =~ $host_pattern ]]; then host="${BASH_REMATCH[1]}"; fi
    case "$line" in
      *'"service":"sink"'*)
        if [ "$host" != '(no host)' ] && [ -f "$2" ] && grep -qxF -- "$host" "$2"; then continue; fi
        printf 'host %s\n' "$host"
        ;;
      *'"service":"proxy"'* | *'"service":"github"'*)
        [[ "$line" =~ $outcome_pattern ]] || continue
        outcome="${BASH_REMATCH[1]}"
        method=''
        if [[ "$line" =~ $method_pattern ]]; then method="${BASH_REMATCH[1]}"; fi
        target=''
        if [[ "$line" =~ $path_pattern ]]; then target="${BASH_REMATCH[1]}"; fi
        printf '%s %s %s%s\n' "$outcome" "$method" "$host" "$target"
        ;;
    esac
  done < "$1" | env LC_ALL=C sort -u
}

# listed KIND - the lines of $found that start with KIND, without it, joined
# with commas.
listed() {
  sed -n "s/^$1 //p" <<< "$found" | paste -sd, - | sed 's/,/, /g'
}

# explain_unserved REQUESTS ALLOWED - set unserved_reasons to one reason for
# each kind of request in REQUESTS nothing served (see unserved), naming each.
explain_unserved() {
  local leaked missed denied undeclared
  found="$(unserved "$1" "$2")"
  unserved_reasons=()
  leaked="$(listed host)"
  [ -z "$leaked" ] || unserved_reasons+=("reached hosts nothing serves: $leaked")
  missed="$(listed missed)"
  [ -z "$missed" ] || unserved_reasons+=("the package proxy has not recorded $missed - run make test-integration ARGS=--record-missing")
  denied="$(listed denied)"
  [ -z "$denied" ] || unserved_reasons+=("the package proxy refused $denied: no package host it answers for")
  undeclared="$(listed undeclared)"
  [ -z "$undeclared" ] || unserved_reasons+=("the fake GitHub does not declare $undeclared")
  return 0
}

# kill_reason ACT_LOG - set killed_reason to `killed (out of memory?)`, and the
# jobs it happened in, when ACT_LOG shows a process the kernel killed: bash's
# `682 Killed  pnpm install ...` job report, act's `exitcode '137'` for a step
# killed outright, or pnpm-install.sh's own `(exit 137)`. Exit 137 is SIGKILL,
# which in a cell is almost always the Docker VM out of memory; named, it is
# not read as a lockfile or a workflow failing. Empty when nothing was killed.
kill_reason() {
  local lines jobs
  killed_reason=""
  lines="$(grep -E -e '[0-9] Killed ' -e "exitcode '137'" -e 'exit status 137' -e '\(exit 137\)' "$1")" || {
    [ $? -eq 1 ] || setup_error "could not read $1"
    return 0
  }
  jobs="$(printf '%s\n' "$lines" | sed -n 's/.*"jobID":"\([^"]*\)".*/\1/p' | env LC_ALL=C sort -u | paste -sd, - | sed 's/,/, /g')"
  killed_reason="killed (out of memory?)${jobs:+ in $jobs}"
}

# act_last_step ACT_LOG - "JOB / STEP" of the last line in ACT_LOG that names a
# job, where a stalled scenario stopped; empty when no line does.
act_last_step() {
  local line
  line="$(grep '"job":' "$1" | tail -n 1)" || return 0
  printf '%s\n' "$line" | yq -p json -o json -r '.job + " / " + (.step // .stage // "")' 2> /dev/null || true
}

# act_failures ACT_LOG EXPECT - the jobs ACT_LOG gives a failure or cancelled
# result: named_failures, how many EXPECT's jobs names (by act jobID, or by
# act's `job` path with each segment trimmed, as assert-run.mjs names them),
# and unnamed_failures, the others' paths, comma-separated. A scenario whose
# act exits non-zero passes only on a failure expect.json names and none it
# does not.
act_failures() {
  local named lines line id job
  named_failures=0
  unnamed_failures=""
  named="$(yq -p json -o json -r '.jobs // {} | keys | .[]' "$2")" || setup_error "could not read the jobs of $2"
  lines="$(grep -E '"jobResult":"(failure|cancelled)"' "$1")" || {
    [ $? -eq 1 ] || setup_error "could not read $1"
    return 0
  }
  while IFS= read -r line; do
    id="$(sed -n 's/.*"jobID":"\([^"]*\)".*/\1/p' <<< "$line")"
    job="$(sed -n 's/.*"job":"\([^"]*\)".*/\1/p' <<< "$line" | awk -F/ '{ for (i = 1; i <= NF; i++) { gsub(/^ +| +$/, "", $i); printf "%s%s", (i > 1 ? "/" : ""), $i } print "" }')"
    if { [ -n "$id" ] && grep -qxF -- "$id" <<< "$named"; } || { [ -n "$job" ] && grep -qxF -- "$job" <<< "$named"; }; then
      named_failures=$((named_failures + 1))
    else
      unnamed_failures="${unnamed_failures:+$unnamed_failures, }${job:-${id:-(a job act gave no name)}}"
    fi
  done <<< "$lines"
}

# The fixture consumer, once the fake GitHub serves the snapshot's tarball its
# lockfile refresh needs. A request of its pin step nothing served is named
# here, as a scenario's would be: beside the failure when the step failed,
# and as a warning when it went on without the answer (pnpm's supply-chain
# check does not ask for the same attestations on every run, and goes on
# past one it cannot fetch).
group "Pin the fixture consumer"
mark_requests > "$run_dir/.marks"
consumer_status=0
# A recording has consumer.sh pin the consumer again instead of reusing its
# cache, so the pin's requests are in it, with pnpm's timeout raised as its
# jobs' are (recording_env); otherwise both variables are unset, whatever the
# caller's environment holds.
consumer_refresh=()
[ "$downloads" = replay ] || consumer_refresh=(WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 "WORKFLOWS_INTEGRATION_FETCH_TIMEOUT=$fetch_timeout_ms")
consumer_commit="$(env -u WORKFLOWS_INTEGRATION_CONSUMER_REFRESH -u WORKFLOWS_INTEGRATION_FETCH_TIMEOUT ${consumer_refresh[@]+"${consumer_refresh[@]}"} \
  WORKFLOWS_INTEGRATION_NETWORK="$network" WORKFLOWS_INTEGRATION_RUNNER_IMAGE="$runner_image" \
  WORKFLOWS_INTEGRATION_PROXY_ADDRESS="$proxy_address" WORKFLOWS_INTEGRATION_GITHUB_ADDRESS="$github_address" \
  WORKFLOWS_INTEGRATION_PROXY_LOG="$fakes_dir/proxy.jsonl" \
  bash "$root/scripts/integration/consumer.sh" "$cache/consumer" "$repos_dir" "$snapshot")" || consumer_status=$?
requests_since "$run_dir/.marks" "$run_dir/consumer-requests.jsonl"
rm -f "$run_dir/.marks"
explain_unserved "$run_dir/consumer-requests.jsonl" /dev/null
reason=""
if [ "${#unserved_reasons[@]}" -gt 0 ]; then
  reason="$(printf '%s; ' "${unserved_reasons[@]}")"
  reason="${reason%; }"
fi
if [ "$consumer_status" -ne 0 ]; then
  [ -z "$(listed missed)" ] || note_failure unrecorded "${scenarios_wanted[@]}"
  setup_error "could not pin the fixture consumer to the snapshot $snapshot (consumer.sh exited $consumer_status, its output above)${reason:+: $reason} (its requests: $run_dir/consumer-requests.jsonl)"
fi
[ -z "$reason" ] || warn "the pin step went on past requests nothing served: $reason (its requests: $run_dir/consumer-requests.jsonl)"
log "integration: the fixture consumer is $consumer_commit"
endgroup

consumer_json="${WORKFLOWS_INTEGRATION_CONSUMER:-$root/test/integration/consumer.json}"
consumer_repository="$(yq -p json -o json -r '.repository // ""' "$consumer_json")" || setup_error "could not read $consumer_json"
[ -n "$consumer_repository" ] || setup_error "$consumer_json names no repository"

group "Remove the setup cell"
remove_network "$network"
network=""
endgroup

# copy_repositories TARGET - TARGET/<owner>/<repository>.git, a mirror of each
# repository of the run (the pinned consumer, the snapshot, the actions),
# its objects hardlinked by git, so a cell's pushes and seeded refs stay its own.
copy_repositories() {
  local list repository
  list="$(cd "$repos_dir" && find . -mindepth 2 -maxdepth 2 -name '*.git' -type d)" ||
    setup_error "could not list the repositories in $repos_dir"
  for repository in $list; do
    repository="${repository#./}"
    git clone -q --mirror "$repos_dir/$repository" "$1/$repository" ||
      setup_error "could not copy $repos_dir/$repository into $1"
    # With --local-repository given (the artifact substitutes), act fetches
    # every other action by its exact commit through go-git, which the fake
    # GitHub's upload-pack refuses ("server does not support exact SHA1
    # refspec") unless it advertises allow-*-sha1-in-want; act then skips the
    # step without failing it.
    git -C "$1/$repository" config uploadpack.allowAnySHA1InWant true ||
      setup_error "could not let $1/$repository serve a commit by its name"
  done
}

# overlay_consumer_files SCENARIO FILES REPOSITORIES WORK - FILES (a
# scenario's consumer-files/) copied over the main branch of the fixture
# consumer in REPOSITORIES (a cell's own copy) through a clone at WORK, and
# committed there as main; prints the commit. The identity, date and message
# are fixed, so the same consumer and the same files make the same commit, run
# after run. Files that change nothing are a setup error: the template carries
# them now, and the directory is to be deleted.
overlay_consumer_files() {
  local scenario="$1" files="$2" bare="$3/$consumer_repository.git" work="$4"
  rm -rf "$work"
  git clone -q --branch main "$bare" "$work" >&2 ||
    setup_error "scenario $scenario: could not clone the consumer's main from $bare into $work"
  cp -R "$files/." "$work/" || setup_error "scenario $scenario: could not copy $files over the consumer in $work"
  git -C "$work" add -A || setup_error "scenario $scenario: could not stage $files in $work"
  if git -C "$work" diff --cached --quiet; then
    setup_error "scenario $scenario: $files changes nothing in the consumer at $consumer_commit; the template carries it now, so delete the directory"
  fi
  env GIT_AUTHOR_NAME=integration GIT_AUTHOR_EMAIL=integration@example.invalid \
    GIT_COMMITTER_NAME=integration GIT_COMMITTER_EMAIL=integration@example.invalid \
    GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z \
    git -C "$work" commit -q --no-verify --no-gpg-sign -m "test: the files the $scenario scenario supplies" >&2 ||
    setup_error "scenario $scenario: could not commit $files in $work"
  git -C "$work" push -q --no-verify origin HEAD:refs/heads/main >&2 ||
    setup_error "scenario $scenario: could not push the consumer with its files into $bare"
  git -C "$work" rev-parse HEAD || setup_error "scenario $scenario: could not read the commit in $work"
}

# seed_action_cache REPOSITORIES DIR - DIR, act's action cache, holding every
# object of each REPOSITORIES/<owner>/<repository>.git under the name act's
# go-git cache gives it, DIR/<owner>-<repository>.git, its refs under
# refs/seed/. A warm cache fetches only what is new (the snapshot's commit).
seed_action_cache() {
  local repositories="$1" dir="$2" list repository bare
  list="$(cd "$repositories" && find . -mindepth 2 -maxdepth 2 -name '*.git' -type d)" ||
    setup_error "could not list the repositories in $repositories"
  for repository in $list; do
    repository="${repository#./}"
    bare="$dir/${repository//\//-}"
    [ -d "$bare" ] || git init -q --bare "$bare" || setup_error "could not make the action cache $bare"
    git -C "$bare" fetch -q --no-tags "$repositories/$repository" '+refs/*:refs/seed/*' ||
      setup_error "could not seed the action cache $bare from $repositories/$repository"
  done
}

# record_addresses NETWORK FILE - until it is killed, every $poll seconds,
# append to FILE `ADDRESS NAME` for each container on NETWORK not yet
# recorded at that address, and `ADDRESS -` for each address recorded whose
# container has left, so the cell's fake GitHub can tell which act job a
# request came from (jobOf in fake-github.mjs: act names a job's container
# after the job). Polled from the host, which has the Docker socket: the fake
# never gets it. A job's first write comes seconds after its container
# starts, and the fake waits for an address it does not know yet. Docker may
# lend the address of a container that left to the next one before a poll has
# marked it gone, so the fake looks again before it refuses a write (movedOn in
# fake-github-api.mjs).
record_addresses() {
  local network="$1" file="$2" seen="" now ids id line address name
  # Only while the run lives: $$ is run.sh's own pid in every subshell. The
  # cell stops this when act ends, but a run stopped by a signal kills the cell
  # first, and a loop of its own would go on looking at docker every second,
  # for days.
  while kill -0 "$$" 2> /dev/null; do
    ids="$(docker ps -q --no-trunc --filter "network=$network")" || ids=""
    now=""
    for id in $ids; do
      line="$(docker inspect --format "{{(index .NetworkSettings.Networks \"$network\").IPAddress}} {{.Name}}" "$id" 2> /dev/null)" || continue
      read -r address name <<< "$line"
      [ -n "$address" ] && [ -n "$name" ] || continue
      line="$address ${name#/}"
      now+="$line"$'\n'
      grep -qxF -- "$line" <<< "$seen" || printf '%s\n' "$line" >> "$file"
    done
    while read -r address name; do
      [ -n "$address" ] || continue
      awk -v address="$address" '$1 == address { found = 1 } END { exit !found }' <<< "$now" || printf '%s -\n' "$address" >> "$file"
    done <<< "$seen"
    seen="$now"
    sleep "$poll"
  done
}

# run_cell INDEX SCENARIO - SCENARIO on a network of its own with fakes of its
# own: act's output in its act.jsonl, the fakes' lines in its requests.jsonl,
# the fake GitHub's state in its github-state.json, the OTA fake's in its
# ota-state.json, and assert-run.mjs's verdict and act's exit status together
# deciding (act_failures: act may exit non-zero only on a failure expect.json
# names). Writes `STATUS SECONDS [REASON]` to its result file (STATUS 0
# passed, 1 failed, 2 setup error); its progress lines go to descriptor 3.
# The cell then tears down its network and containers (teardown_cell).
# cell_phases OUT - the cell's two longest phases, from the trace lines its
# groups wrote to its cell.log ("Start the fakes 250.0s, Run act 80.1s");
# nothing when it has none, as for a cell stopped before its first phase.
cell_phases() {
  local traces
  [ -f "$1/cell.log" ] || return 0
  traces="$(sed -n 's/^trace: \(.*\) \([0-9][0-9]*\.[0-9]\)s$/\2 \1/p' "$1/cell.log" | env LC_ALL=C sort -rn | sed -n '1,2p')"
  [ -n "$traces" ] || return 0
  awk '{ seconds = $1; $1 = ""; sub(/^ /, ""); printf "%s%s %ss", (NR > 1 ? ", " : ""), $0, seconds }' <<< "$traces"
}

run_cell() {
  local index="$1" scenario="$2" dir="$scenarios_dir/$2" out="$run_dir/$2"
  local started act_status=0 verdict=0 seconds limit seed="" event needs repository act_pid act_started timed_out=""
  local stalled="" last_step log_size size quiet_since cell_stall job_limits job_checked overran cold_note=""
  local files=() devices="" substitutions=() word words resolutions ceiling set_of cold="" cell_consumer="$consumer_commit"
  local cell_platform cell_image sdk_options=() container_options recorder_pid permissions_status=0 unexpected
  network="${cell_networks[$index]}"
  fakes_dir="$out/fakes"
  started="$(date +%s)"
  # The ceiling is the scenario's own set's, whichever set the run took.
  set_of="$(scenario_set_of "$dir")" || exit 2
  ceiling="$default_ceiling"
  [ "$set_of" != slow ] || ceiling="$slow_ceiling"
  limit="$(yq -p json -o json -r '.timeoutSeconds // ""' "$dir/expect.json")" || setup_error "could not read $dir/expect.json"
  [[ "$limit" =~ ^[0-9]*$ ]] || setup_error "scenario $scenario: $dir/expect.json's timeoutSeconds is $limit, not a whole number of seconds"
  # A slow-set scenario's own timeoutSeconds replaces the slow ceiling, higher
  # or lower: its author knows how long it takes warm (publish-internal's
  # Android build runs past 1200 s even then).
  if [ "$set_of" = slow ] && [ -n "$limit" ]; then
    ceiling="$limit"
  fi
  # stallSeconds: this scenario's own INTEGRATION_STALL_SECONDS.
  cell_stall="$(yq -p json -o json -r '.stallSeconds // ""' "$dir/expect.json")" || setup_error "could not read $dir/expect.json"
  [ -z "$cell_stall" ] || [[ "$cell_stall" =~ ^[1-9][0-9]*$ ]] ||
    setup_error "scenario $scenario: $dir/expect.json's stallSeconds is $cell_stall, not a whole number of seconds from 1"
  cell_stall="${cell_stall:-$stall_seconds}"
  # jobTimeoutSeconds: each job's own limit, by jobID or trimmed act path, "*"
  # for the others (job-overrun.mjs), so a job stuck in a loop that keeps
  # printing is stopped long before the scenario's limit; with a cold act
  # cache, each times INTEGRATION_COLD_FACTOR.
  job_limits="$out/job-limits.json"
  yq -p json -o json -I0 '.jobTimeoutSeconds // {}' "$dir/expect.json" > "$job_limits" || setup_error "could not read $dir/expect.json"
  unexpected="$(node "$root/scripts/integration/job-overrun.mjs" --check "$job_limits" 2>&1)" ||
    setup_error "scenario $scenario: $dir/expect.json's ${unexpected#job-overrun: }"
  unexpected=""
  if [ ! -f "$actcache/$scenario/.filled" ]; then
    cold=", its act cache cold"
    if [ "$(cat "$job_limits")" != "{}" ]; then
      cold="$cold, its jobs' own limits x$cold_factor"
      cold_note=" x$cold_factor, its act cache cold"
      yq -p json -o json -I0 -i "with_entries(.value = .value * $cold_factor)" "$job_limits" ||
        setup_error "could not multiply the job limits in $job_limits"
    fi
    ceiling="$slow_ceiling"
    if [ -n "$limit" ] && [ "$limit" -gt "$ceiling" ]; then
      ceiling="$limit"
    fi
  fi
  if [ -z "$limit" ] || [ "$limit" -gt "$ceiling" ]; then
    limit="$ceiling"
  fi
  # The seconds the cell is allowed, for scripts/integration/watch.mjs to show.
  printf '%s\n' "$limit" > "$out/limit"
  printf 'integration: %s started on %s, stopped after %ss%s (its log: %s/cell.log)\n' "$scenario" "$network" "$limit" "$cold" "$out" >&3
  event="$(caller_event "$scenario")" || exit 2
  needs="$(scenario_needs "$scenario")" || exit 2
  if has_need "$needs" android-sdk; then
    devices+=" -v $android_sdk_cache:$android_sdk_dir"
    sdk_options=(--env "ANDROID_HOME=$android_sdk_dir" --env "ANDROID_SDK_ROOT=$android_sdk_dir")
  fi
  container_options="--dns $sink_address$devices"
  cell_platform="$(scenario_platform "$scenario")" || exit 2
  cell_image="$(awk -v platform="$cell_platform" '$1 == platform { print $2 }' <<< "$runner_images")"
  [ -n "$cell_image" ] || setup_error "scenario $scenario: no runner image was built for $cell_platform"
  repository="$(yq -p json -o json -r '.repository // ""' "$dir/expect.json")" || setup_error "could not read $dir/expect.json"
  [ -n "$repository" ] || repository="$consumer_repository"
  # The scenario's secrets and variables go to act as files, never on a command line.
  [ ! -f "$dir/secrets.env" ] || files+=(--secret-file /integration/scenario/secrets.env)
  [ ! -f "$dir/vars.env" ] || files+=(--var-file /integration/scenario/vars.env)
  mkdir -p "$out/artifacts" "$fakes_dir" "$out/repos" "$out/expected"
  # Each phase of the cell is a group, so its cell.log ends in a trace line per
  # phase and the run's summary names where a slow cell spent its time.
  group "Copy the repositories"
  copy_repositories "$out/repos"
  # Before the fake GitHub starts: its seed's refs (HEAD, main) resolve in
  # these copies, so they name the scenario's own consumer commit.
  if [ -d "$dir/consumer-files" ]; then
    cell_consumer="$(overlay_consumer_files "$scenario" "$dir/consumer-files" "$out/repos" "$out/consumer")" || exit 2
    log "integration: $scenario's consumer is $cell_consumer, $consumer_commit with its consumer-files"
  fi
  group "Seed the action cache"
  seed_action_cache "$out/repos" "$actcache/$scenario/actions"
  group "Work out the permissions"
  # Each job's GITHUB_TOKEN permissions, as GitHub works them out from the
  # caller and the workflows it calls in the snapshot (permissions.mjs). A
  # called job asking for more than its caller grants is a run GitHub never
  # starts: the scenario fails, naming it, and act does not run.
  node "$permissions_program" --caller "$out/work/.github/workflows/$scenario-$run_id-$checkout_id.yml" \
    --repository "blinkbitcoin/shared-workflows=$out/work" --default read \
    > "$fakes_dir/permissions.json" 2> "$out/permissions.log" || permissions_status=$?
  endgroup
  case "$permissions_status" in
    0) ;;
    1)
      reason="$(sed 's/^::error:://' "$out/permissions.log" | paste -sd '|' - | sed 's/|/; /g')"
      printf '1 %s GitHub would not start the run: %s (its log: %s/permissions.log)\n' "$(($(date +%s) - started))" "$reason" "$out" > "$out/result"
      printf 'integration: %s ended: its permissions exceed what its callers grant\n' "$scenario" >&3
      return 0
      ;;
    *) setup_error "scenario $scenario: $permissions_program exited $permissions_status: $(tr '\n' ' ' < "$out/permissions.log")" ;;
  esac
  : > "$fakes_dir/job-addresses"
  group "Start the fakes"
  docker network create --internal "$network" > /dev/null || setup_error "could not create the network $network"
  cell_network_up=1
  [ ! -f "$dir/github.json" ] || seed="$dir/github.json"
  start_fakes "$out/repos" "$seed"
  group "Resolve the actions"
  words="$(artifact_substitutions "$out/work")"
  resolutions="$(action_resolutions "$words")"
  words="$words"$'\n'"$resolutions"
  while IFS= read -r word; do
    [ -z "$word" ] || substitutions+=("$word")
  done <<< "$words"

  group "Run act"
  record_addresses "$network" "$fakes_dir/job-addresses" &
  recorder_pid=$!
  # gh 2.105 sends sampled telemetry to cafe.github.com, a sink hit: GH_TELEMETRY=false turns it off (gh help environment).
  # --concurrent-jobs 1: act keeps the --local-repository checkouts in a map
  # its jobs share without a lock, so two jobs at once now and then end it with
  # "concurrent map read and map write" (nektos/act#6055, open at 0.2.99).
  docker run --rm --name "$network-act" --network "$network" --dns "$sink_address" \
    -e ACT_DISABLE_VERSION_CHECK=1 \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$out/work:/integration/work" -w /integration/work \
    -v "$out:/integration/out" \
    -v "$dir:/integration/scenario:ro" \
    -v "$substitutes_dir:/integration/substitutes:ro" \
    -v "$action_checkouts:/integration/actions:ro" \
    -v "$actcache/$scenario:/integration/actcache" \
    "$act_image" bash -c 'address="$(hostname -i)" && exec act "$@" --artifact-server-addr "${address%% *}" --cache-server-addr "${address%% *}"' act \
    "$event" \
    -W "/integration/work/.github/workflows/$scenario-$run_id-$checkout_id.yml" \
    -e /integration/scenario/event.json \
    -P "ubuntu-latest=$cell_image" \
    --container-architecture "$cell_platform" \
    --pull=false \
    --rm \
    --concurrent-jobs 1 \
    --network "$network" \
    --container-daemon-socket - \
    --container-options "$container_options" \
    --artifact-server-path /integration/out/artifacts \
    --artifact-server-port 34567 \
    --cache-server-port 34568 \
    --cache-server-path /integration/actcache \
    --action-cache-path /integration/actcache/actions \
    -s GITHUB_TOKEN=integration-fake-token \
    --env GH_TELEMETRY=false --env DO_NOT_TRACK=1 \
    ${recording_env[@]+"${recording_env[@]}"} \
    ${sdk_options[@]+"${sdk_options[@]}"} \
    ${files[@]+"${files[@]}"} \
    ${substitutions[@]+"${substitutions[@]}"} \
    --var "INTEGRATION_CONSUMER_SHA=$cell_consumer" \
    --json > "$out/act.jsonl" 2>&1 &
  act_pid=$!
  # At its limit, or once act has written nothing for stall_seconds, the act
  # container is removed, which ends act and its jobs.
  act_started=$SECONDS
  log_size=-1
  quiet_since=$SECONDS
  job_checked=$SECONDS
  while kill -0 "$act_pid" 2> /dev/null; do
    if [ $((SECONDS - act_started)) -ge "$limit" ]; then
      timed_out=1
    else
      size="$(wc -c < "$out/act.jsonl" 2> /dev/null)" || size=-1
      if [ "$size" != "$log_size" ]; then
        log_size="$size"
        quiet_since=$SECONDS
      elif [ $((SECONDS - quiet_since)) -ge "$cell_stall" ]; then
        timed_out=1
        stalled="stalled: act wrote nothing for ${cell_stall}s"
        last_step="$(act_last_step "$out/act.jsonl")"
        [ -z "$last_step" ] || stalled="$stalled, last in $last_step"
      fi
    fi
    # Each job's own limit, read from act's log every few seconds.
    if [ -z "$timed_out" ] && [ "$(cat "$job_limits")" != "{}" ] && [ $((SECONDS - job_checked)) -ge 3 ]; then
      job_checked=$SECONDS
      overran="$(node "$root/scripts/integration/job-overrun.mjs" "$out/act.jsonl" "$job_limits" "$(date +%s)")" ||
        setup_error "could not read $scenario's jobs against their limits"
      if [ -n "$overran" ]; then
        timed_out=1
        stalled="overran: job ${overran% *} still running after its ${overran##* }s (jobTimeoutSeconds$cold_note)"
      fi
    fi
    if [ -n "$timed_out" ]; then
      docker rm -f "$network-act" > /dev/null 2>&1 || warn "could not stop $network-act"
      break
    fi
    sleep "$poll"
  done
  wait "$act_pid" || act_status=$?
  kill "$recorder_pid" 2> /dev/null || true
  wait "$recorder_pid" 2> /dev/null || true
  log "integration: act exited $act_status (its log: $out/act.jsonl)"
  [ -n "$timed_out" ] || touch "$actcache/$scenario/.filled" || warn "could not mark the act cache $actcache/$scenario filled"
  group "Read the verdict"

  # Every line in the cell's fakes' logs is the scenario's own.
  : > "$out/requests.jsonl"
  for file in "$fakes_dir"/*.jsonl; do
    [ ! -f "$file" ] || cat "$file" >> "$out/requests.jsonl"
  done
  docker exec "$network-github" curl -sS --fail --cacert /integration/tls/ca.pem \
    --resolve github.com:443:127.0.0.1 "https://github.com/__state?repository=$repository" \
    > "$out/github-state.json" ||
    setup_error "could not read the state of $repository from the fake GitHub on $network"
  docker exec "$network-ota" curl -sS --fail --cacert /integration/tls/ca.pem \
    --resolve "${ota_hosts[0]}:443:127.0.0.1" "https://${ota_hosts[0]}/__state" \
    > "$out/ota-state.json" ||
    setup_error "could not read the state of the OTA fake on $network"

  # The run's own fields, which assert-run.mjs did not know at first. Once it
  # accepts and ignores them, this copy can go and assert-run read $dir itself.
  yq -p json -o json 'del(.set) | del(.timeoutSeconds) | del(.stallSeconds) | del(.jobTimeoutSeconds) | del(.needs) | del(.platform) | del(.repository)' "$dir/expect.json" > "$out/expected/expect.json" ||
    setup_error "could not read $dir/expect.json"
  [ ! -f "$dir/sink-allowed" ] || cp "$dir/sink-allowed" "$out/expected/sink-allowed"
  node "$root/scripts/integration/assert-run.mjs" "$out" "$out/expected" > "$out/verdict.log" 2>&1 || verdict=$?
  # act's exit counts too: a job expect.json does not name may fail beside
  # the ones it does (a crashed scanner beside a verdict job that still passes).
  unexpected=""
  if [ -z "$timed_out" ] && [ "$act_status" -ne 0 ]; then
    act_failures "$out/act.jsonl" "$out/expected/expect.json"
    if [ -n "$unnamed_failures" ]; then
      unexpected="jobs expect.json does not name failed: $unnamed_failures"
    elif [ "$named_failures" -eq 0 ]; then
      unexpected="act failed with no failed job that expect.json names"
    fi
  fi
  endgroup
  seconds=$(($(date +%s) - started))
  if [ -n "$stalled" ]; then
    printf 'timeout %s %s, its container stopped (its log: %s/act.jsonl)\n' "$seconds" "$stalled" "$out" > "$out/result"
  elif [ -n "$timed_out" ]; then
    printf 'timeout %s timeout: act still running after %ss, its container stopped (its log: %s/act.jsonl)\n' "$seconds" "$limit" "$out" > "$out/result"
  elif [ "$verdict" -eq 0 ] && [ -z "$unexpected" ]; then
    printf '0 %s\n' "$seconds" > "$out/result"
  else
    reason=""
    [ "$verdict" -eq 0 ] || reason="$(sed 's/^assert-run: //' "$out/verdict.log" | paste -sd '|' - | sed 's/|/; /g')"
    [ -z "$unexpected" ] || reason="$unexpected${reason:+; $reason}"
    [ "$verdict" -ne 0 ] || verdict=1
    kill_reason "$out/act.jsonl"
    reason="${killed_reason:+$killed_reason; }$reason"
    printf '%s %s %s (act exited %s, its log: %s/act.jsonl)\n' "$verdict" "$seconds" "$reason" "$act_status" "$out" > "$out/result"
  fi
  # The cell's network and containers go now, not at the run's end: a cell
  # waiting for a free slot counts on an ended one's memory being free.
  group "Tear down the cell"
  teardown_cell
  endgroup
  printf 'integration: %s ended in %ss\n' "$scenario" "$seconds" >&3
}

# teardown_cell - once the cell made its network: every container on it (its
# fakes, and any act job left), their volumes, and the network, and the cell
# marked torn down so the run's EXIT trap leaves it. The cell's EXIT trap calls
# it too, for a cell that stopped early; a second call does nothing.
cell_network_up=""
teardown_cell() {
  [ -n "$cell_network_up" ] || return 0
  cell_network_up=""
  remove_network "$network"
  touch "$run_dir/$scenario/torn-down"
}

# One platform a run (the header says why; the run lock keeps another run's
# jobs off the volume), and the Android SDK, provisioned
# outside the seal once, when a scenario that runs needs it. Its .used is the
# last run's that mounted it, which prune-caches.sh reads.
run_platform=""
android_sdk_cache="$cache/android-sdk"
sdk_wanted=""
for scenario in "${scenarios_wanted[@]}"; do
  cell_platform="$(scenario_platform "$scenario")" || exit 2
  if [ -n "$run_platform" ] && [ "$cell_platform" != "$run_platform" ]; then
    setup_error "scenario $scenario runs on $cell_platform and an earlier one on $run_platform: act shares one act-toolcache volume across a run's jobs, so run them in separate runs"
  fi
  run_platform="$cell_platform"
  needs="$(scenario_needs "$scenario")" || exit 2
  ! has_need "$needs" android-sdk || sdk_wanted=1
done
if [ -n "$sdk_wanted" ]; then
  group "Provision the Android SDK"
  mkdir -p "$android_sdk_cache" || setup_error "could not make $android_sdk_cache"
  ( android_sdk_provision "$android_sdk_cache" "$root/scripts" INTEGRATION_ACCEPT_ANDROID_LICENSES "rm -rf $android_sdk_cache" ) ||
    setup_error "the Android SDK is not provisioned in $android_sdk_cache (above)"
  touch "$android_sdk_cache/.used" || setup_error "could not stamp $android_sdk_cache"
  endgroup
fi

for scenario in "${scenarios_wanted[@]}"; do
  cell_networks+=("integration-$run_id-$scenario-$checkout_id")
done

# At most INTEGRATION_JOBS cells run at once, by default the smaller of a
# quarter of Docker's CPUs and Docker's memory over cell_memory_mib, at least
# one. A quarter of the CPUs was the fastest measured on 18 CPUs: 4 at once took
# 441 s, 6 took 542 s, with container creates at 20-25 s and volume deletes
# timing out; 19 cells on 18 CPUs starved test-unit's Jest past its 5-second
# test timeout. Memory caps it too, because 4 at once in Docker's 16 GB had the
# check cell's pnpm install killed by the out-of-memory killer (exit 137). The
# heaviest cell, check, runs five jobs that each install the consumer's ~1,260
# packages at the same time (code, docs, dependencies, secrets and ci), at about
# 1.5 GiB each: 7.5 GiB a cell, so 16 GB holds two. A cell over the cap queues
# until one ends; its timeout counts from its own start. A count Docker does
# not give caps nothing: either one alone caps by itself, and with neither
# every cell runs at once.
cell_memory_mib=7680
if [ -n "${INTEGRATION_JOBS:-}" ]; then
  jobs="$INTEGRATION_JOBS"
else
  jobs=""
  cpus="$(docker info --format '{{.NCPU}}' 2> /dev/null)" || cpus=""
  if [[ "$cpus" =~ ^[1-9][0-9]*$ ]]; then
    jobs=$((cpus / 4))
  fi
  memory="$(docker info --format '{{.MemTotal}}' 2> /dev/null)" || memory=""
  if [[ "$memory" =~ ^[1-9][0-9]*$ ]]; then
    by_memory=$((memory / 1048576 / cell_memory_mib))
    if [ -z "$jobs" ] || [ "$by_memory" -lt "$jobs" ]; then
      jobs="$by_memory"
    fi
  fi
  if [ -z "$jobs" ]; then
    jobs="${#scenarios_wanted[@]}"
  elif [ "$jobs" -lt 1 ]; then
    jobs=1
  fi
fi
# running_cells - how many of the cells started so far have not ended.
running_cells() {
  local other count=0
  for ((other = 0; other < index; other++)); do
    [ -f "$run_dir/${scenarios_wanted[$other]}/cell-ended" ] && continue
    kill -0 "${cell_pids[$other]}" 2> /dev/null || continue
    count=$((count + 1))
  done
  printf '%s\n' "$count"
}
log "integration: ${#scenarios_wanted[@]} scenario cells, at most $jobs at a time"
index=0
for scenario in "${scenarios_wanted[@]}"; do
  if [ "$(running_cells)" -ge "$jobs" ]; then
    printf 'integration: %s queued, %s cells running\n' "$scenario" "$jobs" >&2
    while [ "$(running_cells)" -ge "$jobs" ]; do
      sleep "$poll"
    done
  fi
  # A cell that shares a job container name with an earlier one (job_containers)
  # starts once that one has ended, and every other cell at once.
  waits=()
  waited=()
  shared=""
  for ((other = 0; other < index; other++)); do
    common="$(env LC_ALL=C comm -12 "$run_dir/${scenarios_wanted[$other]}/job-containers" "$run_dir/$scenario/job-containers")" ||
      setup_error "could not compare the job containers of ${scenarios_wanted[$other]} and $scenario"
    [ -n "$common" ] || continue
    waits+=("${cell_pids[$other]}")
    waited+=("${scenarios_wanted[$other]}")
    shared="${common%%$'\n'*}"
  done
  # The cell's own output goes to its cell.log; its progress lines to the run's stderr.
  (
    # A cell that stopped early tears itself down too, before it counts as ended.
    # shellcheck disable=SC2016 # at_exit runs it later, as a trap would
    at_exit 'teardown_cell; touch "$run_dir/$scenario/cell-ended"'
    trap - INT TERM HUP
    # The cells run side by side: their phases' timings stay in each cell.log,
    # never as interleaved rows of the job's Timings table.
    unset GITHUB_STEP_SUMMARY
    if [ "${#waits[@]}" -gt 0 ]; then
      printf 'integration: %s waits for %s, whose act job containers it shares (%s)\n' \
        "$scenario" "$(printf '%s\n' "${waited[@]}" | paste -sd, -)" "$shared" >&3
      for other in "${!waits[@]}"; do
        until [ -f "$run_dir/${waited[$other]}/cell-ended" ] || ! kill -0 "${waits[$other]}" 2> /dev/null; do
          sleep "$poll"
        done
      done
    fi
    run_cell "$index" "$scenario"
    # at_exit takes a cell that ends without exit for one an error stopped.
    exit
  ) 3>&2 > "$run_dir/$scenario/cell.log" 2>&1 &
  cell_pids+=("$!")
  index=$((index + 1))
done
for pid in ${cell_pids[@]+"${cell_pids[@]}"}; do
  wait "$pid" || true
done
cell_pids=()
run_seconds=$(($(date +%s) - run_started))

failed=0
results=()
table=()
for scenario in "${scenarios_wanted[@]}"; do
  out="$run_dir/$scenario"
  status=2
  seconds=0
  reason="the cell stopped before it decided"
  if [ -f "$out/result" ]; then
    read -r status seconds reason < "$out/result" || true
  fi
  result=FAIL
  case "$status" in
    0)
      results+=("PASS $scenario ${seconds}s")
      result=PASS
      ;;
    1 | timeout)
      results+=("FAIL $scenario ${seconds}s: $reason")
      [ "$status" = 1 ] || result="timeout"
      [ "$failed" -eq 2 ] || failed=1
      ;;
    *)
      results+=("FAIL $scenario ${seconds}s: setup error: ${reason:-assert-run.mjs exited $status} (its log: $out/cell.log)")
      log "the end of $out/cell.log:"
      tail -n 20 "$out/cell.log" >&2 || true
      failed=2
      ;;
  esac
  if [ "$result" != PASS ]; then
    kind=failed
    if [ -f "$out/requests.jsonl" ]; then
      found="$(unserved "$out/requests.jsonl" /dev/null)"
      [ -z "$(listed missed)" ] || kind=unrecorded
    fi
    note_failure "$kind" "$scenario"
  fi
  table+=("$seconds $scenario $result")
done

printf '%s\n' "${results[@]}"
printf '%-40s %-6s %s\n' scenario result seconds
for row in "${table[@]}"; do
  read -r seconds scenario result <<< "$row"
  printf '%-40s %-6s %s\n' "$scenario" "$result" "$seconds"
done
printf '%-40s %-6s %s\n' "(the whole run)" "" "$run_seconds"

# A replay of the default set must stay under ten minutes (run_limit). The
# limit is the default set's alone: a run holding any slow-set scenario, named
# or by SET=slow, is not held to it, since each slow one is bounded by its own
# timeoutSeconds (a publish-internal run alone takes longer than 600 s). A
# recording waits on the real registries, so over the limit it only warns.
slow_held=""
for scenario in "${scenarios_wanted[@]}"; do
  set_of="$(scenario_set_of "$scenarios_dir/$scenario")" || exit 2
  [ "$set_of" != slow ] || slow_held="${slow_held:+$slow_held, }$scenario"
done
if [ -n "$slow_held" ]; then
  log "integration: no whole-run limit, the run holds slow-set scenarios ($slow_held), each bounded by its own timeoutSeconds"
elif [ "$run_limit" -gt 0 ] && [ "$run_seconds" -gt "$run_limit" ]; then
  top="$(printf '%s\n' "${table[@]}" | env LC_ALL=C sort -rn | sed -n '1,3p')"
  slowest=""
  while read -r seconds scenario _; do
    phases="$(cell_phases "$run_dir/$scenario")"
    slowest="${slowest:+$slowest, }$scenario (${seconds}s${phases:+: $phases})"
  done <<< "$top"
  if [ "$downloads" != replay ]; then
    printf '::warning::the default set took %ss to record, over the %ss a replay is held to; the slowest: %s\n' "$run_seconds" "$run_limit" "$slowest" >&2
  else
    printf '::error::the default set took %ss, over the %ss limit (the default set'"'"'s alone; a slow-set scenario has only its own timeoutSeconds); the slowest: %s\n' "$run_seconds" "$run_limit" "$slowest" >&2
    [ "$failed" -eq 2 ] || failed=1
    note_failure failed '(the time limit)'
  fi
fi
exit "$failed"
