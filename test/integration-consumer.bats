#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/consumer.sh: the fixture consumer's bare repository, whose
# main is one commit on test/integration/consumer.json's sha that pins
# @blinkbitcoin/app-tooling to the snapshot through the package's own pin
# program.
#
# git and yq are real; the template's GitHub is a local repository reached as
# WORKFLOWS_INTEGRATION_UPSTREAM, and the snapshot a bare repository the test
# builds. docker is a fake that runs the container's command on the host, so
# the corepack, pnpm and (in one case) node it reaches are fakes too: pnpm
# writes the lockfile line a real install would, or fails. The pin program
# itself, fix-tooling-pin, is the real one wherever node is.
#
# Covered: the callers pinned to the snapshot under the snapshot's release
# version, the package and the lockfile at that commit, one commit on the
# consumer sha as main and HEAD, printed; the pin program called from this
# checkout with the callers already at the snapshot; the pin step run in the
# runner image on the run's network with the package proxy and the fake GitHub
# as its hosts; a failed lockfile refresh failing with exit 1, naming the
# proxy's log; docker unable to start the container (125), or the image unable
# to run the command (126, 127), exiting 2 naming that and its fix, for the pin
# step and for the tarball's hash, and never as the step failing; quoted calls
# of the shared workflows pinned too, keeping their quotes;
# the patches in the migrations directory applied in name order, after the
# callers are pinned and before the pin program runs, one that does not apply
# failing with exit 2 naming it, one the template already carries failing
# with exit 2 naming it and the sha, and an empty directory changing nothing;
# a template the cache holds not fetched again; the template's mirror lock
# (scripts/lib/lock.sh) waited for while another run holds it, failing with
# exit 1 naming it and its fix when still held or still being cleared after
# the wait or when it cannot be taken, a stale one cleared, released after
# the fetch and when the run fails, and a wait that is not a number failing;
# the template's tags the
# consumer sha contains published with it (annotated ones as tag objects),
# a later one not, none when it has none, and a cache from before tags were
# fetched fetching them once; a consumer sha upstream does not have, a
# consumer.json without a full sha, a snapshot commit the snapshot does
# not hold and a template that calls no shared workflow, each failing and
# naming it; the environment it needs, each variable named; and the usage
# errors. The kept pin: a miss keeping its commit and snapshot, a hit at the
# same snapshot running nothing, a hit at another snapshot swapping it in (the
# lockfile's tarball integrity hashed from the fake GitHub's tarball, or left
# when there is none) to the commit a full pin gives, an unserved tarball
# failing; each key input (consumer sha, a patch added or changed, the
# snapshot's version and packages/app-tooling, the runner image) missing; an
# entry without its snapshot or commit pinned again; a failed pin keeping
# nothing; WORKFLOWS_INTEGRATION_CONSUMER_REFRESH pinning again; and the entry
# swapped under its lock, one still held failing and keeping the old entry.

bats_require_minimum_version 1.5.0
load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/consumer.sh"
TEMPLATE=blinkbitcoin/react-native-mobile-template
OLD=1111111111111111111111111111111111111111

setup() {
  require_cmd git yq node
  CACHE="$BATS_TEST_TMPDIR/cache"
  REPOS="$BATS_TEST_TMPDIR/repos"
  TARGET="$REPOS/$TEMPLATE.git"
  UPSTREAM="$BATS_TEST_TMPDIR/upstream/$TEMPLATE"
  export WORKFLOWS_INTEGRATION_UPSTREAM="file://$BATS_TEST_TMPDIR/upstream"
  export WORKFLOWS_INTEGRATION_CONSUMER="$BATS_TEST_TMPDIR/consumer.json"
  export WORKFLOWS_INTEGRATION_NETWORK=integration-test-network
  export WORKFLOWS_INTEGRATION_RUNNER_IMAGE=integration-runner:test
  export WORKFLOWS_INTEGRATION_PROXY_ADDRESS=10.0.0.3
  export WORKFLOWS_INTEGRATION_GITHUB_ADDRESS=10.0.0.4
  export WORKFLOWS_INTEGRATION_PROXY_LOG="$BATS_TEST_TMPDIR/fakes/proxy.jsonl"
  MIGRATIONS="$BATS_TEST_TMPDIR/migrations"
  mkdir -p "$MIGRATIONS"
  export WORKFLOWS_INTEGRATION_MIGRATIONS="$MIGRATIONS"

  # The template upstream, calling the shared workflows at an older commit.
  git init -q --initial-branch=main "$UPSTREAM"
  mkdir -p "$UPSTREAM/.github/workflows"
  printf '{\n  "name": "template",\n  "packageManager": "pnpm@12.3.4",\n  "devDependencies": {\n    "@blinkbitcoin/app-tooling": "github:blinkbitcoin/shared-workflows#%s&path:/packages/app-tooling"\n  }\n}\n' "$OLD" > "$UPSTREAM/package.json"
  printf 'lockfileVersion: old\n' > "$UPSTREAM/pnpm-lock.yaml"
  printf 'node_modules/\n' > "$UPSTREAM/.gitignore"
  printf 'jobs:\n  check:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@%s # v0.30.0\n' "$OLD" > "$UPSTREAM/.github/workflows/ci.yml"
  printf 'jobs:\n  web:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/build-web.yml@%s # v0.30.0\n  other:\n    steps:\n      - uses: actions/checkout@v7\n' "$OLD" > "$UPSTREAM/.github/workflows/cd.yaml"
  in_repository "$UPSTREAM" add -A
  in_repository "$UPSTREAM" commit -q -m template
  CONSUMER_SHA="$(git -C "$UPSTREAM" rev-parse HEAD)"
  consumer_json "$TEMPLATE" "$CONSUMER_SHA"
  # Its releases: an annotated tag at the consumer sha, and one on a later
  # commit the consumer sha does not contain.
  in_repository "$UPSTREAM" tag -a v0.10.2 -m v0.10.2
  in_repository "$UPSTREAM" commit -q --allow-empty -m later
  in_repository "$UPSTREAM" tag v0.11.0
  git -C "$UPSTREAM" checkout -q --detach "$CONSUMER_SHA"

  # The snapshot: this repository's release version, in a bare repository.
  local snapshot="$BATS_TEST_TMPDIR/snapshot"
  git init -q "$snapshot"
  printf '{\n  ".": "9.8.7",\n  "packages/app-tooling": "1.2.3"\n}\n' > "$snapshot/.release-please-manifest.json"
  in_repository "$snapshot" add -A
  in_repository "$snapshot" commit -q -m snapshot
  SNAPSHOT="$(git -C "$snapshot" rev-parse HEAD)"
  mkdir -p "$REPOS/blinkbitcoin"
  git clone -q --bare "$snapshot" "$REPOS/blinkbitcoin/shared-workflows.git"

  # docker runs the command after the image on the host, with the container's
  # environment and working directory, so the fakes below are what it reaches.
  stub_cmd docker - <<'BODY'
shift
while [ "$#" -gt 0 ] && [ "$1" != "$WORKFLOWS_INTEGRATION_RUNNER_IMAGE" ]; do
  case "$1" in
    -e) export "${2?}"; shift 2 ;;
    -w) cd "$2" || exit 125; shift 2 ;;
    --rm) shift ;;
    *) shift 2 ;;
  esac
done
[ "$#" -gt 0 ] || { echo "docker: no image" >&2; exit 125; }
# FAKE_DOCKER_STATUS makes docker itself fail, as it does when it cannot run
# the container (125) or the image cannot run the command (126, 127).
[ -z "${FAKE_DOCKER_STATUS:-}" ] || { echo "docker: Cannot connect to the Docker daemon. Is the docker daemon running?" >&2; exit "$FAKE_DOCKER_STATUS"; }
shift
exec "$@"
BODY
  # corepack enable fails, as the real one does, on an install directory that
  # does not exist.
  stub_cmd corepack - <<'BODY'
[ "$1" = enable ] && [ "$2" = --install-directory ] && [ -d "$3" ] || { echo "corepack: no install directory $3" >&2; exit 1; }
BODY
  # pnpm install writes the importer line a real install writes for the
  # package.json's spec; FAKE_PNPM_FAIL makes it fail as an unanswered fetch.
  stub_cmd pnpm - <<'BODY'
case "$1" in
  install)
    if [ -n "${FAKE_PNPM_FAIL:-}" ]; then
      echo "ERR_PNPM_FETCH_599 GET https://registry.npmjs.org/is-number: 599" >&2
      exit 1
    fi
    commit="$(sed -n 's/.*shared-workflows#\([0-9a-f]\{40\}\)&path.*/\1/p' package.json)"
    printf 'lockfileVersion: new\nimporters:\n  .:\n    devDependencies:\n      %s:\n        version: https://codeload.github.com/blinkbitcoin/shared-workflows/tar.gz/%s#path:/packages/app-tooling\n' \
      "'@blinkbitcoin/app-tooling'" "$commit" > pnpm-lock.yaml
    # The tarball's integrity, as the fake curl's tarball hashes to.
    if [ -z "${FAKE_PNPM_NO_INTEGRITY:-}" ]; then
      tarball="https://codeload.github.com/blinkbitcoin/shared-workflows/tar.gz/$commit"
      integrity="$(printf 'tarball of %s' "$tarball" | node -e "$HASH_JS")"
      printf 'packages:\n  x:\n    resolution: {gitHosted: true, integrity: %s, path: /packages/app-tooling, tarball: %s}\n' "$integrity" "$tarball" >> pnpm-lock.yaml
    fi
    ;;
esac
exit 0
BODY
  # The fake GitHub's tarball of a ref, as `curl -fsS URL` fetches it;
  # FAKE_CURL_FAIL makes it fail as an unanswered request.
  stub_cmd curl - <<'BODY'
[ -z "${FAKE_CURL_FAIL:-}" ] || { echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; }
printf 'tarball of %s' "$2"
BODY
  export HASH_JS='const h = require("crypto").createHash("sha512"); process.stdin.on("data", (d) => h.update(d)).on("end", () => console.log("sha512-" + h.digest("base64")))'
}

# in_repository DIR ARG... - git in DIR, with an identity of its own.
in_repository() {
  local dir="$1"
  shift
  git -C "$dir" -c user.name=test -c user.email=test@example.invalid "$@"
}

# consumer_json REPOSITORY SHA - the consumer.json the script reads.
consumer_json() { printf '{ "repository": "%s", "sha": "%s" }\n' "$1" "$2" > "$WORKFLOWS_INTEGRATION_CONSUMER"; }

# at_main PATH - the file at the consumer's main.
at_main() { git -C "$TARGET" show "main:$1"; }

@test "pins the callers, the package and the lockfile to the snapshot, in one commit on the consumer sha" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [[ "$output" =~ ^[0-9a-f]{40}$ ]] || fail "not one commit on stdout: $output"
  [ "$(git -C "$TARGET" rev-parse main)" = "$output" ] || fail "main is not the commit printed"
  [ "$(git -C "$TARGET" symbolic-ref HEAD)" = refs/heads/main ] || fail "HEAD: $(git -C "$TARGET" symbolic-ref HEAD)"
  [ "$(git -C "$TARGET" log -1 --format=%P main)" = "$CONSUMER_SHA" ] || fail "parent: $(git -C "$TARGET" log -1 --format=%P main)"
  [ "$(git -C "$TARGET" rev-list --count main)" -eq 2 ] || fail "not one commit on the template's"
  contains "$(at_main package.json)" "github:blinkbitcoin/shared-workflows#$SNAPSHOT&path:/packages/app-tooling" || fail "package.json: $(at_main package.json)"
  contains "$(at_main pnpm-lock.yaml)" "shared-workflows/tar.gz/$SNAPSHOT#path:/packages/app-tooling" || fail "lockfile: $(at_main pnpm-lock.yaml)"
  contains "$(at_main .github/workflows/ci.yml)" "check.yml@$SNAPSHOT # v9.8.7" || fail "ci.yml: $(at_main .github/workflows/ci.yml)"
  contains "$(at_main .github/workflows/cd.yaml)" "build-web.yml@$SNAPSHOT # v9.8.7" || fail "cd.yaml: $(at_main .github/workflows/cd.yaml)"
  contains "$(at_main .github/workflows/cd.yaml)" "uses: actions/checkout@v7" || fail "another action's use changed: $(at_main .github/workflows/cd.yaml)"
}

@test "the pin program is this checkout's, called with the callers already at the snapshot" {
  stub_cmd node "printf '%s\n' \"\$*\" > '$BATS_TEST_TMPDIR/node-args'; cat \"\$3/.github/workflows/ci.yml\" > '$BATS_TEST_TMPDIR/ci-at-call'"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local args
  args="$(cat "$BATS_TEST_TMPDIR/node-args")"
  [[ "$args" =~ ^"$REPO_ROOT/packages/app-tooling/dist/bin/fix-tooling-pin.mjs --root /" ]] || fail "node was called with: $args"
  contains "$(cat "$BATS_TEST_TMPDIR/ci-at-call")" "check.yml@$SNAPSHOT # v9.8.7" || fail "the callers at the call: $(cat "$BATS_TEST_TMPDIR/ci-at-call")"
}

@test "the pin step runs in the runner image on the run's network, with the proxy and the fake GitHub as its hosts" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local call
  call="$(stub_calls docker)"
  [ "$(grep -c . <<< "$call")" -eq 1 ] || fail "docker calls: $call"
  contains "$call" "run --rm --network integration-test-network" || fail "the network: $call"
  contains "$call" "--user $(id -u):$(id -g)" || fail "the user: $call"
  contains "$call" "--add-host registry.npmjs.org:10.0.0.3" || fail "the registry: $call"
  contains "$call" "--add-host github.com:10.0.0.4" || fail "github.com: $call"
  contains "$call" "--add-host codeload.github.com:10.0.0.4" || fail "codeload: $call"
  contains "$call" "-v $REPO_ROOT:$REPO_ROOT:ro" || fail "this checkout, read-only: $call"
  contains "$call" " integration-runner:test " || fail "the image: $call"
  not_contains "$call" "FETCH_TIMEOUT" || fail "pnpm's own timeout was replaced: $call"
}

@test "WORKFLOWS_INTEGRATION_FETCH_TIMEOUT gives pnpm in the pin step that timeout, under both spellings" {
  WORKFLOWS_INTEGRATION_FETCH_TIMEOUT=1800000 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  contains "$(stub_calls docker)" "-e PNPM_CONFIG_FETCH_TIMEOUT=1800000 -e NPM_CONFIG_FETCH_TIMEOUT=1800000 " || fail "the timeout: $(stub_calls docker)"
}

@test "a WORKFLOWS_INTEGRATION_FETCH_TIMEOUT that is not a number of milliseconds fails before the pin step, naming it" {
  WORKFLOWS_INTEGRATION_FETCH_TIMEOUT=30m run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -ne 0 ] || fail "accepted 30m: $output $stderr"
  contains "$stderr" "WORKFLOWS_INTEGRATION_FETCH_TIMEOUT" || fail "not named: $stderr"
  [ "$(pins)" -eq 0 ] || fail "the pin program ran: $(stub_calls docker)"
}

@test "a failed lockfile refresh fails, naming the package proxy's log, and writes no consumer" {
  FAKE_PNPM_FAIL=1 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$WORKFLOWS_INTEGRATION_PROXY_LOG" || fail "the proxy's log is not named: $output"
  contains "$output" "pnpm-lock.yaml" || fail "the lockfile is not named: $output"
  [ ! -e "$TARGET" ] || fail "a consumer was written"
}

@test "docker unable to start the container exits 2, naming Docker and the image, not the lockfile" {
  FAKE_DOCKER_STATUS=125 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "docker could not start the runner image integration-runner:test on the network integration-test-network for the pin step" || fail "docker is not named: $output"
  contains "$output" "docker info" || fail "the fix is not given: $output"
  contains "$output" "scripts/integration/build-images.sh" || fail "the image's fix is not given: $output"
  ! contains "$output" "could not refresh pnpm-lock.yaml" || fail "named a lockfile failure: $output"
  [ ! -e "$TARGET" ] || fail "a consumer was written"
}

@test "a runner image that cannot run the pin step's command exits 2, naming the image" {
  for code in 126 127; do
    FAKE_DOCKER_STATUS="$code" run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
    [ "$status" -eq 2 ] || fail "$code: status $status: $output"
    contains "$output" "the runner image integration-runner:test could not run the command of the pin step (exit $code" || fail "$code: the image is not named: $output"
    contains "$output" "rebuild it with scripts/integration/build-images.sh" || fail "$code: the fix is not given: $output"
    ! contains "$output" "could not refresh pnpm-lock.yaml" || fail "$code: named a lockfile failure: $output"
  done
}

@test "quoted calls of the shared workflows are pinned too, keeping their quotes" {
  printf '%s\n' 'jobs:' '  a:' "    uses: \"blinkbitcoin/shared-workflows/.github/workflows/check.yml@$OLD\" # v0.30.0" \
    '  b:' "    uses: 'blinkbitcoin/shared-workflows/.github/workflows/build-web.yml@$OLD'" > "$UPSTREAM/.github/workflows/quoted.yml"
  in_repository "$UPSTREAM" add -A
  in_repository "$UPSTREAM" commit -q -m quoted
  consumer_json "$TEMPLATE" "$(git -C "$UPSTREAM" rev-parse HEAD)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local quoted
  quoted="$(at_main .github/workflows/quoted.yml)"
  contains "$quoted" "uses: \"blinkbitcoin/shared-workflows/.github/workflows/check.yml@$SNAPSHOT\" # v9.8.7" || fail "the double-quoted call: $quoted"
  contains "$quoted" "uses: 'blinkbitcoin/shared-workflows/.github/workflows/build-web.yml@$SNAPSHOT' # v9.8.7" || fail "the single-quoted call: $quoted"
  contains "$stderr" ".github/workflows/quoted.yml" || fail "the quoted caller is not named among the pinned: $stderr"
  contains "$(at_main .github/workflows/ci.yml)" "uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@$SNAPSHOT # v9.8.7" || fail "the plain call: $(at_main .github/workflows/ci.yml)"
}

@test "the template's tags the consumer sha contains are published with it, and no later one" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "$(git -C "$TARGET" tag)" = v0.10.2 ] || fail "tags: $(git -C "$TARGET" tag)"
  [ "$(git -C "$TARGET" cat-file -t v0.10.2)" = tag ] || fail "the annotated tag is not a tag object"
  [ "$(git -C "$TARGET" rev-parse 'v0.10.2^{commit}')" = "$CONSUMER_SHA" ] || fail "v0.10.2 is not at the consumer sha"
}

@test "a template without tags publishes main alone" {
  git -C "$UPSTREAM" tag -d v0.10.2 v0.11.0 > /dev/null
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ -z "$(git -C "$TARGET" tag)" ] || fail "tags: $(git -C "$TARGET" tag)"
  [ "$(git -C "$TARGET" rev-parse main)" = "$output" ] || fail "main is not the commit printed"
}

@test "a cache that holds the template without its tags fetches them once" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local mirror="$CACHE/$TEMPLATE.git"
  git -C "$mirror" tag -d v0.10.2 v0.11.0 > /dev/null
  rm "$mirror/tags-fetched"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  contains "$stderr" "with its tags" || fail "the fetch is not said: $stderr"
  [ "$(git -C "$TARGET" tag)" = v0.10.2 ] || fail "tags: $(git -C "$TARGET" tag)"
  rm -rf "$BATS_TEST_TMPDIR/upstream"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "third run, with no upstream: $status $output $stderr"
}

@test "a template the cache holds is not fetched again" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local first="$output"
  rm -rf "$BATS_TEST_TMPDIR/upstream"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run, with no upstream: $status $output $stderr"
  [ "$output" = "$first" ] || fail "the same inputs gave $first, then $output"
}

@test "a consumer sha the template does not have fails, naming it" {
  consumer_json "$TEMPLATE" 2222222222222222222222222222222222222222
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not fetch $TEMPLATE at 2222222222222222222222222222222222222222" || fail "the commit is not named: $output"
  [ ! -e "$CACHE/$TEMPLATE.git.lock" ] || fail "the failed run left the template's mirror lock"
}

# dead_pid - the pid of a process that has ended.
dead_pid() {
  local dead
  bash -c 'exit 0' &
  dead=$!
  wait "$dead"
  printf '%s\n' "$dead"
}

@test "the template's mirror lock held by another run is waited for, said, and taken once it is released" {
  local lock="$CACHE/$TEMPLATE.git.lock"
  mkdir -p "${lock%/*}"
  printf '%s\n' "$$" > "$lock"
  (
    status=0
    WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=20 bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT" > "$BATS_TEST_TMPDIR/run.out" 2> "$BATS_TEST_TMPDIR/run.err" || status=$?
    printf '%s\n' "$status" > "$BATS_TEST_TMPDIR/run.status"
  ) 3>&- &
  wait_for 20 "the run to wait for the lock" grep -qF "consumer: waiting for the lock $lock, held by pid $$" "$BATS_TEST_TMPDIR/run.err" || return
  [ ! -d "$CACHE/$TEMPLATE.git" ] || fail "the mirror was made while another run held its lock"
  rm -f "$lock"
  wait_for 30 "the run to end" test -e "$BATS_TEST_TMPDIR/run.status" || return
  [ "$(cat "$BATS_TEST_TMPDIR/run.status")" = 0 ] || fail "the run: $(cat "$BATS_TEST_TMPDIR/run.err")"
  [ ! -e "$lock" ] || fail "the lock was left behind"
}

@test "the template's mirror lock still held after the wait fails with exit 1, naming it and its fix, fetching nothing" {
  local lock="$CACHE/$TEMPLATE.git.lock"
  mkdir -p "${lock%/*}"
  printf '%s\n' "$$" > "$lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "the template's mirror lock $lock is still held by pid $$ after 0s" || fail "the lock is not named: $output"
  contains "$output" "remove $lock if no run is fetching the template" || fail "the fix is not given: $output"
  [ "$(cat "$lock")" = "$$" ] || fail "another run's lock was taken away"
  [ ! -d "$CACHE/$TEMPLATE.git" ] || fail "the mirror was made without the lock"
}

@test "a stale template mirror lock is cleared, the run goes on, and its lock is released" {
  local lock="$CACHE/$TEMPLATE.git.lock" dead
  dead="$(dead_pid)"
  mkdir -p "${lock%/*}"
  printf '%s\n' "$dead" > "$lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  contains "$stderr" "consumer: clearing the stale lock $lock of pid $dead" || fail "the stale lock is not named: $stderr"
  [ -z "$(find "${lock%/*}" -name "${lock##*/}*")" ] || fail "the lock, its takeover or a pid file was left: $(ls -a "${lock%/*}")"
}

@test "a stale template mirror lock still being cleared after the wait fails with exit 1, naming its takeover" {
  local lock="$CACHE/$TEMPLATE.git.lock" dead
  dead="$(dead_pid)"
  mkdir -p "$lock.takeover-$dead"
  printf '%s\n' "$dead" > "$lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "the stale template mirror lock $lock of pid $dead is still being cleared after 0s" || fail "the lock is not named: $output"
  contains "$output" "remove $lock.takeover-$dead" || fail "the fix is not given: $output"
  [ "$(cat "$lock")" = "$dead" ] || fail "the lock was changed"
}

@test "a template mirror lock that cannot be taken fails with exit 1, naming why" {
  mkdir -p "$CACHE/$TEMPLATE.git.lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "rm -rf $CACHE/$TEMPLATE.git.lock" || fail "the fix is not given: $output"
}

@test "a lock wait that is not a number fails, naming the variable" {
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=soon run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT" || fail "the variable is not named: $output"
}

@test "a consumer.json without a full sha fails, naming the file" {
  consumer_json "$TEMPLATE" main
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$WORKFLOWS_INTEGRATION_CONSUMER" || fail "the file is not named: $output"
}

@test "a snapshot commit the snapshot does not hold fails, naming it" {
  run bash "$SCRIPT" "$CACHE" "$REPOS" 3333333333333333333333333333333333333333
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" 3333333333333333333333333333333333333333 || fail "the commit is not named: $output"
}

@test "a template that calls no shared workflow fails, naming it" {
  printf 'jobs: {}\n' > "$UPSTREAM/.github/workflows/ci.yml"
  printf 'jobs: {}\n' > "$UPSTREAM/.github/workflows/cd.yaml"
  in_repository "$UPSTREAM" commit -q -am "no calls"
  consumer_json "$TEMPLATE" "$(git -C "$UPSTREAM" rev-parse HEAD)"
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "calls no shared workflow" || fail "the reason is not given: $output"
  [ -z "$(stub_calls docker)" ] || fail "the pin program ran"
}

@test "every missing environment variable is named at once" {
  unset WORKFLOWS_INTEGRATION_NETWORK WORKFLOWS_INTEGRATION_RUNNER_IMAGE WORKFLOWS_INTEGRATION_PROXY_ADDRESS \
    WORKFLOWS_INTEGRATION_GITHUB_ADDRESS WORKFLOWS_INTEGRATION_PROXY_LOG
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  local name
  for name in NETWORK RUNNER_IMAGE PROXY_ADDRESS GITHUB_ADDRESS PROXY_LOG; do
    contains "$output" "WORKFLOWS_INTEGRATION_$name" || fail "WORKFLOWS_INTEGRATION_$name is not named: $output"
  done
}

@test "a missing argument, or a snapshot that is not a full sha, exits 2 with the usage" {
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "usage: consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA" || fail "no usage: $output"
  run bash "$SCRIPT" "$CACHE" "$REPOS" main
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "usage: consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA" || fail "no usage: $output"
}

# write_patch NAME BEFORE AFTER - a patch in the migrations directory turning
# notes.txt from BEFORE into AFTER (printf formats), made by git itself.
write_patch() {
  local dir="$BATS_TEST_TMPDIR/patch-work"
  rm -rf "$dir"
  git init -q "$dir"
  # shellcheck disable=SC2059
  printf "$2" > "$dir/notes.txt"
  in_repository "$dir" add -A
  in_repository "$dir" commit -q -m before
  # shellcheck disable=SC2059
  printf "$3" > "$dir/notes.txt"
  git -C "$dir" diff > "$MIGRATIONS/$1"
}

@test "every patch in the migrations directory is applied in name order, before the pin program runs" {
  printf 'first\n' > "$UPSTREAM/notes.txt"
  in_repository "$UPSTREAM" add -A
  in_repository "$UPSTREAM" commit -q -m notes
  consumer_json "$TEMPLATE" "$(git -C "$UPSTREAM" rev-parse HEAD)"
  # 0002 starts from what 0001 leaves, so it only applies after it.
  write_patch 0002-third.patch 'first\nsecond\n' 'first\nsecond\nthird\n'
  write_patch 0001-second.patch 'first\n' 'first\nsecond\n'
  stub_cmd node "cat \"\$3/notes.txt\" > '$BATS_TEST_TMPDIR/notes-at-call'"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "$(cat "$BATS_TEST_TMPDIR/notes-at-call")" = "$(printf 'first\nsecond\nthird')" ] || fail "at the pin program: $(cat "$BATS_TEST_TMPDIR/notes-at-call")"
  [ "$(at_main notes.txt)" = "$(printf 'first\nsecond\nthird')" ] || fail "at main: $(at_main notes.txt)"
}

@test "a patch that does not apply exits 2, naming it, and the pin program does not run" {
  printf 'not a patch\n' > "$MIGRATIONS/0001-broken.patch"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 2 ] || fail "status $status: $output $stderr"
  contains "$stderr" "0001-broken.patch" || fail "the patch is not named: $stderr"
  [ -z "$(stub_calls docker)" ] || fail "the pin program ran"
  [ ! -e "$TARGET" ] || fail "a consumer was written"
}

@test "a patch the template already carries exits 2, naming the patch and the sha, and the pin program does not run" {
  printf 'first\nsecond\n' > "$UPSTREAM/notes.txt"
  in_repository "$UPSTREAM" add -A
  in_repository "$UPSTREAM" commit -q -m notes
  consumer_json "$TEMPLATE" "$(git -C "$UPSTREAM" rev-parse HEAD)"
  write_patch 0001-second.patch 'first\n' 'first\nsecond\n'
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 2 ] || fail "status $status: $output $stderr"
  contains "$stderr" "already carries 0001-second.patch" || fail "the patch is not named: $stderr"
  contains "$stderr" "$(git -C "$UPSTREAM" rev-parse HEAD)" || fail "the sha is not named: $stderr"
  contains "$stderr" "delete it from test/integration/consumer-migrations/ and its README row" || fail "no fix: $stderr"
  [ -z "$(stub_calls docker)" ] || fail "the pin program ran"
}

@test "an empty migrations directory changes nothing" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local changed
  changed="$(git -C "$TARGET" diff --name-only "$CONSUMER_SHA" main | sort | tr '\n' ' ')"
  [ "$changed" = ".github/workflows/cd.yaml .github/workflows/ci.yml package.json pnpm-lock.yaml " ] || fail "files changed: $changed"
}

# new_snapshot PATH CONTENT - commit CONTENT as PATH on the snapshot, push it to
# the snapshot repository and print the new commit.
new_snapshot() {
  local snapshot="$BATS_TEST_TMPDIR/snapshot"
  mkdir -p "$(dirname "$snapshot/$1")"
  printf '%s\n' "$2" > "$snapshot/$1"
  in_repository "$snapshot" add -A
  in_repository "$snapshot" commit -q -m "$1"
  git -C "$snapshot" push -q "$REPOS/blinkbitcoin/shared-workflows.git" HEAD:refs/heads/main
  git -C "$snapshot" rev-parse HEAD
}

# kept - the cache entries the script keeps, one per line.
kept() { find "$CACHE/pinned" -mindepth 1 -maxdepth 1 2> /dev/null | env LC_ALL=C sort; }

# pins - how many times the pin program's container ran.
pins() { stub_calls docker | grep -c 'fix-tooling-pin' || true; }

@test "a miss pins and keeps the pinned commit, with its snapshot, for the next run" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local entries
  entries="$(kept)"
  [ "$(grep -c . <<< "$entries")" -eq 1 ] || fail "kept: $entries"
  [ "$(cat "$entries/snapshot")" = "$SNAPSHOT" ] || fail "kept snapshot: $(cat "$entries/snapshot")"
  [ "$(git -C "$entries" rev-parse main)" = "$output" ] || fail "kept commit: $(git -C "$entries" rev-parse main)"
  [ "$(pins)" -eq 1 ] || fail "pins: $(stub_calls docker)"
}

@test "a hit at the same snapshot runs nothing and gives the same commit" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local first="$output"
  rm -rf "$TARGET"
  : > "$(stub_log docker)"
  FAKE_PNPM_FAIL=1 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  [ "$output" = "$first" ] || fail "the hit gave $output, the pin $first"
  [ "$(git -C "$TARGET" rev-parse main)" = "$first" ] || fail "main is not the kept commit"
  [ -z "$(stub_calls docker)" ] || fail "docker ran on a hit: $(stub_calls docker)"
  contains "$stderr" "reusing the pin" || fail "the hit is not said: $stderr"
}

@test "a hit stamps the kept pin with now, its last use for prune-caches.sh; one it cannot stamp is warned about and still reused" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local entry
  entry="$(kept)"
  touch -t 202601010000 "$entry"
  rm -rf "$TARGET"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  [ -n "$(find "$entry" -maxdepth 0 -mmin -5)" ] || fail "the reused pin was not stamped"
  rm -rf "$TARGET"
  stub_cmd touch 'exit 1'
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "an unstamped hit failed: $status $output $stderr"
  contains "$stderr" "::warning::could not stamp the kept pin $entry" || fail "no warning: $stderr"
}

@test "a hit at another snapshot swaps it in, integrity included, and gives the commit a full pin gives" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local second
  second="$(new_snapshot README.md "another edit")"
  : > "$(stub_log docker)"
  FAKE_PNPM_FAIL=1 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$second"
  [ "$status" -eq 0 ] || fail "the hit: $status $output $stderr"
  local hit="$output"
  [ "$(pins)" -eq 0 ] || fail "the pin program ran on a hit: $(stub_calls docker)"
  [ "$(stub_calls docker | grep -c 'tar.gz/'"$second")" -eq 1 ] || fail "the tarball was not hashed once: $(stub_calls docker)"
  ! at_main pnpm-lock.yaml | grep -q "$SNAPSHOT" || fail "the kept snapshot is left: $(at_main pnpm-lock.yaml)"
  contains "$(at_main .github/workflows/ci.yml)" "check.yml@$second # v9.8.7" || fail "ci.yml: $(at_main .github/workflows/ci.yml)"
  # A full pin at the new snapshot, in a cache of its own, gives the same commit.
  run --separate-stderr bash "$SCRIPT" "$BATS_TEST_TMPDIR/cold" "$REPOS" "$second"
  [ "$status" -eq 0 ] || fail "the full pin: $status $output $stderr"
  [ "$output" = "$hit" ] || fail "the hit gave $hit, a full pin $output: $(git -C "$TARGET" show main -- pnpm-lock.yaml)"
}

@test "a kept lockfile with no integrity for the tarball swaps the commit only, fetching nothing" {
  FAKE_PNPM_NO_INTEGRITY=1 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local second
  second="$(new_snapshot README.md "another edit")"
  : > "$(stub_log docker)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$second"
  [ "$status" -eq 0 ] || fail "the hit: $status $output $stderr"
  [ -z "$(stub_calls docker)" ] || fail "docker ran: $(stub_calls docker)"
  contains "$(at_main pnpm-lock.yaml)" "tar.gz/$second#path" || fail "lockfile: $(at_main pnpm-lock.yaml)"
}

@test "a hit whose tarball the fake GitHub does not serve fails, naming it" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local second
  second="$(new_snapshot README.md "another edit")"
  FAKE_CURL_FAIL=1 run bash "$SCRIPT" "$CACHE" "$REPOS" "$second"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not fetch the snapshot's tarball from the fake GitHub" || fail "the reason is not given: $output"
}

@test "docker unable to start the container that hashes the tarball exits 2, naming Docker, not the tarball" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local second
  second="$(new_snapshot README.md "another edit")"
  FAKE_DOCKER_STATUS=125 run bash "$SCRIPT" "$CACHE" "$REPOS" "$second"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "docker could not start the runner image integration-runner:test on the network integration-test-network for hashing the snapshot's tarball" || fail "docker is not named: $output"
  ! contains "$output" "could not fetch the snapshot's tarball" || fail "named the tarball as unserved: $output"
}

# misses_after SETUP... - pin once, run SETUP, pin again: the second must pin
# (the program runs) and keep a second entry.
misses_after() {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  "$@"
  : > "$(stub_log docker)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  [ "$(pins)" -eq 1 ] || fail "the pin program did not run after $*: $(stub_calls docker)"
  [ "$(kept | grep -c .)" -eq 2 ] || fail "kept after $*: $(kept)"
}

another_consumer_sha() {
  printf 'more\n' > "$UPSTREAM/more.txt"
  in_repository "$UPSTREAM" add -A
  in_repository "$UPSTREAM" commit -q -m more
  consumer_json "$TEMPLATE" "$(git -C "$UPSTREAM" rev-parse HEAD)"
}
# new_file_patch NAME CONTENT - a patch in the migrations directory creating
# added.txt holding CONTENT, made by git itself.
new_file_patch() {
  local dir="$BATS_TEST_TMPDIR/patch-work"
  rm -rf "$dir"
  git init -q "$dir"
  printf '%s\n' "$2" > "$dir/added.txt"
  git -C "$dir" add -N added.txt
  git -C "$dir" diff > "$MIGRATIONS/$1"
}
another_patch() { new_file_patch 0001-added.patch added; }
another_version() { SNAPSHOT="$(new_snapshot .release-please-manifest.json '{ ".": "9.8.8" }')"; }
another_package() { SNAPSHOT="$(new_snapshot packages/app-tooling/package.json '{ "version": "1.2.4" }')"; }
another_image() { export WORKFLOWS_INTEGRATION_RUNNER_IMAGE=integration-runner:other; }

@test "another consumer sha misses" { misses_after another_consumer_sha; }
@test "another patch misses" { misses_after another_patch; }
@test "another version of the snapshot misses" { misses_after another_version; }
@test "another packages/app-tooling in the snapshot misses" { misses_after another_package; }
@test "another runner image misses" { misses_after another_image; }

@test "a patch whose content changes misses" {
  new_file_patch 0001-added.patch added
  misses_after new_file_patch 0001-added.patch "added, then changed"
}

@test "an entry without its snapshot is not a hit, and is pinned again" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local entry
  entry="$(kept)"
  rm "$entry/snapshot"
  : > "$(stub_log docker)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  [ "$(pins)" -eq 1 ] || fail "the pin program did not run: $(stub_calls docker)"
  contains "$stderr" "is not whole" || fail "the partial entry is not named: $stderr"
  [ "$(cat "$entry/snapshot")" = "$SNAPSHOT" ] || fail "the entry was not written again"
}

@test "an entry whose commit is missing is not a hit" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  local entry
  entry="$(kept)"
  git -C "$entry" update-ref -d refs/heads/main
  : > "$(stub_log docker)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "second run: $status $output $stderr"
  [ "$(pins)" -eq 1 ] || fail "the pin program did not run: $(stub_calls docker)"
}

@test "a failed pin keeps nothing" {
  FAKE_PNPM_FAIL=1 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ -z "$(kept)" ] || fail "kept: $(kept)"
}

@test "WORKFLOWS_INTEGRATION_CONSUMER_REFRESH pins again and replaces the entry" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  : > "$(stub_log docker)"
  WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "refresh: $status $output $stderr"
  [ "$(pins)" -eq 1 ] || fail "the pin program did not run: $(stub_calls docker)"
  [ "$(kept | grep -c .)" -eq 1 ] || fail "kept: $(kept)"
  ! contains "$stderr" "reusing the pin" || fail "a refresh reused the pin: $stderr"
}

@test "the kept pin is swapped under its lock: one still held fails with exit 1, naming it, and keeps the old entry" {
  local entry lock
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  entry="$(kept)"
  [ -d "$entry" ] || fail "no kept entry: $entry"
  lock="$entry.lock"
  printf '%s\n' "$$" > "$lock"
  WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output $stderr"
  contains "$stderr" "the kept pin's lock $lock is still held by pid $$ after 0s" || fail "the lock is not named: $stderr"
  [ "$(cat "$lock")" = "$$" ] || fail "another run's lock was taken away"
  [ -f "$entry/snapshot" ] || fail "the old entry was not kept whole"
  rm -f "$lock"
  WORKFLOWS_INTEGRATION_CONSUMER_REFRESH=1 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "after release: $status $output $stderr"
  [ "$(kept)" = "$entry" ] || fail "the swap left more than the entry: $(kept)"
  [ ! -e "$entry/${entry##*/}" ] || fail "the new entry landed inside the old one"
}

# The package's platform-versions test has a copy of the template's
# app.config.ts as a fixture; it moves with consumer.json's pin. Checked here
# because a package test reads nothing outside its package.
@test "the platform-versions fixture is a copy of the template at the commit consumer.json pins" {
  local sha fixture="$REPO_ROOT/packages/app-tooling/test/fixtures/platform-versions-types/template-app.config.ts"
  sha="$(yq -p json -o json -r '.sha' "$REPO_ROOT/test/integration/consumer.json")"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || fail "consumer.json pins no full sha: $sha"
  [ "$(sed -n 2p "$fixture" | cut -d, -f1)" = "// $sha" ] ||
    fail "template-app.config.ts names a commit other than $sha: copy app.config.ts from the template at that commit, with test/integration/consumer-migrations/0001 applied"
  [ "$(sed -n 1p "$fixture")" = "// A copy of blinkbitcoin/react-native-mobile-template's app.config.ts at" ] ||
    fail "template-app.config.ts does not open by naming the template: $(sed -n 1p "$fixture")"
}
