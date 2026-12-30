#!/usr/bin/env bats
load test_helper

# scripts/self/check-release-tested.sh: whether the code of a release passed
# the integration scenarios on main. gh is a fake that answers from JSON files
# through the script's own --jq: merged.json and open.json (gh pr list),
# commit-<sha> and checks-<sha>. The commits are named by their place on main:
# base, then the release commits on top of it.
SCRIPT="$REPO_ROOT/scripts/self/check-release-tested.sh"

setup() {
  require_cmd jq
  export GH_REPO=owner/tools TRIGGER=push FAKE="$BATS_TEST_TMPDIR/fake" GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  mkdir -p "$FAKE"
  : > "$GITHUB_OUTPUT"
  printf '[]' > "$FAKE/merged.json"
  printf '[]' > "$FAKE/open.json"
  stub_cmd gh - <<'EOF'
all="$*" expression=. file=""
case "$all" in
  "pr list "*"--state merged"*) file=merged.json ;;
  "pr list "*"--state open"*) file=open.json ;;
  *"/statuses/"*) exit 0 ;;
  *"/check-runs"*) file="${all#*commits/}"; file="checks-${file%%/*}" ;;
  *"/commits/"*) file="${all#*commits/}"; file="commit-${file%% *}" ;;
  *) echo "unexpected: $all" >&2; exit 9 ;;
esac
while [ "$#" -gt 0 ]; do [ "$1" != --jq ] || expression="$2"; shift; done
[ -f "$FAKE/$file" ] || exit 1
jq -r "$expression" "$FAKE/$file"
EOF
  commit base old '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
  checks base
}

commit() { printf '{"sha":"%s","parents":[{"sha":"%s"}],"files":%s}' "$@" > "$FAKE/commit-$1"; }
# release_commit SHA PARENT - what release-please writes for app-tooling.
release_commit() {
  commit "$1" "$2" '[{"filename":".release-please-manifest.json","patch":"@@\n-a\n+b"},{"filename":"packages/app-tooling/CHANGELOG.md","patch":"@@\n+x"},{"filename":"packages/app-tooling/package.json","patch":"@@ -1,4 +1,4 @@\n {\n-  \"version\": \"0.16.1\",\n+  \"version\": \"0.17.0\",\n   \"type\": \"module\""}]'
  checks "$1"
}
# checks SHA [ID STATUS CONCLUSION SET]... - the check runs on SHA, listed as given.
checks() {
  local sha="$1" rows="" separator=""
  shift
  while [ "$#" -gt 0 ]; do
    rows+="$separator{\"id\":$1,\"status\":\"$2\",\"conclusion\":$([ "$3" = - ] && echo null || echo "\"$3\""),\"name\":\"Scenarios ($4)\"}"
    separator=,
    shift 4
  done
  printf '{"check_runs":[%s,{"id":99,"status":"completed","conclusion":"failure","name":"Checks / CI"}]}' "$rows" | sed 's/\[,/[/' > "$FAKE/checks-$sha"
}
passed() { checks "$1" 1 completed success default 2 completed success slow; }
# merged [NUMBER COMPONENT MERGE]... / open_pr NUMBER HEAD
merged() {
  local rows="" separator=""
  while [ "$#" -gt 0 ]; do
    rows+="$separator{\"number\":$1,\"headRefName\":\"release-please--branches--main--components--$2\",\"mergeCommit\":{\"oid\":\"$3\"}}"
    separator=,
    shift 3
  done
  printf '[%s]' "$rows" > "$FAKE/merged.json"
}
open_pr() { printf '[{"number":%s,"headRefOid":"%s"}]' "$@" > "$FAKE/open.json"; }
output_of() { sed -n "s/^$1=//p" "$GITHUB_OUTPUT"; }
decision() { run bash "$SCRIPT" merged; }

@test "a push with no merged release waiting lets release-please update its PRs" {
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = true ] || fail "release-please is held for nothing: $(cat "$GITHUB_OUTPUT")"
  [ "$(output_of commits)" = "{}" ] || fail "$(cat "$GITHUB_OUTPUT")"
  contains "$(stub_calls gh)" "autorelease: pending" || fail "it does not ask for release-please's own label: $(stub_calls gh)"
}

@test "a finished test run with no release waiting starts nothing: every open release PR would be rebuilt for it" {
  TRIGGER=workflow_run decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = false ] || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "a release on tested code goes at once, and hands on the commit to publish" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = true ] || fail "$output"
  [ "$(output_of commits)" = '{"app-tooling":"m1"}' ] || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "two releases merged one after the other need one tested commit between them" {
  passed base
  release_commit m1 base
  release_commit m2 m1
  merged 8 shared-workflows m2 7 app-tooling m1
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = true ] || fail "$output"
  [ "$(output_of commits | jq -cS .)" = '{"app-tooling":"m1","shared-workflows":"m2"}' ] || fail "$(cat "$GITHUB_OUTPUT")"
}

@test "a release whose tests are running, or have not started, waits without failing" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 in_progress - slow
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = false ] || fail "released before its tests ended: $output"
  contains "$output" "#7" || fail "$output"
  contains "$output" "waits" || fail "$output"
  checks m1
  : > "$GITHUB_OUTPUT"
  decision
  [ "$(output_of go)" = false ] || fail "released without a single test: $output"
}

@test "a release whose own run failed is refused, naming the PR and the set, and nothing goes" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 completed failure slow
  decision
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(output_of go)" = false ] || fail "$(cat "$GITHUB_OUTPUT")"
  contains "$output" "::error::" || fail "no annotation: $output"
  contains "$output" "#7" || fail "$output"
  contains "$output" "slow" || fail "the set is not named: $output"
  contains "$output" "When a release is held back" || fail "no way on is named: $output"
}

@test "a run cut off at its time limit is a failure, and one that is being repeated is not yet" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 completed cancelled slow
  decision
  [ "$status" -eq 1 ] || fail "status $status: $output"
  checks m1 1 completed success default 2 completed cancelled slow 3 queued - slow
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
}

@test "the newest result of a set decides, whatever order GitHub lists them in" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 9 completed success slow 2 completed failure slow
  decision
  [ "$(output_of go)" = true ] || fail "a repeated run that passed does not count: $output"
  checks m1 1 completed success default 10 completed failure slow 2 completed success slow
  decision
  [ "$status" -eq 1 ] || fail "an older pass hides a later failure: $output"
}

@test "a finished result stands while the same code is tested again" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 completed success slow 3 in_progress - slow
  decision
  [ "$(output_of go)" = true ] || fail "$output"
}

@test "a release commit that changes more than versions and changelogs is not covered by the tests before it" {
  passed base
  merged 7 app-tooling m1
  local files
  for files in \
    '[{"filename":"CHANGELOG.md","patch":"@@\n+x"},{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]' \
    '[{"filename":"packages/app-tooling/package.json","patch":"@@\n-  \"version\": \"1\",\n+  \"version\": \"2\",\n+  \"left-pad\": \"1.0.0\","}]' \
    '[{"filename":"packages/app-tooling/package.json"}]' \
    '[{"filename":"test/fixtures/x/CHANGELOG.md","patch":"@@\n+x"}]' \
    '[]'; do
    commit m1 base "$files"
    checks m1
    : > "$GITHUB_OUTPUT"
    decision
    [ "$(output_of go)" = false ] || fail "released on another commit's tests: $files"
  done
}

@test "one waiting release holds the others, since release-please tags all of them at once" {
  passed base
  release_commit m1 base
  commit fix m1 '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
  checks fix
  release_commit m2 fix
  merged 7 app-tooling m1 8 shared-workflows m2
  decision
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(output_of go)" = false ] || fail "$output"
}

@test "an open release PR shows whether the main it is built on has passed" {
  release_commit head base
  open_pr 7 head
  run bash "$SCRIPT" open
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "statuses/head -f state=pending -f context=Release / Tested on main" || fail "$(stub_calls gh)"
  passed base
  run bash "$SCRIPT" open
  contains "$(stub_calls gh)" "statuses/head -f state=success" || fail "$(stub_calls gh)"
  checks base 1 completed failure default 2 completed success slow
  run bash "$SCRIPT" open
  [ "$status" -eq 0 ] || fail "a failed main is the PR's news, not this job's: $output"
  contains "$(stub_calls gh)" "statuses/head -f state=failure" || fail "$(stub_calls gh)"
}

@test "an open release PR somebody added code to is marked failed, whatever main did" {
  passed base
  commit head base '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
  open_pr 7 head
  run bash "$SCRIPT" open
  contains "$(stub_calls gh)" "statuses/head -f state=failure" || fail "$(stub_calls gh)"
  contains "$(stub_calls gh)" "more than versions and changelogs" || fail "$(stub_calls gh)"
}

@test "an answer GitHub does not give is a failure, never a pass" {
  rm "$FAKE/merged.json"
  decision
  [ "$status" -ne 0 ] || fail "passed without the PR list: $output"
  contains "$output" "could not list" || fail "$output"
  merged 7 app-tooling m1
  decision
  [ "$status" -ne 0 ] || fail "passed without the checks: $output"
  contains "$output" "could not read the checks of m1" || fail "$output"
  checks m1
  decision
  [ "$status" -ne 0 ] || fail "passed without the commit: $output"
  contains "$output" "could not read commit m1" || fail "$output"
  release_commit m1 gone
  decision
  [ "$status" -ne 0 ] || fail "passed without the checks before it: $output"
  contains "$output" "could not read the checks of gone" || fail "$output"
  [ -z "$(output_of go | grep true || true)" ] || fail "a release was let through: $(cat "$GITHUB_OUTPUT")"
  open_pr 7 nowhere
  run bash "$SCRIPT" open
  [ "$status" -ne 0 ] || fail "an open PR was judged without its commit: $output"
}

@test "GH_REPO is required, and so is one of the two modes" {
  run env -u GH_REPO bash "$SCRIPT" merged
  [ "$status" -ne 0 ] || fail "ran without a repository"
  contains "$output" "GH_REPO" || fail "$output"
  run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "usage" || fail "$output"
}
