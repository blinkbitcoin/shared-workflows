#!/usr/bin/env bash
# Tell a person when a run that no pull request shows fails: one issue
# per WORKFLOW_NAME, opened by the first failure, added to by each later one and
# closed by the next pass. self-failing-runs.yml runs it after each such run,
# and self-publish.yml at its own end;
# the weekly run against the templates was once red for ten weeks on the
# Actions page alone.
#
# Usage: report-failing-run.sh
# Env: WORKFLOW_NAME (the display name), CONCLUSION, RUN_ID and RUN_URL of the
#      finished run; GH_REPO, GH_TOKEN (issues: write, actions: read)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
require_cmd gh jq
require_env GH_REPO:owner/name "WORKFLOW_NAME:the workflow's display name" "CONCLUSION:the run's conclusion" RUN_ID RUN_URL

if [ "$CONCLUSION" = skipped ]; then
  log "$WORKFLOW_NAME was skipped: nothing to report"
  exit 0
fi

title="Failing: $WORKFLOW_NAME"
# --author: an issue somebody else gave this title is theirs.
issues="$(gh issue list --repo "$GH_REPO" --state open --author 'github-actions[bot]' --limit 200 --json number,title)" ||
  die "could not list the open issues"
issue="$(jq -r --arg title "$title" '[.[] | select(.title == $title)][0].number // empty' <<< "$issues")"

if [ "$CONCLUSION" = success ]; then
  if [ -z "$issue" ]; then
    log "$WORKFLOW_NAME passed, and has no open issue"
    exit 0
  fi
  # A run started before the last failure says nothing about it, however late
  # it ends: run numbers only grow.
  reported="$(gh issue view "$issue" --repo "$GH_REPO" --json body,comments \
    --jq '[(.body, .comments[].body) | scan("/actions/runs/([0-9]+)") | .[0] | tonumber] | max // 0')" ||
    die "could not read issue #$issue"
  if [ "$RUN_ID" -lt "$reported" ]; then
    log "$WORKFLOW_NAME passed in a run older than the failure in #$issue"
    exit 0
  fi
  gh issue close "$issue" --repo "$GH_REPO" --comment "Passes again: $RUN_URL"
  exit 0
fi

# Any other conclusion is a failure, cancelled too: that is how GitHub ends a
# run whose job went past its time limit. Not one that never began: a newer
# push took its place in the queue, and that push's run is the one to read.
answer="$(gh api --paginate "repos/$GH_REPO/actions/runs/$RUN_ID/jobs?per_page=100")" ||
  die "could not read the jobs of run $RUN_ID"
if [ "$CONCLUSION" = cancelled ] && [ "$(jq -s '[.[].jobs[] | select((.steps // []) != [])] | length' <<< "$answer")" -eq 0 ]; then
  log "$WORKFLOW_NAME was replaced by a newer run before it began: nothing to report"
  exit 0
fi
# No conclusion: still running, which is the job this script reports from.
jobs="$(jq -r '.jobs[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != null)
  | "- \(.name): \([(.steps // [])[] | select(.conclusion != "success" and .conclusion != "skipped") | .name] | join(", "))"' <<< "$answer")"

body="$(mktemp)"
at_exit "rm -f '$body'"
{
  printf 'The run ended with "%s": %s\n\n' "$CONCLUSION" "$RUN_URL"
  printf '%s\n' "${jobs:-No job of the run is marked failed: the run page says why it ended.}"
} > "$body"
if [ -n "$issue" ]; then
  gh issue comment "$issue" --repo "$GH_REPO" --body-file "$body"
else
  printf '\nEach later failure is added below, and the next pass closes this issue.\n' >> "$body"
  gh issue create --repo "$GH_REPO" --title "$title" --body-file "$body"
fi
exit
