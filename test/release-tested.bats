#!/usr/bin/env bats
load test_helper

# scripts/self/release-tested.sh: a merged release PR is tagged once its code
# passed the integration scenarios on main, and not before. gh is a fake that
# answers from JSON files through the script's own --jq: MERGED and OPEN (the
# release PRs), commit-<sha>, checks-<sha>, and manifest; the branches and tags
# it is asked to make are lines in branches and tags. The commits are named by
# their place on main: base, then the release commits on top of it.
SCRIPT="$REPO_ROOT/scripts/self/release-tested.sh"

setup() {
  require_cmd jq
  cd "$REPO_ROOT" || return 1
  export GH_REPO=owner/tools FAKE="$BATS_TEST_TMPDIR/fake" GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  mkdir -p "$FAKE"
  : > "$GITHUB_OUTPUT"
  : > "$FAKE/branches"
  : > "$FAKE/tags"
  printf '{".":"0.36.0","packages/app-tooling":"0.17.0"}' > "$FAKE/manifest"
  stub_cmd gh - <<'EOF'
all="$*" expression=. file="" ref="" sha=""
for word in "$@"; do
  case "$word" in ref=*) ref="${word#ref=}" ;; sha=*) sha="${word#sha=}" ;; esac
done
case "$all" in *"${FAKE_FAILS:-nothing fails}"*) echo "HTTP 500" >&2; exit 1 ;; esac
case "$all" in
  *"states: MERGED"*) file=MERGED ;;
  *"states: OPEN"*) file=OPEN ;;
  *"/statuses/"* | "workflow run "* | "pr edit "*) exit 0 ;;
  *"-X DELETE"*) exit 0 ;;
  *"/git/refs -f "*) echo "$ref $sha" >> "$FAKE/branches"; exit 0 ;;
  *"self-publish.yml/runs?branch="*) cat "$FAKE/published" 2> /dev/null || echo 0; exit 0 ;;
  *"/matching-refs/"*)
    { cat "$FAKE/branches"; sed 's|^|refs/tags/|' "$FAKE/tags"; } |
      jq -Rn '[inputs | split(" ") | {ref: .[0], object: {sha: .[1]}}]' > "$FAKE/refs.json"
    file=refs.json ;;
  "release create "*)
    while [ "$#" -gt 0 ]; do
      case "$1" in --target) echo "$tag $2" >> "$FAKE/tags" ;; --notes) printf '%s\n' "$2" > "$FAKE/notes" ;; create) tag="$2" ;; esac
      shift
    done
    exit 0 ;;
  *"/contents/.release-please-manifest.json?ref="*) cat "$FAKE/manifest"; exit 0 ;;
  *"/check-runs"*) file="${all#*commits/}"; file="checks-${file%%/*}" ;;
  *"/commits/"*)
    file="${all#*commits/}" file="commit-${file%% *}" ;;
  *) echo "unexpected: $all" >&2; exit 9 ;;
esac
while [ "$#" -gt 0 ]; do [ "$1" != --jq ] || expression="$2"; shift; done
[ -f "$FAKE/$file" ] || exit 1
jq -r "$expression" "$FAKE/$file"
EOF
  merged
  open_pr
  commit base old '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
  checks base
}

commit() { printf '{"sha":"%s","parents":[{"sha":"%s"}],"files":%s}' "$@" > "$FAKE/commit-$1"; }
# release_commit SHA PARENT - what release-please writes for app-tooling.
release_commit() {
  commit "$1" "$2" '[{"filename":".release-please-manifest.json","patch":"@@\n-a\n+b"},{"filename":"packages/app-tooling/CHANGELOG.md","patch":"@@\n+x"},{"filename":"packages/app-tooling/package.json","patch":"@@ -1,4 +1,4 @@\n {\n-  \"version\": \"0.16.1\",\n+  \"version\": \"0.17.0\",\n   \"type\": \"module\""}]'
  checks "$1"
}
# checks SHA [ID STATUS CONCLUSION SET]... - the check runs on SHA, listed as
# given. The set default stands for both its halves.
checks() {
  local sha="$1" rows="" separator="" job
  shift
  while [ "$#" -gt 0 ]; do
    for job in "${4/%default/default 1/2}" "${4/%default/default 2/2}"; do
      rows+="$separator{\"id\":$1,\"status\":\"$2\",\"conclusion\":$([ "$3" = - ] && echo null || echo "\"$3\""),\"name\":\"Scenarios ($job)\"}"
      separator=,
      [ "$4" = default ] || break
    done
    shift 4
  done
  printf '{"check_runs":[%s,{"id":99,"status":"completed","conclusion":"failure","name":"Checks / CI"}]}' "$rows" | sed 's/\[,/[/' > "$FAKE/checks-$sha"
}
passed() { checks "$1" 1 completed success default 2 completed success slow; }
# merged [NUMBER COMPONENT MERGE]... - the merged release PRs still pending
merged() {
  local rows="[]" body
  body="$(printf ':robot: I have created a release *beep* *boop*\r\n---\r\n\r\n\r\n## [0.17.0](https://example.com)\r\n\r\n### Features\r\n\r\n* a thing\r\n---\r\nnot the end\r\n\r\n---\r\nThis PR was generated with [Release Please](https://example.com).')"
  while [ "$#" -gt 0 ]; do
    rows="$(jq -c --argjson number "$1" --arg branch "release-please--branches--main--components--$2" --arg sha "$3" --arg body "${BODY-$body}" \
      '. + [{$number, headRefName: $branch, $body, mergeCommit: {oid: $sha}}]' <<< "$rows")"
    shift 3
  done
  printf '{"data":{"repository":{"pullRequests":{"nodes":%s}}}}' "$rows" > "$FAKE/MERGED"
}
# open_pr [NUMBER HEAD]... - the open release PRs
open_pr() {
  local rows="[]"
  while [ "$#" -gt 0 ]; do
    rows="$(jq -c --argjson number "$1" --arg head "$2" '. + [{$number, headRefOid: $head}]' <<< "$rows")"
    shift 2
  done
  printf '{"data":{"repository":{"pullRequests":{"nodes":%s}}}}' "$rows" > "$FAKE/OPEN"
}
refresh() { sed -n 's/^refresh=//p' "$GITHUB_OUTPUT"; }
released() { cat "$FAKE/tags"; }
release() { : > "$GITHUB_OUTPUT"; run bash "$SCRIPT" release; }

@test "a release on tested code is tagged on that very commit, with release-please's title and notes, published and relabelled" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(released)" = "app-tooling-v0.17.0 m1" ] || fail "tagged: $(released)"
  contains "$(stub_calls gh)" "--title app-tooling: v0.17.0" || fail "$(stub_calls gh)"
  [ "$(cat "$FAKE/notes")" = "$(printf '## [0.17.0](https://example.com)\n\n### Features\n\n* a thing\n---\nnot the end')" ] || fail "notes: $(cat "$FAKE/notes")"
  contains "$(stub_calls gh)" "workflow run self-publish.yml --repo owner/tools --ref app-tooling-v0.17.0" || fail "nothing publishes it: $(stub_calls gh)"
  contains "$(stub_calls gh)" "pr edit 7 --repo owner/tools --remove-label autorelease: pending --add-label autorelease: tagged" || fail "release-please would still see it as pending: $(stub_calls gh)"
  [ "$(refresh)" = true ] || fail "the other release PRs are not rebuilt"
}

@test "the workflows' own release is tagged vX.Y.Z, and two merged one after the other need one tested commit" {
  passed base
  release_commit m1 base
  release_commit m2 m1
  merged 8 shared-workflows m2 7 app-tooling m1
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(released | sort)" = "$(printf 'app-tooling-v0.17.0 m1\nv0.36.0 m2')" ] || fail "tagged: $(released)"
  contains "$(stub_calls gh)" "--title v0.36.0" || fail "$(stub_calls gh)"
}

@test "one half of the default set is not the set: a half that failed holds the release back, a half not there yet keeps it waiting" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success "default 1/2" 2 completed success slow
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "tagged on half the set: $(released)"
  contains "$output" "waits for the integration scenarios" || fail "$output"
  checks m1 1 completed success "default 1/2" 2 completed success slow 3 completed failure "default 2/2"
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "tagged on a failed half: $(released)"
  contains "$output" "(default 2/2)" || fail "the half is not named: $output"
}

# GitHub refuses a workflow's token a tag on a commit whose workflow files are
# on no branch, which a merge during the wait would bring about.
@test "a branch holds the release's commit from the first run on, before anything is judged, and is made once" {
  release_commit m1 base
  merged 7 app-tooling m1
  release
  release
  [ "$(cat "$FAKE/branches")" = "refs/heads/release-waiting/app-tooling-v0.17.0 m1" ] || fail "$(cat "$FAKE/branches")"
  passed base
  release
  local calls
  calls="$(stub_calls gh)"
  [[ "${calls%%release create*}" == *"release-waiting/app-tooling-v0.17.0"* ]] || fail "tagged before it was held: $calls"
}

@test "a commit that cannot be held, or a branch that holds another one, stops the release and names the way on" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  FAKE_FAILS="/git/refs -f" release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "git push origin m1:refs/heads/release-waiting/app-tooling-v0.17.0" || fail "$output"
  echo "refs/heads/release-waiting/app-tooling-v0.17.0 other" > "$FAKE/branches"
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "holds other" || fail "$output"
  [ -z "$(released)" ] || fail "tagged: $(released)"
}

@test "let-go deletes the holding branch, and is content without one" {
  run bash "$SCRIPT" let-go v0.36.0
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$(stub_calls gh)" "DELETE" || fail "$(stub_calls gh)"
  echo "refs/heads/release-waiting/v0.36.0-other m1" > "$FAKE/branches"
  run bash "$SCRIPT" let-go v0.36.0
  not_contains "$(stub_calls gh)" "DELETE" || fail "another tag's branch counts: $(stub_calls gh)"
  echo "refs/heads/release-waiting/v0.36.0 m1" > "$FAKE/branches"
  run bash "$SCRIPT" let-go v0.36.0
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "-X DELETE repos/owner/tools/git/refs/heads/release-waiting/v0.36.0" || fail "$(stub_calls gh)"
}

@test "a release whose tests are running, or have not started, waits without failing, and release-please is left alone" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 in_progress - slow
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "released before its tests ended: $(released)"
  contains "$output" "waits" || fail "$output"
  [ "$(refresh)" = false ] || fail "release-please is run while a release waits"
  checks m1
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "released without a single test: $(released)"
}

@test "a release whose own run failed is refused, naming the tag, the PR and the set" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 completed failure slow
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "tagged: $(released)"
  contains "$output" "::error::app-tooling-v0.17.0 (#7) is held back" || fail "$output"
  contains "$output" "(slow)" || fail "the set is not named: $output"
  contains "$output" "When a release is held back" || fail "no way on is named: $output"
  [ -z "$(refresh)" ] || fail "release-please is run after a failure"
}

@test "each release goes on its own: one that waits or failed does not hold a tested one" {
  local state
  for state in in_progress completed; do
    : > "$FAKE/tags"
    passed base
    release_commit m1 base
    commit fix m1 '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
    checks fix
    release_commit m2 fix
    checks m2 1 "$state" "$([ "$state" = completed ] && echo failure || echo -)" default
    merged 8 shared-workflows m2 7 app-tooling m1
    release
    [ "$(released)" = "app-tooling-v0.17.0 m1" ] || fail "$state: tagged $(released): $output"
  done
}

@test "a run cut off at its time limit is a failure, and one that is being repeated is not yet" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 2 completed cancelled slow
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  checks m1 1 completed success default 2 completed cancelled slow 3 queued - slow
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(released)" ] || fail "tagged: $(released)"
}

@test "the newest finished result of a set decides, whatever order GitHub lists them in" {
  release_commit m1 base
  merged 7 app-tooling m1
  checks m1 1 completed success default 10 completed failure slow 2 completed success slow
  release
  [ "$status" -eq 1 ] || fail "an older pass hides a later failure: $output"
  checks m1 1 completed success default 9 completed success slow 2 completed failure slow 11 in_progress - slow
  release
  [ "$(released)" = "app-tooling-v0.17.0 m1" ] || fail "a repeated run that passed does not count: $output"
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
    release
    [ -z "$(released)" ] || fail "released on another commit's tests: $files"
  done
}

@test "a run after one that stopped halfway finishes the release, and a tag on another commit stops it" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  echo "app-tooling-v0.17.0 m1" > "$FAKE/tags"
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "workflow run self-publish.yml" || fail "it is never published: $(stub_calls gh)"
  contains "$(stub_calls gh)" "pr edit 7" || fail "it stays pending: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" "release create" || fail "it is made twice"
  not_contains "$(stub_calls gh)" "release-waiting" || fail "a branch let go already is asked for again: $(stub_calls gh)"
  echo "app-tooling-v0.17.0 other" > "$FAKE/tags"
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "is on other already" || fail "$output"
}

@test "a run after one that stopped at the label does not publish the version again" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  echo "app-tooling-v0.17.0 m1" > "$FAKE/tags"
  echo 1 > "$FAKE/published"
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$(stub_calls gh)" "workflow run" || fail "published twice: $(stub_calls gh)"
  contains "$(stub_calls gh)" "pr edit 7" || fail "it stays pending: $(stub_calls gh)"
}

@test "a release that cannot be made does not stop the ones after it" {
  passed base
  release_commit m1 base
  release_commit m2 m1
  BODY="rewritten by hand" merged 7 app-tooling m1 8 shared-workflows m2
  local broken
  broken="$(cat "$FAKE/MERGED")"
  merged 7 app-tooling m1 8 shared-workflows m2
  jq -c --argjson broken "$broken" '.data.repository.pullRequests.nodes[0].body = $broken.data.repository.pullRequests.nodes[0].body' "$FAKE/MERGED" > "$FAKE/mixed"
  mv "$FAKE/mixed" "$FAKE/MERGED"
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(released)" = "v0.36.0 m2" ] || fail "tagged: $(released)"
}

@test "each step of a release that GitHub refuses fails, and leaves the PR pending until the last one" {
  passed base
  release_commit m1 base
  merged 7 app-tooling m1
  FAKE_FAILS="release create" release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not make the release app-tooling-v0.17.0" || fail "$output"
  FAKE_FAILS="workflow run" release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not start self-publish.yml at app-tooling-v0.17.0" || fail "$output"
  not_contains "$(stub_calls gh)" "pr edit" || fail "relabelled though nothing publishes it"
  FAKE_FAILS="pr edit" release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "still says pending" || fail "$output"
}

@test "a release PR without release-please's notes, an unknown component or a missing version releases nothing" {
  passed base
  release_commit m1 base
  BODY="rewritten by hand" merged 7 app-tooling m1
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "no longer has release-please's notes" || fail "$output"
  merged 7 no-such-package m1
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "has no component no-such-package" || fail "$output"
  merged 7 app-tooling m1
  printf '{".":"0.36.0"}' > "$FAKE/manifest"
  release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "has no version for packages/app-tooling" || fail "$output"
  [ -z "$(released)" ] || fail "tagged: $(released)"
}

@test "after a test run release-please runs unless every open release PR is on main's newest commit, and otherwise always" {
  commit main old '[]'
  export TRIGGER=workflow_run
  release
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(refresh)" = true ] || fail "with no open release PR the first is never opened"
  release_commit head main
  release_commit stale base
  open_pr 7 head
  release
  [ "$(refresh)" = false ] || fail "a current release PR is rebuilt"
  open_pr 7 head 8 stale
  release
  [ "$(refresh)" = true ] || fail "a stale release PR is not rebuilt"
  open_pr 7 head
  TRIGGER=push release
  [ "$(refresh)" = true ] || fail "a push, or a run by hand, does not open a release PR that is missing"
}

@test "an open release PR shows whether the main it is built on has passed" {
  release_commit head base
  open_pr 7 head
  run bash "$SCRIPT" mark
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "statuses/head -f state=pending -f context=Release / Tested on main" || fail "$(stub_calls gh)"
  passed base
  run bash "$SCRIPT" mark
  contains "$(stub_calls gh)" "statuses/head -f state=success" || fail "$(stub_calls gh)"
  checks base 1 completed failure default 2 completed success slow
  run bash "$SCRIPT" mark
  [ "$status" -eq 0 ] || fail "a failed main is the PR's news, not this job's: $output"
  contains "$(stub_calls gh)" "statuses/head -f state=failure" || fail "$(stub_calls gh)"
}

@test "an open release PR somebody added code to is marked failed, whatever main did" {
  passed base
  commit head base '[{"filename":"scripts/ci/x.sh","patch":"@@\n+x"}]'
  open_pr 7 head
  run bash "$SCRIPT" mark
  contains "$(stub_calls gh)" "statuses/head -f state=failure" || fail "$(stub_calls gh)"
  contains "$(stub_calls gh)" "more than versions and changelogs" || fail "$(stub_calls gh)"
}

@test "an answer GitHub does not give is a failure, never a pass" {
  release_commit m1 base
  release_commit head base
  merged 7 app-tooling m1
  open_pr 8 head
  local pair
  for pair in \
    "states: MERGED|could not list the release PRs (MERGED)" \
    "contents/|could not read the manifest at m1" \
    "matching-refs/tags|could not look for tags/app-tooling-v0.17.0" \
    "matching-refs/heads|could not look for heads/release-waiting/app-tooling-v0.17.0" \
    "m1/check-runs|could not read the checks of m1" \
    "commits/m1 |could not read commit m1" \
    "base/check-runs|could not read the checks of base"; do
    FAKE_FAILS="${pair%%|*}" release
    [ "$status" -eq 1 ] || fail "$pair: status $status: $output"
    contains "$output" "${pair#*|}" || fail "$pair: $output"
  done
  passed base
  FAKE_FAILS="self-publish.yml/runs" release
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not look for a self-publish.yml run" || fail "$output"
  : > "$FAKE/tags"
  merged
  export TRIGGER=workflow_run
  for pair in "states: OPEN|could not list the release PRs (OPEN)" "commits/main|could not read main's newest commit" "commits/head|could not read commit head"; do
    commit main old '[]'
    FAKE_FAILS="${pair%%|*}" release
    [ "$status" -eq 1 ] || fail "$pair: status $status: $output"
    contains "$output" "${pair#*|}" || fail "$pair: $output"
  done
  [ -z "$(released)" ] || fail "a release was let through: $(released)"
}

@test "the release PRs are not read from the search index, which can lag behind a merge" {
  release
  contains "$(stub_calls gh)" 'labels: ["autorelease: pending"]' || fail "$(stub_calls gh)"
  not_contains "$(stub_calls gh)" "pr list" || fail "gh pr list --label searches: $(stub_calls gh)"
}

@test "GH_REPO is required, and so is a mode with its arguments" {
  run env -u GH_REPO bash "$SCRIPT" release
  [ "$status" -ne 0 ] || fail "ran without a repository"
  contains "$output" "GH_REPO" || fail "$output"
  local arguments
  for arguments in "" "other" "let-go" "release now"; do
    # shellcheck disable=SC2086 # the words are the arguments
    run bash "$SCRIPT" $arguments
    [ "$status" -eq 2 ] || fail "$arguments: status $status: $output"
    contains "$output" "usage" || fail "$arguments: $output"
  done
}
