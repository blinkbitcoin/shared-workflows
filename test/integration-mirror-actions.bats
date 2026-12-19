#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/mirror-actions.sh: a mirror of every action the workflows
# use, kept in a cache, and a bare copy of each in the run's repositories for
# the fake GitHub to serve.
#
# git is a fake. A repository it was asked to create is a directory holding
# `refs`, one "SHA REFNAME" line per ref; the real GitHub it stands in for is
# $FAKE_REMOTE/<owner>/<repository>/: `refs` (what ls-remote lists),
# `files/<sha>/<path>` (what `git show` reads at a commit, which a fetch of a
# sha must find) and `resolves` ("WANTED ACTUAL" lines: a sha fetched as WANTED
# arrives as ACTUAL).
#
# Covered: each unique owner/repository@ref fetched once, shallow, whatever path
# or quoting the uses: carries, and copied once per repository into the run's
# repositories; a tag mirrored as a tag and a branch as a branch; a sha pin
# fetched as itself, and one that resolves to another commit failing, naming
# the file and line; a mirror already holding the ref fetching nothing; a local
# use, the shared workflows and a docker:// image never mirrored, the image
# named on stderr; an action's own uses mirrored too, recursively, each once,
# through action.yml or action.yaml, and an action with neither failing; a ref
# that is no tag or branch, a failed fetch and a use with no ref each failing,
# naming the file and line; the run's copy given a main branch for its HEAD;
# the uses of each WORKFLOW given mirrored too, and one that does not exist
# failing; a moved tag or branch kept at its mirrored commit without
# --refresh and fetched again, once per run, with it, the list naming the
# commit either way; a sha pin never fetched again, even with --refresh; and
# the usage error. The shared cache's lock: a second run mirroring the same
# repository at once waiting, saying so, for the first's lock and then fetching
# nothing; a stale lock (its pid gone) cleared; a lock still held after the
# wait, one another run is still clearing (its takeover directory), or a lock
# directory an older run left, failing and naming it and its fix, left in
# place; a wait that is not a number failing; the lock released when a run
# fails; and a new mirror created under a temporary name and renamed whole.

bats_require_minimum_version 1.5.0
load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/mirror-actions.sh"

setup() {
  export CACHE="$BATS_TEST_TMPDIR/cache"
  export REPOS="$BATS_TEST_TMPDIR/repos"
  export FAKE_REMOTE="$BATS_TEST_TMPDIR/remote"
  export WORKFLOWS_INTEGRATION_REPOSITORY="$BATS_TEST_TMPDIR/source"
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows" "$FAKE_REMOTE"
  stub_cmd git - <<'BODY'
dir=""
if [ "$1" = -C ]; then dir="$2"; shift 2; fi
for last; do :; done
# The owner/repository a cache or run repository directory stands for.
key() { local d="${1%.git}"; d="${d#"$CACHE"/}"; printf '%s' "${d#"$REPOS"/}"; }
case "$1" in
  init) mkdir -p "$last" && : > "$last/refs" ;;
  for-each-ref)
    shift 2
    for want; do awk -v r="$want" '$2 == r { print $2 }' "$dir/refs"; done
    ;;
  ls-remote)
    remote="$FAKE_REMOTE/${2#https://github.com/}"
    shift 2
    for want; do awk -v r="$want" '$2 == r { print $1 "\t" $2 }' "$remote/refs" 2>/dev/null; done
    ;;
  fetch)
    # FAKE_FETCH_HOLD, while that file exists, holds the fetch open after
    # marking it begun, as a slow network does.
    if [ -n "${FAKE_FETCH_HOLD:-}" ]; then
      : > "$FAKE_FETCH_HOLD.fetching"
      while [ -e "$FAKE_FETCH_HOLD" ]; do sleep 0.05; done
    fi
    url="${*: -2:1}"
    remote="$FAKE_REMOTE/${url#https://github.com/}"
    spec="${last#+}"
    src="${spec%%:*}"
    sha="$(awk -v r="$src" '$2 == r { print $1 }' "$remote/refs" 2>/dev/null)"
    if [ -z "$sha" ]; then
      sha="$(awk -v r="$src" '$1 == r { print $2 }' "$remote/resolves" 2>/dev/null)"
      [ -n "$sha" ] || sha="$src"
    fi
    [ -d "$remote/files/$sha" ] || { echo "fatal: remote error: upload-pack: not our ref $src" >&2; exit 128; }
    awk -v r="${spec#*:}" '$2 != r' "$dir/refs" > "$dir/refs.new" && mv "$dir/refs.new" "$dir/refs"
    printf '%s %s\n' "$sha" "${spec#*:}" >> "$dir/refs"
    ;;
  rev-parse)
    sha="$(awk -v r="${last%"^{commit}"}" '$2 == r { print $1; exit }' "$dir/refs")"
    [ -n "$sha" ] || exit 1
    printf '%s\n' "$sha"
    ;;
  show)
    cat "$FAKE_REMOTE/$(key "$dir")/files/${2%%:*}/${2#*:}" 2>/dev/null || { echo "fatal: path '${2#*:}' does not exist" >&2; exit 128; }
    ;;
  clone) mkdir -p "$last" && cp "${*: -2:1}/refs" "$last/refs" ;;
  update-ref) printf '%s %s\n' "$3" "$2" >> "$dir/refs" ;;
esac
exit 0
BODY
}

# A test that holds a fetch open releases it however the test ends, so no
# fake is left polling.
teardown() { rm -f "$BATS_TEST_TMPDIR/hold"; }

# sha N - a 40-character commit name made of N.
sha() { printf '%040d\n' "$1"; }

# remote OWNER/REPOSITORY SHA [REFNAME] - the real GitHub has that commit, under
# REFNAME when given.
remote() {
  mkdir -p "$FAKE_REMOTE/$1/files/$2"
  [ -z "${3:-}" ] || printf '%s %s\n' "$2" "$3" >> "$FAKE_REMOTE/$1/refs"
}

# action OWNER/REPOSITORY SHA PATH [TEXT] - the file PATH at that commit; TEXT
# defaults to an action with no uses.
action() {
  local text='runs: {using: node24, main: index.js}'
  [ -z "${4:-}" ] || text="$4"
  mkdir -p "$(dirname "$FAKE_REMOTE/$1/files/$2/$3")"
  printf '%s\n' "$text" > "$FAKE_REMOTE/$1/files/$2/$3"
}

# workflow NAME TEXT - a workflow of the source.
workflow() { printf '%s\n' "$2" > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/$1"; }

# git_calls WORDS - the fake git's calls that contain WORDS.
git_calls() { stub_calls git | grep -F -- "$1" || true; }

# count TEXT - its non-empty lines.
count() { grep -c . <<< "$1" || true; }

@test "each unique owner/repository@ref is fetched once, shallow, and copied once into the run's repositories" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  action actions/checkout "$(sha 1)" action.yml
  remote actions/cache "$(sha 2)" refs/tags/v6
  action actions/cache "$(sha 2)" save/action.yml
  action actions/cache "$(sha 2)" restore/action.yml
  workflow a.yml $'jobs:\n  a:\n    steps:\n      - uses: actions/checkout@v7\n      - uses: actions/cache/save@v6'
  workflow b.yml $'jobs:\n  b:\n    steps:\n      - uses: "actions/checkout@v7" # the same\n      - name: Restore\n        uses: \'actions/cache/restore@v6\''
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "$(printf '%s\n' "${lines[@]}" | env LC_ALL=C sort | paste -sd' ' -)" = "actions/cache@v6 $(sha 2) actions/checkout@v7 $(sha 1)" ] || fail "the list: $output"
  [ "$(count "$(git_calls "fetch -q --no-tags --depth 1 https://github.com/actions/checkout")")" -eq 1 ] || fail "checkout fetched: $(stub_calls git)"
  [ "$(count "$(git_calls "fetch -q --no-tags --depth 1 https://github.com/actions/cache +refs/tags/v6:refs/tags/v6")")" -eq 1 ] || fail "cache fetched: $(stub_calls git)"
  [ "$(count "$(git_calls "clone -q --mirror $CACHE/actions/cache.git $REPOS/actions/cache.git")")" -eq 1 ] || fail "cache copied: $(stub_calls git)"
  [ "$(count "$(git_calls "clone -q --mirror $CACHE/actions/checkout.git $REPOS/actions/checkout.git")")" -eq 1 ] || fail "checkout copied: $(stub_calls git)"
  grep -qF "$(sha 1) refs/tags/v7" "$REPOS/actions/checkout.git/refs" || fail "the run's copy does not hold v7"
}

@test "a branch is mirrored as a branch" {
  remote ruby/setup-ruby "$(sha 3)" refs/heads/v1
  action ruby/setup-ruby "$(sha 3)" action.yml
  workflow a.yml '      - uses: ruby/setup-ruby@v1'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  git_calls "fetch" | grep -qF "+refs/heads/v1:refs/heads/v1" || fail "not fetched as a branch: $(stub_calls git)"
}

@test "a sha pin is fetched as itself, and kept under refs/pins" {
  local pin
  pin="$(sha 7)"
  remote actions/checkout "$pin"
  action actions/checkout "$pin" action.yml
  workflow a.yml "      - uses: actions/checkout@$pin # v7.0.1"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  git_calls fetch | grep -qF "https://github.com/actions/checkout +$pin:refs/pins/$pin" || fail "the pin's fetch: $(stub_calls git)"
  [ -z "$(git_calls ls-remote)" ] || fail "a pin was looked up by name: $(stub_calls git)"
  [ "$output" = "actions/checkout@$pin $pin" ] || fail "the list: $output"
}

@test "a sha pin that resolves to another commit fails, naming the file and line" {
  local pin other
  pin="$(sha 8)"
  other="$(sha 9)"
  remote actions/checkout "$other"
  printf '%s %s\n' "$pin" "$other" > "$FAKE_REMOTE/actions/checkout/resolves"
  workflow a.yml $'jobs:\n  a:\n    steps:\n      - uses: actions/checkout@'"$pin"
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" ".github/workflows/a.yml:4" || fail "the file and line are not named: $output"
  contains "$output" "$other" || fail "the commit it resolved to is not named: $output"
  [ ! -e "$REPOS/actions/checkout.git" ] || fail "the wrong commit was copied for the run"
}

@test "a mirror already holding the ref fetches nothing, and is still copied for the run" {
  remote actions/checkout "$(sha 1)"
  action actions/checkout "$(sha 1)" action.yml
  mkdir -p "$CACHE/actions/checkout.git"
  printf '%s refs/tags/v7\n' "$(sha 1)" > "$CACHE/actions/checkout.git/refs"
  workflow a.yml '      - uses: actions/checkout@v7'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(git_calls fetch)$(git_calls ls-remote)$(git_calls init)" ] || fail "the cache was refreshed: $(stub_calls git)"
  [ -d "$REPOS/actions/checkout.git" ] || fail "not copied for the run"
}

@test "a local use, the shared workflows and a docker image are never mirrored; the image is named on stderr" {
  workflow a.yml $'jobs:\n  a:\n    uses: ./.github/workflows/b.yml\n  c:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@v0\n  d:\n    steps:\n      - uses: ./.workflows/.github/actions/setup\n      - uses: docker://alpine:3.21'
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ -z "$output" ] || fail "something was mirrored: $output"
  [ -z "$(stub_calls git)" ] || fail "git was called: $(stub_calls git)"
  contains "$stderr" "docker://alpine:3.21" || fail "the image is not named: $stderr"
  contains "$stderr" ".github/workflows/a.yml:9" || fail "its file and line are not named: $stderr"
}

@test "a composite action's own uses are mirrored too, recursively, each once" {
  remote org/outer "$(sha 11)" refs/tags/v1
  action org/outer "$(sha 11)" action.yml $'runs:\n  using: composite\n  steps:\n    - uses: org/inner/sub@v2\n    - uses: docker://busybox:1\n    - uses: ./local'
  remote org/inner "$(sha 12)" refs/tags/v2
  action org/inner "$(sha 12)" sub/action.yml $'runs:\n  steps:\n    - uses: org/outer@v1\n    - uses: org/leaf@v3'
  remote org/leaf "$(sha 13)" refs/tags/v3
  action org/leaf "$(sha 13)" action.yaml
  printf '%s\n' '      - uses: org/outer@v1' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/workflows/a.yml"
  mkdir -p "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/actions/setup"
  printf '%s\n' '    - uses: org/inner/sub@v2' > "$WORKFLOWS_INTEGRATION_REPOSITORY/.github/actions/setup/action.yml"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "$(printf '%s\n' "${lines[@]}" | cut -d' ' -f1 | env LC_ALL=C sort | paste -sd' ' -)" = "org/inner@v2 org/leaf@v3 org/outer@v1" ] || fail "the list: $output"
  local repository
  for repository in outer inner leaf; do
    [ "$(count "$(git_calls "fetch -q --no-tags --depth 1 https://github.com/org/$repository ")")" -eq 1 ] || fail "$repository fetched: $(stub_calls git)"
  done
  contains "$stderr" "org/outer@v1:action.yml:5" || fail "the nested image is not named with its file and line: $stderr"
}

@test "an action with neither action.yml nor action.yaml fails, naming it and where it is used" {
  remote org/empty "$(sha 14)" refs/tags/v1
  workflow a.yml '      - uses: org/empty/sub@v1'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "org/empty/sub@v1" || fail "the action is not named: $output"
  contains "$output" "sub/action.yml" || fail "the file looked for is not named: $output"
  contains "$output" ".github/workflows/a.yml:1" || fail "the use is not named: $output"
}

@test "a ref that is no tag or branch fails, naming the use, the file and the line" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  workflow a.yml $'\n      - uses: actions/checkout@v99'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "actions/checkout@v99" || fail "the use is not named: $output"
  contains "$output" ".github/workflows/a.yml:2" || fail "the file and line are not named: $output"
}

@test "a fetch that fails, fails the run, naming the use, the file and the line" {
  local pin
  pin="$(sha 15)"
  workflow a.yml "      - uses: actions/checkout@$pin"
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not fetch actions/checkout@$pin" || fail "the fetch is not named: $output"
  contains "$output" ".github/workflows/a.yml:1" || fail "the file and line are not named: $output"
}

@test "a use with no ref fails, naming the file and line" {
  workflow a.yml '      - uses: actions/checkout'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" ".github/workflows/a.yml:1" || fail "the file and line are not named: $output"
  contains "$output" "actions/checkout" || fail "the use is not named: $output"
}

@test "the run's copy gets a main branch for its HEAD when the mirror has none" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  action actions/checkout "$(sha 1)" action.yml
  workflow a.yml '      - uses: actions/checkout@v7'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  git_calls "-C $REPOS/actions/checkout.git update-ref refs/heads/main $(sha 1)" | grep -q . || fail "no main: $(stub_calls git)"
  git_calls "-C $REPOS/actions/checkout.git symbolic-ref HEAD refs/heads/main" | grep -q . || fail "HEAD not on main: $(stub_calls git)"
}

@test "no arguments exits 2 with the usage" {
  run bash "$SCRIPT" "$CACHE"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "usage: mirror-actions.sh [--refresh] CACHE_DIR REPOS_DIR [WORKFLOW...]" || fail "no usage: $output"
}

# moved REPOSITORY REFNAME SHA - the real GitHub moved REFNAME to SHA.
moved() {
  awk -v r="$2" '$2 != r' "$FAKE_REMOTE/$1/refs" > "$FAKE_REMOTE/$1/refs.new"
  mv "$FAKE_REMOTE/$1/refs.new" "$FAKE_REMOTE/$1/refs"
  remote "$1" "$3" "$2"
  action "$1" "$3" save/action.yml
  action "$1" "$3" restore/action.yml
}

@test "a moved tag or branch stays at its mirrored commit until --refresh fetches it again, once per run" {
  remote actions/cache "$(sha 2)" refs/tags/v6
  action actions/cache "$(sha 2)" save/action.yml
  action actions/cache "$(sha 2)" restore/action.yml
  remote ruby/setup-ruby "$(sha 3)" refs/heads/v1
  action ruby/setup-ruby "$(sha 3)" action.yml
  workflow a.yml $'      - uses: actions/cache/save@v6\n      - uses: actions/cache/restore@v6\n      - uses: ruby/setup-ruby@v1'
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "first run: $status $output $stderr"
  moved actions/cache refs/tags/v6 "$(sha 4)"
  moved ruby/setup-ruby refs/heads/v1 "$(sha 5)"
  action ruby/setup-ruby "$(sha 5)" action.yml
  : > "$(stub_log git)"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "without --refresh: $status $output $stderr"
  [ -z "$(git_calls fetch)$(git_calls ls-remote)" ] || fail "fetched without --refresh: $(stub_calls git)"
  contains "$output" "actions/cache@v6 $(sha 2)" || fail "the kept commit is not listed: $output"
  contains "$output" "ruby/setup-ruby@v1 $(sha 3)" || fail "the kept branch is not listed: $output"
  : > "$(stub_log git)"
  run --separate-stderr bash "$SCRIPT" --refresh "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "with --refresh: $status $output $stderr"
  [ "$(count "$(git_calls "fetch -q --no-tags --depth 1 https://github.com/actions/cache +refs/tags/v6:refs/tags/v6")")" -eq 1 ] || fail "the tag's fetches: $(stub_calls git)"
  [ "$(count "$(git_calls "+refs/heads/v1:refs/heads/v1")")" -eq 1 ] || fail "the branch's fetches: $(stub_calls git)"
  contains "$output" "actions/cache@v6 $(sha 4)" || fail "the moved tag is not listed at its new commit: $output"
  contains "$output" "ruby/setup-ruby@v1 $(sha 5)" || fail "the moved branch is not listed at its new commit: $output"
  grep -qF "$(sha 4) refs/tags/v6" "$REPOS/actions/cache.git/refs" || fail "the run's copy is not at the new commit"
}

@test "a sha pin is never fetched again, even with --refresh" {
  local pin
  pin="$(sha 7)"
  remote actions/checkout "$pin"
  action actions/checkout "$pin" action.yml
  workflow a.yml "      - uses: actions/checkout@$pin"
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "first run: $status $output"
  : > "$(stub_log git)"
  run --separate-stderr bash "$SCRIPT" --refresh "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ -z "$(git_calls fetch)$(git_calls ls-remote)" ] || fail "the pin was fetched again: $(stub_calls git)"
  [ "$output" = "actions/checkout@$pin $pin" ] || fail "the list: $output"
}

@test "the uses of each workflow file given are mirrored too, named by its path" {
  remote org/direct "$(sha 21)" refs/tags/v1
  action org/direct "$(sha 21)" action.yml
  local caller="$BATS_TEST_TMPDIR/other/caller.yml"
  mkdir -p "${caller%/*}"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/direct@v1\n' > "$caller"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS" "$caller"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "$output" = "org/direct@v1 $(sha 21)" ] || fail "the list: $output"
  printf 'jobs:\n  a:\n    steps:\n      - uses: org/direct@v9\n' > "$caller"
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$caller"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$caller:4" || fail "the file and line are not named: $output"
}

@test "a workflow file given that does not exist fails, naming it" {
  run bash "$SCRIPT" "$CACHE" "$REPOS" "$BATS_TEST_TMPDIR/missing.yml"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$BATS_TEST_TMPDIR/missing.yml" || fail "the file is not named: $output"
}

# in_background NAME ARG... - run the script with ARG... in the background,
# its stdout, stderr and status in $BATS_TEST_TMPDIR/NAME.{out,err,status}.
in_background() {
  local name="$1"
  shift
  (
    status=0
    bash "$SCRIPT" "$@" > "$BATS_TEST_TMPDIR/$name.out" 2> "$BATS_TEST_TMPDIR/$name.err" || status=$?
    printf '%s\n' "$status" > "$BATS_TEST_TMPDIR/$name.status"
  ) 3>&- &
}

@test "two runs mirroring the same action at once: the second waits for the first's lock, then fetches nothing" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  action actions/checkout "$(sha 1)" action.yml
  workflow a.yml '      - uses: actions/checkout@v7'
  export FAKE_FETCH_HOLD="$BATS_TEST_TMPDIR/hold"
  : > "$FAKE_FETCH_HOLD"
  in_background first "$CACHE" "$BATS_TEST_TMPDIR/repos-first"
  wait_for 20 "the first run's fetch to begin" test -e "$FAKE_FETCH_HOLD.fetching" || return
  in_background second "$CACHE" "$BATS_TEST_TMPDIR/repos-second"
  wait_for 20 "the second run to wait for the lock" grep -qF "waiting for the lock $CACHE/actions/checkout.git.lock" "$BATS_TEST_TMPDIR/second.err" || return
  [ "$(count "$(git_calls fetch)")" -eq 1 ] || fail "the second run fetched while the first held the lock: $(stub_calls git)"
  rm -f "$FAKE_FETCH_HOLD"
  wait_for 20 "both runs to end" test -e "$BATS_TEST_TMPDIR/first.status" -a -e "$BATS_TEST_TMPDIR/second.status" || return
  [ "$(cat "$BATS_TEST_TMPDIR/first.status")" = 0 ] || fail "the first run: $(cat "$BATS_TEST_TMPDIR/first.err")"
  [ "$(cat "$BATS_TEST_TMPDIR/second.status")" = 0 ] || fail "the second run: $(cat "$BATS_TEST_TMPDIR/second.err")"
  [ "$(cat "$BATS_TEST_TMPDIR/second.out")" = "actions/checkout@v7 $(sha 1)" ] || fail "the second run's list: $(cat "$BATS_TEST_TMPDIR/second.out")"
  [ "$(count "$(git_calls fetch)")" -eq 1 ] || fail "fetched more than once: $(stub_calls git)"
  grep -qF "$(sha 1) refs/tags/v7" "$BATS_TEST_TMPDIR/repos-second/actions/checkout.git/refs" || fail "the second run's copy does not hold v7"
  [ ! -e "$CACHE/actions/checkout.git.lock" ] || fail "the lock was left behind"
}

@test "a stale lock, whose pid is no longer running, is cleared" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  action actions/checkout "$(sha 1)" action.yml
  workflow a.yml '      - uses: actions/checkout@v7'
  local dead
  bash -c 'exit 0' &
  dead=$!
  wait "$dead"
  mkdir -p "$CACHE/actions"
  printf '%s\n' "$dead" > "$CACHE/actions/checkout.git.lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  contains "$stderr" "mirror-actions: clearing the stale lock $CACHE/actions/checkout.git.lock of pid $dead" || fail "the stale lock is not named: $stderr"
  [ "$output" = "actions/checkout@v7 $(sha 1)" ] || fail "the list: $output"
  [ ! -e "$CACHE/actions/checkout.git.lock" ] || fail "the lock was left behind"
}

@test "a lock still held after the wait fails, naming it and its holder, and is left in place" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  workflow a.yml '      - uses: actions/checkout@v7'
  mkdir -p "$CACHE/actions"
  printf '%s\n' "$$" > "$CACHE/actions/checkout.git.lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "the mirror lock $CACHE/actions/checkout.git.lock is still held by pid $$ after 0s" || fail "the lock is not named: $output"
  contains "$output" "remove $CACHE/actions/checkout.git.lock if no run is mirroring" || fail "the fix is not given: $output"
  [ "$(cat "$CACHE/actions/checkout.git.lock")" = "$$" ] || fail "another run's lock was taken away"
  [ -z "$(git_calls fetch)" ] || fail "fetched without the lock: $(stub_calls git)"
}

@test "a stale lock another run is still clearing after the wait fails, naming its takeover, the lock as it was" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  workflow a.yml '      - uses: actions/checkout@v7'
  local dead
  bash -c 'exit 0' &
  dead=$!
  wait "$dead"
  mkdir -p "$CACHE/actions/checkout.git.lock.takeover-$dead"
  printf '%s\n' "$dead" > "$CACHE/actions/checkout.git.lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "the stale mirror lock $CACHE/actions/checkout.git.lock of pid $dead is still being cleared after 0s" || fail "the lock is not named: $output"
  contains "$output" "remove $CACHE/actions/checkout.git.lock.takeover-$dead" || fail "the fix is not given: $output"
  [ "$(cat "$CACHE/actions/checkout.git.lock")" = "$dead" ] || fail "the lock was changed"
  [ -z "$(git_calls fetch)" ] || fail "fetched without the lock: $(stub_calls git)"
}

@test "a lock directory an older run left fails, naming it and its fix" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  workflow a.yml '      - uses: actions/checkout@v7'
  mkdir -p "$CACHE/actions/checkout.git.lock"
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=0 run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "rm -rf $CACHE/actions/checkout.git.lock" || fail "the fix is not given: $output"
  [ -d "$CACHE/actions/checkout.git.lock" ] || fail "the lock was cleared"
}

@test "a lock wait that is not a number fails, naming the variable" {
  WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT=soon run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT" || fail "the variable is not named: $output"
}

@test "a run that fails releases the lock it holds" {
  workflow a.yml '      - uses: actions/checkout@v7'
  run bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ ! -e "$CACHE/actions/checkout.git.lock" ] || fail "the lock was left behind"
}

@test "a new mirror is created under a temporary name and renamed whole" {
  remote actions/checkout "$(sha 1)" refs/tags/v7
  action actions/checkout "$(sha 1)" action.yml
  workflow a.yml '      - uses: actions/checkout@v7'
  mkdir -p "$CACHE/actions/checkout.git.partial.1"
  run --separate-stderr bash "$SCRIPT" "$CACHE" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  git_calls init | grep -qF "$CACHE/actions/checkout.git.partial." || fail "not created under a temporary name: $(stub_calls git)"
  grep -qF "$(sha 1) refs/tags/v7" "$CACHE/actions/checkout.git/refs" || fail "the mirror does not hold v7"
  [ -z "$(find "$CACHE/actions" -maxdepth 1 -name "checkout.git.partial.*" ! -name checkout.git.partial.1)" ] || fail "a temporary mirror was left: $(ls "$CACHE/actions")"
}
