#!/usr/bin/env bats
load test_helper

# scripts/self/check-release-tested.sh: self-release.yml's first job. A merged
# release PR release-please has not tagged yet is released only when the code it
# merged passed every integration set. gh is a fake that answers from files:
# prs.json, tree-<sha> and checks-<sha> (completed_at, conclusion, name).
SCRIPT="$REPO_ROOT/scripts/self/check-release-tested.sh"

setup() {
  export GH_REPO=owner/tools FAKE="$BATS_TEST_TMPDIR/fake"
  mkdir -p "$FAKE"
  stub_cmd gh - <<'EOF'
all="$*"
case "$all" in
  "pr list "*) [ -f "$FAKE/prs.json" ] || exit 1; cat "$FAKE/prs.json" ;;
  *"/git/commits/"*) sha="${all#*git/commits/}"; cat "$FAKE/tree-${sha%% *}" ;;
  *"/check-runs"*) sha="${all#*commits/}"; cat "$FAKE/checks-${sha%%/*}" ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
EOF
}

# release NUMBER COMPONENT HEAD MERGE - one merged, untagged release PR.
release() {
  printf '[{"number":%s,"headRefName":"release-please--branches--main--components--%s","headRefOid":"%s","mergeCommit":{"oid":"%s"}}]' "$@" > "$FAKE/prs.json"
}
tree() { printf '%s\n' "$2" > "$FAKE/tree-$1"; }
checks() { local sha="$1"; shift; printf '%s\n' "$@" > "$FAKE/checks-$sha"; }
row() { printf '%s\t%s\t%s' "$@"; }

@test "with no merged release PR waiting for its tag there is nothing to hold back" {
  printf '[]' > "$FAKE/prs.json"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "no release is waiting" || fail "$output"
  contains "$(stub_calls gh)" "autorelease: pending" || fail "it does not ask for release-please's own label: $(stub_calls gh)"
}

@test "a release whose PR merged the same code that passed both sets goes ahead" {
  release 7 shared-workflows head merge
  tree head T1; tree merge T1
  checks merge ""
  checks head "$(row 2026-01-01T01:00:00Z success 'Integration / Scenarios (default)')" "$(row 2026-01-01T01:30:00Z success 'Integration / Scenarios (slow)')"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "#7" || fail "$output"
}

@test "the merge commit's own run counts too, started by hand under the workflow's own job names" {
  release 7 app-tooling head merge
  tree head T0; tree merge T1
  checks merge "$(row 2026-01-01T01:00:00Z success 'Scenarios (default)')" "$(row 2026-01-01T01:30:00Z success 'Scenarios (slow)')"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
}

@test "a failed set holds the release back, naming the PR, the set and how to try again" {
  release 7 shared-workflows head merge
  tree head T1; tree merge T1
  checks merge ""
  checks head "$(row 2026-01-01T01:00:00Z success 'Integration / Scenarios (default)')" "$(row 2026-01-01T01:30:00Z failure 'Integration / Scenarios (slow)')"
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "::error::" || fail "no annotation: $output"
  contains "$output" "#7" || fail "the PR is not named: $output"
  contains "$output" "slow: failure" || fail "the set is not named: $output"
  not_contains "$output" "default: " || fail "the set that passed is blamed: $output"
  contains "$output" "git push origin merge:refs/heads/scratch/release-7" || fail "no way to test that commit: $output"
  contains "$output" "gh workflow run self-integration.yml --repo owner/tools --ref scratch/release-7" || fail "no way to start the run: $output"
}

@test "a set that never ran, is still running or was skipped holds the release back" {
  release 7 shared-workflows head merge
  tree head T1; tree merge T1
  checks merge ""
  checks head "$(row 2026-01-01T01:00:00Z success 'Integration / Scenarios (default)')"
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "slow: no result" || fail "$output"
  contains "$(stub_calls gh)" 'select(.status == "completed" and .conclusion != "skipped")' || fail "running and skipped checks are read as results: $(stub_calls gh)"
}

@test "the newest result of a set decides, whatever order GitHub lists them in" {
  release 7 shared-workflows head merge
  tree head T1; tree merge T1
  checks merge ""
  local d="Integration / Scenarios (default)" s="Integration / Scenarios (slow)"
  checks head "$(row 2026-01-01T05:00:00Z success "$s")" "$(row 2026-01-01T01:00:00Z failure "$s")" "$(row 2026-01-01T01:00:00Z success "$d")"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "a later pass does not count: $output"
  checks head "$(row 2026-01-01T05:00:00Z failure "$s")" "$(row 2026-01-01T01:00:00Z success "$s")" "$(row 2026-01-01T01:00:00Z success "$d")"
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "an older pass hides a later failure: $output"
}

@test "a PR that passed on other code than it merged is held back" {
  release 7 shared-workflows head merge
  tree head T0; tree merge T1
  checks merge ""
  checks head "$(row 2026-01-01T01:00:00Z success 'Integration / Scenarios (default)')" "$(row 2026-01-01T01:30:00Z success 'Integration / Scenarios (slow)')"
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "not the code it merged" || fail "$output"
}

@test "story-contract and shard-runner are released without the scenarios, which use neither" {
  for component in story-contract shard-runner; do
    release 8 "$component" head merge
    run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "$component: status $status: $output"
    contains "$output" "$component" || fail "$output"
  done
  not_contains "$(stub_calls gh)" "check-runs" || fail "their checks were read for nothing"
}

@test "one untested release among several stops them all, and every one is judged" {
  printf '[{"number":7,"headRefName":"x--components--shared-workflows","headRefOid":"a","mergeCommit":{"oid":"b"}},{"number":9,"headRefName":"x--components--app-tooling","headRefOid":"c","mergeCommit":{"oid":"d"}}]' > "$FAKE/prs.json"
  for sha in a b c d; do tree "$sha" T1; checks "$sha" ""; done
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "#7" || fail "$output"
  contains "$output" "#9" || fail "$output"
}

@test "an answer GitHub does not give is a failure, never a pass" {
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed without the PR list: $output"
  contains "$output" "could not list" || fail "$output"
  release 7 shared-workflows head merge
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed without the checks: $output"
  contains "$output" "could not read the checks" || fail "$output"
  checks merge ""
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed without the code to compare: $output"
  contains "$output" "could not read the code" || fail "$output"
  tree merge T1; tree head T1
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed without the PR's checks: $output"
  contains "$output" "could not read the checks of head" || fail "$output"
}

@test "GH_REPO is required" {
  unset GH_REPO
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "ran without a repository"
  contains "$output" "GH_REPO" || fail "$output"
}
