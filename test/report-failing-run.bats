#!/usr/bin/env bats
load test_helper

# scripts/self/report-failing-run.sh: one issue per workflow, open while
# its runs fail. gh is a fake answering from issues.json (the open
# issues) and jobs (the run's jobs, as GitHub lists them).
SCRIPT="$REPO_ROOT/scripts/self/report-failing-run.sh"

setup() {
  export FAKE="$BATS_TEST_TMPDIR/fake"
  export GH_REPO=owner/tools RUN_ID=42 WORKFLOW_NAME="Self smoke" CONCLUSION=failure RUN_URL=https://github.com/owner/tools/actions/runs/42
  mkdir -p "$FAKE"
  printf '[]' > "$FAKE/issues.json"
  printf '{"body":"ended: https://github.com/owner/tools/actions/runs/40","comments":[{"body":"https://github.com/owner/tools/actions/runs/41"}]}' > "$FAKE/issue.json"
  printf '{"jobs":[{"name":"Report","conclusion":null,"steps":[]},{"name":"Changes","conclusion":"success","steps":[{"name":"Classify","conclusion":"success"}]},{"name":"Checks / Contract","conclusion":"failure","steps":[{"name":"Set up job","conclusion":"success"},{"name":"Check the consumer contract","conclusion":"failure"}]}]}' > "$FAKE/jobs"
  stub_cmd gh - <<'EOF'
case "$1 $2" in
  # As GitHub answers: the bot's issues only under its own login.
  "issue list")
    [ ! -f "$FAKE/list-fails" ] || exit 1
    case "$*" in *"--author github-actions[bot] "*) cat "$FAKE/issues.json" ;; *) echo '[]' ;; esac ;;
  "issue view")
    [ ! -f "$FAKE/view-fails" ] || exit 1
    while [ "$#" -gt 0 ]; do [ "$1" != --jq ] || jq "$2" "$FAKE/issue.json"; shift; done ;;
  "api --paginate") [ ! -f "$FAKE/jobs-fail" ] || exit 1; cat "$FAKE/jobs" ;;
  "issue create" | "issue comment" | "issue close")
    while [ "$#" -gt 0 ]; do [ "$1" != --body-file ] || cat "$2" > "$FAKE/body"; shift; done ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
EOF
}

@test "the first failure opens an issue naming the workflow, the failed jobs and the run" {
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "issue create --repo owner/tools --title Failing: Self smoke" || fail "$(stub_calls gh)"
  contains "$(cat "$FAKE/body")" "- Checks / Contract: Check the consumer contract" || fail "the job is not named: $(cat "$FAKE/body")"
  not_contains "$(cat "$FAKE/body")" "Report" || fail "the job that is reporting is listed: $(cat "$FAKE/body")"
  not_contains "$(cat "$FAKE/body")" "Changes" || fail "a job that passed is listed: $(cat "$FAKE/body")"
  contains "$(cat "$FAKE/body")" "$RUN_URL" || fail "no link to the run: $(cat "$FAKE/body")"
}

@test "a later failure adds to the open issue instead of opening another" {
  printf '[{"number":5,"title":"Failing: Self smoke"},{"number":4,"title":"Failing: Self integration"}]' > "$FAKE/issues.json"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "issue comment 5 --repo owner/tools" || fail "$(stub_calls gh)"
  not_contains "$(stub_calls gh)" "issue create" || fail "a second issue was opened"
  contains "$(cat "$FAKE/body")" "$RUN_URL" || fail "$(cat "$FAKE/body")"
}

@test "another workflow's issue is left alone, and only issues the workflow's own token opened are read" {
  printf '[{"number":4,"title":"Failing: Self smoke test"}]' > "$FAKE/issues.json"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "issue create" || fail "the other issue was taken for this one: $(stub_calls gh)"
  contains "$(stub_calls gh)" "--author github-actions[bot] " || fail "anyone's issue with that title would be commented on and closed"
}

@test "a pass closes the open issue, and does nothing without one" {
  export CONCLUSION=success
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$(stub_calls gh)" "issue close" || fail "$(stub_calls gh)"
  printf '[{"number":5,"title":"Failing: Self smoke"}]' > "$FAKE/issues.json"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(stub_calls gh)" "issue close 5 --repo owner/tools" || fail "$(stub_calls gh)"
  contains "$(stub_calls gh)" "$RUN_URL" || fail "the closing comment does not link the run that passed"
}

@test "a pass that began before the last failure leaves the issue open, and one of the failed run itself closes it" {
  export CONCLUSION=success
  printf '[{"number":5,"title":"Failing: Self smoke"}]' > "$FAKE/issues.json"
  RUN_ID=40 run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  not_contains "$(stub_calls gh)" "issue close" || fail "an older run's pass closed it: $(stub_calls gh)"
  RUN_ID=41 run bash "$SCRIPT"
  contains "$(stub_calls gh)" "issue close 5" || fail "the failed run passed when repeated, and the issue stays open"
  touch "$FAKE/view-fails"
  RUN_ID=42 run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "closed without reading the issue"
  contains "$output" "could not read issue #5" || fail "$output"
}

@test "a run that was cut off counts as failing, as a job past its time limit ends so" {
  for CONCLUSION in cancelled timed_out startup_failure; do
    export CONCLUSION
    run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "$CONCLUSION: status $status: $output"
    contains "$(cat "$FAKE/body")" "$CONCLUSION" || fail "$CONCLUSION is not told: $(cat "$FAKE/body")"
    rm "$FAKE/body"
  done
}

@test "a run a newer push replaced before it began is no failure" {
  local jobs
  for jobs in '{"jobs":[]}' '{"jobs":[{"name":"Scenarios (slow)","conclusion":"cancelled","steps":[]}]}'; do
    printf '%s' "$jobs" > "$FAKE/jobs"
    CONCLUSION=cancelled run bash "$SCRIPT"
    [ "$status" -eq 0 ] || fail "status $status: $output"
    contains "$output" "replaced by a newer run" || fail "$output"
    [ ! -f "$FAKE/body" ] || fail "an issue was written for $jobs"
  done
}

@test "a skipped run changes nothing" {
  CONCLUSION=skipped run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "skipped" || fail "$output"
  [ ! -f "$FAKE/body" ] || fail "an issue was written"
}

@test "a failure with no failed job to name still says so" {
  printf '{"jobs":[]}' > "$FAKE/jobs"
  run bash "$SCRIPT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$(cat "$FAKE/body")" "No job of the run is marked failed" || fail "$(cat "$FAKE/body")"
}

@test "an answer GitHub does not give fails the job, and opens nothing" {
  touch "$FAKE/list-fails"
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed: $output"
  contains "$output" "could not list the open issues" || fail "$output"
  rm "$FAKE/list-fails"; touch "$FAKE/jobs-fail"
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed: $output"
  contains "$output" "could not read the jobs" || fail "$output"
  [ ! -f "$FAKE/body" ] || fail "an issue was written"
}

@test "each variable is required" {
  for name in GH_REPO RUN_ID WORKFLOW_NAME CONCLUSION RUN_URL; do
    run env -u "$name" bash "$SCRIPT"
    [ "$status" -ne 0 ] || fail "ran without $name"
    contains "$output" "$name" || fail "$name is not named: $output"
  done
}
