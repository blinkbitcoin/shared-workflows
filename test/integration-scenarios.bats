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
  build-ios.yml     # macOS-only: the harness runs Linux containers
  publish-ota.yml   # deferred until OTA is fixed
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
    [[ " ${HARNESS_ONLY[*]} " == *" $(basename "$dir") "* ]] && continue
    used="$(yq -r '.jobs[].uses // ""' "$dir/caller.yml")"
    [[ -n "$used" ]] || fail "$(basename "$dir")/caller.yml has no job with uses:"
    while IFS= read -r file; do
      [[ -z "$file" ]] && continue
      [[ "$file" == ./.github/workflows/*.yml ]] ||
        fail "$(basename "$dir")/caller.yml uses $file, not a local ./.github/workflows/*.yml"
      [[ -f "$BATS_TEST_DIRNAME/../${file#./}" ]] ||
        fail "$(basename "$dir")/caller.yml uses $file, which does not exist"
    done <<< "$used"
  done
}

@test "every reusable workflow except the listed ones is named by a scenario" {
  require_cmd yq
  local workflow name skip missing=()
  for workflow in "$WORKFLOWS"/*.yml; do
    name="$(basename "$workflow")"
    [[ "$name" == self-* ]] && continue
    skip=false
    for entry in "${UNCOVERED[@]}"; do
      [[ "$entry" == "$name" ]] && skip=true
    done
    $skip && continue
    yq -e '.on.workflow_call' "$workflow" > /dev/null 2>&1 || continue
    grep -qE "uses: \./\.github/workflows/$name\$" "$SCENARIOS"/*/caller.yml ||
      missing+=("$name")
  done
  [[ ${#missing[@]} -eq 0 ]] || fail "no integration scenario names: ${missing[*]}"
}

@test "the uncovered list names only workflows that exist" {
  local entry
  for entry in "${UNCOVERED[@]}"; do
    [[ "$entry" == *.yml ]] || continue
    [[ -f "$WORKFLOWS/$entry" ]] || fail "UNCOVERED lists $entry, which is not in .github/workflows/"
  done
}
