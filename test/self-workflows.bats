#!/usr/bin/env bats
load test_helper

# The self-* workflows are excluded from workflow-shape.bats (they are this
# repo's own CI, not the family consumers call). Their invariants live here.

CI="$REPO_ROOT/.github/workflows/self-ci.yml"
RELEASE="$REPO_ROOT/.github/workflows/self-release.yml"
PUBLISH="$REPO_ROOT/.github/workflows/self-publish.yml"

# A release PR opened with GITHUB_TOKEN gets a pull_request run GitHub never
# gives a job. workflow_dispatch is the one event that token still fires, so
# self-release.yml starts CI on the PR's branch by name - which needs the
# trigger to exist.
@test "self-ci.yml can be dispatched by name" {
  [ "$(yq -r '.on | has("workflow_dispatch")' "$CI")" = "true" ] \
    || fail "self-ci.yml has no workflow_dispatch trigger; self-release.yml cannot start it on the release PR"
}

@test "self-ci.yml still runs on push to main and on pull_request" {
  [ "$(yq -r '.on.push.branches | join(",")' "$CI")" = "main" ] \
    || fail "self-ci.yml push trigger changed: $(yq -r '.on.push' "$CI")"
  [ "$(yq -r '.on | has("pull_request")' "$CI")" = "true" ] \
    || fail "self-ci.yml lost its pull_request trigger"
}

# The dispatch needs `actions: write`, and release-please needs contents and
# pull-requests. All three are granted on the release-pr job, not at the
# top: a job-level block replaces the top-level one, so a write grant at the top
# would reach every job added later (zizmor's excessive-permissions).
@test "self-release.yml grants the release-pr job its writes, and nothing at the top" {
  for scope in contents pull-requests actions; do
    got="$(yq -r ".jobs.\"release-pr\".permissions.\"$scope\"" "$RELEASE")"
    [ "$got" = "write" ] || fail "release-pr job permissions.$scope is '$got', not write"
  done
  top="$(yq -r '[.permissions // {} | to_entries[] | select(.value == "write") | .key] | join(",")' "$RELEASE")"
  [ -z "$top" ] || fail "self-release.yml grants '$top' at the top level; grant writes per job"
}

# self-release.yml keeps its release PR open with the same reusable workflow a
# consumer calls, from this commit, and has it start self-ci.yml on each release
# PR. How that workflow gates and wires the dispatch is held in
# workflow-shape.bats; here, that this repository uses it that way.
@test "self-release.yml runs the local pr-release.yml, starting self-ci on each release PR" {
  [ "$(yq -r '.jobs."release-pr".uses' "$RELEASE")" = "./.github/workflows/pr-release.yml" ] \
    || fail "self-release.yml does not call the local pr-release.yml: $(yq -r '.jobs."release-pr".uses' "$RELEASE")"
  [ "$(yq -r '.jobs."release-pr".with."ci-workflow"' "$RELEASE")" = "self-ci.yml" ] \
    || fail "self-release.yml does not start self-ci.yml on the release PR"
  for secret in RELEASE_TAGGER_APP_ID RELEASE_TAGGER_APP_PRIVATE_KEY RELEASE_PLEASE_TOKEN; do
    [ "$(yq -r ".jobs.\"release-pr\".secrets.$secret" "$RELEASE")" = "\${{ secrets.$secret }}" ] \
      || fail "self-release.yml does not pass $secret"
  done
}

# The CI workflow is named in self-release.yml. A rename of the file would leave
# the release PR dispatching a name that no longer exists, failing only on a real
# release - so the name is held to the file here.
@test "the CI workflow self-release.yml starts on the release PR exists" {
  ci="$(yq -r '.jobs."release-pr".with."ci-workflow"' "$RELEASE")"
  [ -f "$REPO_ROOT/.github/workflows/$ci" ] || fail "self-release.yml starts $ci, which does not exist"
}

# Each component releases on its own cadence, and its job keys off its tag: one
# spelled wrong there would skip the publish rather than fail it.
@test "self-publish.yml has a job for each component's tag, and only for that one" {
  require_cmd yq
  local component job prefix
  for component in $(yq -p json -r '.packages[] | .component // ."package-name"' "$REPO_ROOT/release-please-config.json"); do
    job="publish-$component" prefix="$component-v"
    [ "$component" != shared-workflows ] || { job=store-notes prefix=v; }
    [ "$(yq -r ".jobs.\"$job\".if" "$PUBLISH")" = "\${{ startsWith(github.ref_name, '$prefix') }}" ] ||
      fail "$job does not run for $prefix tags: $(yq -r ".jobs.\"$job\".if" "$PUBLISH")"
  done
  [ "$(yq -r '.jobs | keys | length' "$PUBLISH")" = 7 ] || fail "a job of self-publish.yml is not covered here"
  [ "$(yq -r '.on | keys | join(",")' "$PUBLISH")" = workflow_dispatch ] || fail "it is started by more than release-tested.sh"
}

# The release PR's CI is the usual gate, but a merge that skipped or bypassed it
# would publish code no test has seen. So the job runs the package's suites
# itself, with self-unit.yml's toolchain, and only then publishes.
@test "self-publish.yml tests app-tooling before it publishes it" {
  local job='.jobs."publish-app-tooling".steps'
  step_index() { yq -r "$job | to_entries[] | select(.value.$1 == \"$2\") | .key" "$PUBLISH"; }
  local mise toolchain package lanes publish
  # Read from self-unit.yml rather than spelled here, so a Dependabot bump of
  # every self-* pin at once does not fail this test, and a bump of one alone does.
  mise="$(yq -r '[.jobs[].steps[] | select((.uses // "") | test("^jdx/mise-action@")) | .uses] | unique | join(" ")' "$REPO_ROOT/.github/workflows/self-unit.yml")"
  [[ -n "$mise" && "$mise" != *" "* ]] || fail "self-unit.yml should set up mise with exactly one mise-action ref, has: '$mise'"
  toolchain="$(step_index uses "$mise")"
  package="$(step_index run 'make test-app-tooling')"
  lanes="$(step_index run 'make test-fastlane')"
  publish="$(yq -r "$job | to_entries[] | select((.value.run // \"\") | test(\"^npm publish\")) | .key" "$PUBLISH" | head -1)"
  [ -n "$toolchain" ] || fail "publish-app-tooling does not set up mise the way self-unit.yml does ($mise)"
  [ -n "$package" ] || fail "publish-app-tooling does not run make test-app-tooling"
  [ -n "$lanes" ] || fail "publish-app-tooling does not run make test-fastlane"
  [ -n "$publish" ] || fail "publish-app-tooling no longer runs npm publish; update this test"
  [ "$toolchain" -lt "$package" ] || fail "mise is set up at step $toolchain, after make test-app-tooling at step $package"
  [ "$package" -lt "$publish" ] || fail "make test-app-tooling runs at step $package, after npm publish at step $publish"
  [ "$lanes" -lt "$publish" ] || fail "make test-fastlane runs at step $lanes, after npm publish at step $publish"
}

# The TypeScript packages each have a suite of their own, which is also what
# holds the committed dist/ they publish to its source.
@test "self-publish.yml tests story-contract and shard-runner before it publishes them" {
  require_cmd yq
  local package steps suite publish
  for package in story-contract shard-runner; do
    steps=".jobs.\"publish-$package\".steps | to_entries[]"
    suite="$(yq -r "$steps | select(.value.run == \"make test-$package\") | .key" "$PUBLISH")"
    publish="$(yq -r "$steps | select((.value.run // \"\") | test(\"^npm publish\")) | .key" "$PUBLISH")"
    [ -n "$suite" ] || fail "publish-$package does not run make test-$package"
    [ -n "$publish" ] || fail "publish-$package no longer runs npm publish; update this test"
    [ "$suite" -lt "$publish" ] || fail "make test-$package runs at step $suite, after npm publish at step $publish"
  done
}

@test "self-unit.yml runs every suite make test runs" {
  require_cmd yq
  local suites suite runs
  suites="$(sed -n 's/^test:\([^#]*\)##.*/\1/p' "$REPO_ROOT/Makefile")"
  contains "$suites" "test-shard-runner" || fail "make test names no suites, or not shard-runner's: $suites"
  runs="$(yq -r '.jobs[].steps[].run // ""' "$REPO_ROOT/.github/workflows/self-unit.yml")"
  for suite in $suites; do
    grep -qxF "make $suite" <<< "$runs" || fail "no job of self-unit.yml runs make $suite"
  done
}

# The caller permissions table ships in the package, and the comparison with the
# workflows lives in make test-scripts, which the publish job does not run.
@test "publish-app-tooling checks the caller permissions table before it publishes" {
  require_cmd yq
  local job='.jobs."publish-app-tooling".steps' check publish
  check="$(yq -r "$job | to_entries[] | select((.value.run // \"\") == \"node scripts/self/render-caller-permissions.mjs --check\") | .key" "$PUBLISH")"
  publish="$(yq -r "$job | to_entries[] | select((.value.run // \"\") | test(\"^npm publish\")) | .key" "$PUBLISH" | head -1)"
  [ -n "$check" ] || fail "publish-app-tooling does not run render-caller-permissions.mjs --check"
  [ -n "$publish" ] || fail "publish-app-tooling no longer runs npm publish; update this test"
  [ "$check" -lt "$publish" ] || fail "the caller permissions check runs at step $check, after npm publish at step $publish"
}

# Prepare and Build iOS pass the template's fixed identifiers, so a dispatch naming
# another repository must skip them. Build iOS needs Prepare, so the gate sits on
# Prepare alone.
@test "self-smoke runs Prepare and Build iOS only against the template's repository" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/self-smoke.yml" cond default
  default="$(yq -r '.on.workflow_dispatch.inputs.repository.default' "$f")"
  cond="$(yq -r '.jobs.prepare.if' "$f")"
  [[ "$cond" == *"inputs.repository == '$default'"* ]] \
    || fail "prepare is not gated on the dispatched repository being the default ($default): $cond"
  [[ "$cond" == *"github.event_name != 'workflow_dispatch'"* ]] || fail "the schedule run no longer takes Prepare: $cond"
  [ "$(yq -r '.jobs."build-ios".needs' "$f")" = "prepare" ] || fail "build-ios does not need prepare, so skipping prepare would not skip it"
}

# The smoke runs the template's iOS E2E as the template's ci.yml does: on
# test-e2e.yml's default, Release, with the mock API's URL in the bundle. The
# URL is the template's, so a dispatch naming another repository passes none.
@test "self-smoke's E2E takes the Release default and passes the mock API's URL for the template only" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/self-smoke.yml" default variables
  default="$(yq -r '.on.workflow_dispatch.inputs.repository.default' "$f")"
  [ "$(yq -r '.jobs.e2e.with | has("ios-configuration")' "$f")" = false ] ||
    fail "self-smoke sets ios-configuration, so it no longer runs what a caller gets by default"
  variables="$(yq -r '.jobs.e2e.with."environment-variables"' "$f")"
  [ "$variables" = "\${{ (inputs.repository || '$default') == '$default' && '{\"EXPO_PUBLIC_API_URL\":\"http://localhost:8082/graphql\"}' || '' }}" ] ||
    fail "environment-variables is not the mock API's URL for the template and empty otherwise: $variables"
}

# The bare React Native path (committed ios/ and android/, no dev client, Debug
# loading from `react-native start`) runs for real only here: against a bare test
# app, beside the template, under the same schedule and dispatch rules.
SMOKE="$REPO_ROOT/.github/workflows/self-smoke.yml"
BARE_REPOSITORY="\${{ inputs.bare-repository || format('{0}/react-native-mobile-template-bare', github.repository_owner) }}"

@test "self-smoke runs the bare test app's Checks, Unit, E2E, Prepare and Build iOS from the owner's repository" {
  local job
  for job in checks-bare unit-bare e2e-bare prepare-bare build-ios-bare; do
    [ "$(yq -r ".jobs.\"$job\".with.repository" "$SMOKE")" = "$BARE_REPOSITORY" ] ||
      fail "$job does not take the bare app from the input or the owner's repository"
    [ "$(yq -r ".jobs.\"$job\".with.ref" "$SMOKE")" = "\${{ inputs.bare-ref || 'main' }}" ] ||
      fail "$job does not take the bare app's ref from the input or main"
  done
  [ "$(yq -r '.jobs."checks-bare".uses' "$SMOKE")" = ./.github/workflows/check.yml ] || fail "checks-bare does not call check.yml"
  [ "$(yq -r '.jobs."unit-bare".uses' "$SMOKE")" = ./.github/workflows/test-unit.yml ] || fail "unit-bare does not call test-unit.yml"
  [ "$(yq -r '.jobs."e2e-bare".uses' "$SMOKE")" = ./.github/workflows/test-e2e.yml ] || fail "e2e-bare does not call test-e2e.yml"
  [ "$(yq -r '.jobs."prepare-bare".uses' "$SMOKE")" = ./.github/workflows/build-prepare.yml ] || fail "prepare-bare does not call build-prepare.yml"
  [ "$(yq -r '.jobs."build-ios-bare".uses' "$SMOKE")" = ./.github/workflows/build-ios.yml ] || fail "build-ios-bare does not call build-ios.yml"
}

# On the weekly schedule there is no inputs context: a gate on inputs.bare
# alone would read null and skip every bare job without a word. A dispatch
# naming another repository runs that repository alone, as it skips Prepare:
# it should not spend a bare Android E2E nobody asked for.
@test "self-smoke's bare jobs run on the schedule, and on a dispatch of the template with bare on" {
  local job condition
  [ "$(yq -r '.on.workflow_dispatch.inputs.bare.default' "$SMOKE")" = true ] || fail "bare is not on by default"
  for job in checks-bare unit-bare e2e-bare prepare-bare; do
    condition="$(yq -r ".jobs.\"$job\".if" "$SMOKE")"
    contains "$condition" "github.event_name != 'workflow_dispatch' || inputs.bare" ||
      fail "$job does not run on the schedule and on a dispatch with bare on: $condition"
    contains "$condition" "inputs.repository == format('{0}/react-native-mobile-template', github.repository_owner)" ||
      fail "$job runs on a dispatch naming another repository: $condition"
  done
  for job in unit-bare e2e-bare prepare-bare; do
    condition="$(yq -r ".jobs.\"$job\".if" "$SMOKE")"
    contains "$condition" "!inputs.contract-only" || fail "$job ignores contract-only: $condition"
  done
  [ "$(yq -r '.jobs."checks-bare".with."contract-only"' "$SMOKE")" = "$(yq -r '.jobs.checks.with."contract-only"' "$SMOKE")" ] ||
    fail "checks-bare does not pass contract-only as checks does"
}

@test "self-smoke's bare E2E is the bare caller's: Debug, no dev client, its own mock API" {
  local key
  [ "$(yq -r '.jobs."e2e-bare".with."native-stack"' "$SMOKE")" = bare ] || fail "e2e-bare does not say the bare stack"
  [ "$(yq -r '.jobs."checks-bare".with."native-stack"' "$SMOKE")" = bare ] || fail "checks-bare does not say the bare stack, as the app's ci.yml does"
  [ "$(yq -r '.jobs."e2e-bare".with."dev-client"' "$SMOKE")" = false ] || fail "e2e-bare does not turn the dev client off"
  [ "$(yq -r '.jobs."e2e-bare".with."mock-api-command"' "$SMOKE")" = "pnpm dev:api" ] || fail "e2e-bare does not start the app's mock API"
  for key in ios android; do
    [ "$(yq -r ".jobs.\"e2e-bare\".with.$key" "$SMOKE")" = "$(yq -r ".jobs.e2e.with.$key" "$SMOKE")" ] ||
      fail "e2e-bare's $key differs from e2e's"
  done
  for key in ios-configuration environment-variables; do
    [ "$(yq -r ".jobs.\"e2e-bare\".with | has(\"$key\")" "$SMOKE")" = false ] ||
      fail "e2e-bare sets $key, so it does not run what a bare caller gets by default"
  done
}

# The release side of the bare path, as the template's: Prepare resolves the
# version and the bare fingerprint, and Build iOS archives the committed
# workspace as Release and verifies it, unsigned, with the app's own
# identifiers. Build iOS needs Prepare, so every gate on Prepare gates both.
@test "self-smoke builds the bare test app for release: Prepare, then an unsigned Build iOS with its identifiers" {
  local key
  [ "$(yq -r '.jobs."build-ios-bare".needs' "$SMOKE")" = prepare-bare ] || fail "build-ios-bare does not need prepare-bare"
  for key in stage reserve-tag require-green-workflow build-number-offset; do
    [ "$(yq -r ".jobs.\"prepare-bare\".with.\"$key\"" "$SMOKE")" = "$(yq -r ".jobs.prepare.with.\"$key\"" "$SMOKE")" ] ||
      fail "prepare-bare's $key differs from prepare's"
  done
  for job in prepare-bare build-ios-bare; do
    [ "$(yq -r ".jobs.\"$job\".with.\"native-stack\"" "$SMOKE")" = bare ] || fail "$job does not say the bare stack"
    [ "$(yq -r ".jobs.\"$job\".with | has(\"environment-variables\")" "$SMOKE")" = false ] ||
      fail "$job passes environment variables the bare app does not read"
  done
  [ "$(yq -r '.jobs."build-ios-bare".with."ios-bundle-id"' "$SMOKE")" = com.example.rnmtbare ] || fail "build-ios-bare's bundle identifier is not the app's"
  [ "$(yq -r '.jobs."build-ios-bare".with."ios-scheme"' "$SMOKE")" = RNMobileTemplateBare ] || fail "build-ios-bare's scheme is not the app's"
  [ "$(yq -r '.jobs."build-ios-bare".with."android-package"' "$SMOKE")" = com.example.rnmtbare ] || fail "build-ios-bare's package is not the app's"
  [ "$(yq -r '.jobs."build-ios-bare".with."ios-signing-enabled"' "$SMOKE")" = false ] || fail "build-ios-bare signs"
  [ "$(yq -r '.jobs."build-ios-bare".with.version' "$SMOKE")" = '${{ needs.prepare-bare.outputs.version }}' ] || fail "build-ios-bare's version is not prepare-bare's"
  [ "$(yq -r '.jobs."build-ios-bare".with."build-number"' "$SMOKE")" = '${{ needs.prepare-bare.outputs.build-number }}' ] ||
    fail "build-ios-bare's build number is not prepare-bare's"
}

@test "self-smoke's bare jobs name no organisation" {
  local named
  named="$(yq -r '.jobs | with_entries(select(.key | test("-bare$"))) | .. | select(tag == "!!str")' "$SMOKE" | grep -c blinkbitcoin || true)"
  [ "$named" = 0 ] || fail "a bare job names the organisation $named time(s)"
}

# Attesting needs an OIDC token to sign with and the right to store the
# attestation; publishing needs packages. A job-level block replaces the
# top-level one, so contents: read is declared again here or checkout fails.
# Nothing beyond those four: the job runs the package's code before it publishes.
@test "publish-app-tooling may attest and publish, still reads contents, and holds nothing more" {
  local grant
  grant="$(yq -r '.jobs."publish-app-tooling".permissions | to_entries | map(.key + "=" + .value) | sort | join(",")' "$PUBLISH")"
  [ "$grant" = "attestations=write,contents=read,id-token=write,packages=write" ] \
    || fail "publish-app-tooling grants '$grant', not attestations=write,contents=read,id-token=write,packages=write"
}

# `npm publish --provenance` works only against registry.npmjs.org, so the
# provenance is an artifact attestation. It means something only if the file
# attested is the file published: pack once, attest that tarball, publish it.
@test "publish-app-tooling packs, attests that tarball, then publishes that tarball" {
  steps='.jobs."publish-app-tooling".steps'
  index() { yq -r "[$steps[] | .$1] | to_entries[] | select(.value != null and (.value | test(\"$2\"))) | .key" "$PUBLISH" | head -1; }
  pack="$(index run 'scripts/self/pack-app-tooling\\.sh')"
  attest="$(index uses '^actions/attest-build-provenance@')"
  publish="$(index run '^npm publish')"
  [ -n "$pack" ] || fail "publish-app-tooling has no step running scripts/self/pack-app-tooling.sh"
  [ -n "$attest" ] || fail "publish-app-tooling has no actions/attest-build-provenance step"
  [ -n "$publish" ] || fail "publish-app-tooling has no npm publish step"
  [ "$pack" -lt "$attest" ] || fail "the attest step ($attest) does not come after the pack step ($pack)"
  [ "$attest" -lt "$publish" ] || fail "the publish step ($publish) does not come after the attest step ($attest)"

  pack_id="$(yq -r "$steps[$pack].id" "$PUBLISH")"
  [ "$pack_id" != "null" ] || fail "the pack step has no id, so nothing can read its tarball output"
  tarball="\${{ steps.$pack_id.outputs.tarball }}"
  [ "$(yq -r "$steps[$attest].with.\"subject-path\"" "$PUBLISH")" = "$tarball" ] \
    || fail "the attest step does not attest the packed tarball: $(yq -r "$steps[$attest].with" "$PUBLISH")"
  [ "$(yq -r "$steps[$publish].run" "$PUBLISH")" = 'npm publish "$TARBALL"' ] \
    || fail "the publish step does not publish the packed tarball: $(yq -r "$steps[$publish].run" "$PUBLISH")"
  [ "$(yq -r "$steps[$publish].env.TARBALL" "$PUBLISH")" = "$tarball" ] \
    || fail "TARBALL is not the packed tarball: $(yq -r "$steps[$publish].env.TARBALL" "$PUBLISH")"
}

# One release PR per package, and both bump adjacent lines of the shared
# manifest: merging one leaves the other conflicting. release-please rebuilds
# an open PR only when its notes change - unless always-update is set, which
# rebuilds every open one on each push to main. Without it the other PR sits
# conflicting until someone rebases it by hand (#55, #76).
@test "release-please rebuilds every open release PR, so two PRs cannot leave each other conflicting" {
  config="$REPO_ROOT/release-please-config.json"
  [ "$(jq -r '."always-update"' "$config")" = "true" ] \
    || fail "release-please-config.json has separate-pull-requests without always-update; a release of one package leaves the other's PR conflicting on .release-please-manifest.json"
}

# --------------------------------------------------------------------------
# The store notes dry run: pr-store-notes.yml, executed for real.
#
# Every other reusable workflow runs only inside a consumer, so a mistake in
# one ships with every gate here green. self-store-notes.yml runs this one
# against the template in a dry run, on every change and before `v0` moves.
# --------------------------------------------------------------------------
SELF_STORE_NOTES="$REPO_ROOT/.github/workflows/self-store-notes.yml"

@test "self-store-notes.yml runs the local pr-store-notes.yml against the template in a dry run" {
  require_cmd yq
  [ "$(yq -r '.on | has("workflow_call")' "$SELF_STORE_NOTES")" = "true" ] || fail "self-store-notes.yml is not callable"
  [ "$(yq -r '.jobs."dry-run".name' "$SELF_STORE_NOTES")" = "Dry run" ] || fail "the dry run job was renamed"
  [ "$(yq -r '.jobs.draft.name' "$REPO_ROOT/.github/workflows/pr-store-notes.yml")" = "Draft" ] \
    || fail "pr-store-notes.yml's job was renamed"
  # Local, not @v0: the dry run has to run the ref under review.
  [ "$(yq -r '.jobs."dry-run".uses' "$SELF_STORE_NOTES")" = "./.github/workflows/pr-store-notes.yml" ] \
    || fail "the dry run does not call the local pr-store-notes.yml: $(yq -r '.jobs."dry-run".uses' "$SELF_STORE_NOTES")"
  [ "$(yq -r '.jobs."dry-run".with.repository' "$SELF_STORE_NOTES")" = "blinkbitcoin/react-native-mobile-template" ] \
    || fail "the dry run no longer targets the template"
  [ "$(yq -r '.jobs."dry-run".with.ref' "$SELF_STORE_NOTES")" = "main" ] || fail "the dry run no longer reads the template's main"
  [ "$(yq -r '.jobs."dry-run".with."dry-run"' "$SELF_STORE_NOTES")" = "true" ] || fail "the dry-run input is off - it would edit a PR"
  [ "$(yq -r '.jobs."dry-run".with."body-file"' "$SELF_STORE_NOTES")" = ".workflows/packages/app-tooling/fixtures/store-notes/release-body.md" ] \
    || fail "the dry run reads no body file, so it would need a release PR"
  [ "$(yq -r '.jobs."dry-run".with."pr-number" // ""' "$SELF_STORE_NOTES")" = "" ] || fail "the dry run names a PR"
  [ "$(yq -r '.jobs."dry-run".secrets // "none"' "$SELF_STORE_NOTES")" = "none" ] || fail "the dry run passes secrets"
  [ "$(yq -r '.jobs."dry-run".permissions."pull-requests"' "$SELF_STORE_NOTES")" = "write" ] \
    || fail "the dry run does not grant what pr-store-notes.yml's job declares"
}

@test "self-store-notes.yml checks the section output with its own script" {
  require_cmd yq
  [ "$(yq -r '.jobs."validate".name' "$SELF_STORE_NOTES")" = "Validate" ] || fail "the validate job was renamed"
  [ "$(yq -r '.jobs.validate.needs' "$SELF_STORE_NOTES")" = "dry-run" ] || fail "the section check does not wait on the dry run"
  [ "$(yq -r '.jobs.validate."timeout-minutes"' "$SELF_STORE_NOTES")" != "null" ] || fail "the section check has no timeout"
  step="$(yq -r '.jobs.validate.steps[] | select(.run != null)' "$SELF_STORE_NOTES")"
  [ "$(yq -r '.run' <<<"$step")" = "bash scripts/self/check-store-notes-section.sh" ] \
    || fail "the section check does not run scripts/self/check-store-notes-section.sh: $step"
  [ "$(yq -r '.env.SECTION' <<<"$step")" = '${{ needs.dry-run.outputs.section }}' ] \
    || fail "the section check does not read the dry run's section output: $step"
  [ -f "$REPO_ROOT/scripts/self/check-store-notes-section.sh" ] || fail "the check script is gone"
}

@test "self-ci.yml runs the dry run on every change, with the grant the called job declares" {
  require_cmd yq
  [ "$(yq -r '.jobs."store-notes".uses' "$CI")" = "./.github/workflows/self-store-notes.yml" ] \
    || fail "self-ci.yml does not call self-store-notes.yml"
  [ "$(yq -r '.jobs."store-notes".name' "$CI")" = "Store notes" ] || fail "the store notes job was renamed"
  [ "$(yq -r '.jobs."store-notes".if // "always"' "$CI")" = "always" ] || fail "the dry run is gated: $(yq -r '.jobs."store-notes".if' "$CI")"
  [ "$(yq -r '.jobs."store-notes".permissions.contents' "$CI")" = "read" ] || fail "the dry run job does not grant contents: read"
  [ "$(yq -r '.jobs."store-notes".permissions."pull-requests"' "$CI")" = "write" ] \
    || fail "the dry run job does not grant pull-requests: write, so the called job cannot start"
}

# tag-major.sh force-moves `v0`, the latest release that the docs' links and
# the store-release plugin follow. A release whose dry run failed must leave
# the tags where they were.
@test "self-publish.yml moves the major tag only after the release commit's dry run passed" {
  require_cmd yq
  [ "$(yq -r '.jobs."store-notes".uses' "$PUBLISH")" = "./.github/workflows/self-store-notes.yml" ] \
    || fail "self-publish.yml does not run the dry run"
  [ "$(yq -r '.jobs."store-notes".permissions."pull-requests"' "$PUBLISH")" = "write" ] \
    || fail "the release dry run does not grant pull-requests: write"
  needs="$(yq -r '.jobs."major-tag".needs | (select(type == "!!seq") | join(",")) // .' "$PUBLISH")"
  [[ ",$needs," == *",store-notes,"* ]] || fail "major-tag does not need the dry run: $needs"
  # `always()` or `!cancelled()` would run it past a failed dry run.
  not_contains "$(yq -r '.jobs."major-tag".if' "$PUBLISH")" "always()" || fail "major-tag runs past a failed dry run"
  not_contains "$(yq -r '.jobs."major-tag".if' "$PUBLISH")" "cancelled()" || fail "major-tag runs past a failed dry run"
}

# --------------------------------------------------------------------------
# The gate list and the job list, held together.
#
# self-ci.yml used to run `make check` as one job, which made "CI runs every
# gate" true by construction. Splitting it into a job per gate - so a run graph
# names the one that failed - gives up that guarantee: a target added to
# `check:` would be enforced by the pre-push hook and by no CI job at all. That
# is the same drift consumer-contract.bats exists to catch on the consumer
# side, and it is caught here the same way, by reading both lists rather than
# keeping a third by hand.
# --------------------------------------------------------------------------
SELF_CHECKS="$REPO_ROOT/.github/workflows/self-checks.yml"
SELF_UNIT="$REPO_ROOT/.github/workflows/self-unit.yml"

# The targets `make check` depends on, read out of the Makefile at run time.
check_prerequisites() {
  local line deps
  line="$(grep -E '^check:' "$REPO_ROOT/Makefile" | head -1)"
  deps="${line#check:}"
  deps="${deps%%##*}"
  tr ' ' '\n' <<<"$deps" | sed '/^$/d' | sort -u
}

# Every make target some job in the two called workflows actually runs. A step
# may name several (`make check-ci`), so the line is split too.
ci_make_targets() {
  local f
  for f in "$SELF_CHECKS" "$SELF_UNIT"; do
    yq -r '[.jobs[].steps[] | .run // ""] | .[]' "$f"
  done | sed -nE 's/^[[:space:]]*make[[:space:]]+([a-z0-9 _-]+)$/\1/p' \
    | tr ' ' '\n' | sed '/^$/d' | sort -u
}

@test "every gate make check depends on is run by a self-CI job" {
  require_cmd yq
  local missing=()
  while IFS= read -r target; do
    ci_make_targets | grep -qx "$target" || missing+=("$target")
  done < <(check_prerequisites)
  [ "${#missing[@]}" -eq 0 ] \
    || fail "make check runs these gates and no self-CI job does: ${missing[*]}"
}

# The other direction. A job running a target that `make check` does not reach
# is a gate CI enforces and `make check` does not, so a green local run would
# be a claim about coverage it does not have.
@test "every make target a self-CI job runs is reachable from make check" {
  require_cmd yq
  local extra=()
  while IFS= read -r target; do
    check_prerequisites | grep -qx "$target" || extra+=("$target")
  done < <(ci_make_targets)
  [ "${#extra[@]}" -eq 0 ] \
    || fail "these self-CI jobs run a target make check does not: ${extra[*]}"
}

# The extractors are the load-bearing part: one that silently found nothing
# would make both cases above pass by vacuum.
@test "the self-CI extractors find the gates and the jobs" {
  require_cmd yq
  [ "$(check_prerequisites | wc -l)" -ge 5 ] \
    || fail "check_prerequisites found almost nothing: $(check_prerequisites | tr '\n' ' ')"
  [ "$(ci_make_targets | wc -l)" -ge 5 ] \
    || fail "ci_make_targets found almost nothing: $(ci_make_targets | tr '\n' ' ')"
}

# --- timing ---------------------------------------------------------------------
#
# `make check` and each self-CI job record how long every gate and every test
# took (scripts/self/time-step.mjs, scripts/self/timing-report.mjs), so a slow
# suite is measured rather than guessed at. A gate whose recipe line skipped
# $(TIMED) would silently fall out of the numbers, and a job without the report
# and upload steps would leave its numbers on the runner.

# Each recipe line of TARGET, a continued line (after a trailing `\`) joined to
# the line it continues, one per output line.
recipe_lines() {
  awk -v target="$1" '
    $0 ~ "^" target ":" { inside = 1; next }
    inside && /^\t/ {
      line = substr($0, 2)
      if (joining) { current = current " " line } else { current = line }
      joining = (line ~ /\\$/)
      if (!joining) print current
      next
    }
    inside { inside = 0 }
  ' "$REPO_ROOT/Makefile"
}

@test "every recipe line of every gate make check runs is timed through \$(TIMED)" {
  local target line count=0 untimed=()
  while IFS= read -r target; do
    while IFS= read -r line; do
      count=$((count + 1))
      case "$line" in
        '$(TIMED) '*) ;;
        *) untimed+=("$target: $line") ;;
      esac
    done < <(recipe_lines "$target")
  done < <(check_prerequisites)
  [ "$count" -ge 10 ] || fail "found only $count recipe lines: recipe_lines is broken"
  [ "${#untimed[@]}" -eq 0 ] || fail "recipe lines not run through \$(TIMED):$(printf '\n  %s' "${untimed[@]}")"
}

@test "TIMED runs a line through time-step.mjs under the target's name, and the test targets write their reports into the run" {
  grep -qxF 'TIMED = $(MISE) node scripts/self/time-step.mjs $@ --' "$REPO_ROOT/Makefile" \
    || fail "TIMED no longer runs scripts/self/time-step.mjs with the target's name"
  grep -qxF 'TIMING_DIR ?= .timing/$(TIMING_RUN)' "$REPO_ROOT/Makefile" || fail "TIMING_DIR is not .timing/\$(TIMING_RUN)"
  contains "$(recipe_lines test-unit)" '--timing --report-formatter junit --output $(TIMING_DIR) ' \
    || fail "test-unit writes no JUnit report into the run: $(recipe_lines test-unit)"
  local target directory
  # pnpm runs app-tooling's tests from the package, so its report's path is absolute.
  for target in 'test-app-tooling:$(abspath $(TIMING_DIR))' 'test-scripts:$(TIMING_DIR)'; do
    directory="${target#*:}"
    target="${target%%:*}"
    contains "$(recipe_lines "$target")" "--test-reporter=spec --test-reporter-destination=stdout" \
      || fail "$target no longer prints its spec report and coverage table: $(recipe_lines "$target")"
    contains "$(recipe_lines "$target")" "--test-reporter=junit --test-reporter-destination=$directory/$target.xml" \
      || fail "$target writes no JUnit report into the run: $(recipe_lines "$target")"
  done
}

# The report ends `check` and `test`, and must never fail them: the pre-push
# hook runs `make check`, and timing is advice, not a gate.
@test "make check and make test end with the timing report, which cannot fail them" {
  local target
  for target in check test; do
    [ "$(recipe_lines "$target")" = '-$(MISE) node scripts/self/timing-report.mjs $(TIMING_DIR)' ] \
      || fail "$target does not end with the report, ignoring its failure: $(recipe_lines "$target")"
  done
  [ "$(recipe_lines report-timing)" = '$(MISE) node scripts/self/timing-report.mjs' ] \
    || fail "report-timing does not report the newest run: $(recipe_lines report-timing)"
}

# Every job of the two called workflows that runs make, as `FILE JOB`.
make_jobs() {
  local f
  for f in "$SELF_CHECKS" "$SELF_UNIT"; do
    yq -r '.jobs | to_entries[] | select([.value.steps[] | .run // "" | test("^make ")] | any) | .key' "$f" \
      | sed "s|^|$f |"
  done
}

@test "every self-CI job that runs make names its timing run, and ends by reporting and uploading it" {
  require_cmd yq
  local f job where report upload suffix count=0 bad=()
  while read -r f job; do
    count=$((count + 1))
    where="${f##*/} job $job"
    # A matrix job's runs would share one name; each takes its group too.
    suffix=""
    # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
    [ "$(yq -r ".jobs.\"$job\".strategy.matrix // \"\"" "$f")" = "" ] || suffix='-${{ matrix.group }}'
    # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
    [ "$(yq -r ".jobs.\"$job\".env.TIMING_RUN" "$f")" = '${{ github.run_id }}-${{ github.job }}'"$suffix" ] \
      || bad+=("$where: env.TIMING_RUN is not the run id and the job")
    report="$(yq -r ".jobs.\"$job\".steps[-2] | [.name, .if, .\"continue-on-error\", .run] | join(\"|\")" "$f")"
    [ "$report" = "Timing report|always()|true|node scripts/self/timing-report.mjs" ] \
      || bad+=("$where: the next-to-last step is not the report under always() and continue-on-error: $report")
    upload="$(yq -r ".jobs.\"$job\".steps[-1] | [.name, .if, .uses, .with.name, .with.path, .with.\"include-hidden-files\", .with.\"retention-days\", .with.\"if-no-files-found\", .with.overwrite] | join(\"|\")" "$f")"
    # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
    [ "$upload" = 'Upload timing|always()|actions/upload-artifact@v7|timing-${{ github.job }}'"$suffix"'|.timing/
!.timing/latest
|true|14|ignore|true' ] || bad+=("$where: the last step is not the timing upload: $upload")
  done < <(make_jobs)
  [ "$count" -ge 5 ] || fail "found only $count jobs running make: make_jobs is broken"
  [ "${#bad[@]}" -eq 0 ] || fail "jobs without timing:$(printf '\n  %s' "${bad[@]}")"
}

# --- which gates a change runs ------------------------------------------------
#
# self-ci.yml's `changes` job classifies the diff with scripts/self/changed-gates.sh
# (its cases are in changed-gates.bats) and hands each narrow gate a boolean.
# These cases hold the wiring: every class reaches its job, and the gates that
# read the whole tree or the whole history carry no class at all.

CHECKS="$REPO_ROOT/.github/workflows/self-checks.yml"
UNIT="$REPO_ROOT/.github/workflows/self-unit.yml"

@test "self-ci.yml classifies with changed-gates.sh against the PR base only" {
  require_cmd yq
  step=$(yq -r '.jobs.changes.steps[] | select(.id == "classify")' "$CI")
  contains "$step" 'bash scripts/self/changed-gates.sh "$BASE_SHA" "$HEAD_SHA"' \
    || fail "the classify step does not run changed-gates.sh: $step"
  # PR only: a push to main and the release PR's dispatch then have no base and
  # run every gate, so main's push run - the one that counts - stays complete.
  [ "$(yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env.BASE_SHA' "$CI")" \
    = '${{ github.event.pull_request.base.sha }}' ] || fail "BASE_SHA is not the PR base alone"
  [ "$(yq -r '.jobs.changes.steps[0].with."fetch-depth"' "$CI")" = "0" ] \
    || fail "the changes checkout is shallow; the base would be absent"
}

@test "self-ci.yml hands each class to its gate, reading an empty output as run" {
  require_cmd yq
  for pair in checks:ci checks:versions unit:package; do
    job="${pair%%:*}" class="${pair##*:}"
    [ "$(yq -r ".jobs.$job.needs" "$CI")" = "changes" ] || fail "$job does not need changes"
    [ "$(yq -r ".jobs.$job.with.$class" "$CI")" = "\${{ needs.changes.outputs.$class != 'false' }}" ] \
      || fail "$job does not pass $class as != 'false': $(yq -r ".jobs.$job.with" "$CI")"
    [ "$(yq -r ".jobs.changes.outputs.$class" "$CI")" = "\${{ steps.classify.outputs.$class }}" ] \
      || fail "the changes job does not expose $class"
  done
}

@test "each narrow gate runs on its input, which defaults to true" {
  require_cmd yq
  for spec in "$CHECKS:ci:ci" "$CHECKS:versions:versions" "$UNIT:package:package"; do
    file="${spec%%:*}" rest="${spec#*:}"
    job="${rest%%:*}" input="${rest##*:}"
    [ "$(yq -r ".jobs.$job.if" "$file")" = "\${{ inputs.$input }}" ] \
      || fail "$(basename "$file") $job is not gated on inputs.$input"
    [ "$(yq -r ".on.workflow_call.inputs.$input.default" "$file")" = "true" ] \
      || fail "$(basename "$file") input $input does not default to true"
  done
}

@test "self-unit.yml's Tests matrix runs make test-unit once per group, and the groups cover every test file" {
  require_cmd yq
  local groups group all=""
  groups="$(yq -r '.jobs.tests.strategy.matrix.include[].group' "$UNIT")"
  [ "$(wc -l <<<"$groups")" -eq 3 ] || fail "not three groups: $groups"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$(yq -r '.jobs.tests.env.TEST_UNIT_GROUP' "$UNIT")" = '${{ matrix.group }}' ] || fail "TEST_UNIT_GROUP is not the matrix group"
  [ "$(yq -r '.jobs.tests.strategy."fail-fast"' "$UNIT")" = "false" ] || fail "one red group would cancel the others"
  # shellcheck disable=SC2016
  [ "$(yq -r '.jobs.tests.name' "$UNIT")" = 'Tests / ${{ matrix.title }}' ] || fail "the job is not named after its group"
  yq -r '.jobs.tests.steps[].run // ""' "$UNIT" | grep -qx 'make test-unit' || fail "the job does not run make test-unit"
  while IFS= read -r group; do
    run bash "$REPO_ROOT/scripts/self/test-group.sh" "$group"
    [ "$status" -eq 0 ] || fail "test-group.sh $group: $output"
    all+="$output"$'\n'
  done <<<"$groups"
  [ "$(sed '/^$/d' <<<"$all" | env LC_ALL=C sort)" = "$(cd "$REPO_ROOT" && find test -maxdepth 1 -name '*.bats' | env LC_ALL=C sort)" ] ||
    fail "the matrix groups do not list every test file exactly once"
}

@test "the gates that read the whole tree or history carry no class" {
  require_cmd yq
  for job in security docs; do
    [ "$(yq -r ".jobs.$job.if // \"\"" "$CHECKS")" = "" ] || fail "self-checks.yml $job gained an if"
  done
  [ "$(yq -r '.jobs.commits.if' "$CHECKS")" = "github.event_name == 'pull_request'" ] \
    || fail "commits is gated on more than the event: $(yq -r '.jobs.commits.if' "$CHECKS")"
  [ "$(yq -r '.jobs.tests.if // ""' "$UNIT")" = "" ] || fail "self-unit.yml tests gained an if"
}

# --- the dependency age check -------------------------------------------------
#
# Dependabot only proposes a bump and never moves the tools in versions.json,
# so self-dependency-age.yml is what enforces the age limit. It needs the
# network, so it is a scheduled run of `make check-dependency-age` and not a
# gate of `make check`: a gate whose verdict changes with each release upstream
# would turn a PR red for something it did not touch.
DEPENDENCY_AGE="$REPO_ROOT/.github/workflows/self-dependency-age.yml"

@test "self-dependency-age.yml runs weekly and on dispatch, reading contents and nothing more" {
  require_cmd yq
  [ "$(yq -r '.name' "$DEPENDENCY_AGE")" = "Self dependency age" ] || fail "the display name is not the file stem in words"
  [ "$(yq -r '.on | keys | sort | join(",")' "$DEPENDENCY_AGE")" = "schedule,workflow_dispatch" ] \
    || fail "triggers are $(yq -r '.on | keys | join(",")' "$DEPENDENCY_AGE"), not schedule and workflow_dispatch"
  [ "$(yq -r '.on.schedule | length' "$DEPENDENCY_AGE")" = "1" ] || fail "not one schedule"
  [[ "$(yq -r '.on.schedule[0].cron' "$DEPENDENCY_AGE")" =~ ^[0-9]+\ [0-9]+\ \*\ \*\ [0-6]$ ]] \
    || fail "the schedule is not weekly: $(yq -r '.on.schedule[0].cron' "$DEPENDENCY_AGE")"
  [ "$(yq -r '.permissions | to_entries | map(.key + "=" + .value) | join(",")' "$DEPENDENCY_AGE")" = "contents=read" ] \
    || fail "the top-level grant is not contents: read alone"
  [ "$(yq -r '[.jobs[] | select(has("permissions"))] | length' "$DEPENDENCY_AGE")" = "0" ] \
    || fail "a job declares permissions of its own"
  [ "$(yq -r '[.jobs[].steps[] | select((.uses // "") | test("^actions/checkout@")) | .with."persist-credentials" == false] | all' "$DEPENDENCY_AGE")" = "true" ] \
    || fail "a checkout leaves its token behind (persist-credentials is not false)"
}

@test "self-dependency-age.yml runs make check-dependency-age, which make check does not" {
  require_cmd yq
  local runs
  runs="$(yq -r '[.jobs[].steps[] | .run // ""] | .[]' "$DEPENDENCY_AGE" | sed '/^$/d')"
  [ "$runs" = "make check-dependency-age" ] || fail "the workflow runs '$runs', not make check-dependency-age alone"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs[].steps[] | select(.run == "make check-dependency-age") | .env.GITHUB_TOKEN' "$DEPENDENCY_AGE")" = '${{ github.token }}' ] \
    || fail "the check does not get the job's token for the GitHub rate limit"
  ! check_prerequisites | grep -qx check-dependency-age || fail "make check runs check-dependency-age, which needs the network"
}

@test "make check-dependency-age reads the dev pins, app-tooling's devDependencies and versions.json, at the default limit" {
  local recipe
  recipe="$(recipe_lines check-dependency-age)"
  contains "$recipe" "packages/app-tooling/dist/bin/check-dependency-age.mjs --dev-only" || fail "the recipe does not run the program over devDependencies only: $recipe"
  not_contains "$recipe" "--dev-days" || fail "the recipe overrides the 90-day limit the policy sets: $recipe"
  for file in packages/app-tooling/sync/dev-dependencies/package.json packages/app-tooling/package.json; do
    contains "$recipe" "--package-json $file" || fail "the recipe does not read $file: $recipe"
  done
  contains "$recipe" "--versions-json packages/app-tooling/versions.json" || fail "the recipe does not read versions.json: $recipe"
}

# --- the nightly integration run ----------------------------------------------
#
# The integration scenarios need Docker and most of an hour, so they run
# nightly and not as a gate of `make check`, replaying the recording store
# actions/cache restores and recording only when its key has no exact hit.
INTEGRATION="$REPO_ROOT/.github/workflows/self-integration.yml"

@test "self-integration.yml runs on each push to main, nightly at an odd minute and on dispatch, reading contents and nothing more" {
  require_cmd yq
  [ "$(yq -r '.name' "$INTEGRATION")" = "Self integration" ] || fail "the display name is not the file stem in words"
  [ "$(yq -r '.on | keys | sort | join(",")' "$INTEGRATION")" = "push,schedule,workflow_dispatch" ] \
    || fail "triggers are $(yq -r '.on | keys | join(",")' "$INTEGRATION"), not push, schedule and workflow_dispatch"
  [ "$(yq -r '.on.push.branches | join(",")' "$INTEGRATION")" = main ] || fail "it runs on another branch's pushes"
  [ "$(yq -r '.on.schedule | length' "$INTEGRATION")" = "1" ] || fail "not one schedule"
  local cron
  cron="$(yq -r '.on.schedule[0].cron' "$INTEGRATION")"
  [[ "$cron" =~ ^[0-9]+\ [0-9]+\ \*\ \*\ \*$ ]] || fail "the schedule is not nightly: $cron"
  [ "${cron%% *}" != 0 ] || fail "the schedule runs on the hour: $cron"
  [ "$(yq -r '.permissions | to_entries | map(.key + "=" + .value) | join(",")' "$INTEGRATION")" = "contents=read" ] \
    || fail "the top-level grant is not contents: read alone"
  [ "$(yq -r '[.jobs[] | select(has("permissions"))] | length' "$INTEGRATION")" = "0" ] || fail "a job declares permissions of its own"
  [ "$(yq -r '[.jobs[] | .["runs-on"] == "ubuntu-latest"] | all' "$INTEGRATION")" = "true" ] || fail "a job is not on ubuntu-latest"
  [ "$(yq -r '[.jobs[] | has("timeout-minutes")] | all' "$INTEGRATION")" = "true" ] || fail "a job has no timeout-minutes"
  [ "$(yq -r '[.jobs[].steps[] | select((.uses // "") | test("^actions/checkout@")) | .with."persist-credentials" == false] | all' "$INTEGRATION")" = "true" ] \
    || fail "a checkout leaves its token behind (persist-credentials is not false)"
}

@test "self-integration.yml starts its run whatever the host load, since the runner runs nothing else" {
  require_cmd yq
  # run.sh refuses a host loaded past half its CPUs, 2 on GitHub's 4: the
  # runner's own setup steps would trip that. A repository variable may set a limit.
  local load
  load="$(yq -r '[.jobs[] | .env.INTEGRATION_MAX_LOAD | select(. != null)] | join(",")' "$INTEGRATION")"
  [ "$load" = "\${{ vars.INTEGRATION_MAX_LOAD || '0' }}" ] || fail "INTEGRATION_MAX_LOAD is not 0 unless a variable sets it: $load"
}

@test "self-integration.yml restores the store keyed on every input and the run, runs nightly.sh with both keys, and saves only a re-record" {
  require_cmd yq
  local key path input restore save
  restore='.jobs.scenarios.steps[] | select((.uses // "") | test("^actions/cache/restore@"))'
  save='.jobs.scenarios.steps[] | select((.uses // "") | test("^actions/cache/save@"))'
  [ "$(yq -r '[.jobs.scenarios.steps[] | select((.uses // "") | test("^actions/cache@"))] | length' "$INTEGRATION")" = "0" ] \
    || fail "actions/cache never saves over a key it restored exactly, so a re-record would be thrown away"
  key="$(yq -r "$restore | .with.key" "$INTEGRATION")"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [[ "$key" == 'integration-recordings-v3-${{ matrix.set }}-'* ]] || fail "the parts of a set do not share its store: $key"
  for input in test/integration/consumer.json 'test/integration/consumer-migrations/**' packages/app-tooling/versions.json \
    packages/app-tooling/package.json '.github/workflows/*.yml' '.github/actions/**' 'test/integration/scenarios/**' \
    'test/integration/images/**' 'scripts/integration/**' \
    'scripts/security/**' scripts/ci/maestro-install.sh scripts/ci/bundletool-install.sh scripts/lib/android-sdk.sh scripts/lib/versions.sh; do
    contains "$key" "'$input'" || fail "the key does not hash $input: $key"
  done
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [[ "$key" == *'-${{ github.run_id }}' ]] || fail "the key does not end in the run id, so a re-record has no key of its own: $key"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r "$restore | .with.\"restore-keys\"" "$INTEGRATION" | sed -n 1p)" = "${key%'${{ github.run_id }}'}" ] \
    || fail "the restore does not first take the newest store of the same inputs"
  path="$(yq -r "$restore | .with.path" "$INTEGRATION")"
  contains "$path" "shared-workflows-integration/proxy" || fail "the store is not cached: $path"
  contains "$path" "shared-workflows-integration/mirror" || fail "the mirrors it was recorded against are not cached: $path"
  [ "$(yq -r "$save | .with.path" "$INTEGRATION")" = "$path" ] || fail "the save does not keep what the restore restores"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r "$save | .with.key" "$INTEGRATION")" = '${{ steps.store.outputs.cache-primary-key }}' ] || fail "the save is not under this run's key"
  [ "$(yq -r "$save | .if" "$INTEGRATION")" = "steps.scenarios.outputs.recorded == 'true' && github.ref == 'refs/heads/main'" ] || fail "the save is not limited to a run on main that recorded and passed"
  [ "$(yq -r '[.jobs[].steps[] | .run // ""] | map(select(. != "")) | join(";")' "$INTEGRATION")" = "bash scripts/ci/free-disk.sh;bash scripts/integration/nightly.sh" ] \
    || fail "the steps run more than free-disk.sh and nightly.sh: $(yq -r '[.jobs[].steps[] | .run // ""] | join(";")' "$INTEGRATION")"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs.scenarios.steps[] | select(.run == "bash scripts/integration/nightly.sh") | [.id, .env.CACHE_PRIMARY_KEY, .env.CACHE_MATCHED_KEY] | join("|")' "$INTEGRATION")" = 'scenarios|${{ steps.store.outputs.cache-primary-key }}|${{ steps.store.outputs.cache-matched-key }}' ] \
    || fail "nightly.sh is not told which store was restored against this run's key"
  # Each tunable is the repository variable of its own name when defined, else
  # the night's own value: no limit on one cell at a time,
  # run.sh's defaults for the ceilings and the cells at once, and no load limit
  # on a runner that runs nothing else.
  local name want
  for pair in INTEGRATION_RUN_LIMIT_SECONDS:"'0'" INTEGRATION_SCENARIO_TIMEOUT_SECONDS:"''" INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS:"''" INTEGRATION_STALL_SECONDS:"''" INTEGRATION_COLD_FACTOR:"''" INTEGRATION_JOBS:"''" INTEGRATION_MAX_LOAD:"'0'"; do
    name="${pair%%:*}"
    want="\${{ vars.$name || ${pair#*:} }}"
    [ "$(yq -r ".jobs.scenarios.env.$name" "$INTEGRATION")" = "$want" ] || fail "$name is not $want: $(yq -r ".jobs.scenarios.env.$name" "$INTEGRATION")"
  done
  ! check_prerequisites | grep -qx test-integration || fail "make check runs test-integration, which needs Docker"
}

# matrix_jobs night|push - "<set> <part>" of each job the matrix holds then.
matrix_jobs() {
  local include column=1
  [ "$1" = night ] || column=2
  include="$(yq -r '.jobs.scenarios.strategy.matrix.include' "$INTEGRATION")"
  include="$(grep -oE "'\[[^']*\]'" <<< "$include" | sed -n "${column}p" | tr -d "'")"
  jq -r '.[] | .set + (if .part then " " + .part else "" end)' <<< "$include"
}

@test "self-integration.yml runs every set there is, whole at night and with every one of its parts on a push" {
  require_cmd yq jq
  local sets set parts count
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [[ "$(yq -r '.jobs.scenarios.strategy.matrix.include' "$INTEGRATION")" == '${{ fromJSON(github.event_name == '"'schedule'"' && '* ]] || fail "the first list is not the night's"
  sets="$({ echo default; find "$REPO_ROOT/test/integration/scenarios" -name expect.json -exec yq -r '.set // "default"' {} \;; } | sort -u)"
  [ "$(matrix_jobs night | sort)" = "$sets" ] || fail "the night does not run each set whole: $(matrix_jobs night)"
  [ "$(matrix_jobs push | cut -d' ' -f1 | sort -u)" = "$sets" ] || fail "a push leaves a set out: $(matrix_jobs push)"
  for set in $sets; do
    parts="$(matrix_jobs push | sed -n "s/^$set //p")"
    count="$(matrix_jobs push | grep -cE "^$set( |$)")"
    if [ -z "$parts" ]; then
      [ "$count" = 1 ] || fail "the $set set runs $count times"
    else
      [ "$parts" = "$(for ((n = 1; n <= count; n++)); do echo "$n/$count"; done)" ] || fail "the $set set's parts leave scenarios out: $parts"
    fi
  done
  [ "$(yq -r '.jobs.scenarios.strategy."fail-fast"' "$INTEGRATION")" = "false" ] || fail "one job's failure cuts the others off"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$(yq -r '.jobs.scenarios.env | [.SET, .INTEGRATION_PART, .INTEGRATION_PROVE] | join("|")' "$INTEGRATION")" = '${{ matrix.set }}|${{ matrix.part }}|${{ github.event_name == '"'schedule'"' }}' ] || fail "the job does not run its own part, or a push proves a store"
}

# A release is tagged only when its code passed the scenarios on main:
# release-tested.sh reads the checks they leave there, by name, and
# self-release.yml runs again when they end.
@test "a merged release always gets a test run of its own, and no run is cut short" {
  require_cmd yq
  local group
  group="$(yq -r '.concurrency.group' "$INTEGRATION")"
  contains "$group" "startsWith(github.event.head_commit.message, 'chore(main): release') && github.sha || github.ref" || fail "a push after a release's could take its place in the queue: $group"
  contains "$group" "github.event_name == 'schedule' && 'nightly' ||" || fail "a push waits for the night's run: $group"
  [ "$(yq -r '.concurrency."cancel-in-progress"' "$INTEGRATION")" = false ] || fail "a push cuts off the run before it"
  [ "$(yq -p json -r '."pull-request-title-pattern" // "default"' "$REPO_ROOT/release-please-config.json")" = default ] || fail "release PRs have a title of their own now, and the group looks for release-please's: chore(main): release"
}

@test "release-tested.sh asks for the jobs a push gets from self-integration.yml, by their name, and not for the night's" {
  require_cmd yq jq
  local script="$REPO_ROOT/scripts/self/release-tested.sh"
  [ "$(sed -n 's/^sets=(\(.*\))$/\1/p' "$script")" = "$(matrix_jobs push | sed 's/.* .*/"&"/' | paste -sd' ' -)" ] || fail "the sets differ"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs.scenarios.name' "$INTEGRATION")" = '${{ github.event_name == '"'schedule' && 'Recordings' || 'Scenarios'"' }} (${{ matrix.set }}${{ matrix.part && format('"' {0}'"', matrix.part) || '"''"' }})' ] || fail "the job has another name than the one the script reads"
  # shellcheck disable=SC2016 # the script's own text
  contains "$(cat "$script")" 'name="Scenarios ($set)"' || fail "the script reads another name"
}

@test "only release-tested.sh tags: release-please keeps the release PRs, after it and when it says so" {
  require_cmd yq
  [ "$(yq -r '.jobs.release.steps[-1].run' "$RELEASE")" = "bash scripts/self/release-tested.sh release" ] || fail "the release job does not run the script"
  [ "$(yq -r '.jobs."release-pr".with."create-releases"' "$RELEASE")" = false ] || fail "release-please tags what nobody tested"
  [ "$(yq -r '.jobs.release | has("continue-on-error")' "$RELEASE")" = false ] || fail "the release job's failure is ignored"
  [ "$(yq -r '.jobs."release-pr".needs' "$RELEASE")" = release ] || fail "release-please does not wait for the release"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$(yq -r '.jobs."release-pr".if' "$RELEASE")" = '${{ needs.release.outputs.refresh == '"'true'"' }}' ] || fail "release-please runs without the script's word"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$(yq -r '.jobs.release.outputs.refresh' "$RELEASE")" = '${{ steps.release.outputs.refresh }}' ] || fail "the script's word does not reach release-pr"
  [ "$(yq -r '.jobs.release.permissions | to_entries | map(.key + "=" + .value) | sort | join(",")' "$RELEASE")" = "actions=write,checks=read,contents=write,pull-requests=write" ] || fail "the release job has other rights than it needs"
}

@test "self-release.yml starts again when the tests on main end, one run at a time, and from main alone" {
  require_cmd yq
  [ "$(yq -r '.on | keys | sort | join(",")' "$RELEASE")" = "push,workflow_dispatch,workflow_run" ] || fail "its triggers changed"
  [ "$(yq -r '.on.workflow_run.workflows | join(",")' "$RELEASE")" = "$(yq -r .name "$INTEGRATION")" ] || fail "the end of the tests does not start it"
  [ "$(yq -r '.on.workflow_run.branches | join(",")' "$RELEASE")" = main ] || fail "another branch's tests start it"
  [ "$(yq -r '.concurrency.group' "$RELEASE")" = "self-release-\${{ github.ref }}" ] || fail "two runs can release at once, or one started on another branch replaces main's"
  [ "$(yq -r '.concurrency."cancel-in-progress"' "$RELEASE")" = false ] || fail "a release can be cut short"
  contains "$(yq -r '.jobs.release.if' "$RELEASE")" "github.ref == 'refs/heads/main'" || fail "it can be started by hand on another branch"
}

@test "self-publish.yml reports itself by its tag, whatever its jobs did" {
  require_cmd yq
  [ "$(yq -r '.jobs.report.steps[-1].run' "$PUBLISH")" = "bash scripts/self/report-failing-run.sh" ] || fail "nobody is told when publishing fails"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$(yq -r '.jobs.report.if' "$PUBLISH")" = '${{ always() }}' ] || fail "it does not run after a failure"
  [ "$(yq -r '.jobs.report.needs | sort | join(",")' "$PUBLISH")" = "$(yq -r '.jobs | keys | .[] | select(. != "report")' "$PUBLISH" | sort | paste -sd, -)" ] || fail "a job's failure is not reported"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  contains "$(yq -r '.jobs.report.steps[-1].env.WORKFLOW_NAME' "$PUBLISH")" '${{ github.ref_name }}' || fail "one release's pass closes another's issue"
}

@test "each open release PR is marked after it is rebuilt, and also when nothing was" {
  require_cmd yq
  [ "$(yq -r '.jobs.mark.steps[-1].run' "$RELEASE")" = "bash scripts/self/release-tested.sh mark" ] || fail "the job does not mark the PRs"
  [ "$(yq -r '.jobs.mark.needs | join(",")' "$RELEASE")" = "release,release-pr" ] || fail "it does not wait for the rebuild"
  contains "$(yq -r '.jobs.mark.if' "$RELEASE")" '!cancelled()' || fail "a skipped or failed release-pr job silences it"
  [ "$(yq -r '.jobs.mark.permissions.statuses' "$RELEASE")" = write ] || fail "it cannot set a status"
}

# self-publish.yml runs at the tag, so a checkout without a ref is the released
# commit, and the attestation names it. A ref would undo both.
@test "every job of self-publish.yml checks out the tag it runs at" {
  require_cmd yq
  [ "$(yq -r '[.jobs[].steps[] | select((.uses // "") | test("^actions/checkout@")) | .with.ref // .with.repository | select(. != null)] | length' "$PUBLISH")" = 0 ] || fail "a job checks out something else than the tag"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs."major-tag".steps[-1].env.TAG' "$PUBLISH")" = '${{ github.ref_name }}' ] || fail "v0 moves to another tag"
  [ -f "$PUBLISH" ] && grep -q "workflow run self-publish.yml .*--ref" "$REPO_ROOT/scripts/self/release-tested.sh" || fail "release-tested.sh does not start it at the tag"
}

@test "the branch that holds a release's commit goes last, and stays while anything failed" {
  require_cmd yq
  # shellcheck disable=SC2016 # the script's own text
  [ "$(yq -r '.jobs.let-go.steps[-1].run' "$PUBLISH")" = 'bash scripts/self/release-tested.sh let-go "$TAG"' ] || fail "nothing deletes the branch"
  [ "$(yq -r '.jobs.let-go.needs | sort | join(",")' "$PUBLISH")" = "$(yq -r '.jobs | keys | .[] | select(test("^(major-tag|publish-)"))' "$PUBLISH" | sort | paste -sd, -)" ] || fail "it does not wait for every job that ships"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs.let-go.if' "$PUBLISH")" = '${{ !failure() && !cancelled() }}' ] || fail "it runs after a failure, or never for the jobs a tag skips"
}

@test "self-failing-runs.yml reports every workflow that runs on main without a pull request, by its display name" {
  require_cmd yq
  local file failing="$REPO_ROOT/.github/workflows/self-failing-runs.yml" names=""
  for file in "$REPO_ROOT"/.github/workflows/*.yml; do
    [ "$(yq -r '.on | has("schedule")' "$file" 2> /dev/null)" != true ] || names+="$(yq -r .name "$file")"$'\n'
  done
  names+="$(yq -r .name "$RELEASE")"
  [ "$(yq -r '.on.workflow_run.workflows | sort | .[]' "$failing")" = "$(sort <<< "$names")" ] || fail "not the scheduled workflows and self-release.yml: $names"
  [ "$(yq -r '.on.workflow_run.branches | join(",")' "$failing")" = main ] || fail "other branches' runs are reported"
  [ "$(yq -r '.jobs.report.if' "$failing")" = "\${{ github.event.workflow_run.event != 'workflow_dispatch' }}" ] || fail "a run somebody started is reported"
  [ "$(yq -r '.jobs.report.steps[-1].run' "$failing")" = "bash scripts/self/report-failing-run.sh" ] || fail "the job does not run the reporter"
  [ "$(yq -r '.jobs.report.steps[0].with | has("ref")' "$failing")" = false ] || fail "it checks out something else than main"
  contains "$(yq -r '.jobs.report.steps[-1].env.WORKFLOW_NAME' "$failing")" "event == 'schedule' && ' (nightly)'" || fail "a push that passes closes the night's issue"
  [ "$(yq -r '.jobs.report.permissions.issues' "$failing")" = write ] || fail "it cannot open an issue"
}

@test "self-integration.yml uploads the runs, without their repositories, only when the night failed" {
  require_cmd yq
  local upload
  upload="$(yq -r '.jobs.scenarios.steps[] | select((.uses // "") | test("^actions/upload-artifact@"))' "$INTEGRATION")"
  [ "$(yq -r '.if' <<< "$upload")" = "failure()" ] || fail "the upload does not run on failure alone: $upload"
  [ "$(yq -r '.with."include-hidden-files"' <<< "$upload")" = "true" ] || fail ".integration is hidden, and is left out"
  contains "$(yq -r '.with.path' <<< "$upload")" ".integration/" || fail "the runs are not uploaded: $upload"
  for clone in repos work consumer; do
    contains "$(yq -r '.with.path' <<< "$upload")" "!.integration/**/$clone/" || fail "the $clone clones of each cell are uploaded: $upload"
  done
}

# Artifact names are unique within one run, and every upload here overwrites,
# so two Self smoke jobs that upload the same name hand a later job whichever
# app finished last: the template's and the bare app's builds once shared
# ios-app, android-apk, build-info, ios-dsym, forensics-* and coverage. Each
# upload name is resolved from the caller's `with`, else the input's default.
@test "self-smoke's jobs upload no artifact under a name another of its jobs uses" {
  require_cmd yq
  local names="$BATS_TEST_TMPDIR/names" job called name input value
  : > "$names"
  for job in $(yq -r '.jobs | to_entries[] | select(.value.uses) | .key' "$SMOKE"); do
    called="$REPO_ROOT/.github/workflows/$(yq -r ".jobs.\"$job\".uses" "$SMOKE" | sed 's|^\./\.github/workflows/||')"
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      # A job split over machines numbers its uploads; one that is not adds nothing.
      name="${name%"\${{ strategy.job-total != 1 && format('-{0}', strategy.job-index) || '' }}"}"
      if [[ "$name" =~ ^\$\{\{\ inputs\.([a-z0-9-]+)\ \}\}$ ]]; then
        input="${BASH_REMATCH[1]}"
        value="$(yq -r ".jobs.\"$job\".with.\"$input\" // \"\"" "$SMOKE")"
        [ -n "$value" ] || value="$(yq -r ".on.workflow_call.inputs.\"$input\".default // \"\"" "$called")"
        [ -n "$value" ] || fail "$job: no value for $input"
        name="$value"
      fi
      [[ "$name" != *'${{'* ]] || fail "$job: an upload name this test cannot resolve: $name"
      printf '%s %s\n' "$name" "$job" >> "$names"
    done < <(yq -r '.jobs[].steps[]? | select((.uses // "") | test("upload-artifact|actions/forensics")) | .with.name' "$called")
  done
  [ -s "$names" ] || fail "no upload was found"
  local shared
  shared="$(awk '{print $1}' "$names" | sort | uniq -d)"
  [ -z "$shared" ] || fail "uploaded by more than one job: $(grep -wF "$shared" "$names" | tr '\n' ';')"
  # Build iOS reads the build record its own Prepare wrote.
  [ "$(yq -r '.jobs."build-ios-bare".with."build-info-artifact"' "$SMOKE")" = "$(yq -r '.jobs."prepare-bare".with."build-info-artifact"' "$SMOKE")" ] \
    || fail "Build iOS (bare) reads another build record than Prepare (bare) wrote"
}
