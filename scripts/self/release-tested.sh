#!/usr/bin/env bash
# self-release.yml's release step: tag a merged release PR once its code passed
# the integration scenarios on main (self-integration.yml, a check per set named
# "Scenarios (<set>)", a set in parts one per part), and only then.
#
# The tests are main's, not the release PR's: release-please writes version
# numbers and changelogs and nothing else, so a commit that changes only those
# is covered by the tests of the commit before it. One tested commit therefore
# serves every release merged on top of it. Anything more in the commit, and
# only its own run counts.
#
# This script tags, not release-please, because release-please tags every merged
# release PR it finds when it starts, one merged after the check included. Here
# the commit judged is the commit tagged. The tag, title and notes are the ones
# release-please writes, and so are the labels it finds its way by.
#
# Usage: release-tested.sh release       release what passed
#        release-tested.sh mark          show on each open release PR what merging it does
#        release-tested.sh let-go TAG    drop the branch that held TAG's commit
#
# release: for each merged release PR still labelled "autorelease: pending":
#   passed   the release and its tag are made and self-publish.yml starts there
#   waiting  nothing yet; self-release.yml runs again when the tests end
#   failed   nothing, and the script exits 1 once the others are done
# A step GitHub refuses counts as failed. Run again, it finishes what is left.
# Output: refresh - true when release-please has release PRs to open or rebuild.
#         False while one waits, since release-please then stops by itself, and
#         after a test run (TRIGGER is workflow_run) when each open one is on
#         main's newest commit: rebuilding it would only dismiss its approval.
#
# The holding branch, release-waiting/<tag>: GitHub refuses a workflow's token
# any ref to a commit whose workflow files are on no branch. That is where a
# release ends up when a workflow change is merged while it waits, so a branch
# holds its commit until self-publish.yml has moved the last tag.
#
# mark: sets the commit status "Release / Tested on main".
#
# Env: GH_REPO, GH_TOKEN, TRIGGER (the event, for release)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
usage() {
  printf '::error::usage: release-tested.sh release | mark | let-go TAG\n' >&2
  exit 2
}
mode="${1:-}"
case "$mode" in
  release | mark) [ "$#" -eq 1 ] || usage ;;
  let-go) [ "$#" -eq 2 ] || usage ;;
  *) usage ;;
esac
require_cmd gh jq
require_env GH_REPO:owner/name

sets=("default 1/2" "default 2/2" slow)

# own_result SHA - passed, waiting, or "failed <sets>", from SHA's own checks.
# In a set, the newest finished check decides; then a running one means wait,
# and a cancelled one alone was cut off (its time limit), which is a failure.
own_result() {
  local rows set result failed="" waiting=""
  rows="$(gh api --paginate "repos/$GH_REPO/commits/$1/check-runs?per_page=100&filter=all" \
    --jq '.check_runs[] | [.id, .status, (.conclusion // "none"), .name] | @tsv')" ||
    die "could not read the checks of $1"
  rows="$(sort -n <<< "$rows")"
  for set in "${sets[@]}"; do
    result="$(awk -F '\t' -v name="Scenarios ($set)" '
      $4 != name { next }
      $2 != "completed" { running = 1; next }
      $3 == "cancelled" { cancelled = 1; next }
      { done = $3 }
      END { print done ? done : running ? "running" : cancelled ? "cancelled" : "none" }' <<< "$rows")"
    case "$result" in
      success) ;;
      running | none) waiting=1 ;;
      *) failed+=" $set" ;;
    esac
  done
  if [ -n "$failed" ]; then
    printf 'failed%s\n' "$failed"
  elif [ -n "$waiting" ]; then
    printf 'waiting\n'
  else
    printf 'passed\n'
  fi
}

# parent_if_release SHA - SHA's parent when SHA changes versions and
# changelogs alone, else nothing. A package.json counts only for its version
# line, and one GitHub sends no patch for does not.
parent_if_release() {
  gh api "repos/$GH_REPO/commits/$1" --jq '
    def version_only: (.patch // "+") | split("\n") | map(select(test("^[+-]")))
      | all(test("^[+-]\\s*\"version\": \"[^\"]+\",?$"));
    if (.files | length) > 0 and (.files | all(
        .filename == ".release-please-manifest.json"
        or (.filename | test("^(packages/[^/]+/)?CHANGELOG\\.md$"))
        or ((.filename | test("^packages/[^/]+/package\\.json$")) and version_only)))
    then .parents[0].sha else "" end' || die "could not read commit $1"
}

# code_result SHA - own_result, or passed when a commit of the same code did.
code_result() {
  local sha="$1" own result
  own="$(own_result "$sha")" || return
  result="$own"
  while [ "$result" != passed ]; do
    sha="$(parent_if_release "$sha")" || return
    [ -n "$sha" ] || break
    result="$(own_result "$sha")" || return
  done
  [ "$result" = passed ] || result="$own"
  printf '%s\n' "$result"
}

# release_prs STATE FIELDS - release-please's PRs in STATE, one JSON object a
# line. Not `gh pr list --label`: that asks the search index, which can lag
# behind a merge.
release_prs() {
  local query="query(\$owner: String!, \$name: String!) { repository(owner: \$owner, name: \$name) {
    pullRequests(states: $1, baseRefName: \"main\", labels: [\"autorelease: pending\"], first: 100) { nodes { number $2 } } } }"
  gh api graphql -f "query=$query" -f "owner=${GH_REPO%%/*}" -f "name=${GH_REPO#*/}" \
    --jq '.data.repository.pullRequests.nodes[] | @json' || die "could not list the release PRs ($1)"
}

# ref_commit REF - the commit REF (heads/... or tags/...) is on, or nothing.
ref_commit() {
  gh api "repos/$GH_REPO/git/matching-refs/$1" --jq ".[] | select(.ref == \"refs/$1\") | .object.sha" ||
    die "could not look for $1"
}

# release_name COMPONENT SHA - "<tag> <release title>" for the version the
# manifest names at SHA. The root package's tag has no component.
release_name() {
  local package manifest version
  package="$(jq -r --arg component "$1" \
    '.packages | to_entries[] | select((.value.component // .value["package-name"]) == $component) | .key' release-please-config.json)"
  [ -n "$package" ] || die "release-please-config.json has no component $1"
  manifest="$(gh api -H 'Accept: application/vnd.github.raw+json' "repos/$GH_REPO/contents/.release-please-manifest.json?ref=$2")" ||
    die "could not read the manifest at $2"
  version="$(jq -r --arg package "$package" '.[$package] // empty' <<< "$manifest")"
  [ -n "$version" ] || die "the manifest at $2 has no version for $package"
  if [ "$package" = . ]; then
    printf 'v%s v%s\n' "$version" "$version"
  else
    printf '%s-v%s %s: v%s\n' "$1" "$version" "$1" "$version"
  fi
}

# make_release NUMBER SHA TAG TITLE BODY - the release at SHA, with the notes
# release-please wrote in the PR's body.
make_release() {
  local notes
  notes="$(jq -rn --arg body "$5" '$body | gsub("\r"; "")
    | capture("\n---\n+(?<notes>[\\s\\S]*?)\n+---\nThis PR was generated").notes // empty')" || notes=""
  [ -n "$notes" ] || die "release PR #$1 no longer has release-please's notes in its description"
  gh release create "$3" --repo "$GH_REPO" --target "$2" --title "$4" --notes "$notes" || die "could not make the release $3"
}

# release_one PR - judge one merged release PR (a JSON object) and release it.
# Exit: 0 released, 3 waiting, 1 failed. Run in a subshell on the left of ||,
# where errexit does not reach, so each step says what happens when it fails.
# The label comes last: while it says pending, a later run takes the PR up again.
release_one() {
  local number sha component name tag tagged held result runs
  number="$(jq -r .number <<< "$1")" || exit 1
  sha="$(jq -r .mergeCommit.oid <<< "$1")" || exit 1
  component="$(jq -r '.headRefName | sub(".*--components--"; "")' <<< "$1")" || exit 1
  name="$(release_name "$component" "$sha")" || exit 1
  tag="${name%% *}"
  tagged="$(ref_commit "tags/$tag")" || exit 1
  if [ -z "$tagged" ]; then
    held="$(ref_commit "heads/release-waiting/$tag")" || exit 1
    if [ -z "$held" ]; then
      gh api "repos/$GH_REPO/git/refs" -f "ref=refs/heads/release-waiting/$tag" -f "sha=$sha" > /dev/null ||
        die "could not hold $tag's commit. Push it by hand and run this again: git push origin $sha:refs/heads/release-waiting/$tag"
    elif [ "$held" != "$sha" ]; then
      die "the branch release-waiting/$tag holds $held, and release PR #$number is $sha: delete the branch and run this again"
    fi
    result="$(code_result "$sha")" || exit 1
    case "$result" in
      passed) make_release "$number" "$sha" "$tag" "${name#* }" "$(jq -r .body <<< "$1")" ;;
      waiting)
        log "$tag (#$number) waits for the integration scenarios, and is released when they pass"
        gh_summary "$tag (#$number) waits for the integration scenarios on \`$sha\`. This workflow runs again when they end."
        exit 3
        ;;
      *)
        die "$tag (#$number) is held back: its code failed the integration scenarios (${result#failed }). CONTRIBUTING.md, \"When a release is held back\", says how to go on."
        ;;
    esac
  elif [ "$tagged" != "$sha" ]; then
    die "the tag $tag is on $tagged already, and release PR #$number is $sha"
  fi
  # Once a tag: a second run would publish the same version again.
  runs="$(gh api "repos/$GH_REPO/actions/workflows/self-publish.yml/runs?branch=$tag" --jq .total_count)" ||
    die "could not look for a self-publish.yml run at $tag"
  [ "$runs" -gt 0 ] || gh workflow run self-publish.yml --repo "$GH_REPO" --ref "$tag" || die "could not start self-publish.yml at $tag"
  gh pr edit "$number" --repo "$GH_REPO" --remove-label 'autorelease: pending' --add-label 'autorelease: tagged' > /dev/null ||
    die "$tag is out, but the label of release PR #$number still says pending"
  gh_summary "Released $tag (#$number)."
}

if [ "$mode" = let-go ]; then
  held="$(ref_commit "heads/release-waiting/$2")"
  [ -n "$held" ] || exit 0
  gh api -X DELETE "repos/$GH_REPO/git/refs/heads/release-waiting/$2"
  exit 0
fi

if [ "$mode" = mark ]; then
  prs="$(release_prs OPEN headRefOid)"
  while IFS= read -r pr; do
    [ -n "$pr" ] || continue
    number="$(jq -r .number <<< "$pr")"
    head="$(jq -r .headRefOid <<< "$pr")"
    base="$(parent_if_release "$head")"
    if [ -z "$base" ]; then
      result="failed"
      description="This PR changes more than versions and changelogs, so main's tests do not cover it"
    else
      result="$(code_result "$base")"
      case "$result" in
        passed) description="Merging releases at once: this code passed the integration scenarios" ;;
        waiting) description="The integration scenarios are running on main; merged now, it is released when they pass" ;;
        *) description="main ${result/failed/failed the integration scenarios:}. Merged now, this release is held back" ;;
      esac
    fi
    case "$result" in
      passed) state=success ;;
      waiting) state=pending ;;
      *) state=failure ;;
    esac
    gh api "repos/$GH_REPO/statuses/$head" -f "state=$state" -f "context=Release / Tested on main" \
      -f "description=$description" -f "target_url=https://github.com/$GH_REPO/actions/workflows/self-integration.yml?query=branch%3Amain" > /dev/null
    log "#$number: $description"
  done <<< "$prs"
  exit 0
fi

prs="$(release_prs MERGED 'headRefName body mergeCommit { oid }')"
waiting="" failed=""
[ -n "$prs" ] || log "no merged release is waiting"
while IFS= read -r pr; do
  [ -n "$pr" ] || continue
  status=0
  (release_one "$pr") || status=$?
  case "$status" in
    0) ;;
    3) waiting=1 ;;
    *) failed=1 ;;
  esac
done <<< "$prs"
[ -z "$failed" ] || exit 1

refresh=true
if [ -n "$waiting" ]; then
  refresh=false
elif [ "${TRIGGER:-}" = workflow_run ]; then
  prs="$(release_prs OPEN headRefOid)"
  if [ -n "$prs" ]; then
    main="$(gh api "repos/$GH_REPO/commits/main" --jq .sha)" || die "could not read main's newest commit"
    refresh=false
    while IFS= read -r pr; do
      head="$(jq -r .headRefOid <<< "$pr")"
      base="$(gh api "repos/$GH_REPO/commits/$head" --jq '.parents[0].sha')" || die "could not read commit $head"
      [ "$base" = "$main" ] || refresh=true
    done <<< "$prs"
  fi
fi
gh_output refresh "$refresh"
