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
# as its hosts; a failed lockfile refresh failing, naming the proxy's log; a
# the patches in the migrations directory applied in name order, after the
# callers are pinned and before the pin program runs, one that does not apply
# failing with exit 2 naming it, and an empty directory changing nothing; a
# template the cache holds not fetched again; a consumer sha upstream does not
# have, a consumer.json without a full sha, a snapshot commit the snapshot does
# not hold and a template that calls no shared workflow, each failing and
# naming it; the environment it needs, each variable named; and the usage
# errors.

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
    ;;
esac
exit 0
BODY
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
  [[ "$args" =~ ^"$REPO_ROOT/packages/app-tooling/bin/fix-tooling-pin.mjs --root /" ]] || fail "node was called with: $args"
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
}

@test "a failed lockfile refresh fails, naming the package proxy's log, and writes no consumer" {
  FAKE_PNPM_FAIL=1 run bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$WORKFLOWS_INTEGRATION_PROXY_LOG" || fail "the proxy's log is not named: $output"
  contains "$output" "pnpm-lock.yaml" || fail "the lockfile is not named: $output"
  [ ! -e "$TARGET" ] || fail "a consumer was written"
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

@test "an empty migrations directory changes nothing" {
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$SNAPSHOT"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  local changed
  changed="$(git -C "$TARGET" diff --name-only "$CONSUMER_SHA" main | sort | tr '\n' ' ')"
  [ "$changed" = ".github/workflows/cd.yaml .github/workflows/ci.yml package.json pnpm-lock.yaml " ] || fail "files changed: $changed"
}
