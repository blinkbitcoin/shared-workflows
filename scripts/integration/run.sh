#!/usr/bin/env bash
# Run the isolated integration scenarios: each scenario's caller workflow under
# act, inside a Docker network with no route out, where every outside host is a
# local fake or the resolver sink
# (docs/decisions/0027-integration-tests-sealed-network.md).
#
# Usage: run.sh [--record] [SCENARIO...]
#
# A SCENARIO is a directory under test/integration/scenarios holding caller.yml
# (the workflow act runs; no top-level `name:`, see below), event.json and
# expect.json, and optionally sink-allowed: hosts, one per line, the scenario
# reaches on purpose (hello's seal probe). No SCENARIO runs every one.
# --record refreshes the recorded downloads instead of replaying them, and
# fetches the tags and branches of the mirrored actions again.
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
# commit as vars.INTEGRATION_CONSUMER_SHA.
#
# Each run writes .integration/<UTC run id>/ (gitignored): fakes/<name>.jsonl,
# one JSON line per request each fake saw, and per scenario <scenario>/ with
# act.jsonl (act --json), artifacts/ (act's artifact server) and
# requests.jsonl (the fakes' lines from that scenario's run). Until the
# expectations are checked (assert-run), a scenario passes when act exits 0,
# no line in its requests.jsonl is the resolver sink's for a host its
# sink-allowed does not list, the package proxy missed and refused nothing,
# and the fake GitHub was asked nothing it does not declare.
#
# A caller, or a workflow it calls locally, with a job that declares
# `services:` is refused (exit 2): act would run that job off the sealed network.
#
# Env (for the tests): WORKFLOWS_INTEGRATION_SCENARIOS - the scenarios
# directory; WORKFLOWS_INTEGRATION_RUNS - where runs are written;
# WORKFLOWS_INTEGRATION_REPOSITORY - the working tree snapshotted, whose
# .github/workflows a caller's local `uses:` names (default: this checkout);
# WORKFLOWS_INTEGRATION_UPSTREAM - where the action mirrors and the fixture
# consumer's template are fetched from (default: https://github.com);
# WORKFLOWS_INTEGRATION_CONSUMER - the consumer.json the fixture consumer is
# made from.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

root="$(cd "$(dirname "$0")/../.." && pwd)"
usage="usage: run.sh [--record] [SCENARIO...]"

# setup_error MESSAGE - a usage or setup error: exit 2, which a failed
# scenario's 1 never is.
setup_error() {
  printf '::error::%s\n' "$*" >&2
  exit 2
}

downloads=replay
scenarios_wanted=()
for arg in "$@"; do
  case "$arg" in
    --record) downloads=record ;;
    -*) setup_error "unknown option: $arg ($usage)" ;;
    *) scenarios_wanted+=("$arg") ;;
  esac
done

require_cmd docker cksum yq git

# SET picks the scenarios a run with none named takes: default, or slow for
# those whose expect.json says "set": "slow". A scenario named runs whatever its set.
scenario_set="${SET:-default}"
case "$scenario_set" in
  default | slow) ;;
  *) setup_error "SET=$scenario_set: the sets are default and slow" ;;
esac
scenario_set_of() {
  local expect="$1/expect.json"
  [ -f "$expect" ] || { printf 'default\n'; return 0; }
  yq -p json -r '.set // "default"' "$expect" || setup_error "could not read the set of $expect"
}
scenarios_dir="${WORKFLOWS_INTEGRATION_SCENARIOS:-$root/test/integration/scenarios}"
if [ "${#scenarios_wanted[@]}" -eq 0 ]; then
  for dir in "$scenarios_dir"/*/; do
    [ -f "$dir/caller.yml" ] || continue
    set_of="$(scenario_set_of "$dir")"
    [ "$set_of" != "$scenario_set" ] || scenarios_wanted+=("$(basename "$dir")")
  done
  [ "${#scenarios_wanted[@]}" -gt 0 ] || setup_error "no scenario in the $scenario_set set under $scenarios_dir"
fi
for scenario in "${scenarios_wanted[@]}"; do
  [ -f "$scenarios_dir/$scenario/caller.yml" ] ||
    setup_error "no scenario $scenario: $scenarios_dir/$scenario/caller.yml does not exist ($usage)"
  # act names every container after the workflow, and the workflow after its
  # file when it has no name of its own. The run gives the caller a file name
  # of its own, so two checkouts running one scenario never share a container;
  # a top-level name would undo that.
  if grep -q '^name:' "$scenarios_dir/$scenario/caller.yml"; then
    setup_error "$scenarios_dir/$scenario/caller.yml has a top-level name: act names its job containers after it, so two runs of the scenario at once would share them - remove it"
  fi
done


# refuse_services CALLER - a setup error when CALLER, or a workflow under
# $repository's .github/workflows (the scenario's clone of the snapshot, where
# act resolves them too) it calls with a local `uses:` (directly or
# through another), has a job with `services:`. act 0.2.99 runs such a job on
# a network of its own, an ordinary bridge with a route out, ignoring
# --network: the job would leave the seal (docs/decisions/0027).
refuse_services() {
  local queue=("$1") seen=" " file jobs uses use
  while [ "${#queue[@]}" -gt 0 ]; do
    file="${queue[0]}"
    queue=("${queue[@]:1}")
    case "$seen" in *" $file "*) continue ;; esac
    seen="$seen$file "
    [ -f "$file" ] || setup_error "$1 calls $file, which does not exist"
    jobs="$(yq -r '.jobs // {} | to_entries | .[] | select(.value.services != null) | .key' "$file")" ||
      setup_error "could not read the jobs of $file"
    if [ -n "$jobs" ]; then
      setup_error "$file: job $(printf '%s' "$jobs" | paste -sd, -) declares services:, which act 0.2.99 runs on a network of its own with a route out, so an integration run refuses it (docs/decisions/0027-integration-tests-sealed-network.md)"
    fi
    uses="$(yq -r '.jobs // {} | .[] | .uses // ""' "$file")" || setup_error "could not read the jobs of $file"
    for use in $uses; do
      case "$use" in
        ./.github/workflows/*) queue+=("$repository/${use#./}") ;;
      esac
    done
  done
}
# The working tree the run snapshots.
source_dir="${WORKFLOWS_INTEGRATION_REPOSITORY:-$root}"
docker info > /dev/null 2>&1 || setup_error "Docker is not running - the integration run needs a Docker daemon"

# The hosts the run's TLS fakes answer for, all on one server certificate.
# Each fake joins the network under its own names as it starts.
github_hosts=(github.com api.github.com codeload.github.com uploads.github.com)
package_hosts=(
  registry.npmjs.org rubygems.org index.rubygems.org repo.maven.apache.org repo1.maven.org
  dl.google.com maven.google.com plugins.gradle.org services.gradle.org downloads.gradle.org
  objects.githubusercontent.com release-assets.githubusercontent.com nodejs.org mise.jdx.dev
  semgrep.dev pypi.org files.pythonhosted.org
)
llm_hosts=(api.openai.com api.anthropic.com)
store_hosts=(
  api.appstoreconnect.apple.com androidpublisher.googleapis.com oauth2.googleapis.com
  connect-api.cloud.huawei.com connect-drcn.dbankcloud.cn
)

cache="${XDG_CACHE_HOME:-$HOME/.cache}/shared-workflows-integration"
# One number per checkout: it names the run lock and ends every network name.
checkout_id="$(printf '%s' "$root" | cksum | cut -d' ' -f1)"
lock="$cache/$checkout_id.lock"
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

# One run per checkout at a time: the network, the run directory and the
# caller's file name all carry the checkout's number. A lock whose process is
# gone is stale: its networks are leftovers, removed before this run starts.
# Another checkout's networks end in another number and are left alone.
take_lock() { (set -C && printf '%s\n' "$$" > "$lock") 2> /dev/null; }
if ! take_lock; then
  holder="$(cat "$lock" 2> /dev/null)" || holder=""
  if [ -n "$holder" ] && kill -0 "$holder" 2> /dev/null; then
    setup_error "an integration run from this checkout is already running (pid $holder) - wait for it, or run from another worktree"
  fi
  log "integration: clearing the stale lock of pid ${holder:-unknown}"
  rm -f "$lock"
  take_lock || setup_error "could not take the run lock $lock"
fi

# remove_toolcache - act mounts a volume of one fixed name, act-toolcache, into
# every job of every run (nektos/act 0.2.99 has no option to name it), so each
# run removes it before it starts and after it ends: what a job finds there was
# put by a job of a run still in flight, never by one long gone (a run killed
# outright, make test-smoke-local). Docker refuses while another checkout's job
# is using it, and that run removes it when it ends.
remove_toolcache() { docker volume rm act-toolcache > /dev/null 2>&1 || true; }

network=""
egress=""
# shellcheck disable=SC2329  # invoked by the EXIT trap below
cleanup() {
  if [ -n "$network" ]; then
    group "Remove the network"
    remove_network "$network"
    [ -z "$egress" ] || remove_network "$egress"
    remove_toolcache
    endgroup
  fi
  rm -f "$lock"
}
trap cleanup EXIT
# Ctrl-C reaches the act container too (docker run passes signals on); it
# stops its jobs and returns, and only then does this exit, through the trap.
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

run_id="$(date -u +%Y%m%dT%H%M%SZ)"
runs="${WORKFLOWS_INTEGRATION_RUNS:-$root/.integration}"
run_dir="$runs/$run_id"
fakes_dir="$run_dir/fakes"
repos_dir="$run_dir/repos"
mkdir -p "$fakes_dir"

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
  refuse_services "$scenarios_dir/$scenario/caller.yml"
done

# Every action what act runs uses: the clone's workflows and composite
# actions and each scenario's caller. A tag or branch is fetched again only
# with --record, the run that is allowed the network; otherwise it stays at
# the commit it was last mirrored at, which the list names.
refresh=()
[ "$downloads" != record ] || refresh=(--refresh)
group "Mirror the actions"
WORKFLOWS_INTEGRATION_REPOSITORY="$first_clone" bash "$root/scripts/integration/mirror-actions.sh" \
  ${refresh[@]+"${refresh[@]}"} "$cache/mirror" "$repos_dir" ${other_callers[@]+"${other_callers[@]}"} > "$run_dir/actions.txt" ||
  setup_error "could not mirror the actions the workflows use (the list so far: $run_dir/actions.txt)"
log "integration: $(grep -c . "$run_dir/actions.txt" || true) actions mirrored into $repos_dir (the list: $run_dir/actions.txt):"
sed 's/^/  /' "$run_dir/actions.txt" >&2
endgroup

stale="$(docker network ls --filter name=integration- --format '{{.Name}}')" || stale=""
for name in $stale; do
  case "$name" in
    integration-*-"$checkout_id")
      log "integration: removing $name, left by an earlier run"
      remove_network "$name"
      ;;
  esac
done

remove_toolcache

case "$(uname -m)" in
  arm64 | aarch64) platform=linux/arm64 ;;
  *) platform=linux/amd64 ;;
esac

log "integration run $run_id: ${scenarios_wanted[*]} on $platform, downloads: $downloads, written to $run_dir"

group "Create the network"
docker network create --internal "integration-$run_id-$checkout_id" > /dev/null ||
  setup_error "could not create the network integration-$run_id-$checkout_id"
network="integration-$run_id-$checkout_id"
# Recording needs the real registries, which the sealed network cannot reach,
# so with --record the package proxy alone also joins an ordinary network of
# the run's own. A replay has none: nothing in it has a route out.
if [ "$downloads" = record ]; then
  docker network create "integration-egress-$run_id-$checkout_id" > /dev/null ||
    setup_error "could not create the network integration-egress-$run_id-$checkout_id, which the package proxy records through"
  egress="integration-egress-$run_id-$checkout_id"
fi
endgroup

# The authority lives for the checkout's cache, not the run, so the images that
# carry it are built once (test-ca.sh). Its own groups are kept in its log.
ca_dir="$cache/ca"
group "Make the test authority"
bash "$root/scripts/integration/test-ca.sh" "$ca_dir" \
  "${github_hosts[@]}" "${package_hosts[@]}" "${llm_hosts[@]}" "${store_hosts[@]}" > "$run_dir/test-ca.log" ||
  setup_error "could not make the test authority in $ca_dir (its log: $run_dir/test-ca.log)"
endgroup

images="$(bash "$root/scripts/integration/build-images.sh" "$ca_dir/ca.pem")" ||
  setup_error "could not build the integration images"
runner_image="$(sed -n 1p <<< "$images")"
act_image="$(sed -n 2p <<< "$images")"
[ -n "$runner_image" ] && [ -n "$act_image" ] || setup_error "build-images.sh did not print the two image tags: $images"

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
  docker logs "$1" 2> /dev/null | grep -q '^ready'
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

group "Start the fakes"
start_fake sink "$runner_image" -- node /integration/scripts/resolver-sink.mjs --log /integration/log/sink.jsonl
fake_address sink
sink_address="$address"

# The package proxy answers as every package host: from the downloads recorded
# under the user's cache, or, with --record, from the real hosts as it records
# them (scripts/integration/package-proxy.mjs). Its upstream lookups go to a
# public resolver, never Docker's, which would answer with the proxy itself.
# github.com is on its allow list but not among its names: the fake GitHub
# answers as github.com and forwards the release downloads to it, the only
# github.com paths the proxy answers.
proxy_cache="$cache/proxy"
mkdir -p "$proxy_cache"
allow=(--allow github.com)
for host in "${package_hosts[@]}"; do
  allow+=(--allow "$host")
done
start_fake proxy "$runner_image" \
  --volume "$proxy_cache:/integration/cache" \
  --volume "$ca_dir/server.pem:/integration/tls/server.pem:ro" \
  --volume "$ca_dir/server-key.pem:/integration/tls/server-key.pem:ro" \
  "${package_hosts[@]}" -- \
  node /integration/scripts/package-proxy.mjs --mode "$downloads" --cache /integration/cache \
  --log /integration/log/proxy.jsonl --cert /integration/tls/server.pem --key /integration/tls/server-key.pem \
  "${allow[@]}"
if [ -n "$egress" ]; then
  docker network connect "$egress" "$network-proxy" > /dev/null ||
    setup_error "could not connect the package proxy to $egress, the network it records through"
fi
fake_address proxy
proxy_address="$address"

# The fake GitHub serves the run's repositories (scripts/integration/fake-github.mjs).
start_fake github "$runner_image" \
  --volume "$repos_dir:/integration/repos" \
  --volume "$ca_dir/server.pem:/integration/tls/server.pem:ro" \
  --volume "$ca_dir/server-key.pem:/integration/tls/server-key.pem:ro" \
  "${github_hosts[@]}" -- \
  node /integration/scripts/fake-github.mjs --repos /integration/repos --proxy "https://$proxy_address" \
  --log /integration/log/github.jsonl --cert /integration/tls/server.pem --key /integration/tls/server-key.pem
fake_address github
github_address="$address"
endgroup

# mark_requests - one `file count` line per fake's log: how far each has got.
# requests_since MARKS OUT - write to OUT every line each fake logged after
# MARKS was taken. The scenarios run one at a time, so those are its own.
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
  local line host method target
  local host_pattern='"host":"([^"]+)"' method_pattern='"method":"([^"]*)"' path_pattern='"path":"([^"]*)"'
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
  [ -z "$missed" ] || unserved_reasons+=("the package proxy has not recorded $missed - run make test-integration ARGS=--record")
  denied="$(listed denied)"
  [ -z "$denied" ] || unserved_reasons+=("the package proxy refused $denied: no package host it answers for")
  undeclared="$(listed undeclared)"
  [ -z "$undeclared" ] || unserved_reasons+=("the fake GitHub does not declare $undeclared")
  return 0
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
consumer_commit="$(WORKFLOWS_INTEGRATION_NETWORK="$network" WORKFLOWS_INTEGRATION_RUNNER_IMAGE="$runner_image" \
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
  setup_error "could not pin the fixture consumer to the snapshot $snapshot (consumer.sh exited $consumer_status, its output above)${reason:+: $reason} (its requests: $run_dir/consumer-requests.jsonl)"
fi
[ -z "$reason" ] || warn "the pin step went on past requests nothing served: $reason (its requests: $run_dir/consumer-requests.jsonl)"
log "integration: the fixture consumer is $consumer_commit"
endgroup

failed=0
results=()
for scenario in "${scenarios_wanted[@]}"; do
  dir="$scenarios_dir/$scenario"
  out="$run_dir/$scenario"
  mkdir -p "$out/artifacts"
  workdir="$out/work"
  workflow="$scenario-$run_id-$checkout_id.yml"
  mark_requests > "$out/.marks"
  started=$SECONDS

  group "Run $scenario"
  act_status=0
  # act's artifact and cache servers listen on, and hand the jobs, the act
  # container's own address on the network (the first, should it have several).
  # shellcheck disable=SC2016 # the single quotes hold the act container's script
  docker run --rm --name "$network-act-$scenario" --network "$network" --dns "$sink_address" \
    -e ACT_DISABLE_VERSION_CHECK=1 \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$workdir:/integration/work" -w /integration/work \
    -v "$out:/integration/out" \
    -v "$dir:/integration/scenario:ro" \
    "$act_image" bash -c 'address="$(hostname -i)" && exec act "$@" --artifact-server-addr "${address%% *}" --cache-server-addr "${address%% *}"' act \
    workflow_dispatch \
    -W "/integration/work/.github/workflows/$workflow" \
    -e /integration/scenario/event.json \
    -P "ubuntu-latest=$runner_image" \
    --container-architecture "$platform" \
    --pull=false \
    --rm \
    --network "$network" \
    --container-daemon-socket - \
    --container-options "--dns $sink_address" \
    --artifact-server-path /integration/out/artifacts \
    --artifact-server-port 34567 \
    --cache-server-port 34568 \
    -s GITHUB_TOKEN=integration-fake-token \
    --var "INTEGRATION_CONSUMER_SHA=$consumer_commit" \
    --json > "$out/act.jsonl" 2>&1 || act_status=$?
  endgroup

  requests_since "$out/.marks" "$out/requests.jsonl"
  rm -f "$out/.marks"
  # A miss or a refusal usually fails the job as well, so each is named beside
  # act's exit: the cause, not only the effect.
  explain_unserved "$out/requests.jsonl" "$dir/sink-allowed"
  reasons=()
  [ "$act_status" -eq 0 ] || reasons+=("act exited $act_status (its log: $out/act.jsonl)")
  if [ "${#unserved_reasons[@]}" -gt 0 ]; then
    reason="$(printf '%s; ' "${unserved_reasons[@]}")"
    reasons+=("${reason%; } (its requests: $out/requests.jsonl)")
  fi
  seconds=$((SECONDS - started))
  if [ "${#reasons[@]}" -gt 0 ]; then
    reason="$(printf '%s; ' "${reasons[@]}")"
    results+=("FAIL $scenario ${seconds}s: ${reason%; }")
    failed=1
  else
    results+=("PASS $scenario ${seconds}s")
  fi
  if [ "$act_status" -ne 0 ]; then
    log "the end of $out/act.jsonl:"
    tail -n 30 "$out/act.jsonl" >&2
  fi
done

printf '%s\n' "${results[@]}"
exit "$failed"
