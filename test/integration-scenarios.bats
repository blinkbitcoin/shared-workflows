#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# The shape of the integration scenarios under test/integration/scenarios/, with
# no Docker: what `make test-integration` runs is checked by the harness, this
# only keeps the set honest. A scenario directory is complete, its caller
# calls a workflow of this tree, and every reusable workflow is named by one.

load test_helper

SCENARIOS="$BATS_TEST_DIRNAME/integration/scenarios"
WORKFLOWS="$BATS_TEST_DIRNAME/../.github/workflows"

# Reusable workflows no scenario names, and why. Nothing else belongs here.
UNCOVERED=(
  build-ios.yml     # macOS-only: the harness runs Linux containers; self-smoke.yml runs it weekly, unsigned
  test-e2e.yml      # needs an emulator or a simulator; self-smoke.yml runs its Android jobs weekly on GitHub's own machines
  test-stories.yml  # needs an app with user stories and its backend, and the fixture consumer has neither; every pull request of an app that has them runs it
)

# Scenarios that prove the harness itself and call no workflow.
HARNESS_ONLY=(hello)

@test "every scenario directory has caller.yml, event.json and expect.json" {
  local dir file
  for dir in "$SCENARIOS"/*/; do
    for file in caller.yml event.json expect.json; do
      [[ -f "$dir$file" ]] || fail "$(basename "$dir") has no $file"
    done
  done
}

@test "every scenario's JSON files parse" {
  require_cmd jq
  local file
  for file in "$SCENARIOS"/*/*.json; do
    jq -e . "$file" > /dev/null || fail "$file is not valid JSON"
  done
}

@test "every caller uses a local reusable workflow that exists" {
  require_cmd yq
  local dir used file
  for dir in "$SCENARIOS"/*/; do
    if [[ " ${HARNESS_ONLY[*]} " == *" $(basename "$dir") "* ]]; then continue; fi
    used="$(yq -r '.jobs[].uses // ""' "$dir/caller.yml")"
    [[ -n "$used" ]] || fail "$(basename "$dir")/caller.yml has no job with uses:"
    while IFS= read -r file; do
      if [[ -z "$file" ]]; then continue; fi
      if [[ "$file" != ./.github/workflows/*.yml ]]; then
        fail "$(basename "$dir")/caller.yml uses $file, not a local ./.github/workflows/*.yml"
      fi
      if [[ ! -f "$BATS_TEST_DIRNAME/../${file#./}" ]]; then
        fail "$(basename "$dir")/caller.yml uses $file, which does not exist"
      fi
    done <<< "$used"
  done
}

# The workflows a scenario exercises: the ones its caller names, and, through
# local `uses: ./.github/workflows/<x>.yml` lines, every workflow those call,
# transitively. Prints one file name per line.
covered_workflows() {
  local queue seen="" name called
  queue="$(yq -r '.jobs[].uses // ""' "$SCENARIOS"/*/caller.yml |
    sed -nE 's#^\./\.github/workflows/([^/]+\.yml)$#\1#p')"
  while [[ -n "$queue" ]]; do
    name="${queue%%$'\n'*}"
    if [[ "$queue" == *$'\n'* ]]; then queue="${queue#*$'\n'}"; else queue=""; fi
    if [[ $'\n'"$seen"$'\n' == *$'\n'"$name"$'\n'* ]]; then continue; fi
    seen+="$name"$'\n'
    if [[ ! -f "$WORKFLOWS/$name" ]]; then continue; fi
    called="$(yq -r '.jobs[].uses // ""' "$WORKFLOWS/$name" |
      sed -nE 's#^\./\.github/workflows/([^/]+\.yml)$#\1#p')"
    if [[ -n "$called" ]]; then queue+=$'\n'"$called"; fi
  done
  printf '%s' "$seen"
}

# An excepted workflow is one no scenario exercises for real. Calling it
# transitively does not count: build-ios.yml runs under act as skipped (macOS
# only), so it stays excepted even when a covered workflow calls it.
@test "every reusable workflow except the listed ones is named by a scenario or called by one that is" {
  require_cmd yq
  local workflow name entry skip covered missing=()
  covered="$(covered_workflows)"$'\n'
  for workflow in "$WORKFLOWS"/*.yml; do
    name="$(basename "$workflow")"
    if [[ "$name" == self-* ]]; then continue; fi
    skip=false
    for entry in "${UNCOVERED[@]}"; do
      if [[ "$entry" == "$name" ]]; then skip=true; fi
    done
    $skip && continue
    yq -e '.on.workflow_call' "$workflow" > /dev/null 2>&1 || continue
    if [[ $'\n'"$covered" != *$'\n'"$name"$'\n'* ]]; then missing+=("$name"); fi
  done
  [[ ${#missing[@]} -eq 0 ]] || fail "no integration scenario names or reaches: ${missing[*]}"
}

@test "build-android.yml is covered through publish-internal, not a scenario of its own" {
  require_cmd yq
  [[ ! -d "$SCENARIOS/build-android" ]] || fail "build-android scenario builds Android a second time"
  local covered
  covered="$(covered_workflows)"$'\n'
  if [[ $'\n'"$covered" != *$'\nbuild-android.yml\n'* ]]; then
    fail "build-android.yml is not reached by any scenario"
  fi
}

@test "the uncovered list names only workflows that exist" {
  local entry
  for entry in "${UNCOVERED[@]}"; do
    if [[ "$entry" != *.yml ]]; then continue; fi
    [[ -f "$WORKFLOWS/$entry" ]] || fail "UNCOVERED lists $entry, which is not in .github/workflows/"
  done
}

# A scenario's caller is held to GitHub's rule on called workflows: no called
# job, at any level, may ask for more than its caller grants, or GitHub refuses
# the run before it starts (scripts/integration/permissions.mjs exits 1 naming
# the job and scope). build-web's and publish-production's callers once left out
# the pages and id-token write their deploy jobs ask for, even with the deploy off.
@test "every scenario's caller grants what its called jobs ask for, at every level" {
  require_cmd yq
  dir="$BATS_TEST_TMPDIR/cell/.github/workflows"
  mkdir -p "$dir"
  ln -s "$REPO_ROOT"/.github/workflows/*.yml "$dir/"
  for caller in "$REPO_ROOT"/test/integration/scenarios/*/caller.yml; do
    scenario="$(basename "$(dirname "$caller")")"
    cp "$caller" "$dir/scenario-$scenario.yml"
    run node "$REPO_ROOT/scripts/integration/permissions.mjs" --caller "$dir/scenario-$scenario.yml" \
      --repository "blinkbitcoin/shared-workflows=$BATS_TEST_TMPDIR/cell" --default read
    [ "$status" -eq 0 ] || fail "scenario $scenario: $output"
  done
}

# An advisory published at 00:49 on 2026-12-30 failed check-security on code
# that had passed twenty minutes before: a night records what the advisory
# databases answer that night. Whether the template's dependencies are safe is
# its own CI's question; a scenario asks whether the workflow works.
@test "no scenario's verdict waits on the advisories known that day" {
  require_cmd yq
  require_cmd jq
  local file name uses audit security fail_on called=""
  for file in "$REPO_ROOT"/test/integration/scenarios/*/caller.yml; do
    name="$(basename "$(dirname "$file")")"
    while IFS=$'\t' read -r uses audit security fail_on; do
      case "$uses" in
        ./.github/workflows/check.yml)
          called+=" check"
          [ "$audit" = false ] || fail "$name: check.yml's audit fails on tonight's advisories; pass audit: false"
          ;;
        ./.github/workflows/check-security.yml)
          called+=" security"
          [ "$fail_on" = review ] || fail "$name: the scanners' findings decide the verdict; set SECURITY_FAIL_ON to review, whose answer the AI provider fake fixes"
          ;;
        ./.github/workflows/publish-production.yml)
          [ "$security" = false ] || fail "$name: publish-production.yml runs the security scan; pass security-enabled: false"
          ;;
      esac
    done < <(yq -o json '.jobs' "$file" | jq -r '.[] | [.uses, .with.audit, .with["security-enabled"],
      (.with["environment-variables"] // "{}" | fromjson | .SECURITY_FAIL_ON)] | map(tostring) | @tsv')
  done
  contains "$called" check || fail "no scenario calls check.yml: this test reads nothing"
  contains "$called" security || fail "no scenario calls check-security.yml: this test reads nothing"
}
