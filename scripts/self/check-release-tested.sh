#!/usr/bin/env bash
# self-release.yml's guard: a release goes out only when its code passed the
# integration scenarios on main (self-integration.yml, a check per set named
# "Scenarios (<set>)").
#
# The tests are main's, not the release PR's: release-please writes version
# numbers and changelogs and nothing else, so a commit that changes only those
# is covered by the tests of the commit before it. One tested commit therefore
# serves every release merged on top of it. Anything more in the commit, and
# only its own run counts.
#
# Usage: check-release-tested.sh merged   may release-please run?
#        check-release-tested.sh open     mark each open release PR
#
# merged: release-please tags every merged release PR that still carries its
# label "autorelease: pending", so those PRs are what is judged, together.
# Outputs: go - true when release-please may run: all of them passed, or none
#          is waiting and a push may have changed the release PRs
#          commits - JSON, component to the merge commit judged, which is what
#          its publish job checks out: main may have moved on
# Exit: 1 when the code of one failed. One still being tested is no failure:
# self-release.yml runs again when the tests end.
#
# open: sets the commit status "Release / Tested on main" on each open release
# PR, so whoever merges it sees whether it will go out at once.
#
# Env: GH_REPO, GH_TOKEN, TRIGGER (the event, for merged)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
mode="${1:-}"
case "$mode" in
  merged | open) ;;
  *)
    printf '::error::usage: check-release-tested.sh merged|open\n' >&2
    exit 2
    ;;
esac
require_cmd gh jq
require_env GH_REPO:owner/name

sets=(default slow)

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

# release_prs STATE FIELDS - release-please's PRs in STATE, as JSON.
release_prs() {
  gh pr list --repo "$GH_REPO" --state "$1" --base main --label 'autorelease: pending' --limit 100 --json "$2" ||
    die "could not list the $1 release PRs"
}

if [ "$mode" = open ]; then
  prs="$(release_prs open number,headRefOid)"
  prs="$(jq -r '.[] | [.number, .headRefOid] | @tsv' <<< "$prs")"
  while IFS=$'\t' read -r number head; do
    [ -n "$number" ] || continue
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

prs="$(release_prs merged number,headRefName,mergeCommit)"
prs="$(jq -r '.[] | [.number, (.headRefName | sub(".*--components--"; "")), .mergeCommit.oid] | @tsv' <<< "$prs")"
go=true commits="{}" failed=""
if [ -z "$prs" ]; then
  log "no merged release is waiting"
  # Tests that ended change no release PR, and running release-please would
  # rebuild each one, which dismisses its approval.
  [ "${TRIGGER:-push}" = push ] || go=false
else
  while IFS=$'\t' read -r number component merge; do
    result="$(code_result "$merge")"
    commits="$(jq -c --arg component "$component" --arg merge "$merge" '.[$component] = $merge' <<< "$commits")"
    case "$result" in
      passed) log "#$number ($component) passed the integration scenarios" ;;
      waiting)
        go=false
        log "#$number ($component) waits for the integration scenarios, and is released when they pass"
        gh_summary "Release PR #$number ($component) waits for the integration scenarios on \`$merge\`. This workflow runs again when they end."
        ;;
      *)
        go=false failed=1
        printf '::error::release PR #%s (%s) is held back: its code %s the integration scenarios. CONTRIBUTING.md, "When a release is held back", says how to go on.\n' \
          "$number" "$component" "failed (${result#failed })" >&2
        ;;
    esac
  done <<< "$prs"
fi
gh_output go "$go"
gh_output commits "$commits"
[ -z "$failed" ]
