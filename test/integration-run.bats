#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/run.sh: the harness that runs the integration scenarios
# under act on a sealed Docker network.
#
# docker and openssl are fakes that record their calls; test-ca.sh and
# build-images.sh are the real ones, run against those fakes. act runs inside
# the act container, so the fake `docker run --rm` of that container stands in
# for act: it exits FAKE_ACT_STATUS and writes a sink line for each host in
# FAKE_ACT_SINK_HOSTS, and the lines of the file FAKE_ACT_SINK_LINES as they
# are, as the resolver sink would when a job reaches it.
#
# Covered: the internal network created and removed on success, on failure, on
# SIGINT and when a fake does not start; each cell's network and containers
# torn down by the cell as it ends (before a queued cell starts, and by a cell
# that stops early), and left alone by the run's end; the verdict (a job
# expect.json expects to fail passing though act exits 1, named by id or by
# path, while a failed job it does not name, or act failing with no named job
# failed, fails the scenario, naming it); the lock, the machine's (a live run
# from any checkout refused, naming its checkout and pid from run.holder, or
# saying it has named none yet; run.holder written while a run runs and
# removed with the lock, and one it cannot write a setup error; a stale one
# cleared with the networks killed runs left from any checkout, naming the
# killed run's checkout, nothing of it left behind, a network no run names
# left alone, a stale one another
# run is clearing left to it, and a run that read a stale holder after
# another run replaced it leaving the new lock alone); the usage
# errors (an unknown scenario, a scenario name that is not lower-case letters,
# digits and dashes, a missing command, an unknown option, a caller with a
# top-level name, plain, quoted or spaced, a caller that is not YAML, Docker
# not running), each exit 2; every scenario run when none is
# named; the sink check (a sink line fails the scenario naming the host, a host
# in the scenario's sink-allowed does not, each scenario's requests.jsonl holds
# its own lines only, a sink line whose host is empty or missing fails even
# beside an allowed host); a missed path holding an escaped quote named
# whole; a job with services: refused, in the caller (named as the
# scenario's caller.yml beside the copy read) or in a workflow it calls, and
# a reusable workflow called in the remote form; a cell that would share an
# act job container name with an earlier cell (a called workflow's job reached
# through a same-named calling job) waiting for it, the others not, and those
# names as job_containers reads them; the flags that seal the run;
# act-toolcache removed; the
# package proxy (started under exactly the plan's package hosts as its names
# and its allow list, which the server certificate names too, replaying from
# the cache directory with no route out; with --record, recording through a
# second, ordinary network of its own that is removed with the run, and a
# failure to create or join it an exit 2; a
# proxy line it denied or had not recorded failing the scenario, naming the
# request, the miss with the command that records it, beside act's exit when
# the job failed too, while recorded and replayed lines do not); and the
# traced groups; the working tree snapshotted and each scenario run in a
# clone of the snapshot (origin github.com/blinkbitcoin/shared-workflows, HEAD
# the snapshot, untracked files included, the caller copied in, the source
# left as it was), the actions mirrored into the run's repositories from a
# local upstream before the network exists, and a snapshot or a mirror that
# fails being a setup error before any network; the fake GitHub (under exactly
# the GitHub hosts' names, serving the run's repositories, forwarding release
# downloads to the proxy, which allows github.com for them); the fixture
# consumer pinned to the snapshot after the fakes start, from the user's
# cache, its commit handed to act, and a pin that fails being a setup error
# naming the request the proxy missed; a scenario's consumer-files committed
# over the consumer's main in its own cell only, with a fixed identity and
# date, and that commit handed to act, while a scenario without them keeps the
# pinned consumer, and files that change nothing are a setup error; and a
# request the fake GitHub does not
# declare failing the scenario, naming it, while served and forwarded ones do
# not. git is real: the source is a small repository of the test's own
# (WORKFLOWS_INTEGRATION_REPOSITORY), and so is the template the consumer is
# made from (WORKFLOWS_INTEGRATION_CONSUMER, on WORKFLOWS_INTEGRATION_UPSTREAM).
# Also covered: every ref of upload-artifact and download-artifact the
# snapshot names handed to act as the mirrored v4.6.2 / v4.3.0, checked out
# from the mirror, and a mirror without those tags a setup error; every other
# action of actions.txt handed to act as a checkout of its commit, kept across
# runs, so act's go-git fetch, whose half-written refs a parallel job can
# read empty, is never made, and a checkout that cannot be made a setup
# error; a replay
# whose recorded sigstore TUF timestamp has expired stopped with exit 2 before
# any cell, while a live one and --record go on; and declared-jobs.json, the
# jobs of the caller and its local called workflows, nested, which fails a
# jobs key that names none. The run looks at a running act every
# WORKFLOWS_INTEGRATION_POLL_SECONDS (a second by default, its own test); the
# rest poll every 0.05 s, since a second a run was most of this file's time.
# Also covered: each cell's permissions resolver run over its caller, its
# output and the job addresses record_addresses polls (a container recorded
# once, then marked gone) handed to the cell's fake GitHub and not the setup
# cell's, a ceiling violation failing the scenario without act, and a missing
# or broken resolver a setup error.
# The real run is the task report's.

bats_require_minimum_version 1.5.0
load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/run.sh"

setup() {
  require_cmd yq git
  # The working tree the run snapshots: a small repository of the test's own.
  export WORKFLOWS_INTEGRATION_REPOSITORY="$BATS_TEST_TMPDIR/repository"
  git init -q "$WORKFLOWS_INTEGRATION_REPOSITORY"
  printf 'the source\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/README.md"
  printf '{ ".": "9.8.7" }\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.release-please-manifest.json"
  # The template the fixture consumer is made from, on a local stand-in for the
  # real GitHub that the action mirrors are fetched from too.
  export WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/upstream"
  local template="$BATS_TEST_TMPDIR/upstream/blinkbitcoin/react-native-mobile-template"
  git init -q --initial-branch=main "$template"
  mkdir -p "$template/.github/workflows"
  printf 'jobs:\n  check:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@v0\n' > "$template/.github/workflows/ci.yml"
  git -C "$template" add -A
  git -C "$template" -c user.name=test -c user.email=test@example.invalid commit -q -m template
  export WORKFLOWS_INTEGRATION_CONSUMER="$BATS_TEST_TMPDIR/consumer.json"
  printf '{ "repository": "blinkbitcoin/react-native-mobile-template", "sha": "%s" }\n' "$(git -C "$template" rev-parse HEAD)" > "$WORKFLOWS_INTEGRATION_CONSUMER"
  # The last v4 artifact actions, which the run mirrors and hands act in place
  # of the workflows' own.
  upstream_action actions/upload-artifact v4.6.2
  upstream_action actions/download-artifact v4.3.0
  # The test's template carries none of the real one's files, so no migration applies to it.
  export WORKFLOWS_INTEGRATION_MIGRATIONS="$BATS_TEST_TMPDIR/migrations"
  mkdir -p "$WORKFLOWS_INTEGRATION_MIGRATIONS"
  # A hello of the test's own, which uses no action: the real one checks out
  # the fixture consumer, which only a real run serves.
  scenario hello
  export XDG_CACHE_HOME="$BATS_TEST_TMPDIR/cache"
  export WORKFLOWS_INTEGRATION_RUNS="$BATS_TEST_TMPDIR/runs"
  # The fake act ends at once, so a second between looks at it would be most
  # of every run; the default is the test below.
  export WORKFLOWS_INTEGRATION_POLL_SECONDS=0.05
  CHECKOUT_ID="$(printf '%s' "$REPO_ROOT" | cksum | cut -d' ' -f1)"
  # The run lock is the machine's, beside the file naming its holder's checkout.
  LOCK="$XDG_CACHE_HOME/shared-workflows-integration/run.lock"
  HOLDER="$XDG_CACHE_HOME/shared-workflows-integration/run.holder"
  export FAKE_STATE="$BATS_TEST_TMPDIR/fake-state"
  mkdir -p "$FAKE_STATE"
  # The permissions resolver: records its arguments, prints no jobs, and exits
  # FAKE_PERMISSIONS_STATUS with its ::error:: line.
  export WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM="$BATS_TEST_TMPDIR/permissions.mjs"
  cat > "$WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM" <<'NODE'
import { appendFileSync } from 'node:fs';
appendFileSync(`${process.env.FAKE_STATE}/permissions-calls`, `${process.argv.slice(2).join(' ')}\n`);
const status = Number(process.env.FAKE_PERMISSIONS_STATUS ?? 0);
if (status === 0) process.stdout.write('{"jobs":{}}\n');
else process.stderr.write('::error::the nested job release asks for contents: write, and its caller grants contents: read\n');
process.exitCode = status;
NODE
  # The fake Docker. `network ls` lists $FAKE_STATE/networks; `ps` lists
  # $FAKE_STATE/containers; a fake container's state is $FAKE_STATE/fake-state
  # (default running); `info --format` answers FAKE_NCPU for {{.NCPU}} and
  # FAKE_MEMTOTAL (bytes) for {{.MemTotal}}; the act container waits for $FAKE_STATE/release when
  # FAKE_ACT_BLOCK is set, after touching $FAKE_STATE/act-started. Creating a
  # network that is not internal fails when FAKE_EGRESS_DOWN is set, and
  # `network connect` when FAKE_CONNECT_DOWN is. The fixture consumer's pin
  # step (consumer.sh's container) succeeds; FAKE_PIN_MISSED makes it log a
  # request the package proxy had not recorded (FAKE_PIN_MISSED_PATH, as
  # JSON writes it, its path: /pnpm), and FAKE_PIN_BROKEN makes it
  # fail, as pnpm would.
  stub_cmd docker - <<'BODY'
case "$1" in
  info)
    [ -z "${FAKE_DOCKER_DOWN:-}" ] || exit 1
    # FAKE_NCPU and FAKE_MEMTOTAL are the CPU count and the memory in bytes
    # `info --format` gives; unset, it gives none.
    if [ "${2:-}" = --format ]; then
      case "${3:-}" in
        *NCPU*) printf '%s\n' "${FAKE_NCPU:-}" ;;
        *MemTotal*) printf '%s\n' "${FAKE_MEMTOTAL:-}" ;;
      esac
    fi
    ;;
  network)
    case "$2" in
      ls) cat "$FAKE_STATE/networks" 2>/dev/null || true ;;
      create) case " $* " in *" --internal "*) ;; *) [ -z "${FAKE_EGRESS_DOWN:-}" ] || exit 1 ;; esac ;;
      connect) [ -z "${FAKE_CONNECT_DOWN:-}" ] || exit 1 ;;
      rm)
        # FAKE_RM_TOGETHER=N: a cell's network is removed only once N cells'
        # removals have started, so removals one after another fail.
        case "$3" in
          *Z-*-*)
            if [ -n "${FAKE_RM_TOGETHER:-}" ]; then
              touch "$FAKE_STATE/rm-$3"
              tries=0
              until [ "$(find "$FAKE_STATE" -name 'rm-*' | wc -l | tr -d ' ')" -ge "$FAKE_RM_TOGETHER" ]; do
                tries=$((tries + 1))
                [ "$tries" -lt 50 ] || exit 1
                sleep 0.1
              done
            fi
            ;;
        esac
        ;;
    esac
    ;;
  rm) touch "$FAKE_STATE/release" ;;
  # `ps --format` lists the names in $FAKE_STATE/named-containers, a bare `ps` the ids in $FAKE_STATE/containers.
  ps) case " $* " in *" --format "*) cat "$FAKE_STATE/named-containers" 2>/dev/null || true ;; *) cat "$FAKE_STATE/containers" 2>/dev/null || true ;; esac ;;
  exec)
    # A cell's OTA fake answers $FAKE_STATE/ota-state (FAKE_OTA_STATE_DOWN: it
    # cannot), its fake GitHub $FAKE_STATE/github-state (FAKE_STATE_DOWN).
    case "$2" in
      *-ota)
        [ -z "${FAKE_OTA_STATE_DOWN:-}" ] || exit 22
        cat "$FAKE_STATE/ota-state" 2>/dev/null || echo '{"ota":{"ios":[],"android":[],"manifests":[]}}'
        ;;
      *)
        [ -z "${FAKE_STATE_DOWN:-}" ] || exit 22
        cat "$FAKE_STATE/github-state" 2>/dev/null || echo '{}'
        ;;
    esac
    ;;
  inspect)
    case "$*" in
      *State.Status*) cat "$FAKE_STATE/fake-state" 2>/dev/null || echo running ;;
      # record_addresses' look: $FAKE_STATE/address-<id>, `ADDRESS /NAME`.
      *'IPAddress}} {{.Name}}'*) for last; do :; done; cat "$FAKE_STATE/address-$last" 2>/dev/null || exit 1 ;;
      *IPAddress*) echo 10.0.0.2 ;;
      *) for last; do :; done; echo "/$last" ;;
    esac
    ;;
  logs) echo "ready dns=53 http=80 https=443 address=10.0.0.2" ;;
  run)
    case " $* " in
      *fix-tooling-pin.mjs*)
        printf '%s\n' "${WORKFLOWS_INTEGRATION_CONSUMER_REFRESH-unset}" > "$FAKE_STATE/consumer-refresh"
        if [ -n "${FAKE_PIN_MISSED:-}" ]; then
          for dir in "$WORKFLOWS_INTEGRATION_RUNS"/*/fakes; do
            printf '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"%s","status":599,"outcome":"missed"}\n' "${FAKE_PIN_MISSED_PATH:-/pnpm}" >> "$dir/proxy.jsonl"
          done
        fi
        [ -z "${FAKE_PIN_BROKEN:-}" ] || { echo "ERR_PNPM_FETCH_599 GET https://registry.npmjs.org/pnpm" >&2; exit 1; }
        exit 0
        ;;
      *" -d "*"--checked-for "*)
        # A recording proxy: it leaves the run's marks under its cache, as the real one does.
        cache="" run="" previous=""
        for word; do
          if [ "$previous" = -v ]; then
            case "$word" in *:/integration/cache) cache="${word%:/integration/cache}" ;; esac
          fi
          [ "$previous" != --checked-for ] || run="$word"
          previous="$word"
        done
        mkdir -p "$cache/.checked/$run" && touch "$cache/.checked/$run/mark"
        printf '%s\n' "$cache/.checked/$run" >> "$FAKE_STATE/marks"
        echo fake-container-id
        ;;
      *" -d "*) echo fake-container-id ;;
      # The Android SDK's readiness check (FAKE_SDK_READY: provisioned) and
      # its provisioning, which exits FAKE_SDK_PROVISION_EXIT.
      *" test -f /opt/android-sdk/licenses/android-sdk-license "*) [ -n "${FAKE_SDK_READY:-}" ] || exit 1 ;;
      *smoke-android-sdk.sh*) exit "${FAKE_SDK_PROVISION_EXIT:-0}" ;;
      *)
        # The act container: its cell's run directory is the one mounted at /integration/out.
        out=""
        previous=""
        for word; do
          if [ "$previous" = -v ]; then
            case "$word" in *:/integration/out) out="${word%:/integration/out}" ;; esac
          fi
          previous="$word"
        done
        # FAKE_ACT_FIRST: a file of act log lines written before anything
        # else (before blocking, too); FAKE_ACT_TICKS: that many progress
        # lines, half a second apart.
        [ -z "${FAKE_ACT_FIRST:-}" ] || sed "s/@NOW@/$(date -u +%Y-%m-%dT%H:%M:%SZ)/" "$FAKE_ACT_FIRST"
        ticks="${FAKE_ACT_TICKS:-0}"
        while [ "$ticks" -gt 0 ]; do
          echo '{"level":"info","job":"caller/Build/Build","step":"Build","msg":"still building"}'
          sleep 0.5
          ticks=$((ticks - 1))
        done
        if [ -n "${FAKE_ACT_BLOCK:-}" ]; then
          touch "$FAKE_STATE/act-started" "$FAKE_STATE/act-started-${out##*/}"
          until [ -f "$FAKE_STATE/release" ]; do sleep 0.1; done
        fi
        for host in ${FAKE_ACT_SINK_HOSTS:-}; do
          printf '{"service":"sink","host":"%s","method":"DNS","path":"A","status":0}\n' "$host" >> "$out/fakes/sink.jsonl"
        done
        [ -z "${FAKE_ACT_SINK_LINES:-}" ] || cat "$FAKE_ACT_SINK_LINES" >> "$out/fakes/sink.jsonl"
        [ -z "${FAKE_ACT_SINK_OWN:-}" ] ||
          printf '{"service":"sink","host":"%s.sink.invalid","method":"DNS","path":"A","status":0}\n' "${out##*/}" >> "$out/fakes/sink.jsonl"
        echo '{"level":"info","msg":"act ran"}'
        [ -z "${FAKE_ACT_JOBS:-}" ] || cat "$FAKE_ACT_JOBS"
        # FAKE_ACT_LOG_UNREADABLE: the cell cannot read act's log back.
        [ -z "${FAKE_ACT_LOG_UNREADABLE:-}" ] || chmod 000 "$out/act.jsonl"
        exit "${FAKE_ACT_STATUS:-0}"
        ;;
    esac
    ;;
esac
exit 0
BODY
  # The fake openssl writes a placeholder to every file it is told to write,
  # and passes every check test-ca.sh asks of it.
  stub_cmd openssl - <<'BODY'
while [ "$#" -gt 0 ]; do
  case "$1" in -out | -keyout) printf 'fake\n' > "$2"; shift ;; esac
  shift
done
exit 0
BODY
  # The host's load, as macOS's uptime gives it: FAKE_UPTIME is the whole
  # line, by default a quiet host. FAKE_HOST_CPUS is what getconf gives for
  # the CPUs, 8 by default; FAKE_GETCONF_DOWN makes it fail.
  stub_cmd uptime 'printf "%s\n" "${FAKE_UPTIME-10:00  up 1 day, 4 users, load averages: 0.50 0.40 0.30}"'
  stub_cmd getconf '[ -z "${FAKE_GETCONF_DOWN:-}" ] || exit 1; printf "%s\n" "${FAKE_HOST_CPUS:-8}"'
}

teardown() {
  # A run a failed assertion left blocked in the background.
  touch "$FAKE_STATE/release" 2>/dev/null || true
}

# scenario NAME [CALLER] - a scenario directory under the test's own scenarios.
scenario() {
  export WORKFLOWS_INTEGRATION_SCENARIOS="$BATS_TEST_TMPDIR/scenarios"
  mkdir -p "$WORKFLOWS_INTEGRATION_SCENARIOS/$1"
  printf '%s\n' "${2:-on: workflow_dispatch}" > "$WORKFLOWS_INTEGRATION_SCENARIOS/$1/caller.yml"
  printf '{}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/$1/event.json"
  printf '{"jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/$1/expect.json"
}

# docker_calls WORDS - the fake docker's calls that start with WORDS.
docker_calls() { stub_calls docker | grep -F -- "$1" || true; }

# the_network - the setup cell's internal network, the first the run created.
the_network() { docker_calls 'network create --internal' | awk '{ print $NF }' | sed -n 1p; }

# cell_network NAME - the internal network of scenario NAME's cell.
cell_network() { docker_calls 'network create --internal' | awk '{ print $NF }' | grep -F -- "Z-$1-" || true; }

# act_jobs LINE... - a file of act --json job lines, for FAKE_ACT_JOBS.
act_jobs() {
  local file="$BATS_TEST_TMPDIR/act-jobs"
  printf '%s\n' "$@" > "$file"
  printf '%s\n' "$file"
}

# the_run - the run directory the run wrote.
the_run() { find "$WORKFLOWS_INTEGRATION_RUNS" -mindepth 1 -maxdepth 1 -type d; }

@test "runs hello on an internal network named for the run and the checkout, then removes it" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network
  network="$(the_network)"
  [[ "$network" =~ ^integration-[0-9]{8}T[0-9]{6}Z-$CHECKOUT_ID$ ]] || fail "network name: $network"
  docker_calls 'network create' | grep -qF -- "--internal" || fail "not internal: $(docker_calls 'network create')"
  docker_calls "network rm $network" | grep -q . || fail "network not removed: $(stub_calls docker)"
  contains "$output" "PASS hello" || fail "no PASS line: $output"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
  [ -f "$(the_run)/hello/act.jsonl" ] || fail "no act.jsonl in $(the_run)/hello"
  [ -d "$(the_run)/hello/artifacts" ] || fail "no artifacts directory"
  [ -f "$(the_run)/hello/requests.jsonl" ] || fail "no requests.jsonl"
  local cell
  cell="$(cell_network hello)"
  [[ "$cell" =~ ^integration-[0-9]{8}T[0-9]{6}Z-hello-$CHECKOUT_ID$ ]] || fail "the cell's network: $cell"
  docker_calls "network rm $cell" | grep -q . || fail "the cell's network not removed: $(stub_calls docker)"
  [ -f "$(the_run)/hello/github-state.json" ] || fail "no github-state.json"
  [ -f "$(the_run)/hello/verdict.json" ] || fail "assert-run.mjs wrote no verdict"
  contains "$(docker_calls 'exec')" "exec $cell-github curl" || fail "the state is not read from the cell's fake GitHub: $(docker_calls exec)"
  contains "$(docker_calls 'exec')" "https://github.com/__state?repository=blinkbitcoin/react-native-mobile-template" ||
    fail "the state is not the consumer's: $(docker_calls exec)"
  contains "$output" "scenario" || fail "no table: $output"
  grep -qE '^hello +PASS +[0-9]+$' <<< "$output" || fail "no table row for hello: $output"
  grep -qE '^\(the whole run\) +[0-9]+$' <<< "$output" || fail "no total: $output"
}

@test "a scenario whose job does not end as expected exits 1, naming the job beside act's exit, and every network is still removed" {
  scenario broken $'on: workflow_dispatch\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"build": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/broken/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"job":"broken.yml/build","jobID":"build","jobResult":"failure"}')" run bash "$SCRIPT" broken
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL broken" || fail "no FAIL line: $output"
  contains "$output" "jobs.build: expected success, got failure" || fail "the job is not named: $output"
  contains "$output" "act exited 1" || fail "the failure does not say act failed: $output"
  ! contains "$output" "killed (out of memory?)" || fail "an ordinary failure was named a kill: $output"
  docker_calls "network rm $(the_network)" | grep -q . || fail "the setup cell's network not removed: $(stub_calls docker)"
  docker_calls "network rm $(cell_network broken)" | grep -q . || fail "the cell's network not removed: $(stub_calls docker)"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
}

@test "a job the kernel killed is named killed (out of memory?), with its job, in the result the watcher and the summary read" {
  scenario oom $'on: workflow_dispatch\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"ci": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/oom/expect.json"
  # bash's job report for the killed pnpm, as the check cell's act log had it.
  local killed='{"job":"caller/Checks/CI","jobID":"ci","msg":"pnpm-install.sh: line 19:   682 Killed                     pnpm install --frozen-lockfile\n","raw_output":true}'
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs "$killed" '{"job":"caller/Checks/CI","jobID":"ci","jobResult":"failure"}')" run bash "$SCRIPT" oom
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL oom" || fail "no FAIL line: $output"
  contains "$output" "killed (out of memory?) in ci; jobs.ci: expected success, got failure" || fail "the kill is not named: $output"
  grep -qF "killed (out of memory?) in ci" "$(the_run)/oom/result" || fail "the result the watcher reads does not name it: $(cat "$(the_run)/oom/result")"
}

@test "act's exitcode '137' and pnpm-install.sh's (exit 137) are kills too, each job named once" {
  scenario oom $'on: workflow_dispatch\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"ci": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/oom/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs \
    '{"jobID":"docs","msg":"exitcode '"'137'"': failure"}' \
    '{"jobID":"code","msg":"pnpm install --frozen-lockfile in /w was killed by signal 9 (exit 137); the lockfile is not the cause"}' \
    '{"jobID":"code","msg":"exitcode '"'1'"': failure"}' \
    '{"jobID":"ci","jobResult":"failure"}')" run bash "$SCRIPT" oom
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "killed (out of memory?) in code, docs; jobs.ci" || fail "the killed jobs are not named once each: $output"
}

@test "a kill with no job on its line is still named, with no job" {
  scenario oom $'on: workflow_dispatch\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"ci": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/oom/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"msg":"exit status 137"}' '{"jobID":"ci","jobResult":"failure"}')" run bash "$SCRIPT" oom
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "killed (out of memory?); jobs.ci" || fail "the kill is not named: $output"
}

@test "an act log the cell cannot read back is a setup error, exit 2" {
  scenario oom $'on: workflow_dispatch\njobs:\n  ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"ci": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/oom/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_LOG_UNREADABLE=1 run bash "$SCRIPT" oom
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not read $(the_run)/oom/act.jsonl" || fail "the log is not named: $output"
}

@test "a job expect.json expects to fail passes the scenario though act exits 1, named by its id or by its trimmed path" {
  scenario fails-on-purpose $'on: workflow_dispatch\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"build": "failure"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/fails-on-purpose/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"job":"fails-on-purpose.yml/build","jobID":"build","jobResult":"failure"}')" run bash "$SCRIPT" fails-on-purpose
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS fails-on-purpose" || fail "no PASS line: $output"
  # The same job named by its path, as act writes it (the job's name, padded),
  # each segment trimmed.
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  scenario fails-on-purpose $'on: workflow_dispatch\njobs:\n  build:\n    name: Build app\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"Build app": "failure"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/fails-on-purpose/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"job":" Build app   ","jobID":"build","jobResult":"failure"}')" run bash "$SCRIPT" fails-on-purpose
  [ "$status" -eq 0 ] || fail "named by its path, status $status: $output"
  contains "$output" "PASS fails-on-purpose" || fail "no PASS line for the path: $output"
}

@test "a failed job expect.json does not name fails the scenario, naming it, though every job it names held" {
  # check-security's shape: the verdict job passes on what the other scanners
  # left, so a crashed scanner beside it shows only in its own job and act's exit.
  scenario scanners $'on: workflow_dispatch\njobs:\n  code:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  policy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  verdict:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"verdict": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/scanners/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs \
    '{"job":"caller/Check security/Code             ","jobID":"code","jobResult":"failure"}' \
    '{"job":"caller/Check security/Policy           ","jobID":"policy","jobResult":"cancelled"}' \
    '{"job":"caller/Check security/Verdict          ","jobID":"verdict","jobResult":"success"}')" run bash "$SCRIPT" scanners
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL scanners" || fail "no FAIL line: $output"
  contains "$output" "jobs expect.json does not name failed: caller/Check security/Code, caller/Check security/Policy (act exited 1" ||
    fail "the unnamed failed jobs are not named: $output"
  grep -qF "jobs expect.json does not name failed: caller/Check security/Code" "$(the_run)/scanners/result" ||
    fail "the result the watcher reads does not name them: $(cat "$(the_run)/scanners/result")"
  # Beside a job expect.json names that did not hold: both are named.
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs \
    '{"job":"caller/Check security/Code","jobID":"code","jobResult":"failure"}' \
    '{"job":"caller/Check security/Verdict","jobID":"verdict","jobResult":"failure"}')" run bash "$SCRIPT" scanners
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "jobs expect.json does not name failed: caller/Check security/Code; jobs.verdict: expected success, got failure" ||
    fail "both are not named: $output"
}

@test "act failing with no failed job expect.json names fails the scenario, though every expectation held" {
  scenario quiet-failure $'on: workflow_dispatch\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo'
  printf '{"jobs": {"build": "success"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/quiet-failure/expect.json"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"job":"quiet-failure.yml/build","jobID":"build","jobResult":"success"}')" run bash "$SCRIPT" quiet-failure
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL quiet-failure" || fail "no FAIL line: $output"
  contains "$output" "act failed with no failed job that expect.json names (act exited 1" || fail "act's failure is not named: $output"
  # A failed job line act gave no name to is named as such.
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_ACT_STATUS=1 FAKE_ACT_JOBS="$(act_jobs '{"jobResult":"failure"}')" run bash "$SCRIPT" quiet-failure
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "jobs expect.json does not name failed: (a job act gave no name)" || fail "the unnamed line is not said: $output"
}

@test "an expect.json that cannot be read, or a state the fake GitHub does not give, is a setup error, exit 2" {
  scenario unreadable
  printf 'not json\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/unreadable/expect.json"
  run bash "$SCRIPT" unreadable
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not read the needs of $WORKFLOWS_INTEGRATION_SCENARIOS/unreadable/expect.json" || fail "the file is not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created before the check: $(docker_calls 'network create')"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_STATE_DOWN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not read the state of blinkbitcoin/react-native-mobile-template" || fail "the state is not named: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_OTA_STATE_DOWN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not read the state of the OTA fake on integration-" || fail "the OTA state is not named: $output"
}

@test "two scenarios run at once, each in a cell of its own: its own network, fakes, repositories and requests" {
  scenario one
  scenario two
  FAKE_ACT_BLOCK=1 FAKE_ACT_SINK_OWN=1 bash "$SCRIPT" one two > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local runner=$!
  wait_for 60 "both act containers to start before either ends" \
    test -f "$FAKE_STATE/act-started-one" -a -f "$FAKE_STATE/act-started-two"
  touch "$FAKE_STATE/release"
  local status=0
  wait "$runner" || status=$?
  local output
  output="$(cat "$BATS_TEST_TMPDIR/out")"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  local one two name
  one="$(cell_network one)"
  two="$(cell_network two)"
  [ -n "$one" ] && [ -n "$two" ] && [ "$one" != "$two" ] || fail "the cells' networks: $one, $two"
  for name in one two; do
    local network
    network="$(cell_network "$name")"
    contains "$(docker_calls "run -d --name $network-github")" "-v $(the_run)/$name/repos:/integration/repos " ||
      fail "$name's fake GitHub does not serve its own repositories: $(docker_calls 'run -d')"
    for fake in sink proxy llm stores ota; do
      docker_calls "run -d --name $network-$fake --network $network" | grep -q . || fail "$name has no $fake: $(docker_calls 'run -d')"
    done
    [ -d "$(the_run)/$name/repos/blinkbitcoin/shared-workflows.git" ] || fail "$name has no copy of the snapshot"
    grep -qF "$name.sink.invalid" "$(the_run)/$name/requests.jsonl" || fail "$name's requests.jsonl lacks its own line"
    docker_calls "network rm $network" | grep -q . || fail "$name's network not removed: $(stub_calls docker)"
  done
  not_contains "$(cat "$(the_run)/one/requests.jsonl")" "two.sink.invalid" || fail "one's requests.jsonl holds two's line"
  # Fresh copies: a ref one cell moves is seen neither in the other cell nor in the run's repositories.
  local copy="blinkbitcoin/shared-workflows.git"
  git -C "$(the_run)/one/repos/$copy" update-ref refs/heads/moved HEAD || fail "could not move a ref in one's copy"
  ! git -C "$(the_run)/two/repos/$copy" rev-parse -q --verify refs/heads/moved > /dev/null || fail "two's copy shares one's refs"
  ! git -C "$(the_run)/repos/$copy" rev-parse -q --verify refs/heads/moved > /dev/null || fail "the run's repositories share one's refs"
  not_contains "$(cat "$(the_run)/two/requests.jsonl")" "one.sink.invalid" || fail "two's requests.jsonl holds one's line"
  contains "$output" "integration: one started" || fail "no progress line for one: $output"
  contains "$output" "integration: two ended in" || fail "no progress line for two: $output"
}

# slow_clock - a date whose +%s moves 700 seconds at each reading.
slow_clock() {
  : > "$FAKE_STATE/clock"
  stub_cmd date - <<'BODY'
if [ "${1:-}" = +%s ]; then
  # The cells run side by side, so each reading adds a tick and counts them
  # all: an append is never lost, and the count never falls.
  printf . >> "$FAKE_STATE/clock"
  read -r ticks < "$FAKE_STATE/clock" || true
  printf '%s\n' "$((300 + 700 * ${#ticks}))"
  exit 0
fi
exec /bin/date "$@"
BODY
}

@test "each cell times its phases into its own cell.log, never into the job's Timings table" {
  scenario a
  export GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"
  : > "$GITHUB_STEP_SUMMARY"
  run bash "$SCRIPT" a
  [ "$status" -eq 0 ] || fail "status $status: $output"
  log="$(cat "$(the_run)/a/cell.log")"
  for phase in "Copy the repositories" "Seed the action cache" "Work out the permissions" "Start the fakes" "Resolve the actions" "Run act" "Read the verdict"; do
    traced "$log" "$phase" || fail "no trace of $phase: $log"
  done
  not_contains "$(cat "$GITHUB_STEP_SUMMARY")" "Run act" || fail "a cell wrote to the step summary: $(cat "$GITHUB_STEP_SUMMARY")"
}

@test "a default set over 600 seconds fails, naming the three slowest scenarios; the slow set has no such limit" {
  slow_clock
  scenario a
  scenario b
  scenario c
  scenario d
  run bash "$SCRIPT" a b c d
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "over the 600s limit (the default set's alone; a slow-set scenario has only its own timeoutSeconds); the slowest: " || fail "the limit is not named: $output"
  [ "$(grep 'the slowest:' <<< "$output" | grep -oE '\([0-9]+s(\)|: )' | wc -l | tr -d ' ')" -eq 3 ] || fail "not three named: $output"
  contains "$output" "PASS a" || fail "a scenario itself failed: $output"
  # Each named scenario carries its two longest phases, from its cell.log.
  [ "$(grep 'the slowest:' <<< "$output" | grep -oE '\([0-9]+s: [A-Z][a-z ]+ [0-9]+\.[0-9]s, [A-Z][a-z ]+ [0-9]+\.[0-9]s\)' | wc -l | tr -d ' ')" -eq 3 ] ||
    fail "the phases are not named: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  printf '{"set": "slow", "timeoutSeconds": 5000, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/a/expect.json"
  printf '{"set": "slow", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/b/expect.json"
  SET=slow run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$output" "600s limit" || fail "the slow set was held to 600s: $output"
}

@test "a run holding only slow-set scenarios, named with no SET, is not held to the default set's limit; one slow scenario beside default ones lifts it too" {
  slow_clock
  scenario publish
  scenario b
  printf '{"set": "slow", "timeoutSeconds": 5000, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/publish/expect.json"
  run bash "$SCRIPT" publish
  [ "$status" -eq 0 ] || fail "a slow scenario alone was held to the limit, status $status: $output"
  not_contains "$output" "s limit" || fail "a limit was applied: $output"
  contains "$output" "no whole-run limit, the run holds slow-set scenarios (publish), each bounded by its own timeoutSeconds" || fail "the lifted limit is not said: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" b publish
  [ "$status" -eq 0 ] || fail "a mixed run was held to the limit, status $status: $output"
  not_contains "$output" "::error::" || fail "a mixed run failed the limit: $output"
}

@test "a --record of the default set over 600 seconds prints its whole time and warns, naming the three slowest, without failing" {
  slow_clock
  scenario a
  scenario b
  scenario c
  scenario d
  run bash "$SCRIPT" --record a b c d
  [ "$status" -eq 0 ] || fail "a slow recording failed, status $status: $output"
  grep -qE '^\(the whole run\) +[0-9]+$' <<< "$output" || fail "no whole-run time: $output"
  contains "$output" "::warning::the default set took " || fail "no warning: $output"
  contains "$output" "to record, over the 600s a replay is held to; the slowest: " || fail "the limit is not named: $output"
  [ "$(grep 'the slowest:' <<< "$output" | grep -oE '\([0-9]+s(\)|: )' | wc -l | tr -d ' ')" -eq 3 ] || fail "not three named: $output"
  not_contains "$output" "::error::" || fail "a slow recording is an error: $output"
}

@test "INTEGRATION_RUN_LIMIT_SECONDS moves the default set's limit, 0 lifts it, and any other value is a setup error before anything starts" {
  slow_clock
  scenario a
  scenario b
  INTEGRATION_RUN_LIMIT_SECONDS=0 run bash "$SCRIPT" a b
  [ "$status" -eq 0 ] || fail "no limit still failed, status $status: $output"
  not_contains "$output" "s limit" || fail "a limit was applied: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  INTEGRATION_RUN_LIMIT_SECONDS=30 run bash "$SCRIPT" a b
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "over the 30s limit (the default set's alone" || fail "the moved limit is not named: $output"
  for bad in -1 ten 1.5 010; do
    rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
    INTEGRATION_RUN_LIMIT_SECONDS="$bad" run bash "$SCRIPT" a
    [ "$status" -eq 2 ] || fail "INTEGRATION_RUN_LIMIT_SECONDS=$bad: status $status: $output"
    contains "$output" "INTEGRATION_RUN_LIMIT_SECONDS=$bad: the most seconds a replay of the default set may take" || fail "$bad not named: $output"
    [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "INTEGRATION_RUN_LIMIT_SECONDS=$bad started a run"
  done
}

@test "a run ends by keeping the newest INTEGRATION_KEEP_RUNS runs, itself and one still being written included, and leaves no .running behind" {
  mkdir -p "$WORKFLOWS_INTEGRATION_RUNS"/{20260101T000000Z,20260102T000000Z,20260103T000000Z,20260104T000000Z}
  sleep 300 &
  local writer="$!"
  printf '%s\n' "$writer" > "$WORKFLOWS_INTEGRATION_RUNS/20260101T000000Z/.running"
  INTEGRATION_KEEP_RUNS=2 run bash "$SCRIPT" hello
  kill "$writer" 2> /dev/null || true
  [ "$status" -eq 0 ] || fail "status $status: $output"
  left="$(find "$WORKFLOWS_INTEGRATION_RUNS" -mindepth 1 -maxdepth 1 -exec basename {} \; | env LC_ALL=C sort | paste -sd, -)"
  [[ "$left" =~ ^20260101T000000Z,20260104T000000Z,2[0-9]{7}T[0-9]{6}Z$ ]] || fail "left: $left"
  contains "$output" "removed 2 runs older than the newest 2" || fail "no summary: $output"
  [ -z "$(find "$WORKFLOWS_INTEGRATION_RUNS" -path '*/2*Z/.running' ! -path '*/20260101T000000Z/*')" ] || fail "the run left its .running behind"
}

@test "a run whose second is taken by another run's directory waits for a free one, and never writes into another run's" {
  # The run ids of this second and the next three, all taken: the run must wait them out.
  local now offset id taken=()
  now="$(date -u +%s)"
  for offset in 0 1 2 3; do
    # BSD date reads seconds with -r, GNU date with -d @.
    id="$(date -u -r $((now + offset)) +%Y%m%dT%H%M%SZ 2> /dev/null || date -u -d "@$((now + offset))" +%Y%m%dT%H%M%SZ)"
    taken+=("$id")
    mkdir -p "$WORKFLOWS_INTEGRATION_RUNS/$id"
  done
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  for id in "${taken[@]}"; do
    [ -z "$(ls -A "$WORKFLOWS_INTEGRATION_RUNS/$id")" ] || fail "the run wrote into $id, another run's directory: $(ls -A "$WORKFLOWS_INTEGRATION_RUNS/$id")"
  done
  [ "$(the_run | wc -l | tr -d ' ')" = 5 ] || fail "the run has no directory of its own: $(ls "$WORKFLOWS_INTEGRATION_RUNS")"
}

@test "INTEGRATION_KEEP_RUNS keeps 10 by default, and any value but a whole number from 1 is a setup error before anything starts" {
  for day in 01 02 03 04 05 06 07 08 09 10 11; do
    mkdir -p "$WORKFLOWS_INTEGRATION_RUNS/202601${day}T000000Z"
  done
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(find "$WORKFLOWS_INTEGRATION_RUNS" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" = 10 ] || fail "not ten runs left: $(ls "$WORKFLOWS_INTEGRATION_RUNS")"
  [ ! -d "$WORKFLOWS_INTEGRATION_RUNS/20260102T000000Z" ] || fail "the eleventh newest run is still there"
  for bad in 0 -1 ten; do
    INTEGRATION_KEEP_RUNS="$bad" run bash "$SCRIPT" hello
    [ "$status" -eq 2 ] || fail "INTEGRATION_KEEP_RUNS=$bad: status $status: $output"
    contains "$output" "INTEGRATION_KEEP_RUNS=$bad: how many runs to keep, a whole number from 1" || fail "$bad not named: $output"
  done
}

@test "a scenario still running at its timeoutSeconds has its act container stopped, and fails as timeout" {
  scenario stuck
  printf '{"set": "slow", "timeoutSeconds": 1, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/stuck/expect.json"
  FAKE_ACT_BLOCK=1 FAKE_ACT_STATUS=137 run bash "$SCRIPT" stuck
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL stuck" || fail "no FAIL line: $output"
  contains "$output" "timeout: act still running after 1s" || fail "the timeout is not named: $output"
  grep -qE '^stuck +timeout +[0-9]+$' <<< "$output" || fail "the table does not say timeout: $output"
  docker_calls "rm -f $(cell_network stuck)-act" | grep -q . || fail "the act container was not stopped: $(stub_calls docker)"
}

@test "a scenario whose act writes nothing for INTEGRATION_STALL_SECONDS is stopped well before its timeoutSeconds, and fails as stalled naming its job and step" {
  scenario hung
  printf '{"set": "slow", "timeoutSeconds": 3000, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/hung/expect.json"
  INTEGRATION_STALL_SECONDS=2 FAKE_ACT_FIRST="$(act_jobs '{"level":"info","job":"caller/Build Android/Build","step":"Build the app","msg":"> Task :app:minifyReleaseWithR8"}')" FAKE_ACT_BLOCK=1 FAKE_ACT_STATUS=137 run bash "$SCRIPT" hung
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "stalled: act wrote nothing for 2s, last in caller/Build Android/Build / Build the app" || fail "the stall and where it stopped are not named: $output"
  grep -qE '^hung +timeout +[0-9]+$' <<< "$output" || fail "the table does not say timeout: $output"
  docker_calls "rm -f $(cell_network hung)-act" | grep -q . || fail "the act container was not stopped: $(stub_calls docker)"
  [ "$(cut -d' ' -f2 "$(the_run)/hung/result")" -lt 60 ] || fail "the stall was not caught early: $(cat "$(the_run)/hung/result")"
  [ ! -f "$XDG_CACHE_HOME/shared-workflows-integration/actcache/hung/.filled" ] || fail "a stalled run marked its act cache filled"
}

@test "a scenario whose act keeps writing outlives INTEGRATION_STALL_SECONDS" {
  scenario busy
  # Lines half a second apart, against a 2-second limit: bash's SECONDS
  # counts whole seconds, so a limit of 1 could read 0.5 s as a full second.
  INTEGRATION_STALL_SECONDS=2 FAKE_ACT_TICKS=8 run bash "$SCRIPT" busy
  [ "$status" -eq 0 ] || fail "a scenario making progress was stopped: status $status: $output"
  [ -z "$(docker_calls "rm -f $(cell_network busy)-act")" ] || fail "the act container of a scenario making progress was stopped"
}

@test "with a warm act cache, a job still running past its jobTimeoutSeconds is stopped though act keeps writing, and fails naming the job and its limit" {
  scenario looping
  printf '{"set": "slow", "timeoutSeconds": 3000, "jobTimeoutSeconds": {"build": 60, "*": 30}, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/looping/expect.json"
  mkdir -p "$XDG_CACHE_HOME/shared-workflows-integration/actcache/looping"
  touch "$XDG_CACHE_HOME/shared-workflows-integration/actcache/looping/.filled"
  # The job started long ago and has no result; the ticks keep the log growing.
  INTEGRATION_STALL_SECONDS=600 FAKE_ACT_FIRST="$(act_jobs '{"level":"info","time":"2020-01-01T00:00:00Z","job":"caller/Build Android /Build","jobID":"build","msg":"retrying"}')" \
    FAKE_ACT_TICKS=40 FAKE_ACT_BLOCK=1 FAKE_ACT_STATUS=137 run bash "$SCRIPT" looping
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "overran: job caller/Build Android/Build still running after its 60s (jobTimeoutSeconds)" || fail "the overrun job is not named: $output"
  grep -qE '^looping +timeout +[0-9]+$' <<< "$output" || fail "the table does not say timeout: $output"
  [ "$(cut -d' ' -f2 "$(the_run)/looping/result")" -lt 60 ] || fail "the overrun was not caught early: $(cat "$(the_run)/looping/result")"
  docker_calls "rm -f $(cell_network looping)-act" | grep -q . || fail "the act container was not stopped: $(stub_calls docker)"
}

@test "with a cold act cache, each jobTimeoutSeconds is multiplied by INTEGRATION_COLD_FACTOR, so a first build gets longer but a looping job is still stopped" {
  scenario first
  printf '{"set": "slow", "timeoutSeconds": 3000, "jobTimeoutSeconds": {"*": 5}, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/first/expect.json"
  # Started now: 5 s would stop it within the 7 s of ticks, 5 x 3 does not.
  INTEGRATION_COLD_FACTOR=3 FAKE_ACT_FIRST="$(act_jobs '{"level":"info","time":"@NOW@","job":"caller/Build/Build","jobID":"build","msg":"compiling"}')" \
    FAKE_ACT_TICKS=14 run bash "$SCRIPT" first
  [ "$status" -eq 0 ] || fail "a cold run was held to the warm limit: status $status: $output"
  contains "$output" "its act cache cold, its jobs' own limits x3" || fail "the cold factor is not said: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  # Started long ago: past 5 x 2 at once, though act keeps writing. The run
  # above filled the act cache, so this one empties it.
  INTEGRATION_COLD_FACTOR=2 FAKE_ACT_FIRST="$(act_jobs '{"level":"info","time":"2020-01-01T00:00:00Z","job":"caller/Build/Build","jobID":"build","msg":"retrying"}')" \
    FAKE_ACT_TICKS=40 FAKE_ACT_BLOCK=1 FAKE_ACT_STATUS=137 run bash "$SCRIPT" --refresh-cache first
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "overran: job caller/Build/Build still running after its 10s (jobTimeoutSeconds x2, its act cache cold)" || fail "the cold overrun is not named: $output"
}

@test "INTEGRATION_COLD_FACTOR is 3 by default, empty keeps the default, and a bad value is a setup error" {
  scenario quick
  printf '{"jobTimeoutSeconds": {"*": 100}, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/quick/expect.json"
  run bash "$SCRIPT" quick
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "its jobs' own limits x3" || fail "the default factor is not 3: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  INTEGRATION_COLD_FACTOR='' run bash "$SCRIPT" --refresh-cache quick
  contains "$output" "its jobs' own limits x3" || fail "empty did not keep the default: $output"
  for bad in 0 -1 two 1.5 03; do
    rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
    INTEGRATION_COLD_FACTOR="$bad" bash "$SCRIPT" quick > "$BATS_TEST_TMPDIR/out" 2>&1 && fail "INTEGRATION_COLD_FACTOR=$bad passed: $(cat "$BATS_TEST_TMPDIR/out")"
    contains "$(cat "$BATS_TEST_TMPDIR/out")" "INTEGRATION_COLD_FACTOR=$bad: what a cold act cache multiplies each job's own limit by" || fail "$bad not named: $(cat "$BATS_TEST_TMPDIR/out")"
    [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "INTEGRATION_COLD_FACTOR=$bad started a run"
  done
}

@test "a scenario's stallSeconds replaces INTEGRATION_STALL_SECONDS for it alone" {
  scenario quiet
  printf '{"set": "slow", "timeoutSeconds": 3000, "stallSeconds": 2, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/quiet/expect.json"
  INTEGRATION_STALL_SECONDS=600 FAKE_ACT_BLOCK=1 FAKE_ACT_STATUS=137 run bash "$SCRIPT" quiet
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "stalled: act wrote nothing for 2s" || fail "the scenario's own stall limit was not used: $output"
}

@test "a stallSeconds or jobTimeoutSeconds that is not whole seconds from 1 is a setup error naming the scenario" {
  scenario odd
  local bad
  for bad in '"stallSeconds": 0' '"stallSeconds": "ten"' '"jobTimeoutSeconds": {"build": 0}' '"jobTimeoutSeconds": [60]'; do
    rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
    printf '{%s, "jobs": {}}\n' "$bad" > "$WORKFLOWS_INTEGRATION_SCENARIOS/odd/expect.json"
    run bash "$SCRIPT" odd
    [ "$status" -eq 2 ] || fail "$bad: status $status: $output"
    contains "$output" "scenario odd: $WORKFLOWS_INTEGRATION_SCENARIOS/odd/expect.json's" || fail "$bad: the scenario is not named: $output"
  done
}

@test "INTEGRATION_STALL_SECONDS is 600 by default, empty keeps the default, and a bad value is a setup error" {
  scenario quick
  run bash "$SCRIPT" quick
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "stalled after 600s without act output" || fail "the default stall limit is not said: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  INTEGRATION_STALL_SECONDS='' run bash "$SCRIPT" quick
  contains "$output" "stalled after 600s without act output" || fail "empty did not keep the default: $output"
  for bad in 0 -1 ten 1.5 010; do
    rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
    INTEGRATION_STALL_SECONDS="$bad" bash "$SCRIPT" quick > "$BATS_TEST_TMPDIR/out" 2>&1 && fail "INTEGRATION_STALL_SECONDS=$bad passed: $(cat "$BATS_TEST_TMPDIR/out")"
    contains "$(cat "$BATS_TEST_TMPDIR/out")" "INTEGRATION_STALL_SECONDS=$bad: the most seconds act may write nothing" || fail "$bad not named: $(cat "$BATS_TEST_TMPDIR/out")"
    [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "INTEGRATION_STALL_SECONDS=$bad started a run"
  done
}

@test "with a warm act cache, a default-set scenario is stopped at 450s or a lower timeoutSeconds, and a slow one at its own timeoutSeconds or else 1200s" {
  scenario quick
  scenario capped
  printf '{"timeoutSeconds": 900, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/capped/expect.json"
  scenario tight
  printf '{"timeoutSeconds": 120, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/tight/expect.json"
  scenario long
  printf '{"set": "slow", "timeoutSeconds": 3600, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/long/expect.json"
  scenario shorter
  printf '{"set": "slow", "timeoutSeconds": 700, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/shorter/expect.json"
  scenario unset
  printf '{"set": "slow", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/unset/expect.json"
  for name in quick capped tight long shorter unset; do
    mkdir -p "$XDG_CACHE_HOME/shared-workflows-integration/actcache/$name"
    touch "$XDG_CACHE_HOME/shared-workflows-integration/actcache/$name/.filled"
  done
  run bash "$SCRIPT" quick capped tight long shorter unset
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "quick started on $(cell_network quick), stopped after 450s" || fail "quick's ceiling: $output"
  contains "$output" "capped started on $(cell_network capped), stopped after 450s" || fail "a higher timeoutSeconds passed the default ceiling: $output"
  contains "$output" "tight started on $(cell_network tight), stopped after 120s" || fail "a lower timeoutSeconds was not kept: $output"
  contains "$output" "long started on $(cell_network long), stopped after 3600s" || fail "a slow scenario's own higher timeoutSeconds was capped: $output"
  contains "$output" "shorter started on $(cell_network shorter), stopped after 700s" || fail "a lower slow timeoutSeconds was not kept: $output"
  contains "$output" "unset started on $(cell_network unset), stopped after 1200s" || fail "a slow scenario without timeoutSeconds did not get the slow ceiling: $output"
  run_dir="$(the_run)"
  for pair in quick:450 capped:450 tight:120 long:3600 shorter:700 unset:1200; do
    [ "$(cat "$run_dir/${pair%%:*}/limit")" = "${pair#*:}" ] || fail "${pair%%:*}'s limit file is not ${pair#*:}: $(cat "$run_dir/${pair%%:*}/limit")"
  done
  [ -z "$(docker_calls 'rm -f integration-')" ] || fail "a scenario within its limit was stopped: $(docker_calls 'rm -f')"
}

@test "the two ceilings move with INTEGRATION_SCENARIO_TIMEOUT_SECONDS and INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS, empty keeps each default, and a bad value is a setup error" {
  scenario quick
  scenario long
  printf '{"set": "slow", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/long/expect.json"
  for name in quick long; do
    mkdir -p "$XDG_CACHE_HOME/shared-workflows-integration/actcache/$name"
    touch "$XDG_CACHE_HOME/shared-workflows-integration/actcache/$name/.filled"
  done
  INTEGRATION_SCENARIO_TIMEOUT_SECONDS=600 INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS=1800 run bash "$SCRIPT" quick long
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "quick started on $(cell_network quick), stopped after 600s" || fail "the moved default ceiling: $output"
  contains "$output" "long started on $(cell_network long), stopped after 1800s" || fail "the moved slow ceiling: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  # Empty, as self-integration.yml passes an undefined repository variable.
  INTEGRATION_SCENARIO_TIMEOUT_SECONDS='' INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS='' run bash "$SCRIPT" quick long
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -qE "quick started on [^ ]+, stopped after 450s" <<< "$output" || fail "empty did not keep the default ceiling: $output"
  grep -qE "long started on [^ ]+, stopped after 1200s" <<< "$output" || fail "empty did not keep the slow ceiling: $output"
  local name
  for bad in 0 -1 ten 1.5 010; do
    for name in INTEGRATION_SCENARIO_TIMEOUT_SECONDS INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS; do
      rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
      env "$name=$bad" bash "$SCRIPT" quick > "$BATS_TEST_TMPDIR/out" 2>&1 && fail "$name=$bad passed: $(cat "$BATS_TEST_TMPDIR/out")"
      contains "$(cat "$BATS_TEST_TMPDIR/out")" "$name=$bad: the most seconds" || fail "$name=$bad not named: $(cat "$BATS_TEST_TMPDIR/out")"
      [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "$name=$bad started a run"
    done
  done
  INTEGRATION_SCENARIO_TIMEOUT_SECONDS=1300 run bash "$SCRIPT" quick
  [ "$status" -eq 2 ] || fail "a default ceiling above the slow one: status $status: $output"
  contains "$output" "INTEGRATION_SCENARIO_TIMEOUT_SECONDS=1300 is above INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS=1200" || fail "the order is not named: $output"
}

@test "a cold act cache gets the slow ceiling, and is marked filled only by a run that ended before its limit" {
  scenario quick
  scenario stuck
  printf '{"timeoutSeconds": 1, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/stuck/expect.json"
  actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  run bash "$SCRIPT" quick
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "quick started on $(cell_network quick), stopped after 1200s, its act cache cold" || fail "a cold cache kept the default ceiling: $output"
  [ "$(cat "$(the_run)/quick/limit")" = 1200 ] || fail "a cold cache's limit file is not 1200"
  [ -f "$actcache/quick/.filled" ] || fail "a run that ended was not marked filled"
  run bash "$SCRIPT" quick
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -qE "quick started on [^ ]+, stopped after 450s \(its log" <<< "$output" || fail "a filled cache is not held to the default ceiling: $output"
  FAKE_ACT_BLOCK=1 run bash "$SCRIPT" stuck
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "stuck started on $(cell_network stuck), stopped after 1s, its act cache cold" || fail "a lower timeoutSeconds was not kept on a cold cache: $output"
  [ ! -e "$actcache/stuck/.filled" ] || fail "a run stopped at its limit was marked filled"
}

@test "a cold act cache keeps a timeoutSeconds above the slow ceiling; warm, a slow scenario keeps it and a default-set one is held to 450s" {
  scenario build
  printf '{"set": "slow", "timeoutSeconds": 3000, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/build/expect.json"
  scenario check
  printf '{"timeoutSeconds": 3000, "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/check/expect.json"
  run bash "$SCRIPT" build check
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "build started on $(cell_network build), stopped after 3000s, its act cache cold" || fail "a cold cache did not keep the slow scenario's timeoutSeconds 3000: $output"
  contains "$output" "check started on $(cell_network check), stopped after 3000s, its act cache cold" || fail "a cold cache did not keep the default-set scenario's timeoutSeconds 3000: $output"
  [ "$(cat "$(the_run)/build/limit")" = 3000 ] || fail "the limit file is not 3000"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" build check
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -qE "build started on [^ ]+, stopped after 3000s \(its log" <<< "$output" || fail "a warm slow scenario lost its own timeoutSeconds: $output"
  grep -qE "check started on [^ ]+, stopped after 450s \(its log" <<< "$output" || fail "a warm default-set scenario was not held to its ceiling: $output"
}

@test "a timeoutSeconds that is not a whole number is a setup error naming the scenario" {
  scenario odd
  printf '{"timeoutSeconds": "soon", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/odd/expect.json"
  run bash "$SCRIPT" odd
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "scenario odd: " || fail "the scenario is not named: $output"
  contains "$output" "timeoutSeconds is soon" || fail "the value is not named: $output"
}

@test "each scenario's act cache is its own directory under the harness cache, mounted into its act container as the cache server's path" {
  scenario other
  run bash "$SCRIPT" hello other
  [ "$status" -eq 0 ] || fail "status $status: $output"
  for name in hello other; do
    act="$(docker_calls "run --rm --name $(cell_network "$name")-act")"
    contains "$act" "-v $XDG_CACHE_HOME/shared-workflows-integration/actcache/$name:/integration/actcache " ||
      fail "$name's act cache is not mounted: $act"
    contains "$act" "--cache-server-path /integration/actcache " || fail "$name's cache server is not given the mount: $act"
  done
}

@test "each scenario's act gets its own action cache, under its act cache, seeded with every repository the cell's fake GitHub serves" {
  scenario other
  run bash "$SCRIPT" hello other
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local name act repos repository bare commit
  for name in hello other; do
    act="$(docker_calls "run --rm --name $(cell_network "$name")-act")"
    contains "$act" "--action-cache-path /integration/actcache/actions " || fail "$name's act is not given its action cache: $act"
    repos="$(the_run)/$name/repos"
    [ -n "$(find "$repos" -mindepth 2 -maxdepth 2 -name '*.git')" ] || fail "no repositories in $repos"
    for repository in "$repos"/*/*.git; do
      bare="$XDG_CACHE_HOME/shared-workflows-integration/actcache/$name/actions/$(basename "$(dirname "$repository")")-$(basename "$repository")"
      [ -d "$bare" ] || fail "$name's action cache has no $bare: $(ls "${bare%/*}")"
      for commit in $(git -C "$repository" for-each-ref --format='%(objectname)'); do
        git -C "$bare" cat-file -e "$commit" || fail "$bare does not hold $commit of $repository"
      done
    done
  done
}

@test "an action cache that cannot be made or seeded is a setup error naming it" {
  local actions="$XDG_CACHE_HOME/shared-workflows-integration/actcache/hello/actions"
  mkdir -p "$actions"
  printf 'not a directory\n' > "$actions/blinkbitcoin-shared-workflows.git"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not make the action cache $actions/blinkbitcoin-shared-workflows.git" || fail "the cache is not named: $output"
  rm "$actions/blinkbitcoin-shared-workflows.git"
  git init -q --bare "$actions/blinkbitcoin-shared-workflows.git"
  chmod 0500 "$actions/blinkbitcoin-shared-workflows.git/objects"
  run bash "$SCRIPT" hello
  chmod 0700 "$actions/blinkbitcoin-shared-workflows.git/objects"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not seed the action cache $actions/blinkbitcoin-shared-workflows.git from " || fail "the cache is not named: $output"
}

@test "every action actions.txt names is handed act as a checkout of its commit, so act's go-git fetch is never made" {
  local upstream="$BATS_TEST_TMPDIR/upstream" commit checkouts act
  upstream_action org/tool v1
  commit="$(git -C "$upstream/org/tool" rev-parse HEAD)"
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/tool@v1\n      - uses: actions/upload-artifact@v4.6.2\n' \
    > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/uses-tool.yml"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  checkouts="$XDG_CACHE_HOME/shared-workflows-integration/actions"
  cmp -s "$checkouts/org/tool/$commit/action.yml" <(git -C "$upstream/org/tool" show "$commit:action.yml") ||
    fail "org/tool is not checked out at $commit: $(ls -R "$checkouts")"
  [ ! -e "$checkouts/org/tool/$commit/.git" ] || fail "the checkout carries a .git act would copy into the job"
  [ -z "$(find "$checkouts" -name '*.partial.*')" ] || fail "a partial checkout was left: $(ls -R "$checkouts")"
  act="$(docker_calls "run --rm --name $(cell_network hello)-act")"
  contains "$act" "-v $checkouts:/integration/actions:ro" || fail "the checkouts are not mounted: $act"
  contains "$act" "--local-repository org/tool@v1=/integration/actions/org/tool/$commit " || fail "org/tool@v1 is left to act's fetch: $act"
  contains "$act" "--local-repository actions/download-artifact@v4.3.0=/integration/actions/actions/download-artifact/" ||
    fail "an action only actions.txt names is left to act's fetch: $act"
  # A ref the artifact substitutes answer is theirs alone.
  [ "$(grep -o -- '--local-repository actions/upload-artifact@v4.6.2=[^ ]*' <<< "$act")" = \
    "--local-repository actions/upload-artifact@v4.6.2=/integration/substitutes/upload-artifact" ] ||
    fail "the substituted ref is given twice or not at all: $act"
}

@test "a warm run keeps each action's checkout, and an empty ref or a half-made checkout an earlier run left changes nothing" {
  local upstream="$BATS_TEST_TMPDIR/upstream" commit checkout act actions
  upstream_action org/tool v1
  commit="$(git -C "$upstream/org/tool" rev-parse HEAD)"
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/tool@v1\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/uses-tool.yml"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "first run, status $status: $output"
  checkout="$XDG_CACHE_HOME/shared-workflows-integration/actions/org/tool/$commit"
  printf 'kept\n' > "$checkout/marker"
  mkdir "$checkout.partial.abcdef"
  # What act 0.2.99's go-git fetch leaves while it writes a branch: the ref
  # file opened truncated, not yet written. The run hands act the checkout, so
  # nothing reads it.
  actions="$XDG_CACHE_HOME/shared-workflows-integration/actcache/hello/actions"
  mkdir -p "$actions/org-tool.git/refs/heads"
  : > "$actions/org-tool.git/refs/heads/0123456789abcdef01234567"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "warm run, status $status: $output"
  [ "$(cat "$checkout/marker")" = kept ] || fail "the warm run made the checkout again"
  act="$(docker_calls "run --rm --name" | grep -F -- '-act ' | tail -n 1)"
  contains "$act" "--local-repository org/tool@v1=/integration/actions/org/tool/$commit " || fail "the warm run left org/tool to act's fetch: $act"
}

@test "an action that cannot be checked out is a setup error naming it, before any network" {
  local upstream="$BATS_TEST_TMPDIR/upstream"
  upstream_action org/tool v1
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows" "$XDG_CACHE_HOME/shared-workflows-integration/actions"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/tool@v1\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/uses-tool.yml"
  printf 'not a directory\n' > "$XDG_CACHE_HOME/shared-workflows-integration/actions/org"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not make $XDG_CACHE_HOME/shared-workflows-integration/actions/org/tool" || fail "the checkout is not named: $output"
  [ -z "$(docker_calls 'network create --internal')" ] || fail "a network was created"
}

@test "the act caches outlive the run, and --refresh-cache empties only the scenarios it runs" {
  scenario other
  run bash "$SCRIPT" hello other
  [ "$status" -eq 0 ] || fail "status $status: $output"
  actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  [ -d "$actcache/hello" ] || fail "hello's act cache was not kept: $(ls -R "$XDG_CACHE_HOME")"
  printf 'cached\n' > "$actcache/hello/bolt.db"
  printf 'cached\n' > "$actcache/other/bolt.db"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -f "$actcache/hello/bolt.db" ] || fail "a run without --refresh-cache emptied the act cache"
  not_contains "$output" "act caches: emptied" || fail "a replay says it emptied the caches: $output"
  run bash "$SCRIPT" --refresh-cache hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "act caches: emptied, $actcache" || fail "the opening line does not say so: $output"
  [ -d "$actcache/hello" ] || fail "hello's act cache was not made again"
  [ ! -e "$actcache/hello/bolt.db" ] || fail "--refresh-cache did not empty hello's act cache"
  [ -f "$actcache/other/bolt.db" ] || fail "--refresh-cache emptied the cache of a scenario it did not run"
}

@test "each run stamps the act caches of the scenarios it runs with .used, their last use for prune-caches.sh" {
  scenario other
  actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  mkdir -p "$actcache/hello" "$actcache/other"
  touch -t 202601010000 "$actcache/hello/.used" "$actcache/other/.used"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -n "$(find "$actcache/hello/.used" -mmin -5)" ] || fail "hello's act cache was not stamped"
  [ -z "$(find "$actcache/other/.used" -mmin -5)" ] || fail "the act cache of a scenario the run did not run was stamped"
}

@test "--record starts from empty act caches, so what it records is what a cold run asks for" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  printf 'cached\n' > "$actcache/hello/bolt.db"
  run bash "$SCRIPT" --record hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ ! -e "$actcache/hello/bolt.db" ] || fail "--record ran on a warm act cache"
}

@test "an act cache that cannot be emptied is a setup error naming it" {
  actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  mkdir -p "$actcache/hello/locked"
  touch "$actcache/hello/locked/entry"
  chmod 0500 "$actcache/hello/locked"
  run bash "$SCRIPT" --refresh-cache hello
  chmod 0700 "$actcache/hello/locked"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not empty the act cache $actcache/hello" || fail "the cache is not named: $output"
}

@test "an act cache directory that cannot be made is a setup error naming it, before any network" {
  mkdir -p "$XDG_CACHE_HOME/shared-workflows-integration"
  printf 'not a directory\n' > "$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not make the act cache $XDG_CACHE_HOME/shared-workflows-integration/actcache/hello" || fail "the cache is not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created: $(stub_calls docker)"
}

@test "secrets.env and vars.env reach act as --secret-file and --var-file, and their values are never printed" {
  scenario configured
  printf 'STORE_TOKEN=secret-value-7731\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/configured/secrets.env"
  printf 'STORE_TRACK=variable-value-4410\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/configured/vars.env"
  run bash "$SCRIPT" configured hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local configured plain
  configured="$(docker_calls "run --rm --name $(cell_network configured)-act")"
  plain="$(docker_calls "run --rm --name $(cell_network hello)-act")"
  contains "$configured" "--secret-file /integration/scenario/secrets.env" || fail "no secret file: $configured"
  contains "$configured" "--var-file /integration/scenario/vars.env" || fail "no variable file: $configured"
  not_contains "$plain" "--secret-file" || fail "a scenario without secrets.env got one: $plain"
  not_contains "$plain" "--var-file" || fail "a scenario without vars.env got one: $plain"
  not_contains "$output" "secret-value-7731" || fail "a secret was printed: $output"
  not_contains "$output" "variable-value-4410" || fail "a variable was printed: $output"
  not_contains "$(stub_calls docker)" "secret-value-7731" || fail "a secret was passed on a command line"
}

@test "act runs a scenario's jobs one at a time, as two at once can crash it" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local act
  act="$(docker_calls "run --rm --name $(cell_network hello)-act")"
  contains "$act" " --concurrent-jobs 1 " || fail "act may run two jobs at once: $act"
}

@test "every job runs with gh's telemetry off, so it never reaches the sink" {
  scenario hello
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(docker_calls 'run --rm --name')" "--env GH_TELEMETRY=false --env DO_NOT_TRACK=1" || fail "gh's telemetry is not turned off: $(docker_calls 'run --rm --name')"
}

@test "a scenario that needs what the harness does not know exits 2, naming it, and nothing is skipped" {
  scenario emulator
  local need
  for need in gpu kvm; do
    printf '{"needs": ["%s"], "jobs": {}}\n' "$need" > "$WORKFLOWS_INTEGRATION_SCENARIOS/emulator/expect.json"
    run bash "$SCRIPT" emulator
    [ "$status" -eq 2 ] || fail "$need: an unknown need was accepted: $status $output"
    contains "$output" "needs $need" || fail "the unknown need is not named: $output"
  done
}

@test "act's event is the caller's one trigger, as a string, a list of one or a map of one key; any other on: exits 2 naming the scenario" {
  scenario pushed 'on: push'
  scenario listed 'on: [pull_request]'
  scenario mapped "$(printf 'on:\n  pull_request:\n    types: [closed]')"
  run bash "$SCRIPT" pushed listed mapped
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(docker_calls "run --rm --name $(cell_network pushed)-act")" " act push -W " || fail "push: $(docker_calls 'run --rm --name')"
  contains "$(docker_calls "run --rm --name $(cell_network listed)-act")" " act pull_request -W " || fail "list: $(docker_calls 'run --rm --name')"
  contains "$(docker_calls "run --rm --name $(cell_network mapped)-act")" " act pull_request -W " || fail "map: $(docker_calls 'run --rm --name')"
  local caller
  for caller in 'on: [push, pull_request]' "$(printf 'on:\n  push:\n  pull_request:')" 'jobs: {}'; do
    scenario ambiguous "$caller"
    run bash "$SCRIPT" ambiguous
    [ "$status" -eq 2 ] || fail "$caller: status $status: $output"
    contains "$output" "ambiguous" || fail "$caller: the scenario is not named: $output"
    contains "$output" "exactly one trigger" || fail "$caller: the rule is not named: $output"
  done
}

@test "expect.json's repository names whose state github-state.json holds; the consumer's by default" {
  scenario released
  printf '{"repository": "blinkbitcoin/shared-workflows", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/released/expect.json"
  run bash "$SCRIPT" released hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(docker_calls "exec $(cell_network released)-github")" "__state?repository=blinkbitcoin/shared-workflows" ||
    fail "the named repository's state is not read: $(docker_calls exec)"
  contains "$(docker_calls "exec $(cell_network hello)-github")" "__state?repository=blinkbitcoin/react-native-mobile-template" ||
    fail "the consumer's state is not the default: $(docker_calls exec)"
  contains "$(cat "$(the_run)/released/expected/expect.json")" '"jobs"' || fail "the expectation lost its jobs"
  not_contains "$(cat "$(the_run)/released/expected/expect.json")" '"repository"' || fail "repository is still passed to assert-run"
}

@test "the cells' networks are removed at the same time, not one after another" {
  scenario one
  scenario two
  FAKE_RM_TOGETHER=2 run bash "$SCRIPT" one two
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$output" "could not remove the network" || fail "the removals ran one after another: $output"
  # Each cell removes its own as it ends, so its warning would be in its cell.log.
  not_contains "$(cat "$(the_run)/one/cell.log" "$(the_run)/two/cell.log")" "could not remove the network" ||
    fail "the cells' removals ran one after another: $(cat "$(the_run)"/*/cell.log)"
}

# line_of WORDS - the number of the fake docker's first call holding WORDS.
line_of() { stub_calls docker | grep -nF -- "$1" | sed -n '1s/:.*//p'; }

@test "a cell tears down its own network and containers when it ends, before a queued cell starts, and the run's end leaves it alone" {
  scenario first
  scenario second
  # A container on every network: a fake, as remove_network finds it.
  printf '%s\n' fake-on-the-network > "$FAKE_STATE/containers"
  INTEGRATION_JOBS=1 run bash "$SCRIPT" first second
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local first second removed listed created
  first="$(cell_network first)"
  second="$(cell_network second)"
  removed="$(line_of "network rm $first")"
  listed="$(line_of "ps -aq --filter network=$first")"
  created="$(line_of "network create --internal $second")"
  [ -n "$removed" ] && [ -n "$listed" ] && [ -n "$created" ] || fail "a call is missing: $(stub_calls docker)"
  [ "$listed" -lt "$removed" ] && [ "$removed" -lt "$created" ] ||
    fail "first's containers ($listed) and network ($removed) were not removed before second's network was made ($created): $(stub_calls docker)"
  [ "$(docker_calls "network rm $first" | wc -l | tr -d ' ')" -eq 1 ] || fail "first's network was removed again at the run's end: $(docker_calls 'network rm')"
  [ "$(docker_calls "network rm $second" | wc -l | tr -d ' ')" -eq 1 ] || fail "second's network was not removed once: $(docker_calls 'network rm')"
  docker_calls "rm -f -v fake-on-the-network" | grep -q . || fail "the cell's containers were not removed: $(stub_calls docker)"
  traced "$(cat "$(the_run)/first/cell.log")" "Tear down the cell" || fail "the teardown is not traced: $(cat "$(the_run)/first/cell.log")"
  [ -f "$(the_run)/first/torn-down" ] || fail "first is not marked torn down"
}

@test "a cell that stops early, past its network, still tears itself down, once" {
  scenario early
  FAKE_STATE_DOWN=1 run bash "$SCRIPT" early
  [ "$status" -eq 2 ] || fail "status $status: $output"
  local network
  network="$(cell_network early)"
  [ "$(docker_calls "network rm $network" | wc -l | tr -d ' ')" -eq 1 ] || fail "the cell's network was not removed once: $(docker_calls 'network rm')"
  [ -f "$(the_run)/early/torn-down" ] || fail "the cell did not tear itself down: $(cat "$(the_run)/early/cell.log")"
}

@test "a scenario's github.json seeds its own cell's fake GitHub, and no other" {
  scenario seeded
  scenario plain
  printf '{"refs": {"blinkbitcoin/shared-workflows": {"tags/v1.2.3": "HEAD"}}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/seeded/github.json"
  run bash "$SCRIPT" seeded plain
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local seeded plain
  seeded="$(docker_calls "run -d --name $(cell_network seeded)-github")"
  plain="$(docker_calls "run -d --name $(cell_network plain)-github")"
  contains "$seeded" "-v $WORKFLOWS_INTEGRATION_SCENARIOS/seeded/github.json:/integration/seed.json:ro" || fail "the seed is not mounted: $seeded"
  contains "$seeded" "--seed /integration/seed.json" || fail "the seed is not passed: $seeded"
  not_contains "$plain" "--seed" || fail "a scenario without github.json is seeded: $plain"
  not_contains "$(docker_calls "run -d --name $(the_network)-github")" "--seed" || fail "the setup cell is seeded"
}

@test "SIGINT stops the run, removes the network and the lock, and exits 130" {
  require_cmd node
  scenario slow
  # bats runs a file's tests side by side with SIGINT ignored, and bash cannot
  # trap a signal that was ignored when it started, so the script is started
  # the way a terminal's shell starts it: node's spawn resets every signal to
  # its default in the child. The launcher exits with the script's status.
  export PID_FILE="$BATS_TEST_TMPDIR/run.pid"
  # shellcheck disable=SC2016 # the single quotes hold JavaScript
  FAKE_ACT_BLOCK=1 node -e '
    const child = require("node:child_process").spawn(process.argv[1], process.argv.slice(2), { stdio: "inherit" });
    require("node:fs").writeFileSync(process.env.PID_FILE, String(child.pid));
    child.on("exit", (code) => process.exit(code ?? 1));' bash "$SCRIPT" slow > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local launcher=$! pid
  wait_for 60 "the act container to start" test -f "$FAKE_STATE/act-started"
  pid="$(cat "$PID_FILE")"
  kill -INT "$pid"
  touch "$FAKE_STATE/release"
  local status=0
  wait "$launcher" || status=$?
  [ "$status" -eq 130 ] || fail "status $status: $(cat "$BATS_TEST_TMPDIR/out")"
  docker_calls "network rm $(the_network)" | grep -q . || fail "network not removed: $(stub_calls docker)"
  docker_calls "network rm $(cell_network slow)" | grep -q . || fail "the cell's network not removed: $(stub_calls docker)"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
}

@test "SIGTERM stops the run, removes the containers and networks named for the run, and leaves another run's alone" {
  require_cmd node
  scenario slow
  export PID_FILE="$BATS_TEST_TMPDIR/run.pid"
  # shellcheck disable=SC2016 # the single quotes hold JavaScript
  FAKE_ACT_BLOCK=1 node -e '
    const child = require("node:child_process").spawn(process.argv[1], process.argv.slice(2), { stdio: "inherit" });
    require("node:fs").writeFileSync(process.env.PID_FILE, String(child.pid));
    child.on("exit", (code) => process.exit(code ?? 1));' bash "$SCRIPT" slow > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local launcher=$! pid run_id
  wait_for 60 "the act container to start" test -f "$FAKE_STATE/act-started"
  run_id="$(basename "$(the_run)")"
  # What a cut-short docker run leaves: a container of the run on no network
  # the run recorded, and a network of the run it never got to record.
  printf '%s\n' "integration-$run_id-slow-left" "integration-20200101T000000Z-other" > "$FAKE_STATE/named-containers"
  printf '%s\n' "integration-$run_id-orphan-$CHECKOUT_ID" "integration-egress-$run_id-$CHECKOUT_ID" "integration-20200101T000000Z-1$CHECKOUT_ID" > "$FAKE_STATE/networks"
  pid="$(cat "$PID_FILE")"
  kill -TERM "$pid"
  touch "$FAKE_STATE/release"
  local status=0
  wait "$launcher" || status=$?
  [ "$status" -eq 143 ] || fail "status $status: $(cat "$BATS_TEST_TMPDIR/out")"
  docker_calls "rm -f -v integration-$run_id-slow-left" | grep -q . || fail "the run's container not removed: $(stub_calls docker)"
  [ -z "$(docker_calls "rm -f -v integration-20200101T000000Z-other")" ] || fail "another run's container was removed"
  docker_calls "network rm integration-$run_id-orphan-$CHECKOUT_ID" | grep -q . || fail "the run's network not removed: $(stub_calls docker)"
  docker_calls "network rm integration-egress-$run_id-$CHECKOUT_ID" | grep -q . || fail "the run's egress network not removed: $(stub_calls docker)"
  [ -z "$(docker_calls "network rm integration-20200101T000000Z-1$CHECKOUT_ID")" ] || fail "another run's network was removed"
  docker_calls "network rm $(cell_network slow)" | grep -q . || fail "the cell's network not removed: $(stub_calls docker)"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
}

@test "a stopped run leaves no process behind, the cell's job address poller included" {
  require_cmd node
  # A name no other test runs, so pgrep finds this run's processes alone.
  scenario lingering
  polled() { docker_calls "ps -q --no-trunc --filter network=$(cell_network lingering)" | grep -q .; }
  ended() { ! pgrep -f "$SCRIPT lingering" > /dev/null; }
  export PID_FILE="$BATS_TEST_TMPDIR/run.pid"
  # shellcheck disable=SC2016 # the single quotes hold JavaScript
  FAKE_ACT_BLOCK=1 node -e '
    const child = require("node:child_process").spawn(process.argv[1], process.argv.slice(2), { stdio: "inherit" });
    require("node:fs").writeFileSync(process.env.PID_FILE, String(child.pid));
    child.on("exit", (code) => process.exit(code ?? 1));' bash "$SCRIPT" lingering > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local launcher=$! status=0
  wait_for 60 "the act container to start" test -f "$FAKE_STATE/act-started"
  wait_for 60 "the job address poller to look at the cell's network" polled
  kill -TERM "$(cat "$PID_FILE")"
  touch "$FAKE_STATE/release"
  wait "$launcher" || status=$?
  [ "$status" -eq 143 ] || fail "status $status: $(cat "$BATS_TEST_TMPDIR/out")"
  # A poller left behind looked at docker every second, for days, one per stopped cell.
  wait_for 10 "every process of the run to end" ended || fail "still running: $(pgrep -fl "$SCRIPT lingering")"
}

@test "a fake that is not running fails the run with exit 2, naming it, and the network is removed" {
  echo exited > "$FAKE_STATE/fake-state"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "sink" || fail "the fake is not named: $output"
  contains "$output" "exited" || fail "its state is not given: $output"
  docker_calls "network rm $(the_network)" | grep -q . || fail "network not removed: $(stub_calls docker)"
  [ -z "$(docker_calls 'run --rm')" ] || fail "a scenario or the pin step ran without its fakes"
}

@test "a second run on the machine, from any checkout, is refused at once, naming the first's checkout and pid" {
  mkdir -p "${LOCK%/*}"
  printf '%s\n' "$$" > "$LOCK"
  printf '%s %s\n' "$$" "/elsewhere/another checkout" > "$HOLDER"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "an integration run is already running on this machine, from /elsewhere/another checkout (pid $$) - wait for it to end" ||
    fail "the holder's checkout and pid are not named: $output"
  contains "$output" "runs share the act caches, the act job container names, the test authority and the act-toolcache volume" ||
    fail "why one run at a time is not said: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created"
  [ "$(cat "$LOCK")" = "$$" ] || fail "the live run's lock was taken over"
  [ "$(cat "$HOLDER")" = "$$ /elsewhere/another checkout" ] || fail "the holder file was changed: $(cat "$HOLDER")"
  # A holder that has not named its checkout yet: the file is another pid's, or none.
  printf '%s %s\n' 1 "/an/older/run" > "$HOLDER"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "already running on this machine, from a checkout it has not named yet (pid $$)" || fail "an unnamed holder: $output"
  rm -f "$HOLDER"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "from a checkout it has not named yet (pid $$)" || fail "no holder file: $output"
}

@test "a run names itself in the holder file while it runs, and removes it with the lock when it ends" {
  FAKE_ACT_BLOCK=1 bash "$SCRIPT" hello > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local runner=$! status=0
  wait_for 60 "the act container to start" test -f "$FAKE_STATE/act-started"
  [ "$(cat "$HOLDER")" = "$runner $REPO_ROOT" ] || fail "the holder file does not name the run: $(cat "$HOLDER")"
  touch "$FAKE_STATE/release"
  wait "$runner" || status=$?
  [ "$status" -eq 0 ] || fail "status $status: $(cat "$BATS_TEST_TMPDIR/out")"
  [ ! -e "$HOLDER" ] || fail "the holder file is still there: $(cat "$HOLDER")"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
}

@test "a holder file the run cannot write is a setup error, exit 2, and the lock is released" {
  mkdir -p "$HOLDER"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not write $HOLDER" || fail "the holder file is not named: $output"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created"
}

@test "a stale lock is cleared, with the networks every killed run left from any checkout, and a network no run names is left alone" {
  mkdir -p "${LOCK%/*}"
  sleep 0 &
  local dead=$!
  wait "$dead"
  printf '%s\n' "$dead" > "$LOCK"
  printf '%s %s\n' "$dead" "/elsewhere/a killed checkout" > "$HOLDER"
  printf '%s\n' "integration-20260101T000000Z-$CHECKOUT_ID" "integration-20260101T000000Z-1$CHECKOUT_ID" \
    "integration-egress-20260101T000000Z-1$CHECKOUT_ID" "integration-20260101T000000Z-hello-1$CHECKOUT_ID" \
    integration-tests integration-20260101T000000Z-not-a-checkout > "$FAKE_STATE/networks"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "clearing the stale lock $LOCK of pid $dead" || fail "the stale holder is not named: $output"
  contains "$output" "took over the run lock of pid $dead, from /elsewhere/a killed checkout, which ended without releasing it" ||
    fail "the stale holder's checkout is not named: $output"
  [ ! -e "$HOLDER" ] || fail "the holder file is still there: $(cat "$HOLDER")"
  local left
  for left in "integration-20260101T000000Z-$CHECKOUT_ID" "integration-20260101T000000Z-1$CHECKOUT_ID" \
    "integration-egress-20260101T000000Z-1$CHECKOUT_ID" "integration-20260101T000000Z-hello-1$CHECKOUT_ID"; do
    docker_calls "network rm $left" | grep -q . || fail "the stale network $left was not removed: $(stub_calls docker)"
  done
  for left in integration-tests integration-20260101T000000Z-not-a-checkout; do
    [ -z "$(docker_calls "network rm $left")" ] || fail "$left, a network no run names, was removed"
  done
  [ -z "$(find "${LOCK%/*}" -name "${LOCK##*/}*")" ] || fail "the lock, its takeover or a pid file was left: $(ls "${LOCK%/*}")"
}

@test "a stale lock another run is already clearing is left to it: exit 2, naming the takeover, the lock as it was" {
  mkdir -p "${LOCK%/*}"
  sleep 0 &
  local dead=$!
  wait "$dead"
  printf '%s\n' "$dead" > "$LOCK"
  : > "$LOCK.takeover-$dead"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "clearing the stale lock of pid $dead - wait for it" || fail "the other run's takeover is not named: $output"
  contains "$output" "remove $LOCK.takeover-$dead" || fail "the fix for a takeover a crash left is not named: $output"
  [ "$(cat "$LOCK")" = "$dead" ] || fail "the lock was changed: $(cat "$LOCK")"
  [ -f "$LOCK.takeover-$dead" ] || fail "the other run's takeover was removed"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created"
}

@test "a run that read a stale lock another run has since replaced leaves the new lock alone and exits 2, naming its holder" {
  mkdir -p "${LOCK%/*}"
  sleep 0 &
  local dead=$!
  wait "$dead"
  # The lock is already this live process's, as another run would have made
  # it after clearing the stale one; the run's first read of it still sees
  # the dead holder, as it would had it read the lock just before.
  printf '%s\n' "$$" > "$LOCK"
  stub_cmd cat "if [ \"\$*\" = $(printf '%q' "$LOCK") ] && mkdir $(printf '%q' "$FAKE_STATE/cat-once") 2>/dev/null; then echo $dead; exit 0; fi
exec /bin/cat \"\$@\""
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  [ -d "$FAKE_STATE/cat-once" ] || fail "the run never read the dead holder: $(stub_calls cat)"
  contains "$output" "already running on this machine, from a checkout it has not named yet (pid $$)" || fail "the new holder is not named: $output"
  not_contains "$output" "clearing the stale lock" || fail "the live lock was cleared: $output"
  [ "$(/bin/cat "$LOCK")" = "$$" ] || fail "the live run's lock was taken over: $(/bin/cat "$LOCK")"
  [ ! -e "$LOCK.takeover-$dead" ] || fail "the takeover was left behind"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created"
}

@test "the containers left on a network are removed with their volumes before the network" {
  printf '%s\n' "integration-20260101T000000Z-$CHECKOUT_ID" > "$FAKE_STATE/networks"
  printf '%s\n' act-job-left > "$FAKE_STATE/containers"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  docker_calls "rm -f -v act-job-left" | grep -q . || fail "container not removed: $(stub_calls docker)"
  docker_calls "volume rm -f act-job-left act-job-left-env" | grep -q . || fail "its volumes were not removed: $(stub_calls docker)"
}

@test "an unknown scenario exits 2, naming it, before anything starts" {
  run bash "$SCRIPT" hello no-such-scenario
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "no-such-scenario" || fail "the scenario is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "a scenario name that is not lower-case letters, digits and dashes exits 2, naming it, before anything is written" {
  for name in ../escape a/b Hello under_score .hidden "with space"; do
    run bash "$SCRIPT" "$name"
    [ "$status" -eq 2 ] || fail "$name: status $status: $output"
    contains "$output" "scenario $name: a scenario name is lower-case letters, digits and dashes" || fail "$name: $output"
  done
  [ ! -e "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "a run directory was written: $(ls -R "$WORKFLOWS_INTEGRATION_RUNS")"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "a missing command exits 2, naming it, before anything starts" {
  # Only what run.sh runs before its tool check, and the other tools it checks
  # for: linking every executable on PATH took seconds where Nix is on it.
  local limited="$BATS_TEST_TMPDIR/limited" tool
  mkdir -p "$limited"
  for tool in bash dirname docker yq git node; do
    ln -s "$(command -v "$tool")" "$limited/$tool"
  done
  PATH="$limited" run "$limited/bash" "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "missing command: cksum" || fail "cksum is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "an unknown option exits 2" {
  run bash "$SCRIPT" --fast hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "--fast" || fail "the option is not named: $output"
  contains "$output" "usage:" || fail "no usage: $output"
}

@test "a caller with a top-level name is refused with exit 2, since act names its containers after it" {
  scenario named $'name: Named\non: workflow_dispatch'
  scenario quoted $'"name": Named\non: workflow_dispatch'
  scenario spaced $'name : Named\non: workflow_dispatch'
  for each in named quoted spaced; do
    run bash "$SCRIPT" "$each"
    [ "$status" -eq 2 ] || fail "$each: status $status: $output"
    contains "$output" "$each/caller.yml has a top-level name" || fail "$each: the caller is not named: $output"
  done
}

@test "a caller that is not YAML is refused with exit 2, naming it" {
  scenario broken $'on: [workflow_dispatch\njobs: {'
  run bash "$SCRIPT" broken
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not read" || fail "no reason: $output"
  contains "$output" "broken/caller.yml" || fail "the caller is not named: $output"
}

@test "Docker not running exits 2" {
  FAKE_DOCKER_DOWN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "Docker" || fail "Docker is not named: $output"
}

@test "a run on a busy host stops before the lock, naming the load, the limit and the way past it" {
  FAKE_UPTIME='10:00  up 1 day, 4 users, load averages: 2.00 4.01 9.00' run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "the host's 5-minute load average is 4.01, over the 4 a run starts under (half of its 8 CPUs)" || fail "not named: $output"
  contains "$output" "set INTEGRATION_MAX_LOAD to a higher limit, 0 for none" || fail "no way past it: $output"
  [ ! -e "$LOCK" ] || fail "took the lock"
  not_contains "$(stub_calls docker)" "network create" || fail "made a network: $(stub_calls docker)"
  [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || [ -z "$(ls -A "$WORKFLOWS_INTEGRATION_RUNS")" ] || fail "started a run: $(ls -A "$WORKFLOWS_INTEGRATION_RUNS")"
}

@test "a load at the limit starts, and says what it read; an odd CPU count rounds the half up" {
  FAKE_HOST_CPUS=9 FAKE_UPTIME='10:00  up 1 day, load averages: 9.00 5.00 1.00' run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "the host's 5-minute load average is 5.00, under the 5 a run starts under (half of its 9 CPUs)" || fail "not said: $output"
}

@test "Linux's uptime, with commas between the averages, is read the same way" {
  FAKE_UPTIME=' 10:00:00 up 3 days,  2:01,  1 user,  load average: 0.10, 6.50, 0.20' run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "load average is 6.50, over the 4" || fail "not read: $output"
}

@test "INTEGRATION_MAX_LOAD sets the limit, and 0 starts whatever the load without asking" {
  FAKE_UPTIME='load averages: 30.00 30.00 30.00' INTEGRATION_MAX_LOAD=40 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "load average is 30.00, under the 40 a run starts under (INTEGRATION_MAX_LOAD)" || fail "not said: $output"
  FAKE_UPTIME='load averages: 30.00 30.00 30.00' INTEGRATION_MAX_LOAD=20 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "over the 20 a run starts under (INTEGRATION_MAX_LOAD)" || fail "not named: $output"
  : > "$(stub_log uptime)"
  FAKE_UPTIME='load averages: 30.00 30.00 30.00' INTEGRATION_MAX_LOAD=0 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(stub_calls uptime)" ] || fail "read the load anyway: $(stub_calls uptime)"
  not_contains "$output" "load average" || fail "spoke of the load: $output"
}

@test "an INTEGRATION_MAX_LOAD that is not a whole number exits 2 before Docker is asked" {
  for bad in abc -1 1.5 07; do
    : > "$(stub_log docker)"
    INTEGRATION_MAX_LOAD="$bad" run bash "$SCRIPT" hello
    [ "$status" -eq 2 ] || fail "INTEGRATION_MAX_LOAD=$bad: status $status: $output"
    contains "$output" "INTEGRATION_MAX_LOAD=$bad: the host's 5-minute load average above which a run does not start, a whole number, 0 for no limit" || fail "$bad not named: $output"
    [ -z "$(stub_calls docker)" ] || fail "asked Docker for $bad: $(stub_calls docker)"
  done
}

@test "a load or CPU count that cannot be read warns and starts" {
  FAKE_UPTIME='' run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "::warning::integration: uptime gave no load average, so the host's load is not checked" || fail "no warning: $output"
  FAKE_GETCONF_DOWN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "::warning::integration: the host's CPU count is unknown, so its load is not checked; set INTEGRATION_MAX_LOAD to check it" || fail "no warning: $output"
  # With a limit of its own, the CPU count is not needed.
  FAKE_GETCONF_DOWN=1 FAKE_UPTIME='load averages: 9.00 9.00 9.00' INTEGRATION_MAX_LOAD=4 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
}

@test "with no scenario named, every scenario runs" {
  scenario one
  scenario two
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS one" || fail "one did not run: $output"
  contains "$output" "PASS two" || fail "two did not run: $output"
}

@test "with no scenario named, a scenario whose expect.json says set slow is left out, and SET=slow runs only those" {
  scenario quick
  scenario long
  printf '{"set": "slow", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/long/expect.json"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS quick" || fail "quick did not run: $output"
  not_contains "$output" "PASS long" || fail "the slow scenario ran in the default set: $output"
  SET=slow run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS long" || fail "the slow scenario did not run with SET=slow: $output"
  not_contains "$output" "PASS quick" || fail "a default scenario ran with SET=slow: $output"
  run bash "$SCRIPT" long
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS long" || fail "a slow scenario named on the command line did not run: $output"
}

@test "INTEGRATION_PART deals a set out so that its parts together run every scenario once, and leaves a named one alone" {
  local name part ran=""
  for name in a b c; do scenario "$name"; done
  scenario long
  printf '{"set": "slow", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/long/expect.json"
  for part in 1/2 2/2; do
    INTEGRATION_PART="$part" run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "$part: status $status: $output"
    ran+="$part:$(sed -n 's/^PASS \([a-z]*\) .*/\1/p' <<< "$output" | sort | paste -sd, -) "
  done
  [ "$ran" = "1/2:a,c 2/2:b,hello " ] || fail "the parts ran: $ran"
  INTEGRATION_PART=2/2 run bash "$SCRIPT" a
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "PASS a" || fail "a named scenario is left to its part: $output"
}

@test "an INTEGRATION_PART that is no part, or one with no scenario, exits 2 before anything starts" {
  local part
  scenario a
  for part in 3/2 0/2 1/0 2 half; do
    INTEGRATION_PART="$part" run bash "$SCRIPT"
    [ "$status" -eq 2 ] || fail "$part: status $status: $output"
    contains "$output" "INTEGRATION_PART=$part: N/M" || fail "$part is not named: $output"
  done
  INTEGRATION_PART=9/9 run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "no scenario in the default set, part 9/9" || fail "the empty part is not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created: $(stub_calls docker)"
}

@test "a SET that is neither default nor slow, or a set with no scenario, exits 2 before anything starts" {
  SET=fast run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "SET=fast" || fail "the set is not named: $output"
  SET=slow run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "no scenario in the slow set" || fail "the empty set is not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created: $(stub_calls docker)"
}

@test "--record has consumer.sh refresh its cache of the pinned consumer, and a replay does not" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$FAKE_STATE/consumer-refresh")" = unset ] || fail "a replay refreshed the consumer: $(cat "$FAKE_STATE/consumer-refresh")"
  WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$FAKE_STATE/consumer-refresh")" = unset ] || fail "the caller's environment decided the refresh: $(cat "$FAKE_STATE/consumer-refresh")"
  run bash "$SCRIPT" --record hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$FAKE_STATE/consumer-refresh")" = 1 ] || fail "--record did not refresh the consumer: $(cat "$FAKE_STATE/consumer-refresh")"
}

@test "--record is accepted and named in the run's opening line" {
  run bash "$SCRIPT" --record hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "downloads: record" || fail "the mode is not named: $output"
}

@test "--record-missing records like --record, cold act caches, the consumer pinned again and a route out, but keeps the mirrored tags and an expired sigstore timestamp does not stop it" {
  export WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/upstream"
  local upstream="$BATS_TEST_TMPDIR/upstream/org/tool" old network actcache="$XDG_CACHE_HOME/shared-workflows-integration/actcache"
  upstream_action org/tool v1
  old="$(git -C "$upstream" rev-parse HEAD)"
  scenario uses $'on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/tool@v1'
  run bash "$SCRIPT" uses
  [ "$status" -eq 0 ] || fail "first run: $status $output"
  upstream_action org/tool v1
  printf 'cached\n' > "$actcache/uses/bolt.db"
  tuf_timestamp 2020-01-02T03:04:05Z
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" --record-missing uses
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "downloads: record-missing" || fail "the mode is not named: $output"
  [ ! -e "$actcache/uses/bolt.db" ] || fail "it ran on a warm act cache"
  [ "$(cat "$FAKE_STATE/consumer-refresh")" = 1 ] || fail "the consumer was not pinned again: $(cat "$FAKE_STATE/consumer-refresh")"
  network="$(the_network)"
  contains "$(docker_calls "run -d --name $network-proxy")" "--mode record-missing" || fail "the proxy's mode: $(docker_calls 'run -d')"
  docker_calls 'network create integration-egress-' | grep -q . || fail "no route out: $(docker_calls 'network create')"
  [ "$(sed -n 1p "$(the_run)/actions.txt")" = "org/tool@v1 $old" ] || fail "it fetched the moved tag: $(cat "$(the_run)/actions.txt")"
}

@test "a sink entry fails the scenario, naming the host, and lands in its requests.jsonl" {
  scenario leaky
  FAKE_ACT_SINK_HOSTS="leak.example.org" run bash "$SCRIPT" leaky
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL leaky" || fail "no FAIL line: $output"
  contains "$output" "leak.example.org" || fail "the host is not named: $output"
  grep -qF '"host":"leak.example.org"' "$(the_run)/leaky/requests.jsonl" || fail "requests.jsonl: $(cat "$(the_run)/leaky/requests.jsonl")"
}

@test "a host in the scenario's sink-allowed passes, and any other host still fails it" {
  scenario probe
  printf '%s\n' example.com > "$WORKFLOWS_INTEGRATION_SCENARIOS/probe/sink-allowed"
  FAKE_ACT_SINK_HOSTS="example.com" run bash "$SCRIPT" probe
  [ "$status" -eq 0 ] || fail "an allowed host failed the scenario: $status $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_ACT_SINK_HOSTS="example.com other.example.net" run bash "$SCRIPT" probe
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "other.example.net" || fail "the other host is not named: $output"
  not_contains "$(grep FAIL <<< "$output")" "example.com," || fail "the allowed host is named: $output"
}

@test "a sink line with an empty or missing host fails the scenario, even beside an allowed host" {
  scenario probe
  printf '%s\n' example.com > "$WORKFLOWS_INTEGRATION_SCENARIOS/probe/sink-allowed"
  local sink_lines="$BATS_TEST_TMPDIR/sink-lines"
  printf '%s\n' '{"service":"sink","host":"","method":"GET","path":"/","status":0}' > "$sink_lines"
  FAKE_ACT_SINK_HOSTS="example.com" FAKE_ACT_SINK_LINES="$sink_lines" run bash "$SCRIPT" probe
  [ "$status" -eq 1 ] || fail "an empty host passed: $status $output"
  contains "$output" "requests.sink: expected 0, got 1: GET /" || fail "the empty host is not named: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  printf '%s\n' '{"service":"sink","host":null,"method":"TLS","path":"","status":0}' > "$sink_lines"
  FAKE_ACT_SINK_LINES="$sink_lines" run bash "$SCRIPT" probe
  [ "$status" -eq 1 ] || fail "a missing host passed: $status $output"
  contains "$output" "(no host)" || fail "the missing host is not named: $output"
}

@test "a caller whose job has services: is refused with exit 2, naming the file, before anything starts" {
  scenario served $'on: workflow_dispatch\njobs:\n  db:\n    runs-on: ubuntu-latest\n    services:\n      postgres:\n        image: postgres\n    steps:\n      - run: echo'
  run bash "$SCRIPT" served
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "served/caller.yml (copied to " || fail "the caller is not named: $output"
  contains "$output" "/served/work/.github/workflows/served-" || fail "the copy it read is not named: $output"
  contains "$output" "db" || fail "the job is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "a job with services: in a workflow the caller calls, directly or not, is refused with exit 2, naming it" {
  local workflows="$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  mkdir -p "$workflows"
  printf 'on: workflow_call\njobs:\n  next:\n    uses: ./.github/workflows/deep.yml\n' > "$workflows/middle.yml"
  printf 'on: workflow_call\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n' > "$workflows/deep.yml"
  scenario chained $'on: workflow_dispatch\njobs:\n  call:\n    uses: ./.github/workflows/middle.yml\n  again:\n    uses: ./.github/workflows/middle.yml'
  run bash "$SCRIPT" chained
  [ "$status" -eq 0 ] || fail "a chain without services was refused: $status $output"
  printf 'on: workflow_call\njobs:\n  build:\n    runs-on: ubuntu-latest\n    services:\n      redis:\n        image: redis\n    steps:\n      - run: echo\n' > "$workflows/deep.yml"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" chained
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "/chained/work/.github/workflows/deep.yml" || fail "the workflow, in the scenario's clone, is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "a reusable workflow called in the remote form, by the caller or a workflow it calls, is refused with exit 2, naming the local form" {
  local workflows="$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  mkdir -p "$workflows"
  scenario remote $'on: workflow_dispatch\njobs:\n  call:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@v0'
  run bash "$SCRIPT" remote
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "remote/caller.yml (copied to " || fail "the caller is not named: $output"
  contains "$output" ".yml) calls blinkbitcoin/shared-workflows/.github/workflows/check.yml@v0, a reusable workflow in the remote form" || fail "the call is not named: $output"
  contains "$output" "call it as ./.github/workflows/check.yml, the snapshot's own" || fail "the local form is not named: $output"
  printf 'on: workflow_call\njobs:\n  next:\n    uses: someone/else/.github/workflows/deep.yml@main\n' > "$workflows/middle.yml"
  scenario through $'on: workflow_dispatch\njobs:\n  call:\n    uses: ./.github/workflows/middle.yml'
  : > "$(stub_log docker)"
  run bash "$SCRIPT" through
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "/through/work/.github/workflows/middle.yml calls someone/else/.github/workflows/deep.yml@main" || fail "the called workflow's call is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "at most INTEGRATION_JOBS cells run at once; the next queues, saying so, and starts once one ends" {
  scenario one
  scenario two
  scenario three
  INTEGRATION_JOBS=2 FAKE_ACT_BLOCK=1 bash "$SCRIPT" one two three > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local runner=$!
  wait_for 60 "one and two to start together" test -f "$FAKE_STATE/act-started-one" -a -f "$FAKE_STATE/act-started-two"
  wait_for 60 "three to say it is queued" grep -qF "integration: three queued, 2 cells running" "$BATS_TEST_TMPDIR/out"
  [ ! -f "$FAKE_STATE/act-started-three" ] || fail "three started over the cap: $(cat "$BATS_TEST_TMPDIR/out")"
  touch "$FAKE_STATE/release"
  local status=0
  wait "$runner" || status=$?
  local output
  output="$(cat "$BATS_TEST_TMPDIR/out")"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "3 scenario cells, at most 2 at a time" || fail "the cap is not named: $output"
  contains "$output" "PASS three" || fail "three did not pass: $output"
}

# expect_cap CPUS MEMORY WANT - a run of hello, Docker giving CPUS and MEMORY
# (bytes; - for none), says it runs at most WANT cells at a time.
expect_cap() {
  local cpus="$1" memory="$2"
  [ "$cpus" != - ] || cpus=""
  [ "$memory" != - ] || memory=""
  FAKE_NCPU="$cpus" FAKE_MEMTOTAL="$memory" run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "$1 CPUs, $2 bytes: status $status: $output"
  contains "$output" "1 scenario cells, at most $3 at a time" || fail "$1 CPUs, $2 bytes: not $3: $output"
}

# The cap's cases run a test each, in parallel: every one is a whole run.
@test "the cap defaults to a quarter of Docker's CPUs: 4 of 18" {
  expect_cap 18 - 4
}

@test "the cap defaults to a quarter of Docker's CPUs: 2 of 8" {
  expect_cap 8 - 2
}

@test "the cap from Docker's CPUs is at least one, at 3 CPUs and at 2" {
  expect_cap 3 - 1
  expect_cap 2 - 1
}

@test "the cap is none when Docker gives no count it can read" {
  expect_cap many - 1
}

@test "a bad INTEGRATION_JOBS is a setup error before anything starts" {
  local bad
  for bad in 0 two -1; do
    INTEGRATION_JOBS="$bad" run bash "$SCRIPT" hello
    [ "$status" -eq 2 ] || fail "INTEGRATION_JOBS=$bad: status $status: $output"
    contains "$output" "INTEGRATION_JOBS=$bad: the most cells to run at once" || fail "INTEGRATION_JOBS=$bad not named: $output"
    [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "INTEGRATION_JOBS=$bad started a run"
  done
}

@test "the cap is the smaller of a quarter of Docker's CPUs and its memory over 7.5 GiB a cell" {
  # CPUs, memory in bytes as `docker info` gives it, and the cap.
  expect_cap 18 16816517120 2
  expect_cap 18 68719476736 4
  expect_cap 32 34359738368 4
}

@test "the cap from Docker's CPUs and memory is at least one" {
  expect_cap 8 8589934592 1
  expect_cap 2 68719476736 1
  expect_cap 18 4294967296 1
}

@test "the cap is Docker's memory over 7.5 GiB a cell alone when it gives no CPU count, and its CPUs alone when the memory cannot be read" {
  expect_cap - 16816517120 2
  expect_cap - 4294967296 1
  expect_cap 18 lots 4
}

@test "INTEGRATION_JOBS overrides both Docker's CPUs and its memory" {
  INTEGRATION_JOBS=5 FAKE_NCPU=4 FAKE_MEMTOTAL=4294967296 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "1 scenario cells, at most 5 at a time" || fail "INTEGRATION_JOBS did not override: $output"
}

# sleep_releasing - a sleep that records how long it was asked to sleep and,
# for any but the fake act's own 0.1, releases the blocked fake act at once.
sleep_releasing() {
  stub_cmd sleep - <<'BODY'
[ "$1" = 0.1 ] && exec /bin/sleep 0.1
touch "$FAKE_STATE/release"
BODY
}

@test "the run looks at a running act once a second by default, and every WORKFLOWS_INTEGRATION_POLL_SECONDS when set" {
  sleep_releasing
  unset WORKFLOWS_INTEGRATION_POLL_SECONDS
  FAKE_ACT_BLOCK=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  stub_calls sleep | grep -qx 1 || fail "no one-second look at act: $(stub_calls sleep | sort | uniq -c)"
  : > "$(stub_log sleep)"
  rm -f "$FAKE_STATE/release"
  WORKFLOWS_INTEGRATION_POLL_SECONDS=0.25 FAKE_ACT_BLOCK=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  stub_calls sleep | grep -qx 0.25 || fail "WORKFLOWS_INTEGRATION_POLL_SECONDS not used: $(stub_calls sleep | sort | uniq -c)"
  ! stub_calls sleep | grep -qx 1 || fail "a one-second look beside WORKFLOWS_INTEGRATION_POLL_SECONDS: $(stub_calls sleep | sort | uniq -c)"
}

@test "a WORKFLOWS_INTEGRATION_POLL_SECONDS that is not a number above 0 is a setup error before anything starts" {
  local bad
  for bad in 0 0.0 -1 ten 1. .5; do
    WORKFLOWS_INTEGRATION_POLL_SECONDS="$bad" run bash "$SCRIPT" hello
    [ "$status" -eq 2 ] || fail "WORKFLOWS_INTEGRATION_POLL_SECONDS=$bad: status $status: $output"
    contains "$output" "WORKFLOWS_INTEGRATION_POLL_SECONDS=$bad: the seconds between looks at a running cell" || fail "$bad not named: $output"
    [ ! -d "$WORKFLOWS_INTEGRATION_RUNS" ] || fail "WORKFLOWS_INTEGRATION_POLL_SECONDS=$bad started a run"
  done
}

@test "a cell that would share an act job container with an earlier cell starts only once that one has ended; the others at once" {
  local workflows="$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  mkdir -p "$workflows"
  printf 'name: Deep\non: workflow_call\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n' > "$workflows/deep.yml"
  printf 'on: workflow_call\njobs:\n  prepare:\n    uses: ./.github/workflows/deep.yml\n' > "$workflows/middle.yml"
  # first and second reach deep.yml's build through a job called prepare, one
  # straight from the caller and one through middle.yml; third through another key.
  scenario first $'on: workflow_dispatch\njobs:\n  prepare:\n    uses: ./.github/workflows/deep.yml'
  scenario second $'on: workflow_dispatch\njobs:\n  publish:\n    uses: ./.github/workflows/middle.yml'
  scenario third $'on: workflow_dispatch\njobs:\n  other:\n    uses: ./.github/workflows/deep.yml'
  FAKE_ACT_BLOCK=1 bash "$SCRIPT" first second third > "$BATS_TEST_TMPDIR/out" 2>&1 &
  local runner=$!
  wait_for 60 "first and third to start together" \
    test -f "$FAKE_STATE/act-started-first" -a -f "$FAKE_STATE/act-started-third"
  wait_for 60 "second to say it waits for first" grep -qF "integration: second waits for first, whose act job containers it shares (prepare/Deep/build)" "$BATS_TEST_TMPDIR/out"
  [ ! -f "$FAKE_STATE/act-started-second" ] || fail "second started beside first: $(cat "$BATS_TEST_TMPDIR/out")"
  touch "$FAKE_STATE/release"
  local status=0
  wait "$runner" || status=$?
  local output
  output="$(cat "$BATS_TEST_TMPDIR/out")"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -f "$FAKE_STATE/act-started-second" ] || fail "second never ran: $output"
  [ "$(cat "$(the_run)/first/job-containers")" = "prepare/Deep/build" ] || fail "first: $(cat "$(the_run)/first/job-containers")"
  [ "$(cat "$(the_run)/second/job-containers")" = "prepare/Deep/build" ] || fail "second: $(cat "$(the_run)/second/job-containers")"
  [ "$(cat "$(the_run)/third/job-containers")" = "other/Deep/build" ] || fail "third: $(cat "$(the_run)/third/job-containers")"
  not_contains "$output" "third waits" || fail "third waited: $output"
  contains "$output" "PASS second" || fail "second did not pass: $output"
}

@test "a called workflow without a name is named by its file in the job containers, and the caller's own jobs are left out" {
  local workflows="$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  mkdir -p "$workflows"
  printf 'on: workflow_call\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n' > "$workflows/plain.yml"
  scenario named $'on: workflow_dispatch\njobs:\n  own:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  call:\n    uses: ./.github/workflows/plain.yml\n  again:\n    uses: ./.github/workflows/plain.yml'
  run bash "$SCRIPT" named
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$(the_run)/named/job-containers")" = $'again/plain.yml/build\nagain/plain.yml/lint\ncall/plain.yml/build\ncall/plain.yml/lint' ] ||
    fail "job containers: $(cat "$(the_run)/named/job-containers")"
}

@test "a caller that calls a local workflow that does not exist is refused with exit 2, naming it" {
  scenario dangling $'on: workflow_dispatch\njobs:\n  call:\n    uses: ./.github/workflows/missing.yml'
  run bash "$SCRIPT" dangling
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "missing.yml" || fail "the workflow is not named: $output"
}

@test "each scenario's requests.jsonl holds only the lines its own run made" {
  scenario first
  scenario second
  FAKE_ACT_SINK_HOSTS="a.example.org" run bash "$SCRIPT" first second
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(grep -c . "$(the_run)/first/requests.jsonl")" -eq 1 ] || fail "first: $(cat "$(the_run)/first/requests.jsonl")"
  [ "$(grep -c . "$(the_run)/second/requests.jsonl")" -eq 1 ] || fail "second: $(cat "$(the_run)/second/requests.jsonl")"
}

@test "the act container and its jobs resolve through the sink, on the network, without the Docker socket" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network act
  network="$(cell_network hello)"
  act="$(docker_calls 'run --rm --name')"
  contains "$act" "--network $network --dns 10.0.0.2" || fail "the act container: $act"
  contains "$act" "--container-options --dns 10.0.0.2" || fail "the jobs' resolver: $act"
  contains "$act" "--container-daemon-socket -" || fail "the jobs get the Docker socket: $act"
  contains "$act" "--network $network --container-daemon-socket" || fail "the jobs' network: $act"
  contains "$act" "-W /integration/work/.github/workflows/hello-" || fail "the caller is not run under a name of its own, in the clone: $act"
  contains "$act" "ACT_DISABLE_VERSION_CHECK=1" || fail "act still asks for its notices: $act"
  local sink
  sink="$(docker_calls 'run -d')"
  contains "$sink" "--name $network-sink --network $network" || fail "the sink: $sink"
  contains "$sink" "resolver-sink.mjs" || fail "the sink program: $sink"
}

@test "act-toolcache, which act names the same on every run, is removed before the run and after it" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(docker_calls "volume rm act-toolcache" | wc -l | tr -d ' ')" -eq 2 ] || fail "not removed twice: $(stub_calls docker)"
  stub_calls docker | head -n "$(stub_calls docker | grep -n -m1 'network create' | cut -d: -f1)" | grep -qF "volume rm act-toolcache" ||
    fail "not removed before the run: $(stub_calls docker)"
}

@test "the phases are traced" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local name
  for name in "Snapshot the working tree" "Mirror the actions" "Make the test authority" "Start the setup cell" "Pin the fixture consumer" "Remove the setup cell" "Remove the networks"; do
    traced "$output" "$name" || fail "not traced: $name in $output"
  done
}

# The package hosts the proxy answers for, as the plan lists them.
PACKAGE_HOSTS=(
  registry.npmjs.org rubygems.org index.rubygems.org repo.maven.apache.org repo1.maven.org
  dl.google.com maven.google.com plugins.gradle.org plugins-artifacts.gradle.org
  repo.reactnative.dev services.gradle.org downloads.gradle.org objects.githubusercontent.com release-assets.githubusercontent.com nodejs.org mise.jdx.dev
  semgrep.dev pypi.org files.pythonhosted.org tuf-repo-cdn.sigstore.dev tuf-repo.github.com mise-versions.jdx.dev
  mise-java.jdx.dev reactnative.directory storage.googleapis.com api.expo.dev exp.host api.osv.dev
)

# words_after FLAG CALL - every word that follows FLAG in the recorded CALL, sorted.
words_after() {
  local flag="$1" word previous=""
  for word in $2; do
    [ "$previous" != "$flag" ] || printf '%s\n' "$word"
    previous="$word"
  done | env LC_ALL=C sort
}

# proxy_lines LINE... - a file of proxy log lines, for FAKE_ACT_SINK_LINES.
proxy_lines() {
  local file="$BATS_TEST_TMPDIR/proxy-lines"
  printf '%s\n' "$@" > "$file"
  printf '%s\n' "$file"
}

@test "the package proxy keeps the bodies it missed in missed-bodies of each cell's run directory, and of the run's for the setup cell, and is told the snapshot's commit" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local run_dir cell setup
  run_dir="$(the_run)"
  cell="$(docker_calls "run -d --name $(cell_network hello)-proxy")"
  setup="$(docker_calls "run -d --name $(the_network)-proxy")"
  contains "$cell" "-v $run_dir/hello/missed-bodies:/integration/missed-bodies " || fail "the cell's missed bodies: $cell"
  contains "$setup" "-v $run_dir/missed-bodies:/integration/missed-bodies " || fail "the setup cell's missed bodies: $setup"
  for proxy in "$cell" "$setup"; do
    contains "$proxy" "--missed-bodies /integration/missed-bodies " || fail "the proxy is not told where: $proxy"
    contains "$proxy" "--snapshot-commit $(git -C "$run_dir/repos/blinkbitcoin/shared-workflows.git" rev-parse HEAD) " ||
      fail "the proxy is not told the snapshot's commit: $proxy"
  done
  [ -d "$run_dir/hello/missed-bodies" ] || fail "the cell's directory was not made"
  [ -d "$run_dir/missed-bodies" ] || fail "the setup cell's directory was not made"
}

@test "a directory for missed bodies that cannot be made is a setup error naming it" {
  stub_cmd mkdir 'case "$*" in *missed-bodies) exit 1 ;; esac; exec /bin/mkdir "$@"'
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "missed-bodies, where the package proxy keeps the bodies it missed" || fail "the directory is not named: $output"
}

@test "the package proxy answers under exactly the package hosts' names, replaying from the cache, with no route out" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network proxy host
  network="$(the_network)"
  proxy="$(docker_calls "run -d --name $network-proxy")"
  [ -n "$proxy" ] || fail "no proxy started: $(stub_calls docker)"
  contains "$proxy" "--network $network" || fail "the proxy's network: $proxy"
  contains "$proxy" "package-proxy.mjs" || fail "the proxy program: $proxy"
  contains "$proxy" "--mode replay" || fail "not replaying: $proxy"
  contains "$proxy" "-v $XDG_CACHE_HOME/shared-workflows-integration/proxy:/integration/cache " || fail "the cache directory: $proxy"
  [ -d "$XDG_CACHE_HOME/shared-workflows-integration/proxy" ] || fail "the cache directory was not made"
  contains "$proxy" "/integration/tls/server.pem:ro" || fail "the server certificate: $proxy"
  contains "$proxy" "--log /integration/log/proxy.jsonl" || fail "the log: $proxy"
  # Exactly the plan's hosts as aliases, no more, no fewer; the allow list adds
  # github.com, for the release downloads the fake GitHub forwards (the proxy
  # itself refuses any other github.com path).
  local want aliases allowed want_allowed
  want="$(printf '%s\n' "${PACKAGE_HOSTS[@]}" | env LC_ALL=C sort)"
  want_allowed="$(printf '%s\n' "${PACKAGE_HOSTS[@]}" github.com | env LC_ALL=C sort)"
  aliases="$(words_after --network-alias "$proxy")"
  allowed="$(words_after --allow "$proxy")"
  [ "$aliases" = "$want" ] || fail "the proxy's aliases: $(diff <(printf '%s\n' "$want") <(printf '%s\n' "$aliases"))"
  [ "$allowed" = "$want_allowed" ] || fail "the proxy's allow list: $(diff <(printf '%s\n' "$want_allowed") <(printf '%s\n' "$allowed"))"
  for host in "${PACKAGE_HOSTS[@]}"; do
    grep -qxF "$host" "$XDG_CACHE_HOME/shared-workflows-integration/ca/server-hosts" || fail "the certificate does not name $host"
  done
  [ -z "$(docker_calls 'network create' | grep -v -- --internal)" ] || fail "a network with a route out: $(docker_calls 'network create')"
  contains "$(docker_calls "run -d --name $(cell_network hello)-proxy")" "-v $XDG_CACHE_HOME/shared-workflows-integration/proxy:/integration/cache " ||
    fail "the cell's proxy does not share the cache: $(docker_calls 'run -d')"
  [ -z "$(docker_calls 'network connect')" ] || fail "the proxy was given a route out: $(docker_calls 'network connect')"
}

@test "a recording's jobs and pin step get timeouts its own connection can meet; a replay's keep the clients' own, whatever the caller's environment holds" {
  run bash "$SCRIPT" --record-missing hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local act pin
  act="$(docker_calls "run --rm --name $(cell_network hello)-act")"
  contains "$act" "--env MISE_HTTP_TIMEOUT=30m --env PNPM_CONFIG_FETCH_TIMEOUT=1800000 --env NPM_CONFIG_FETCH_TIMEOUT=1800000 " || fail "the jobs' timeouts: $act"
  pin="$(docker_calls fix-tooling-pin)"
  contains "$pin" "-e PNPM_CONFIG_FETCH_TIMEOUT=1800000 -e NPM_CONFIG_FETCH_TIMEOUT=1800000 " || fail "the pin step's timeout: $pin"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  : > "$(stub_log docker)"
  WORKFLOWS_INTEGRATION_FETCH_TIMEOUT=5 WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "replay: $status $output"
  act="$(docker_calls "run --rm --name $(cell_network hello)-act")"
  not_contains "$act" "TIMEOUT" || fail "a replay's jobs: $act"
  not_contains "$(docker_calls run)" "FETCH_TIMEOUT" || fail "a replay's containers: $(docker_calls run)"
}

@test "a recording's proxies, one per cell, share the run's marks of what they fetched, removed with the run; a replay's have none" {
  local cache="$XDG_CACHE_HOME/shared-workflows-integration/proxy" run_id
  mkdir -p "$cache/.checked/20200101T000000Z"
  run bash "$SCRIPT" --record-missing hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  run_id="$(basename "$(the_run)")"
  contains "$(docker_calls "run -d --name $(the_network)-proxy")" "--checked-for $run_id" || fail "the setup proxy: $(docker_calls 'run -d')"
  contains "$(docker_calls "run -d --name $(cell_network hello)-proxy")" "--checked-for $run_id" || fail "the cell's proxy: $(docker_calls 'run -d')"
  grep -qxF "$cache/.checked/$run_id" "$FAKE_STATE/marks" || fail "no proxy marked under the run: $(cat "$FAKE_STATE/marks" 2>/dev/null)"
  [ ! -e "$cache/.checked/$run_id" ] || fail "the run's marks outlived it"
  [ -d "$cache/.checked/20200101T000000Z" ] || fail "another run's marks were removed"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "replay: $status $output"
  not_contains "$(docker_calls "run -d --name $(the_network)-proxy")" "--checked-for" || fail "a replay's proxy marks: $(docker_calls 'run -d')"
}

@test "--record gives the proxy alone a second, ordinary network to record through, removed with the run" {
  run bash "$SCRIPT" --record hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network egress
  network="$(the_network)"
  egress="$(docker_calls 'network create integration-egress-' | awk '{ print $NF }')"
  [[ "$egress" =~ ^integration-egress-[0-9]{8}T[0-9]{6}Z-$CHECKOUT_ID$ ]] || fail "the egress network: $(docker_calls 'network create')"
  not_contains "$(docker_calls "network create $egress")" "--internal" || fail "the egress network has no route out"
  contains "$(docker_calls "run -d --name $network-proxy")" "--mode record" || fail "not recording: $(docker_calls 'run -d')"
  [ "$(docker_calls 'network connect')" = "$(printf 'network connect %s %s-proxy\n' "$egress" "$network" "$egress" "$(cell_network hello)")" ] ||
    fail "connected: $(docker_calls 'network connect')"
  docker_calls "network rm $egress" | grep -q . || fail "the egress network was not removed: $(stub_calls docker)"
  docker_calls "network rm $network" | grep -q . || fail "the network was not removed: $(stub_calls docker)"
}

@test "a recording network that cannot be created or joined is a setup error, and the networks are still removed" {
  FAKE_EGRESS_DOWN=1 run bash "$SCRIPT" --record hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "integration-egress-" || fail "the network is not named: $output"
  docker_calls "network rm $(the_network)" | grep -q . || fail "the network was not removed: $(stub_calls docker)"
  : > "$(stub_log docker)"
  FAKE_CONNECT_DOWN=1 run bash "$SCRIPT" --record hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not connect the package proxy" || fail "the proxy is not named: $output"
  local egress
  egress="$(docker_calls 'network create integration-egress-' | awk '{ print $NF }')"
  docker_calls "network rm $egress" | grep -q . || fail "the egress network was not removed: $(stub_calls docker)"
  [ -z "$(docker_calls 'run --rm --name')" ] || fail "a scenario ran"
}

@test "a request the proxy has not recorded fails the scenario, naming it and the command that records it" {
  scenario fetches
  local lines
  lines="$(proxy_lines \
    '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/is-number","status":599,"outcome":"missed"}' \
    '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/is-odd?x=1","status":200,"outcome":"replayed"}')"
  FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL fetches" || fail "no FAIL line: $output"
  contains "$output" "requests.missed: expected 0, got 1: GET registry.npmjs.org /is-number (run make test-integration ARGS=--record-missing)" ||
    fail "the miss is not named: $output"
  not_contains "$(grep FAIL <<< "$output")" "is-odd" || fail "a replayed request is named: $output"
  not_contains "$(grep FAIL <<< "$output")" "requests.sink" || fail "the miss is reported as a sink host: $output"
}

@test "a miss that also fails the job is named beside act's exit, the usual case" {
  scenario fetches
  local lines
  lines="$(proxy_lines '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/is-number","status":599,"outcome":"missed"}')"
  FAKE_ACT_STATUS=1 FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  local result
  result="$(grep '^FAIL fetches' <<< "$output")"
  contains "$result" "act exited 1" || fail "act's exit is not named: $result"
  contains "$result" "requests.missed: expected 0, got 1: GET registry.npmjs.org /is-number (run make test-integration ARGS=--record-missing)" ||
    fail "the miss is not named: $result"
}

@test "a replay notes each scenario that did not pass: unrecorded for a missing download, failed for anything else" {
  scenario fetches
  local lines
  export INTEGRATION_FAILURES_FILE="$BATS_TEST_TMPDIR/failures"
  : > "$INTEGRATION_FAILURES_FILE"
  lines="$(proxy_lines '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/is-number","status":599,"outcome":"missed"}')"
  FAKE_ACT_STATUS=1 FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(cat "$INTEGRATION_FAILURES_FILE")" = "unrecorded fetches" ] || fail "a miss: $(cat "$INTEGRATION_FAILURES_FILE")"
  : > "$INTEGRATION_FAILURES_FILE"
  FAKE_ACT_STATUS=1 run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(cat "$INTEGRATION_FAILURES_FILE")" = "failed fetches" ] || fail "another failure: $(cat "$INTEGRATION_FAILURES_FILE")"
  : > "$INTEGRATION_FAILURES_FILE"
  run bash "$SCRIPT" fetches
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ ! -s "$INTEGRATION_FAILURES_FILE" ] || fail "a pass: $(cat "$INTEGRATION_FAILURES_FILE")"
  # A recording has nothing left to record, so it never asks for another run.
  FAKE_ACT_STATUS=1 FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" --record-missing fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ ! -s "$INTEGRATION_FAILURES_FILE" ] || fail "a recording: $(cat "$INTEGRATION_FAILURES_FILE")"
}

@test "a replay stopped before any scenario by a missing or expired download notes them all" {
  scenario fetches
  export INTEGRATION_FAILURES_FILE="$BATS_TEST_TMPDIR/failures"
  : > "$INTEGRATION_FAILURES_FILE"
  FAKE_PIN_MISSED=1 FAKE_PIN_BROKEN=1 run bash "$SCRIPT" hello fetches
  [ "$status" -eq 2 ] || fail "status $status: $output"
  [ "$(cat "$INTEGRATION_FAILURES_FILE")" = $'unrecorded hello\nunrecorded fetches' ] || fail "a pin that missed: $(cat "$INTEGRATION_FAILURES_FILE")"
  : > "$INTEGRATION_FAILURES_FILE"
  FAKE_PIN_BROKEN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  [ ! -s "$INTEGRATION_FAILURES_FILE" ] || fail "a pin that failed on its own: $(cat "$INTEGRATION_FAILURES_FILE")"
  tuf_timestamp 2020-01-02T03:04:05Z
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  [ "$(cat "$INTEGRATION_FAILURES_FILE")" = "unrecorded hello" ] || fail "expired metadata: $(cat "$INTEGRATION_FAILURES_FILE")"
}

@test "a failures file that cannot be written is a setup error" {
  FAKE_ACT_STATUS=1 INTEGRATION_FAILURES_FILE="$BATS_TEST_TMPDIR/gone/failures" run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not write $BATS_TEST_TMPDIR/gone/failures" || fail "the file is not named: $output"
}

@test "a request the proxy denied fails the scenario, naming it, beside a sink host" {
  scenario fetches
  local lines
  lines="$(proxy_lines \
    '{"service":"proxy","host":"cdn.example.net","method":"GET","path":"/file","status":403,"outcome":"denied"}' \
    '{"service":"sink","host":"leak.example.org","method":"DNS","path":"A","status":0}')"
  FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "requests.denied: expected 0, got 1: GET cdn.example.net /file" || fail "the denied request is not named: $output"
  contains "$output" "requests.sink: expected 0, got 1: DNS leak.example.org A" || fail "the sink host is not named: $output"
}

@test "recorded and replayed proxy lines alone pass the scenario; an upstream-error passes only when expect.json allows it" {
  scenario fetches
  local requests
  requests="$(proxy_lines \
    '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/a","status":200,"outcome":"recorded"}' \
    '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/b","status":200,"outcome":"replayed"}' \
    '{"service":"proxy","host":"registry.npmjs.org","method":"GET","path":"/c","status":503,"outcome":"upstream-error"}')"
  FAKE_ACT_SINK_LINES="$requests" run bash "$SCRIPT" fetches
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "requests.upstream-error: expected 0, got 1: GET registry.npmjs.org /c" || fail "the upstream error is not named: $output"
  [ "$(grep -c '"service":"proxy"' "$(the_run)/fetches/requests.jsonl")" -eq 3 ] || fail "requests.jsonl: $(cat "$(the_run)/fetches/requests.jsonl")"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  printf '{"jobs": {}, "requests": {"upstream-error": 1}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/fetches/expect.json"
  FAKE_ACT_SINK_LINES="$requests" run bash "$SCRIPT" fetches
  [ "$status" -eq 0 ] || fail "status $status: $output"
}

@test "each scenario runs in a clone of the snapshot: origin github.com, HEAD the snapshot, the caller copied in, the source untouched" {
  local source="$WORKFLOWS_INTEGRATION_REPOSITORY" before
  git -C "$source" add README.md
  printf 'untracked\n' > "$source/untracked.txt"
  before="$(git --no-optional-locks -C "$source" status --porcelain=v1 --untracked-files=all)"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local work snapshot
  work="$(the_run)/hello/work"
  snapshot="$(git -C "$(the_run)/repos/blinkbitcoin/shared-workflows.git" rev-parse main)"
  [ "$(git -C "$work" remote get-url origin)" = https://github.com/blinkbitcoin/shared-workflows ] || fail "origin: $(git -C "$work" remote get-url origin)"
  [ "$(git -C "$work" rev-parse HEAD)" = "$snapshot" ] || fail "HEAD is not the snapshot"
  [ -f "$work/untracked.txt" ] || fail "the untracked file is not in the clone"
  ls "$work/.github/workflows/" | grep -qE "^hello-[0-9]{8}T[0-9]{6}Z-$CHECKOUT_ID\.yml$" || fail "the caller copy: $(ls "$work/.github/workflows/")"
  [ -z "$(git -C "$(the_run)/repos/blinkbitcoin/shared-workflows.git" ls-tree -r --name-only main -- .github)" ] || fail "the caller entered the snapshot"
  [ "$(git --no-optional-locks -C "$source" status --porcelain=v1 --untracked-files=all)" = "$before" ] || fail "the source changed"
  contains "$(docker_calls 'run --rm --name')" "-v $work:/integration/work -w /integration/work" || fail "act does not run in the clone: $(docker_calls 'run --rm --name')"
}

# upstream_action OWNER/NAME TAG - a local stand-in for the real GitHub, at
# $BATS_TEST_TMPDIR/upstream, holding an action with a commit tagged TAG.
upstream_action() {
  local dir="$BATS_TEST_TMPDIR/upstream/$1"
  [ -d "$dir/.git" ] || git init -q "$dir"
  printf 'runs: {using: node24, main: index.js}\n# %s\n' "$RANDOM" > "$dir/action.yml"
  git -C "$dir" add action.yml
  git -C "$dir" -c user.name=test -c user.email=test@example.invalid commit -q -m "$2"
  git -C "$dir" tag -f "$2" > /dev/null
}

@test "the actions the workflows use are mirrored into the run's repositories before the network exists" {
  local upstream="$BATS_TEST_TMPDIR/upstream"
  upstream_action org/tool v1
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/tool@v1\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/uses-tool.yml"
  WORKFLOWS_INTEGRATION_UPSTREAM="file://$upstream" run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(sed -n 1p "$(the_run)/actions.txt")" = "org/tool@v1 $(git -C "$upstream/org/tool" rev-parse HEAD)" ] || fail "the list: $(cat "$(the_run)/actions.txt")"
  contains "$output" "  org/tool@v1 $(git -C "$upstream/org/tool" rev-parse HEAD)" || fail "the list is not in the log: $output"
  [ "$(git -C "$(the_run)/repos/org/tool.git" rev-parse 'v1^{commit}')" = "$(git -C "$upstream/org/tool" rev-parse HEAD)" ] || fail "the run's copy does not hold v1"
  [ -d "$XDG_CACHE_HOME/shared-workflows-integration/mirror/org/tool.git" ] || fail "the mirror is not in the user's cache"
  contains "$output" "3 actions mirrored" || fail "the count, the two artifact substitutes with it, is not logged: $output"
  local mirrored network
  mirrored="$(grep -n '^::group::Mirror the actions$' <<< "$output" | cut -d: -f1)"
  network="$(grep -n '^::group::Create the network$' <<< "$output" | cut -d: -f1)"
  [ "$mirrored" -lt "$network" ] || fail "mirrored after the network was created: $output"
}

@test "a working tree that cannot be snapshotted is a setup error, before any network" {
  rm -rf "$WORKFLOWS_INTEGRATION_REPOSITORY/.git"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not snapshot the working tree $WORKFLOWS_INTEGRATION_REPOSITORY" || fail "the snapshot is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
  [ ! -e "$LOCK" ] || fail "the lock is still there"
}

@test "an action that cannot be mirrored is a setup error, before any network" {
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/missing@v1\n' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/uses-missing.yml"
  WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/nowhere" run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "org/missing@v1" || fail "the action is not named: $output"
  contains "$output" "could not mirror the actions" || fail "the phase is not named: $output"
  [ -z "$(docker_calls 'network')" ] || fail "docker was asked for a network"
}

@test "an action a scenario's caller uses itself is mirrored, from every scenario, and a bad one names the caller" {
  export WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/upstream"
  upstream_action org/direct v1
  upstream_action org/second v1
  scenario first $'on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/direct@v1'
  scenario second $'on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/second@v1'
  run bash "$SCRIPT" first second
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -q '^org/direct@v1 [0-9a-f]\{40\}$' "$(the_run)/actions.txt" || fail "the first caller's action: $(cat "$(the_run)/actions.txt")"
  grep -q '^org/second@v1 [0-9a-f]\{40\}$' "$(the_run)/actions.txt" || fail "the second caller's action: $(cat "$(the_run)/actions.txt")"
  [ -d "$(the_run)/repos/org/second.git" ] || fail "not copied for the run"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  : > "$(stub_log docker)"
  scenario first $'on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/direct@v9'
  run bash "$SCRIPT" first
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" ".github/workflows/first-" || fail "the caller is not named: $output"
  contains "$output" "org/direct@v9" || fail "the use is not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created"
}

@test "a moved tag stays at its mirrored commit in a replay, and --record fetches it again" {
  export WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/upstream"
  local upstream="$BATS_TEST_TMPDIR/upstream/org/tool" old new
  upstream_action org/tool v1
  old="$(git -C "$upstream" rev-parse HEAD)"
  scenario uses $'on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/tool@v1'
  run bash "$SCRIPT" uses
  [ "$status" -eq 0 ] || fail "first run: $status $output"
  upstream_action org/tool v1
  new="$(git -C "$upstream" rev-parse HEAD)"
  [ "$new" != "$old" ] || fail "the tag did not move"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" uses
  [ "$status" -eq 0 ] || fail "replay: $status $output"
  [ "$(sed -n 1p "$(the_run)/actions.txt")" = "org/tool@v1 $old" ] || fail "a replay moved the tag: $(cat "$(the_run)/actions.txt")"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" --record uses
  [ "$status" -eq 0 ] || fail "record: $status $output"
  [ "$(sed -n 1p "$(the_run)/actions.txt")" = "org/tool@v1 $new" ] || fail "--record kept the old commit: $(cat "$(the_run)/actions.txt")"
  [ "$(git -C "$(the_run)/repos/org/tool.git" rev-parse 'v1^{commit}')" = "$new" ] || fail "the run's copy is not at the new commit"
}

@test "the fake GitHub answers as the GitHub hosts, serving the run's repositories and forwarding release downloads to the proxy" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network github host want aliases
  network="$(the_network)"
  github="$(docker_calls "run -d --name $network-github")"
  [ -n "$github" ] || fail "no fake GitHub started: $(stub_calls docker)"
  contains "$github" "--network $network" || fail "its network: $github"
  contains "$github" "--dns 10.0.0.2" || fail "it does not resolve through the sink: $github"
  contains "$github" "-v $(the_run)/repos:/integration/repos " || fail "the run's repositories: $github"
  contains "$github" "fake-github.mjs --repos /integration/repos --proxy https://10.0.0.2 " || fail "the program, its repositories or the proxy: $github"
  contains "$github" "--log /integration/log/github.jsonl" || fail "the log: $github"
  contains "$github" "/integration/tls/server.pem:ro" || fail "the server certificate: $github"
  want="$(printf '%s\n' github.com api.github.com codeload.github.com uploads.github.com | env LC_ALL=C sort)"
  aliases="$(words_after --network-alias "$github")"
  [ "$aliases" = "$want" ] || fail "the fake GitHub's aliases: $aliases"
  for host in github.com api.github.com codeload.github.com uploads.github.com; do
    grep -qxF "$host" "$XDG_CACHE_HOME/shared-workflows-integration/ca/server-hosts" || fail "the certificate does not name $host"
  done
}

@test "a scenario cell runs the OTA fake under its host on the certificate, and its state reaches assert-run as ota-state.json" {
  printf '%s\n' '{"ota":{"ios":[{"branch":"internal","status":"finished"}],"android":[],"manifests":[]}}' > "$FAKE_STATE/ota-state"
  scenario published
  printf '{"jobs": {}, "ota": {"ios": [{"branch": "internal", "status": "finished"}]}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/published/expect.json"
  run bash "$SCRIPT" published
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network ota
  network="$(cell_network published)"
  ota="$(docker_calls "run -d --name $network-ota")"
  [ -n "$ota" ] || fail "no OTA fake in the scenario cell: $(docker_calls 'run -d')"
  contains "$ota" "--network $network" || fail "its network: $ota"
  contains "$ota" "--dns 10.0.0.2" || fail "it does not resolve through the sink: $ota"
  contains "$ota" "fake-ota.mjs --log /integration/log/ota.jsonl --cert /integration/tls/server.pem --key /integration/tls/server-key.pem --app-id rnmt-integration --token integration-ota-token" ||
    fail "the program, its log, its certificate, its app or its token: $ota"
  contains "$ota" "/packages/app-tooling/dist/lib/openai-stub.mjs:ro" || fail "llm-stub.mjs's import is not mounted: $ota"
  [ "$(words_after --network-alias "$ota")" = updates.integration.test ] || fail "the OTA fake's aliases: $(words_after --network-alias "$ota")"
  grep -qxF updates.integration.test "$XDG_CACHE_HOME/shared-workflows-integration/ca/server-hosts" || fail "the certificate does not name updates.integration.test"
  [ -z "$(docker_calls "run -d --name $(the_network)-ota")" ] || fail "the setup cell runs an OTA fake: $(docker_calls 'run -d')"
  contains "$(docker_calls "exec $network-ota")" "curl -sS --fail --cacert /integration/tls/ca.pem --resolve updates.integration.test:443:127.0.0.1 https://updates.integration.test/__state" ||
    fail "the state is not read from the cell's OTA fake: $(docker_calls exec)"
  contains "$(cat "$(the_run)/published/ota-state.json")" '"branch":"internal"' || fail "ota-state.json: $(cat "$(the_run)/published/ota-state.json")"
  printf '%s\n' '{"ota":{"ios":[],"android":[],"manifests":[]}}' > "$FAKE_STATE/ota-state"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" published
  [ "$status" -eq 1 ] || fail "an OTA state without the update passed, status $status: $output"
  contains "$output" 'ota.ios[0]: expected {"branch":"internal","status":"finished"}, got none' || fail "the OTA expectation is not named: $output"
}

@test "the fixture consumer is pinned to the snapshot once the fake GitHub runs, from the user's cache, and act is given its commit" {
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local network consumer snapshot pin
  network="$(the_network)"
  consumer="$(git -C "$(the_run)/repos/blinkbitcoin/react-native-mobile-template.git" rev-parse main)" || fail "no fixture consumer in the run's repositories"
  snapshot="$(git -C "$(the_run)/repos/blinkbitcoin/shared-workflows.git" rev-parse main)"
  contains "$(git -C "$(the_run)/repos/blinkbitcoin/react-native-mobile-template.git" show main:.github/workflows/ci.yml)" "check.yml@$snapshot # v9.8.7" ||
    fail "the consumer does not call the snapshot"
  [ -d "$XDG_CACHE_HOME/shared-workflows-integration/consumer/blinkbitcoin/react-native-mobile-template.git" ] || fail "the template is not in the user's cache"
  pin="$(docker_calls 'fix-tooling-pin.mjs')"
  contains "$pin" "run --rm --network $network" || fail "the pin step's network: $pin"
  contains "$pin" "--add-host github.com:10.0.0.2" || fail "the pin step does not reach the fake GitHub: $pin"
  contains "$(docker_calls 'run --rm --name')" "--var INTEGRATION_CONSUMER_SHA=$consumer" || fail "act is not given the consumer's commit: $(docker_calls 'run --rm --name')"
  local fakes pinned
  fakes="$(grep -n '^trace: Start the setup cell ' <<< "$output" | cut -d: -f1)"
  pinned="$(grep -n '^::group::Pin the fixture consumer$' <<< "$output" | cut -d: -f1)"
  [ -n "$fakes" ] && [ -n "$pinned" ] && [ "$pinned" -gt "$fakes" ] || fail "not pinned after the fakes started: $output"
  contains "$output" "integration: the fixture consumer is $consumer" || fail "the commit is not logged: $output"
}

# consumer_files SCENARIO - SCENARIO with store copy under its consumer-files/.
consumer_files() {
  scenario "$1"
  local files="$WORKFLOWS_INTEGRATION_SCENARIOS/$1/consumer-files/fastlane/metadata/ios/en-US"
  mkdir -p "$files"
  printf 'Copy of %s.\n' "$1" > "$files/description.txt"
}

@test "a scenario's consumer-files are committed over the consumer's main in its own cell, with a fixed identity and date, and act is given that commit" {
  consumer_files listing
  run bash "$SCRIPT" listing
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local pinned cell overlay act
  pinned="$(git -C "$(the_run)/repos/blinkbitcoin/react-native-mobile-template.git" rev-parse main)" || fail "no pinned consumer"
  cell="$(the_run)/listing/repos/blinkbitcoin/react-native-mobile-template.git"
  overlay="$(git -C "$cell" rev-parse main)" || fail "no consumer in the cell's repositories"
  [ "$overlay" != "$pinned" ] || fail "the cell's main is still the pinned consumer"
  [ "$(git -C "$cell" rev-parse main^)" = "$pinned" ] || fail "the files are not one commit over the pinned consumer: $(git -C "$cell" log --oneline main)"
  [ "$(git -C "$cell" show main:fastlane/metadata/ios/en-US/description.txt)" = "Copy of listing." ] || fail "the file is not committed: $(git -C "$cell" show --stat main)"
  contains "$(git -C "$cell" show main:.github/workflows/ci.yml)" "check.yml@" || fail "the consumer's own files are gone"
  [ "$(git -C "$cell" log -1 --format='%an <%ae> %aI | %cn <%ce> %cI' main)" = \
    "integration <integration@example.invalid> 2026-01-01T00:00:00Z | integration <integration@example.invalid> 2026-01-01T00:00:00Z" ] ||
    fail "the commit is not reproducible: $(git -C "$cell" log -1 --format=fuller main)"
  act="$(docker_calls "run --rm --name $(cell_network listing)-act")"
  contains "$act" "--var INTEGRATION_CONSUMER_SHA=$overlay" || fail "act is not given the scenario's commit: $act"
  not_contains "$act" "INTEGRATION_CONSUMER_SHA=$pinned" || fail "act is given the pinned consumer: $act"
  contains "$(cat "$(the_run)/listing/cell.log")" "integration: listing's consumer is $overlay, $pinned with its consumer-files" ||
    fail "the commit is not logged: $(cat "$(the_run)/listing/cell.log")"
}

@test "a scenario without consumer-files keeps the pinned consumer, and another cell's files do not reach it or the run's repositories" {
  consumer_files listing
  scenario plain
  run bash "$SCRIPT" listing plain
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local pinned repository act
  pinned="$(git -C "$(the_run)/repos/blinkbitcoin/react-native-mobile-template.git" rev-parse main)" || fail "no pinned consumer"
  for repository in "$(the_run)/repos" "$(the_run)/plain/repos"; do
    repository="$repository/blinkbitcoin/react-native-mobile-template.git"
    [ "$(git -C "$repository" rev-parse main)" = "$pinned" ] || fail "$repository moved off the pinned consumer"
    git -C "$repository" ls-tree -r --name-only main > "$BATS_TEST_TMPDIR/tree" || fail "could not list $repository"
    not_contains "$(cat "$BATS_TEST_TMPDIR/tree")" "description.txt" || fail "listing's file reached $repository"
  done
  [ "$(git -C "$(the_run)/listing/repos/blinkbitcoin/react-native-mobile-template.git" rev-parse main)" != "$pinned" ] ||
    fail "listing's cell did not get its files"
  [ ! -e "$(the_run)/plain/consumer" ] || fail "plain's cell made a consumer clone"
  act="$(docker_calls "run --rm --name $(cell_network plain)-act")"
  contains "$act" "--var INTEGRATION_CONSUMER_SHA=$pinned" || fail "plain's act is not given the pinned consumer: $act"
  not_contains "$(cat "$(the_run)/plain/cell.log")" "consumer-files" || fail "plain's cell logged an overlay: $(cat "$(the_run)/plain/cell.log")"
}

@test "consumer-files that change nothing in the consumer are a setup error naming the directory, and act does not run" {
  scenario stale
  mkdir -p "$WORKFLOWS_INTEGRATION_SCENARIOS/stale/consumer-files"
  run bash "$SCRIPT" stale
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$(cat "$(the_run)/stale/cell.log")" "scenario stale: $WORKFLOWS_INTEGRATION_SCENARIOS/stale/consumer-files changes nothing in the consumer" ||
    fail "the directory is not named: $(cat "$(the_run)/stale/cell.log")"
  [ -z "$(docker_calls 'run --rm --name')" ] || fail "act ran"
}

@test "a fixture consumer that cannot be pinned is a setup error naming the request the proxy missed, and no scenario runs" {
  FAKE_PIN_MISSED=1 FAKE_PIN_BROKEN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "could not pin the fixture consumer to the snapshot" || fail "the phase is not named: $output"
  contains "$output" "the package proxy has not recorded GET registry.npmjs.org/pnpm - run make test-integration ARGS=--record-missing" || fail "the miss is not named: $output"
  contains "$output" "$(the_run)/consumer-requests.jsonl" || fail "its requests are not named: $output"
  [ -z "$(docker_calls 'run --rm --name')" ] || fail "a scenario ran"
  docker_calls "network rm $(the_network)" | grep -q . || fail "network not removed: $(stub_calls docker)"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  FAKE_PIN_BROKEN=1 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "(consumer.sh exited 1, its output above) (its requests: " || fail "a failure with nothing missed: $output"
}

@test "a request the fake GitHub does not declare fails the scenario, naming it, and its served requests do not" {
  scenario asks
  local lines
  lines="$(proxy_lines \
    '{"service":"github","host":"api.github.com","method":"POST","path":"/graphql","status":501,"outcome":"undeclared"}' \
    '{"service":"github","host":"github.com","method":"GET","path":"/x/y/info/refs?service=git-upload-pack","status":200,"outcome":"served"}' \
    '{"service":"github","host":"github.com","method":"GET","path":"/o/r/releases/download/v1/a","status":200,"outcome":"forwarded"}')"
  FAKE_ACT_SINK_LINES="$lines" run bash "$SCRIPT" asks
  [ "$status" -eq 1 ] || fail "status $status: $output"
  local result
  result="$(grep '^FAIL asks' <<< "$output")"
  contains "$result" "requests.undeclared: expected 0, got 1: POST api.github.com /graphql" || fail "the request is not named: $result"
  not_contains "$result" "info/refs" || fail "a served request is named: $result"
  not_contains "$result" "releases/download" || fail "a forwarded request is named: $result"
}

@test "a request the pin step went on past without an answer is a warning naming it, and the run goes on" {
  FAKE_PIN_MISSED=1 run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "the pin step went on past requests nothing served: the package proxy has not recorded GET registry.npmjs.org/pnpm" ||
    fail "the miss is not named: $output"
  contains "$output" "PASS hello" || fail "the scenario did not run: $output"
}

@test "a missed path with an escaped quote is named whole, not cut at the quote" {
  FAKE_PIN_MISSED=1 FAKE_PIN_MISSED_PATH='/a\"b?c=1' run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" 'the package proxy has not recorded GET registry.npmjs.org/a\"b?c=1' || fail "the path is cut: $output"
}

@test "every ref of the artifact actions the snapshot names is run as the mirrored v4, checked out from the mirror" {
  local upstream="$BATS_TEST_TMPDIR/upstream" pin act
  pin="$(printf '%040d' 7)"
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  # The refs act sees, named where the mirror does not read them (it reads
  # uses: lines alone, and the local upstream has no v7 or v8): the grep
  # that finds them reads every mention.
  printf '# actions/upload-artifact@v7\n# actions/upload-artifact@%s\n# actions/download-artifact@v8\n' "$pin" \
    > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/artifacts.yml"
  WORKFLOWS_INTEGRATION_UPSTREAM="file://$upstream" run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -qx "actions/upload-artifact@v4.6.2 $(git -C "$upstream/actions/upload-artifact" rev-parse HEAD)" "$(the_run)/actions.txt" || fail "upload v4 not mirrored: $(cat "$(the_run)/actions.txt")"
  grep -qx "actions/download-artifact@v4.3.0 $(git -C "$upstream/actions/download-artifact" rev-parse HEAD)" "$(the_run)/actions.txt" || fail "download v4 not mirrored: $(cat "$(the_run)/actions.txt")"
  [ "$(git -C "$(the_run)/hello/repos/actions/upload-artifact.git" config uploadpack.allowAnySHA1InWant)" = true ] ||
    fail "the cell's repositories do not serve a commit by its name, which act's fetch by sha needs once --local-repository is given"
  [ "$(git -C "$(the_run)/substitutes/upload-artifact" rev-parse HEAD)" = "$(git -C "$upstream/actions/upload-artifact" rev-parse v4.6.2)" ] || fail "upload-artifact is not checked out at v4.6.2"
  [ "$(git -C "$(the_run)/substitutes/download-artifact" remote get-url origin)" = "$XDG_CACHE_HOME/shared-workflows-integration/mirror/actions/download-artifact.git" ] ||
    fail "download-artifact is not checked out from the mirror: $(git -C "$(the_run)/substitutes/download-artifact" remote get-url origin)"
  act="$(docker_calls 'run --rm --name' | grep -F -- '-act ')"
  contains "$act" "-v $(the_run)/substitutes:/integration/substitutes:ro" || fail "the substitutes are not mounted: $act"
  contains "$act" "--local-repository actions/upload-artifact@v7=/integration/substitutes/upload-artifact" || fail "v7 not substituted: $act"
  contains "$act" "--local-repository actions/upload-artifact@$pin=/integration/substitutes/upload-artifact" || fail "the pin not substituted: $act"
  contains "$act" "--local-repository actions/download-artifact@v8=/integration/substitutes/download-artifact" || fail "v8 not substituted: $act"
}

@test "a mirror without the artifact substitutes' tags is a setup error, exit 2, naming the action" {
  rm -rf "$BATS_TEST_TMPDIR/upstream/actions/download-artifact"
  upstream_action actions/download-artifact v4.2.0
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "actions/download-artifact@v4.3.0" || fail "the action is not named: $output"
}

# tuf_timestamp EXPIRES - sigstore's TUF timestamp.json recorded in the proxy
# cache, signed to expire at EXPIRES, under the key package-proxy.mjs gives
# GET tuf-repo-cdn.sigstore.dev/timestamp.json with Accept */*.
tuf_timestamp() {
  local cache="$XDG_CACHE_HOME/shared-workflows-integration/proxy" key
  mkdir -p "$cache"
  key="$(printf 'GET tuf-repo-cdn.sigstore.dev/timestamp.json\n*/*' | shasum -a 256 | cut -d' ' -f1)"
  printf '{"status":200,"headers":{}}\n{"signed":{"expires":"%s"}}' "$1" > "$cache/$key"
}

@test "a replay whose recorded sigstore timestamp has expired stops with exit 2 before any cell; a live one and --record go on" {
  tuf_timestamp 2020-01-02T03:04:05Z
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "recorded sigstore metadata expired on 2020-01-02T03:04:05Z; record it again with ARGS=--record-missing" || fail "no expiry message: $output"
  [ -z "$(docker_calls 'run --rm --name' | grep -F -- '-act ')" ] || fail "a cell started: $(stub_calls docker)"
  run bash "$SCRIPT" --record hello
  [ "$status" -eq 0 ] || fail "--record was stopped: $output"
  tuf_timestamp 2999-01-01T00:00:00Z
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "a live timestamp was refused: $output"
}

@test "declared-jobs.json lists the jobs of the caller and of every local workflow it calls, nested; a key naming none fails" {
  local workflows="$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows"
  mkdir -p "$workflows"
  printf 'on: workflow_call\njobs:\n  build:\n    name: Build it\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n' > "$workflows/inner.yml"
  printf 'name: Outer\non: workflow_call\njobs:\n  deep:\n    uses: ./.github/workflows/inner.yml\n' > "$workflows/outer.yml"
  scenario nested $'on: workflow_dispatch\njobs:\n  own:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  call:\n    uses: ./.github/workflows/outer.yml'
  printf '{"jobs": {"own": "skipped", "build": "skipped", "call/Outer/deep": "skipped", "deep/inner.yml/Build it": "skipped", "call/outer.yml/deep": "skipped", "buildx": "skipped"}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/nested/expect.json"
  run bash "$SCRIPT" nested
  [ "$(cat "$(the_run)/nested/declared-jobs.json")" = '{"ids":["own","call","deep","build"],"names":["own","call","Outer","deep","inner.yml","Build it"]}' ] ||
    fail "declared jobs: $(cat "$(the_run)/nested/declared-jobs.json")"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "jobs.buildx: the caller declares no job buildx; it has: own, call, deep, build" || fail "the misspelled key passed: $output"
  contains "$output" "jobs.call/outer.yml/deep: the caller declares no job outer.yml, which the path names" || fail "a named workflow passed under its file name: $output"
  not_contains "$output" "jobs.own:" || fail "a declared key failed: $output"
  # act names a called job CALLING-JOB/WORKFLOW/JOB, WORKFLOW being the called
  # workflow's name:, or its file name when it has none.
  not_contains "$output" "jobs.call/Outer/deep:" || fail "a path through a named workflow failed: $output"
  not_contains "$output" "jobs.deep/inner.yml/Build it:" || fail "a path through an unnamed workflow failed: $output"
}

# host_platform - the platform a scenario without one of its own runs on here.
host_platform() { case "$(uname -m)" in arm64 | aarch64) echo linux/arm64 ;; *) echo linux/amd64 ;; esac; }
# act_call NAME - the fake docker's call that ran scenario NAME's act.
act_call() { docker_calls "run --rm --name $(cell_network "$1")-act"; }
# runner_of NAME - the runner image scenario NAME's act was given.
runner_of() { act_call "$1" | grep -oE 'ubuntu-latest=[^ ]+' | sed 's/^ubuntu-latest=//'; }

@test "a scenario that needs android-sdk runs amd64 with the provisioned SDK mounted at ANDROID_HOME, and asks nothing once it is there" {
  scenario android
  printf '{"set": "slow", "needs": ["android-sdk"], "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/android/expect.json"
  local sdk="$XDG_CACHE_HOME/shared-workflows-integration/android-sdk"
  FAKE_SDK_READY=1 run bash "$SCRIPT" android < /dev/null
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(act_call android)" "--container-architecture linux/amd64" || fail "not amd64: $(act_call android)"
  contains "$(act_call android)" "--container-options --dns 10.0.0.2 -v $sdk:/opt/android-sdk " || fail "the SDK is not mounted: $(act_call android)"
  contains "$(act_call android)" "--env ANDROID_HOME=/opt/android-sdk --env ANDROID_SDK_ROOT=/opt/android-sdk" || fail "ANDROID_HOME is not set: $(act_call android)"
  [[ "$(runner_of android)" =~ ^integration-runner:[0-9a-f]{16}$ ]] || fail "no runner image: $(act_call android)"
  docker_calls "run --rm --platform linux/amd64 -v $sdk:/opt/android-sdk" | grep -q "test -f" || fail "the SDK was not checked: $(stub_calls docker)"
  ! docker_calls "smoke-android-sdk.sh" | grep -q . || fail "a provisioned SDK was provisioned again"
  [ -f "$sdk/.used" ] || fail "the SDK's last use was not stamped for prune-caches.sh"
  traced "$output" "Provision the Android SDK" || fail "not traced: $output"
}

@test "a scenario without android-sdk gets no SDK, no check of it, and the host's platform and runner image" {
  scenario android
  printf '{"needs": ["android-sdk"], "platform": "%s", "jobs": {}}\n' "$(host_platform)" > "$WORKFLOWS_INTEGRATION_SCENARIOS/android/expect.json"
  FAKE_SDK_READY=1 run bash "$SCRIPT" hello android
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(act_call hello)" "--container-architecture $(host_platform)" || fail "hello is not on the host's platform: $(act_call hello)"
  not_contains "$(act_call hello)" "android-sdk" || fail "hello got the SDK: $(act_call hello)"
  not_contains "$(act_call hello)" "ANDROID_HOME" || fail "hello got ANDROID_HOME: $(act_call hello)"
  contains "$(act_call android)" "--container-architecture $(host_platform)" || fail "the scenario's own platform was not kept: $(act_call android)"
  [ "$(runner_of hello)" = "$(runner_of android)" ] || fail "one platform, two runner images: $(runner_of hello) $(runner_of android)"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" hello
  [ "$status" -eq 0 ] || fail "status $status: $output"
  ! docker_calls "/opt/android-sdk" | grep -q . || fail "a run without android-sdk touched the SDK: $(docker_calls /opt/android-sdk)"
}

@test "a scenario's platform picks its jobs' platform and a runner image built for it; any other platform is a setup error" {
  scenario intel
  printf '{"platform": "linux/amd64", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/intel/expect.json"
  scenario arm
  printf '{"platform": "linux/arm64", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/arm/expect.json"
  run bash "$SCRIPT" intel
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(act_call intel)" "--container-architecture linux/amd64" || fail "intel: $(act_call intel)"
  local intel_image="$(runner_of intel)"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  run bash "$SCRIPT" arm
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(act_call arm)" "--container-architecture linux/arm64" || fail "arm: $(act_call arm)"
  [ "$(runner_of arm)" != "$intel_image" ] || fail "amd64 and arm64 share a runner image: $intel_image"
  printf '{"platform": "linux/riscv64", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/arm/expect.json"
  run bash "$SCRIPT" arm
  [ "$status" -eq 2 ] || fail "linux/riscv64 was accepted: $status $output"
  contains "$output" "platform is linux/riscv64" || fail "the platform is not named: $output"
}

@test "a run of scenarios on two platforms is a setup error before any cell, naming the shared toolcache" {
  scenario intel
  printf '{"platform": "linux/amd64", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/intel/expect.json"
  scenario arm
  printf '{"platform": "linux/arm64", "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/arm/expect.json"
  run bash "$SCRIPT" intel arm
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "act-toolcache" || fail "the reason is not named: $output"
  [ -z "$(cell_network intel)$(cell_network arm)" ] || fail "a cell ran"
}

@test "an SDK not yet there is provisioned once agreed, and with nobody to agree the run stops before any cell" {
  scenario android
  printf '{"needs": ["android-sdk"], "jobs": {}}\n' > "$WORKFLOWS_INTEGRATION_SCENARIOS/android/expect.json"
  local sdk="$XDG_CACHE_HOME/shared-workflows-integration/android-sdk"
  run bash "$SCRIPT" android < /dev/null
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "INTEGRATION_ACCEPT_ANDROID_LICENSES=1" || fail "the way to agree is not named: $output"
  ! docker_calls "smoke-android-sdk.sh" | grep -q . || fail "provisioned without agreement"
  [ -z "$(cell_network android)" ] || fail "a cell ran without the SDK"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  INTEGRATION_ACCEPT_ANDROID_LICENSES=1 run bash "$SCRIPT" android < /dev/null
  [ "$status" -eq 0 ] || fail "status $status: $output"
  docker_calls "smoke-android-sdk.sh" | grep -qF -- "-v $sdk:/opt/android-sdk -v $REPO_ROOT/scripts:/workflows-scripts:ro " || fail "not provisioned into the cache: $(docker_calls smoke-android-sdk.sh)"
  contains "$output" "PASS android" || fail "the scenario did not run: $output"
  rm -rf "$WORKFLOWS_INTEGRATION_RUNS"
  INTEGRATION_ACCEPT_ANDROID_LICENSES=1 FAKE_SDK_PROVISION_EXIT=1 run bash "$SCRIPT" android < /dev/null
  [ "$status" -eq 2 ] || fail "a failed provisioning: status $status: $output"
  contains "$output" "rm -rf $sdk starts it over" || fail "the way to start over is not named: $output"
}

@test "each cell runs the permissions resolver over its caller, and its fake GitHub judges writes by it and the job addresses" {
  export FAKE_ACT_BLOCK=1
  run_in_background() { bash "$SCRIPT" hello > "$BATS_TEST_TMPDIR/out" 2>&1; }
  run_in_background &
  local pid=$!
  wait_for 30 "act to start" test -f "$FAKE_STATE/act-started"
  local cell addresses
  cell="$(cell_network hello)"
  addresses="$(the_run)/hello/fakes/job-addresses"
  # A job's container joins the network, then leaves it.
  printf '10.0.0.9 /act-caller-hello-0123\n' > "$FAKE_STATE/address-job-1"
  printf 'job-1\nbroken\n' > "$FAKE_STATE/containers"
  wait_for 30 "the job's address recorded" grep -qx '10.0.0.9 act-caller-hello-0123' "$addresses"
  : > "$FAKE_STATE/containers"
  wait_for 30 "the job's address marked gone" grep -qx '10.0.0.9 -' "$addresses"
  touch "$FAKE_STATE/release"
  wait "$pid" || fail "the run failed: $(cat "$BATS_TEST_TMPDIR/out")"
  [ "$(grep -c '10.0.0.9 act-caller-hello-0123' "$addresses")" -eq 1 ] || fail "recorded more than once: $(cat "$addresses")"
  local calls
  calls="$(cat "$FAKE_STATE/permissions-calls")"
  local wanted='^--caller .*/hello/work/\.github/workflows/hello-[0-9TZ]+-'"$CHECKOUT_ID"'\.yml --repository blinkbitcoin/shared-workflows=.*/hello/work --default read$'
  [[ "$calls" =~ $wanted ]] || fail "the resolver's arguments: $calls"
  [ "$(cat "$(the_run)/hello/fakes/permissions.json")" = '{"jobs":{}}' ] || fail "permissions.json: $(cat "$(the_run)/hello/fakes/permissions.json")"
  contains "$(docker_calls "run -d --name $cell-github")" "--permissions /integration/log/permissions.json --addresses /integration/log/job-addresses" ||
    fail "the cell's fake GitHub does not judge: $(docker_calls "run -d --name $cell-github")"
  contains "$(docker_calls "run -d --name $(the_network)-github")" "--permissions" &&
    fail "the setup cell's fake GitHub judges: $(docker_calls "run -d --name $(the_network)-github")"
  true
}

@test "a caller whose jobs ask for more than their callers grant fails the scenario without act, naming the resolver's error; any other resolver failure is a setup error" {
  FAKE_PERMISSIONS_STATUS=1 run bash "$SCRIPT" hello
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "FAIL hello" || fail "no FAIL line: $output"
  contains "$output" "GitHub would not start the run: the nested job release asks for contents: write, and its caller grants contents: read" ||
    fail "the resolver's error not named: $output"
  [ -z "$(docker_calls 'run --rm --name' | grep -- '-act ' || true)" ] || fail "act ran: $(docker_calls 'run --rm')"
  FAKE_PERMISSIONS_STATUS=2 run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "exited 2" || fail "the setup error does not name the exit: $output"
}

@test "a missing permissions resolver is a setup error naming it, before anything starts" {
  rm "$WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM"
  run bash "$SCRIPT" hello
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "missing $WORKFLOWS_INTEGRATION_PERMISSIONS_PROGRAM, the resolver" || fail "not named: $output"
  [ -z "$(docker_calls 'network create')" ] || fail "a network was created: $(docker_calls 'network create')"
}
