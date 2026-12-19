#!/usr/bin/env bats
load test_helper

@test "summary includes pass/fail counts and the artifact url" {
  run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "E2E Results" "https://example.com/artifact/123" "$FIXTURES/junit-sample.xml"
  [ "$status" -eq 0 ]
  [[ "$output" == *"2 passed, 1 failed"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"https://example.com/artifact/123"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"E2E Results"* ]] || fail "assertion failed; output: $output"
}

@test "writes to GITHUB_STEP_SUMMARY when set, instead of stdout" {
  summary_file="$BATS_TEST_TMPDIR/summary.md"
  GITHUB_STEP_SUMMARY="$summary_file" run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "E2E Results" "https://example.com/artifact/123" "$FIXTURES/junit-sample.xml"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
  grep -q "2 passed, 1 failed" "$summary_file"
  grep -q "https://example.com/artifact/123" "$summary_file"
}

@test "works without a junit file (title and url only)" {
  run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "Build" "https://example.com/artifact/9"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Build"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"https://example.com/artifact/9"* ]] || fail "assertion failed; output: $output"
}

@test "tolerates an empty url (e.g. upload-artifact found nothing) and exits 0" {
  run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "forensics" ""
  [ "$status" -eq 0 ]
  [[ "$output" == *"forensics"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"No forensics files were produced."* ]] || fail "assertion failed; output: $output"
}

@test "tolerates a missing url argument entirely and exits 0" {
  run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "forensics"
  [ "$status" -eq 0 ]
  [[ "$output" == *"No forensics files were produced."* ]] || fail "assertion failed; output: $output"
}

@test "tolerates a junit path that does not exist and still writes the summary" {
  # The forensics step is `if: always()`; a run that died before Maestro wrote
  # junit.xml is exactly the run whose forensics matter most, so this must not
  # fail the step.
  summary_file="$BATS_TEST_TMPDIR/summary.md"
  GITHUB_STEP_SUMMARY="$summary_file" run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" \
    "forensics-android" "https://example.com/artifact/7" "$BATS_TEST_TMPDIR/nope/maestro/junit.xml"
  [ "$status" -eq 0 ]
  grep -q "forensics-android" "$summary_file"
  grep -q "https://example.com/artifact/7" "$summary_file"
  ! grep -q "passed," "$summary_file" || fail "a pass/fail count was written with no junit file: $(cat "$summary_file")"
  [[ "$output" == *"::warning::"* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"no junit file at"* ]] || fail "assertion failed; output: $output"
}

@test "still summarizes junit pass/fail counts when the url is empty" {
  run bash "$REPO_ROOT/scripts/ci/artifact-summary.sh" "forensics" "" "$FIXTURES/junit-sample.xml"
  [ "$status" -eq 0 ]
  [[ "$output" == *"No forensics files were produced."* ]] || fail "assertion failed; output: $output"
  [[ "$output" == *"2 passed, 1 failed"* ]] || fail "assertion failed; output: $output"
}

# Without yq the counts are read with grep. Past a pipe's buffer, `| head -1`
# exiting after the first attribute killed the grep still writing with SIGPIPE,
# and the `|| true` turned that into empty counts: "0 passed, 0 failed".
@test "without yq the first tests and failures attributes win over thousands of later ones" {
  local junit="$BATS_TEST_TMPDIR/junit.xml" no_yq tool
  {
    printf '<testsuite tests="5" failures="2">\n'
    awk 'BEGIN { for (i = 0; i < 200000; i++) print "<testcase tests=\"9\" failures=\"9\"/>" }'
    printf '</testsuite>\n'
  } > "$junit"
  # A PATH of only the tools the script runs, without yq: filtering yq's
  # directory out of PATH also drops bash, grep and sed where they share one
  # (/usr/bin on a GitHub runner).
  no_yq="$BATS_TEST_TMPDIR/no-yq"
  mkdir -p "$no_yq"
  for tool in bash dirname grep sed cat date tr; do
    ln -s "$(command -v "$tool")" "$no_yq/$tool" || fail "no $tool to link"
  done
  PATH="$no_yq" run "$no_yq/bash" "$REPO_ROOT/scripts/ci/artifact-summary.sh" "E2E Results" "https://example.com/artifact/1" "$junit"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "3 passed, 2 failed" || fail "wrong counts: $output"
}
