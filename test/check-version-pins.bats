#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/self/check-version-pins.sh (`make check-version-pins`): every pinned tool
# version agrees across scripts/lib/versions.sh, the workflow and action input
# defaults, .mise.toml and packages/app-tooling/versions.json. Its only real
# behaviour is failing when they disagree, so each comparison it makes is
# broken here on its own, in a copy of the files it reads, and must fail the
# gate with exit 1 and name what drifted. Also covered: the unmodified pins
# pass silently, a missing yq stops it with a hint, several disagreements
# are all reported in one run, and the make target runs the drift check of the
# generated versions files (render-versions.mjs --check) before this script.

load test_helper

# The files check-version-pins.sh reads, copied into a tree of their own so a test
# can make them disagree without touching the real ones.
FILES="scripts/self/check-version-pins.sh
scripts/lib/versions.sh
$(cd "$REPO_ROOT" && ls .github/workflows/*.yml)
test/fixtures/consumer-min/.github/workflows/ci.yml
packages/app-tooling/doctor.requirements.json
.github/actions/maestro/action.yml
.mise.toml
packages/app-tooling/versions.json"

setup() {
  source "$REPO_ROOT/scripts/lib/versions.sh"
}

# copy_tree - point $TREE and $GATE at a fresh copy of the files the gate
# reads, in a new directory each call so a loop starts every case clean.
copy_tree() {
  local file
  TREE="$(mktemp -d "$BATS_TEST_TMPDIR/tree.XXXXXX")"
  GATE="$TREE/scripts/self/check-version-pins.sh"
  while read -r file; do
    mkdir -p "$TREE/$(dirname "$file")"
    cp "$REPO_ROOT/$file" "$TREE/$file"
  done <<< "$FILES"
}

# drift FILE SED_EXPRESSION - edit one file in $TREE, and fail when the edit
# changed nothing (so a case cannot pass on an expression that no longer
# matches the file). The .bak copy sed leaves is not a file the gate reads.
drift() {
  sed -i.bak "$2" "$TREE/$1"
  ! cmp -s "$TREE/$1" "$TREE/$1.bak" || fail "the edit to $1 matched nothing: $2"
}

# errors - how many error annotations the last run printed.
errors() { grep -c '::error::' <<< "$output" || true; }

@test "the version agreement gate fails when a pin drifts" {
  # It runs as a gate in `make check`, so a break is loud - but nothing asserted
  # that it *fails* when versions disagree, which is its only real behaviour.
  local work="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$work"
  cp -R "$REPO_ROOT/scripts" "$REPO_ROOT/.github" "$REPO_ROOT/packages" "$work/"
  mkdir -p "$work/test/fixtures" && cp -R "$REPO_ROOT/test/fixtures/consumer-min" "$work/test/fixtures/"
  cp "$REPO_ROOT/.mise.toml" "$work/"
  run mise exec -- bash "$work/scripts/self/check-version-pins.sh"
  [ "$status" -eq 0 ] || fail "the unmodified tree must pass: $output"

  sed -i.bak 's/^export YQ_VERSION=.*/export YQ_VERSION="0.0.0"/' "$work/scripts/lib/versions.sh"
  run mise exec -- bash "$work/scripts/self/check-version-pins.sh"
  [ "$status" -ne 0 ] || fail "a drifted yq pin must fail the gate: $output"
  contains "$output" "yq" || fail "does not name the drifted tool: $output"
}

@test "the pins as committed agree, and the gate passes silently" {
  copy_tree
  run bash "$GATE"
  [ "$status" -eq 0 ] || fail "the committed pins must agree: $output"
  [ -z "$output" ] || fail "a passing gate prints nothing: $output"
}

@test "without yq on PATH it stops with an error annotation that says how to run it" {
  copy_tree
  local bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  ln -s "$(command -v dirname)" "$bin/dirname"
  run env PATH="$bin" "$BASH" "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::check-version-pins.sh needs yq on PATH (run it through 'mise exec --')" ||
    fail "the missing yq is not explained: $output"
}

@test "a test-e2e.yml android-api-level default that disagrees fails the gate" {
  copy_tree
  drift .github/workflows/test-e2e.yml "/android-api-level:/,/default:/ s/default: .*/default: 12/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::test-e2e.yml android-api-level default (12) != $ANDROID_API_LEVEL" || fail "$output"
  [ "$(errors)" -eq 1 ] || fail "one drift must be one error: $output"
}

@test "a macos-runner default that is not the pinned iOS runner fails the gate, naming the workflow" {
  copy_tree
  drift .github/workflows/build-ios.yml "/macos-runner:/,/default:/ s/default: .*/default: 'macos-15'/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::.github/workflows/build-ios.yml macos-runner default (macos-15) != $IOS_RUNNER" || fail "$output"
  [ "$(errors)" -eq 1 ] || fail "one drift must be one error: $output"
}

@test "a consumer fixture whose macos-runner falls back to another label fails the gate" {
  copy_tree
  drift test/fixtures/consumer-min/.github/workflows/ci.yml "s/|| '$IOS_RUNNER' }}/|| 'macos-15' }}/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "macos-runner does not fall back to $IOS_RUNNER" || fail "$output"
}

@test "a doctor Xcode minimum that is not the pinned Xcode fails the gate" {
  copy_tree
  drift packages/app-tooling/doctor.requirements.json 's/"minimum": "'"$IOS_XCODE_VERSION"'.0"/"minimum": "1.0.0"/'
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::doctor.requirements.json xcodebuild minimum (1.0.0) != $IOS_XCODE_VERSION.0" || fail "$output"
}

@test "a test-e2e.yml maestro-version default that disagrees fails the gate" {
  copy_tree
  drift .github/workflows/test-e2e.yml "/maestro-version:/,/default:/ s/default: .*/default: '0.0.1'/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::test-e2e.yml maestro-version default (0.0.1) != $MAESTRO_VERSION" || fail "$output"
  [ "$(errors)" -eq 1 ] || fail "one drift must be one error: $output"
}

@test "a maestro action default that disagrees fails the gate" {
  copy_tree
  drift .github/actions/maestro/action.yml "s/default: '$MAESTRO_VERSION'/default: '0.0.1'/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::maestro action default != $MAESTRO_VERSION" || fail "$output"
  [ "$(errors)" -eq 1 ] || fail "one drift must be one error: $output"
}

@test "a build-android.yml bundletool-version default that disagrees fails the gate" {
  copy_tree
  drift .github/workflows/build-android.yml "/bundletool-version:/,/default:/ s/default: .*/default: '0.0.1'/"
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::build-android.yml bundletool-version default (0.0.1) != $BUNDLETOOL_VERSION" || fail "$output"
  [ "$(errors)" -eq 1 ] || fail "one drift must be one error: $output"
}

@test "an ota-cli-version default that disagrees with the eoas pin fails the gate, in every workflow that has one" {
  local wf
  for wf in publish-ota publish-internal publish-beta publish-production; do
    copy_tree
    drift ".github/workflows/$wf.yml" "/ota-cli-version:/,/default:/ s/default: .*/default: '1.4.0'/"
    run bash "$GATE"
    [ "$status" -eq 1 ] || fail "$wf: expected exit 1, got $status: $output"
    contains "$output" "::error::.github/workflows/$wf.yml ota-cli-version default (1.4.0) != $OTA_CLI_VERSION" || fail "$wf: $output"
    [ "$(errors)" -eq 1 ] || fail "$wf: one drift must be one error: $output"
  done
}

@test "each tool pinned in .mise.toml that disagrees with versions.sh fails the gate" {
  local tool want
  for tool in shellcheck actionlint yq typos lefthook zizmor gitleaks; do
    copy_tree
    want="$(yq -r ".tools.\"$tool\".version" "$REPO_ROOT/packages/app-tooling/versions.json")"
    drift .mise.toml "s/^$tool = \".*\"/$tool = \"0.0.1\"/"
    run bash "$GATE"
    [ "$status" -eq 1 ] || fail "$tool: expected exit 1, got $status: $output"
    contains "$output" "::error::.mise.toml $tool != $want" || fail "$tool: $output"
    [ "$(errors)" -eq 1 ] || fail "$tool: one drift must be one error: $output"
  done
}

@test "a bats pin in .mise.toml that is not an exact version fails the gate" {
  copy_tree
  drift .mise.toml 's/^bats = ".*"/bats = "latest"/'
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::.mise.toml bats must be pinned to an exact version" || fail "$output"
}

@test "each tool in versions.json that disagrees with versions.sh fails the gate" {
  local tool want
  for tool in actionlint shellcheck yq typos lefthook zizmor gitleaks; do
    copy_tree
    want="$(yq -r ".tools.\"$tool\".version" "$REPO_ROOT/packages/app-tooling/versions.json")"
    drift packages/app-tooling/versions.json "s/\"$tool\": { \"version\": \"[^\"]*\"/\"$tool\": { \"version\": \"0.0.1\"/"
    run bash "$GATE"
    [ "$status" -eq 1 ] || fail "$tool: expected exit 1, got $status: $output"
    contains "$output" "::error::packages/app-tooling/versions.json $tool (0.0.1) != versions.sh ($want)" || fail "$tool: $output"
    [ "$(errors)" -eq 1 ] || fail "$tool: one drift must be one error: $output"
  done
}

@test "bats, node or pnpm in versions.json that is not what .mise.toml pins fails the gate" {
  local tool
  for tool in bats node pnpm; do
    copy_tree
    drift packages/app-tooling/versions.json "s/\"$tool\": { \"version\": \"[^\"]*\"/\"$tool\": { \"version\": \"99\"/"
    run bash "$GATE"
    [ "$status" -eq 1 ] || fail "$tool: expected exit 1, got $status: $output"
    contains "$output" "::error::packages/app-tooling/versions.json $tool (99) is not what .mise.toml pins" || fail "$tool: $output"
    [ "$(errors)" -eq 1 ] || fail "$tool: one drift must be one error: $output"
  done
}

@test "every disagreement is reported in one run, not only the first" {
  copy_tree
  drift .github/workflows/test-e2e.yml "/android-api-level:/,/default:/ s/default: .*/default: 12/"
  drift packages/app-tooling/versions.json 's/"node": { "version": "[^"]*"/"node": { "version": "99"/'
  run bash "$GATE"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "android-api-level default (12)" || fail "the first drift is missing: $output"
  contains "$output" "versions.json node (99)" || fail "the second drift is missing: $output"
  [ "$(errors)" -eq 2 ] || fail "expected two errors: $output"
}

@test "make check-version-pins first fails on a generated file that has drifted from versions.json, then runs this gate" {
  # The generated half is scripts/self/render-versions.mjs --check, tested in
  # test/render-versions.test.mjs; this holds the target to running both, in
  # that order, so the CI job that runs the target runs the drift check too.
  # Each line runs under scripts/self/time-step.mjs, which times it.
  run make --no-print-directory -n -C "$REPO_ROOT" check-version-pins MISE=
  [ "$status" -eq 0 ] || fail "make -n failed: $output"
  [ "$output" = "node scripts/self/time-step.mjs check-version-pins -- node scripts/self/render-versions.mjs --check
node scripts/self/time-step.mjs check-version-pins -- bash scripts/self/check-version-pins.sh" ] || fail "unexpected recipe: $output"
}
