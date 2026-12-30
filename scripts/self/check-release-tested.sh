#!/usr/bin/env bash
# self-release.yml's first job: release nothing whose code the integration
# scenarios did not pass.
#
# release-please tags every merged release PR that still carries its label
# "autorelease: pending", on whatever push it next runs, so those PRs are what
# this reads, not the newest commit: a release held back once stays held on the
# next push too. Each is judged by the checks self-integration.yml left, one
# per set ("Scenarios (<set>)", under self-ci.yml "Integration / Scenarios
# (<set>)"), on
#   - the PR's head, when it is the code that was merged (the same git tree), or
#   - the merge commit itself, which is how a held release is let through: test
#     that commit by hand and run the failed job again.
# The newest finished check of a set decides.
#
# The scenarios run the workflows with app-tooling and use neither
# story-contract nor shard-runner, so those two packages' releases pass without
# them; self-ci.yml's integration job leaves out the same two.
#
# Usage: check-release-tested.sh
# Env: GH_REPO, GH_TOKEN (pull-requests: read, checks: read, contents: read)
# Exit: 0 when no release is waiting or every one passed, 1 otherwise, an
# answer GitHub did not give included.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
require_cmd gh jq
require_env GH_REPO:owner/name

sets=(default slow)

# unpassed SHA - a line for each set SHA's newest finished check did not pass.
unpassed() {
  local sha="$1" rows set last
  rows="$(gh api --paginate "repos/$GH_REPO/commits/$sha/check-runs?per_page=100&filter=all" \
    --jq '.check_runs[] | select(.status == "completed" and .conclusion != "skipped") | [.completed_at, .conclusion, .name] | @tsv')" ||
    die "could not read the checks of $sha"
  rows="$(sort <<< "$rows")"
  for set in "${sets[@]}"; do
    last="$(awk -F '\t' -v name="Scenarios ($set)" '
      length($3) >= length(name) && substr($3, length($3) - length(name) + 1) == name { last = $2 }
      END { print last }' <<< "$rows")"
    [ "$last" = success ] || printf '%s: %s\n' "$set" "${last:-no result}"
  done
}

# code_of SHA - the git tree of SHA: equal trees are the same code.
code_of() {
  gh api "repos/$GH_REPO/git/commits/$1" --jq .tree.sha || die "could not read the code of $1"
}

prs="$(gh pr list --repo "$GH_REPO" --state merged --base main --label 'autorelease: pending' --limit 100 \
  --json number,headRefName,headRefOid,mergeCommit)" || die "could not list the merged release PRs"
waiting="$(jq -r '.[] | [.number, .headRefName, .headRefOid, .mergeCommit.oid] | @tsv' <<< "$prs")"
if [ -z "$waiting" ]; then
  log "no release is waiting for its tag"
  exit 0
fi

held=""
while IFS=$'\t' read -r number branch head merge; do
  component="${branch##*--components--}"
  case "$component" in
    story-contract | shard-runner)
      log "#$number releases $component, which the integration scenarios do not use"
      continue
      ;;
  esac
  missing="$(unpassed "$merge")" || exit 1
  if [ -n "$missing" ]; then
    merged_code="$(code_of "$merge")" || exit 1
    head_code="$(code_of "$head")" || exit 1
    if [ "$merged_code" = "$head_code" ]; then
      missing="$(unpassed "$head")" || exit 1
    else
      missing="the PR's last commit is not the code it merged, and the merge commit has not passed"$'\n'"$missing"
    fi
  fi
  if [ -z "$missing" ]; then
    log "#$number ($component) passed every integration set"
    continue
  fi
  held=1
  printf '::error::release PR #%s (%s) is held back, its code did not pass the integration scenarios: %s\n' \
    "$number" "$component" "${missing//$'\n'/; }" >&2
  log "Once the cause is gone, or the run has finished, test that commit and run this job again:
  git push origin $merge:refs/heads/scratch/release-$number
  gh workflow run self-integration.yml --repo $GH_REPO --ref scratch/release-$number"
done <<< "$waiting"
[ -z "$held" ]
