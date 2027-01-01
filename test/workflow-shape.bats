#!/usr/bin/env bats
load test_helper

setup() {
  WORKFLOWS=()
  for f in "$REPO_ROOT"/.github/workflows/*.yml; do
    base="$(basename "$f")"
    case "$base" in
      self-*) continue ;;
    esac
    WORKFLOWS+=("$f")
  done
}

@test "at least two reusable workflows exist" {
  [ "${#WORKFLOWS[@]}" -ge 2 ]
}

# Named explicitly rather than left to the glob: a workflow accidentally
# deleted or renamed would otherwise just shrink WORKFLOWS and every other
# assertion here would still pass.
@test "every reusable workflow this family publishes is present" {
  for w in check test-unit test-e2e test-stories build-web publish-badges pr-closed pr-title check-code-scanning \
    check-security check-dependency-age build-prepare build-ios build-android \
    publish-store publish-github-release publish-ota pr-store-notes publish-retry pr-release \
    publish-internal publish-beta publish-production publish-store-listing; do
    [ -f "$REPO_ROOT/.github/workflows/$w.yml" ] || {
      echo "missing .github/workflows/$w.yml" >&2
      return 1
    }
  done
}

# GitHub reads only the top level of .github/workflows, so the filename prefix
# is the only grouping there is: check- (static gates on every change), test-
# (test suites), build- (artifacts), publish- (stores, releases, OTA, badges),
# pr- (pull request hooks) and self- (this repository's own CI). A new workflow outside them is
# a naming decision nobody made on purpose.
@test "every workflow file carries a stage prefix" {
  bad=()
  for f in "$REPO_ROOT"/.github/workflows/*; do
    base="$(basename "$f")"
    case "$base" in
      check.yml | check-*.yml | test-*.yml | build-*.yml | publish-*.yml | pr-*.yml | self-*.yml) ;;
      *) bad+=("$base") ;;
    esac
  done
  [ "${#bad[@]}" -eq 0 ] || fail "workflow files without a stage prefix: ${bad[*]}"
}

@test "every declared secret is optional (required: false)" {
  for w in "${WORKFLOWS[@]}"; do
    # A required secret in a reusable workflow makes every caller declare it,
    # even the ones that never reach the job needing it.
    bad=$(yq -r '[(.on.workflow_call.secrets // {}) | to_entries[] | select(.value.required != false)] | length' "$w")
    [ "$bad" -eq 0 ]
  done
}

@test "no workflow puts an empty string in the AND slot of the ternary idiom" {
  for w in "${WORKFLOWS[@]}"; do
    # GitHub's && yields its first falsy operand, so `cond && '' || X` is X on
    # both branches. The non-empty value must sit in the && slot.
    #
    # YAML comments are stripped first: the workflows explain this very pitfall
    # in prose, and matching that prose is a false positive. It *was* one - and
    # invisible, because a bare `! cmd` is exempt from errexit too, so this
    # assertion could not fail anything until it was given a `|| fail`.
    ! grep -vE '^[[:space:]]*#' "$w" | grep -qE "&&[[:space:]]*''[[:space:]]*\|\|" \
      || fail "$(basename "$w") puts an empty string in the && slot of the ternary idiom"
  done
}

# The single-source rule has exactly one line of code behind it: the BASE_SHA
# expression. Reverting it to a bare `github.event.pull_request.base.sha` leaves
# the classifier blind on a push, which is the defect this family fixed - and
# the caller's `paths-ignore`, which used to mask it, has been removed on
# purpose, so the regression would now be silent AND unmasked.
@test "check.yml classifies pushes too: BASE_SHA names both base.sha and event.before" {
  require_cmd yq
  expr=$(yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env.BASE_SHA // ""' \
    "$REPO_ROOT/.github/workflows/check.yml")
  [ -n "$expr" ] || fail "no BASE_SHA env on check.yml's classify step"
  grep -qF 'github.event.pull_request.base.sha' <<<"$expr" \
    || fail "BASE_SHA must use the PR base on a pull_request: $expr"
  grep -qF 'github.event.before' <<<"$expr" \
    || fail "BASE_SHA must fall back to github.event.before so a push is classified too: $expr"
  # The fallback has to be reached by branching on the event, not by relying on
  # base.sha being empty - relying on that is exactly what the pre-fix
  # expression did, and it classified nothing on a push.
  grep -qF "github.event_name == 'pull_request'" <<<"$expr" \
    || fail "BASE_SHA must branch on github.event_name: $expr"
}

# check-code-scanning.yml asks the same question check.yml does, and "the same" has to mean
# character-for-character: two spellings of the base sha are two rules, and the
# second one drifts. Comparing the two expressions is cheaper than restating the
# right answer twice.
@test "check-code-scanning.yml's BASE_SHA expression is byte-identical to check.yml's" {
  require_cmd yq
  read_base_sha() {
    yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env.BASE_SHA // ""' \
      "$REPO_ROOT/.github/workflows/$1.yml"
  }
  checks=$(read_base_sha check)
  codeql=$(read_base_sha check-code-scanning)
  [ -n "$codeql" ] || fail "no BASE_SHA env on check-code-scanning.yml's classify step"
  [ "$codeql" = "$checks" ] \
    || fail "check-code-scanning.yml classifies with '$codeql' but check.yml uses '$checks'"
}

# The whole point of the changes job: a docs-only change analyses nothing, and
# a scheduled run (no base at all) analyses everything.
@test "check-code-scanning.yml's code-scanning job is gated on the classifier" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-code-scanning.yml"
  cond=$(yq -r '.jobs."code-scanning".if' "$f")
  [[ "$cond" == *"needs.changes.outputs.docs-only != 'true'"* ]] \
    || fail "code-scanning's if does not gate on the classifier: $cond"
  needs=$(yq -r '.jobs."code-scanning".needs | join(",")' "$f")
  [ "$needs" = "changes" ] || fail "code-scanning needs '$needs', expected changes"
}

# build-web.yml runs the same classifier for the web class, and the same rule
# holds: one spelling of the base sha.
@test "build-web.yml's BASE_SHA expression is byte-identical to check.yml's" {
  require_cmd yq
  read_base_sha() {
    yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env.BASE_SHA // ""' \
      "$REPO_ROOT/.github/workflows/$1.yml"
  }
  checks=$(read_base_sha check)
  web=$(read_base_sha build-web)
  [ -n "$web" ] || fail "no BASE_SHA env on build-web.yml's classify step"
  [ "$web" = "$checks" ] \
    || fail "build-web.yml classifies with '$web' but check.yml uses '$checks'"
}

# A web-irrelevant change builds nothing; `e2e` and `deploy` need `build`,
# so they follow it. `!= 'false'`, so an output that never arrived builds.
@test "build-web.yml's build job is gated on the web class, and the rest follow it" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/build-web.yml"
  [ "$(yq -r '.jobs.build.needs' "$f")" = "changes" ] || fail "build does not need changes"
  cond=$(yq -r '.jobs.build.if' "$f")
  [[ "$cond" == *"needs.changes.outputs.web-changed != 'false'"* ]] \
    || fail "build's if does not gate on web-changed != 'false': $cond"
  [ "$(yq -r '.jobs.e2e.needs' "$f")" = "build" ] || fail "e2e no longer needs build"
  contains "$(yq -r '.jobs.deploy.if' "$f")" "needs.build.result == 'success'" \
    || fail "deploy no longer requires a successful build"
  env=$(yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env' "$f")
  contains "$env" 'DOCS_GLOBS_EXTRA: ${{ inputs.docs-patterns }}' || fail "docs-patterns is not wired: $env"
  contains "$env" 'WEB_IGNORE_GLOBS_EXTRA: ${{ inputs.web-ignore-patterns }}' \
    || fail "web-ignore-patterns is not wired: $env"
  [ "$(yq -r '.on.workflow_call.outputs."web-changed".value' "$f")" = '${{ jobs.changes.outputs.web-changed }}' ] \
    || fail "the web-changed output is not wired from the changes job"
  [ "$(yq -r '.jobs.changes | has("permissions")' "$f")" = "false" ] \
    || fail "the changes job escalates permissions"
}

# Each suite class check.yml advertises is wired end to end: the input
# reaches the script, the step output reaches the job output, and the job output
# reaches the workflow output.
@test "check.yml wires every suite class from input to workflow output" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  env=$(yq -r '.jobs.changes.steps[] | select(.id == "classify") | .env' "$f")
  for pair in "unit:UNIT" "e2e:E2E"; do
    class="${pair%%:*}" var="${pair##*:}"
    contains "$env" "${var}_IGNORE_GLOBS_EXTRA: \${{ inputs.${class}-ignore-patterns }}" \
      || fail "${class}-ignore-patterns is not wired to ${var}_IGNORE_GLOBS_EXTRA: $env"
    [ "$(yq -r ".jobs.changes.outputs.\"${class}-changed\"" "$f")" = "\${{ steps.classify.outputs.${class}-changed }}" ] \
      || fail "the changes job does not expose ${class}-changed"
    [ "$(yq -r ".on.workflow_call.outputs.\"${class}-changed\".value" "$f")" = "\${{ jobs.changes.outputs.${class}-changed }}" ] \
      || fail "the workflow does not expose ${class}-changed"
  done
}

# The caller half. A skipped `unit` (a flows-only change) must not take `e2e`
# down with it, and neither gate may read an empty output as "skip".
@test "the fixture caller gates unit and e2e on their classes, and e2e survives a skipped unit" {
  require_cmd yq
  for f in "$FIXTURES/consumer-min/.github/workflows/ci.yml" "$FIXTURES/consumer-bare/.github/workflows/ci.yml"; do
  unit=$(yq -r '.jobs.unit.if' "$f")
  contains "$unit" "needs.checks.outputs.unit-changed != 'false'" || fail "unit's gate: $unit"
  e2e=$(yq -r '.jobs.e2e.if' "$f")
  for needle in \
    "!cancelled()" \
    "needs.checks.result == 'success'" \
    "contains(fromJSON('[\"success\", \"skipped\"]'), needs.unit.result)" \
    "needs.checks.outputs.e2e-changed != 'false'"; do
    contains "$e2e" "$needle" || fail "$f: e2e's gate no longer contains [$needle]: $e2e"
  done
  done
}

# The escalation is on the code-scanning job alone, and naming `permissions:` resets
# the unnamed scopes to none - so dropping contents: read would break the
# checkout rather than the upload. All three are asserted, and nothing more.
@test "check-code-scanning.yml escalates permissions only on the code-scanning job" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-code-scanning.yml"
  [ "$(yq -r '.jobs."code-scanning".permissions.contents' "$f")" = "read" ] \
    || fail "code-scanning does not re-declare contents: read"
  [ "$(yq -r '.jobs."code-scanning".permissions.actions' "$f")" = "read" ] \
    || fail "code-scanning does not declare actions: read"
  [ "$(yq -r '.jobs."code-scanning".permissions."security-events"' "$f")" = "write" ] \
    || fail "code-scanning does not declare security-events: write"
  [ "$(yq -r '.jobs."code-scanning".permissions | keys | length' "$f")" -eq 3 ] \
    || fail "code-scanning asks for more than three scopes: $(yq -r '.jobs."code-scanning".permissions' "$f")"
  [ "$(yq -r '.jobs.changes | has("permissions")' "$f")" = "false" ] \
    || fail "the changes job escalates permissions; only code-scanning may"
}

# check-dependency-age.yml takes the family's common inputs and one of its own,
# `arguments`, with the same defaults as check.yml, and the optional token.
@test "check-dependency-age.yml takes the common inputs, arguments and the optional consumer-token, with check.yml's defaults" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-dependency-age.yml"
  [ "$(yq -r '.name' "$f")" = "Check dependency age" ] || fail "display name is $(yq -r '.name' "$f")"
  inputs="$(yq -r '.on.workflow_call.inputs | keys | join(",")' "$f")"
  [ "$inputs" = "repository,ref,working-directory,linux-runner,macos-runner,native-cache-version,arguments" ] \
    || fail "inputs are $inputs"
  for name in repository ref working-directory linux-runner macos-runner native-cache-version; do
    for key in type default; do
      ours="$(yq -r ".on.workflow_call.inputs.\"$name\".$key" "$f")"
      theirs="$(yq -r ".on.workflow_call.inputs.\"$name\".$key" "$REPO_ROOT/.github/workflows/check.yml")"
      [ "$ours" = "$theirs" ] || fail "$name's $key is '$ours', check.yml's is '$theirs'"
    done
  done
  [ "$(yq -r '.on.workflow_call.inputs.arguments | .type + "=" + .default' "$f")" = "string=" ] \
    || fail "arguments is not a string defaulting to empty"
  [ "$(yq -r '.on.workflow_call.secrets | keys | join(",")' "$f")" = "consumer-token" ] \
    || fail "secrets are $(yq -r '.on.workflow_call.secrets | keys | join(",")' "$f")"
  [ "$(yq -r '.on.workflow_call | has("outputs")' "$f")" = "false" ] || fail "it declares outputs"
}

# Read-only at the top and nowhere wider: the job reads the checkout and public
# registries, and its token only lifts GitHub's anonymous rate limit.
@test "check-dependency-age.yml reads contents and asks for nothing more, anywhere" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-dependency-age.yml"
  [ "$(yq -r '.permissions | to_entries | map(.key + "=" + .value) | join(",")' "$f")" = "contents=read" ] \
    || fail "top-level permissions are $(yq -r '.permissions' "$f")"
  [ "$(yq -r '[.jobs[] | select(has("permissions"))] | length' "$f")" = 0 ] || fail "a job declares permissions of its own"
}

# Like check.yml's contract step, it runs before any toolchain exists, on the
# runner image's node: the program is dependency-free, and a Setup would spend a
# minute installing tools nothing here runs.
@test "check-dependency-age.yml never sets up the toolchain and runs the script from the .workflows checkout" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-dependency-age.yml"
  [ "$(yq -r '.jobs | keys | join(",")' "$f")" = "check" ] || fail "jobs are $(yq -r '.jobs | keys | join(",")' "$f")"
  uses="$(yq -r '.jobs.check.steps[] | select(has("uses")) | .uses' "$f")"
  [ "$uses" = $'actions/checkout@v7\nactions/checkout@v7' ] || fail "steps use more than the two checkouts: $uses"
  [ "$(checkout_with check-dependency-age.yml check persist-credentials)" = "false" ] \
    || fail "the consumer checkout keeps its credentials"
  shared='.jobs.check.steps[] | select(.name == "Checkout shared-workflows") | .with'
  [ "$(yq -r "$shared | .repository + \" \" + .ref + \" \" + .path + \" \" + (.\"persist-credentials\" | tostring)" "$f")" \
    = '${{ job.workflow_repository }} ${{ job.workflow_sha }} .workflows false' ] \
    || fail "the shared checkout is not job.workflow_repository at job.workflow_sha into .workflows without credentials"
  step='.jobs.check.steps[] | select(.name == "Check dependency age")'
  [ "$(yq -r "$step | .run" "$f")" = 'bash ".workflows/scripts/checks/dependency-age.sh"' ] \
    || fail "the step does not run scripts/checks/dependency-age.sh: $(yq -r "$step | .run" "$f")"
  [ "$(yq -r "$step | .env | to_entries | map(.key + \"=\" + .value) | join(\" \")" "$f")" \
    = 'WORKING_DIRECTORY=${{ inputs.working-directory }} ARGUMENTS=${{ inputs.arguments }} GITHUB_TOKEN=${{ github.token }}' ] \
    || fail "the step's environment is $(yq -r "$step | .env" "$f")"
}

# The head half of the same range. changed-class.bats covers what the script
# does when either end is absent from the consumer's checkout.
@test "check.yml's classify step passes both ends of the range to the script" {
  require_cmd yq
  run yq -r '.jobs.changes.steps[] | select(.id == "classify") | .run' \
    "$REPO_ROOT/.github/workflows/check.yml"
  [ "$status" -eq 0 ]
  grep -qF '"$BASE_SHA" "$HEAD_SHA"' <<<"$output" \
    || fail "classify must call changed-class.sh with BASE_SHA and HEAD_SHA: $output"
}

# checkout_with WORKFLOW JOB KEY - KEY of the job's "Checkout consumer" step,
# `null` when the step does not set it.
checkout_with() {
  yq -r ".jobs.\"$2\".steps[] | select(.name == \"Checkout consumer\") | .with.\"$3\"" \
    "$REPO_ROOT/.github/workflows/$1"
}

# These jobs diff two arbitrary commits, so they need every commit and tree
# (fetch-depth: 0), but not every blob of the app's history: the classifiers
# list paths, which trees answer, and the review reads only the base's copy of
# each changed file. `filter: blob:none` makes the clone partial.
@test "the change classifiers and the security review check out every commit but no older file content" {
  require_cmd yq
  for pair in check.yml:changes build-web.yml:changes check-code-scanning.yml:changes \
    check-security.yml:review; do
    w="${pair%%:*}" j="${pair##*:}"
    [ "$(checkout_with "$w" "$j" fetch-depth)" = "0" ] \
      || fail "$w $j: the consumer checkout is not fetch-depth: 0 (got $(checkout_with "$w" "$j" fetch-depth)); the diff needs every commit"
    [ "$(checkout_with "$w" "$j" filter)" = "blob:none" ] \
      || fail "$w $j: the consumer checkout is not filter: blob:none (got $(checkout_with "$w" "$j" filter)); it downloads every blob of the app's history"
  done
}

# In a partial clone, reading a blob the checkout did not bring (the review's
# diff against its base) is a fetch from the remote, with the credentials the
# checkout left in the repository's git config. `persist-credentials: false`
# takes them away and a private app's lazy fetch fails, which the review reports
# as a skip, not a failure.
@test "every partial-clone checkout keeps its credentials for the lazy fetch" {
  require_cmd yq
  found=0
  for w in "${WORKFLOWS[@]}"; do
    n=$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("^actions/checkout@")) | select(.with.filter != null)] | length' "$w")
    found=$((found + n))
    # Not `.key as $j | ... | select(...) | $j`: yq printed the key whether or
    # not the select passed.
    dropped=$(yq -r '.jobs | to_entries[] | select([.value.steps[]? | select((.uses // "") | test("^actions/checkout@")) | select((.with.filter != null) and (.with."persist-credentials" == false))] | length > 0) | .key' "$w")
    [ -z "$dropped" ] || fail "$(basename "$w"): job(s) $dropped check out a partial clone with persist-credentials: false, so a lazy blob fetch has no token"
  done
  [ "$found" -ge 4 ] || fail "found $found partial-clone checkouts, expected at least the four classifier and review ones"
}

# The other side of the line. gitleaks scans the content of every new commit
# (`git log -p`), and `--all` every blob of the history: in a partial clone each
# one would come from the remote in a lazy fetch of its own, far slower than the
# full clone, and a fetch that fails mid-scan is a commit left unscanned.
@test "the secret scan's checkout stays a full clone, with no filter" {
  require_cmd yq
  [ "$(checkout_with check.yml secrets fetch-depth)" = "0" ] \
    || fail "check.yml secrets: the consumer checkout is not fetch-depth: 0 (got $(checkout_with check.yml secrets fetch-depth)); the scan reads each new commit"
  [ "$(checkout_with check.yml secrets filter)" = "null" ] \
    || fail "check.yml secrets: the consumer checkout sets filter: $(checkout_with check.yml secrets filter); gitleaks reads each new commit's blobs and needs the full clone"
}

# The rule is written twice, since this repository's own gate is a make target
# and not check.yml's job: both must name the same first new commit.
@test "the secret scan is told where the new commits start, the same way in both workflows" {
  require_cmd yq
  consumer="$(yq -r '.jobs.secrets.steps[] | select(.name == "Secrets") | .env.SECRETS_NEW_SINCE' "$REPO_ROOT/.github/workflows/check.yml")"
  own="$(yq -r '.jobs.secrets.steps[] | select(.run == "make check-secrets") | .env.SECRETS_NEW_SINCE' "$REPO_ROOT/.github/workflows/self-checks.yml")"
  [ "$consumer" = "$own" ] || fail "check.yml says '$consumer', self-checks.yml says '$own'"
  # A pull request's base and not its previous push, which would hide a leak
  # from the run after the one that found it; a push's previous tip on the
  # default branch alone, for the same reason.
  expected="\${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || (github.event_name == 'push' && github.ref_name == github.event.repository.default_branch && github.event.before) || '' }}"
  [ "$consumer" = "$expected" ] || fail "the new commits start at '$consumer'"
}

# A scan of each push alone is red once for a leak and green for the next push,
# with the key still in the history. So both workflows keep the last clean
# commit, and keep it after a failed scan too.
@test "the secret scan of the default branch starts at the last clean commit, kept from run to run" {
  require_cmd yq
  local file toggle step
  for file in check self-checks; do
    step() { yq -r ".jobs.secrets.steps[] | select(.name == \"$1\") | $2" "$REPO_ROOT/.github/workflows/$file.yml"; }
    toggle=''
    [ "$file" != check ] || toggle='inputs.secrets && '
    on="${toggle}github.ref == format('refs/heads/{0}', github.event.repository.default_branch)"
    [ "$(step 'Restore the last clean commit' .if)" = "\${{ $on }}" ] || fail "$file.yml restores when: $(step 'Restore the last clean commit' .if)"
    [ "$(step 'Keep the last clean commit' .if)" = "\${{ always() && $on }}" ] || fail "$file.yml keeps when: $(step 'Keep the last clean commit' .if)"
    key="$(step 'Keep the last clean commit' .with.key)"
    [ "$key" = "$(step 'Restore the last clean commit' .with.key)" ] || fail "$file.yml restores and keeps different keys"
    [ "$key" = "$(step 'Restore the last clean commit' '.with."restore-keys"')\${{ github.run_id }}-\${{ github.run_attempt }}" ] || fail "$file.yml: a run's key is not its own: $key"
    [ "$(step 'Keep the last clean commit' .with.path)" = '${{ runner.temp }}/secrets-clean' ] || fail "$file.yml keeps $(step 'Keep the last clean commit' .with.path)"
    [ "$(step 'Restore the last clean commit' .with.path)" = '${{ runner.temp }}/secrets-clean' ] || fail "$file.yml restores $(step 'Restore the last clean commit' .with.path)"
    [ "$(yq -r '.jobs.secrets.steps[] | select(.env.SECRETS_NEW_SINCE != null) | .env.SECRETS_CLEAN_FILE' "$REPO_ROOT/.github/workflows/$file.yml")" = '${{ runner.temp }}/secrets-clean/commit' ] ||
      fail "$file.yml: the scan is not given the kept commit"
  done
}

lane_step_count() {
  yq -r '[.jobs[].steps[]? | select((.run? // "") | test("release/fastlane.sh"))] | length' "$1"
}

@test "every step that runs fastlane.sh receives the five Fastfile contract variables" {
  # The consumer's Fastfile runs require_env! over these in before_all, for
  # every lane on both platforms, and rejects values that are empty after
  # strip - so the iOS build must still pass ANDROID_PACKAGE, and vice versa.
  for w in "${WORKFLOWS[@]}"; do
    job_names=$(yq -r '.jobs | keys | .[]' "$w")
    for j in $job_names; do
      n=$(yq -r "[.jobs.\"$j\".steps[]? | select((.run? // \"\") | test(\"release/fastlane.sh\"))] | length" "$w")
      if [ "$n" -gt 0 ]; then
        job_env=$(yq -r "(.jobs.\"$j\".env // {}) | keys | .[]" "$w")
        i=0
        while [ "$i" -lt "$n" ]; do
          step_env=$(yq -r "[.jobs.\"$j\".steps[]? | select((.run? // \"\") | test(\"release/fastlane.sh\"))][$i] | (.env // {}) | keys | .[]" "$w")
          for v in APP_VERSION APP_BUILD_NUMBER IOS_BUNDLE_ID IOS_SCHEME ANDROID_PACKAGE; do
            printf '%s\n%s\n' "$job_env" "$step_env" | grep -qxF "$v" \
              || fail "$(basename "$w"): job '$j' fastlane step #$i receives neither a job-level nor a step-level $v"
          done
          i=$((i + 1))
        done
      fi
    done
  done
}

@test "every credential secret a lane workflow declares reaches EVERY fastlane step's env" {
  # This is exactly what C1 was: ASC_KEY_P8_BASE64 was decoded to a 0600 file
  # but never put in the lane's environment, and the lane reads the base64
  # itself with ENV.fetch - so every store lane would have raised KeyError.
  #
  # Per step, not per workflow: a union across all fastlane steps would pass
  # when the secret is on `verify` but missing from `build`, which is the same
  # bug made half as often. If a secret ever legitimately belongs to only one
  # step, add it to an explicit allowlist here rather than flattening again.
  for w in "${WORKFLOWS[@]}"; do
    job_names=$(yq -r '.jobs | keys | .[]' "$w")
    for j in $job_names; do
      n=$(yq -r "[.jobs.\"$j\".steps[]? | select((.run? // \"\") | test(\"release/fastlane.sh\"))] | length" "$w")
      if [ "$n" -gt 0 ]; then
        declared=$(yq -r '(.on.workflow_call.secrets // {}) | keys | .[]' "$w")
        job_env=$(yq -r "(.jobs.\"$j\".env // {}) | keys | .[]" "$w")
        i=0
        while [ "$i" -lt "$n" ]; do
          step_name=$(yq -r "[.jobs.\"$j\".steps[]? | select((.run? // \"\") | test(\"release/fastlane.sh\"))][$i].name // \"step $i\"" "$w")
          step_env=$(yq -r "[.jobs.\"$j\".steps[]? | select((.run? // \"\") | test(\"release/fastlane.sh\"))][$i] | (.env // {}) | keys | .[]" "$w")
          for s in $declared; do
            case "$s" in
              # APP_ENV_FILE reaches the build as the file app-env-file.sh
              # writes, never as a lane's environment (each test of it is in
              # "each build writes the app env file ...").
              consumer-token | APP_ENV_FILE) continue ;;
            esac
            printf '%s\n%s\n' "$job_env" "$step_env" | grep -qxF "$s" \
              || fail "$(basename "$w"): secret $s is declared but never reaches the [$step_name] step env"
          done
          i=$((i + 1))
        done
      fi
    done
  done
}

# The App Review contact and demo-account names are a cross-repo contract: the
# consumer's Fastfile reads them straight out of ENV, so a rename on either side
# silently stops populating the App Store review form - deliver and pilot simply
# receive fewer keys, with no error. The names are therefore not hard-coded here
# but read out of the package's own lanes (packages/app-tooling/fastlane/lanes/
# shared.rb, which every app imports), and the two sets are compared in both
# directions.
#
# They are secrets rather than environment-variables/env-json values because a reviewer demo
# login is a real credential and both of those inputs are printed to the log.
#
# An app that writes lanes of its own is held to the same names by its Contract
# job (lane-environment.app-review in contract.json).
@test "publish-store's App Review secrets are exactly the names the shipped lanes read" {
  TEMPLATE_LANES="$REPO_ROOT/packages/app-tooling/fastlane/lanes/shared.rb"
  [ -f "$TEMPLATE_LANES" ] || fail "no lanes at $TEMPLATE_LANES"
  wanted="$(grep -oE "ENV\['APP_REVIEW_[A-Z0-9_]*'\]" "$TEMPLATE_LANES" |
    sed "s/ENV\['//; s/'\]//" | sort -u)"
  [ "$(grep -c . <<<"$wanted")" -ge 7 ] \
    || fail "read only '$wanted' from $TEMPLATE_LANES - have the lanes changed shape?"
  declared="$(yq -r '.on.workflow_call.secrets | keys | .[]' "$REPO_ROOT/.github/workflows/publish-store.yml" |
    grep '^APP_REVIEW_' | sort -u)"
  while read -r name; do
    [ -n "$name" ] || continue
    grep -qxF "$name" <<<"$declared" \
      || fail "the shipped lanes read $name but publish-store.yml does not declare it"
  done <<<"$wanted"
  while read -r name; do
    [ -n "$name" ] || continue
    grep -qxF "$name" <<<"$wanted" \
      || fail "publish-store.yml declares $name but no shipped lane reads it"
  done <<<"$declared"
}

# The template's upload_huawei lane reads these straight out of the
# environment, and a caller cannot pass a secret this reusable workflow has
# not declared - so both halves of the AppGallery client have to be here.
@test "publish-store declares the Huawei AppGallery client pair" {
  declared="$(yq -r '.on.workflow_call.secrets | keys | .[]' "$REPO_ROOT/.github/workflows/publish-store.yml")"
  for name in HUAWEI_CLIENT_ID HUAWEI_CLIENT_SECRET; do
    grep -qxF "$name" <<<"$declared" \
      || fail "publish-store.yml does not declare $name"
  done
}

@test "every workflow that runs prebuild, a lane or the notes generator accepts environment-variables" {
  for w in build-prepare build-ios build-android publish-store pr-store-notes check-security; do
    f="$REPO_ROOT/.github/workflows/$w.yml"
    have=$(yq -r '.on.workflow_call.inputs | has("environment-variables")' "$f")
    [ "$have" = "true" ] || fail "$w.yml does not declare a environment-variables input"
    default=$(yq -r '.on.workflow_call.inputs."environment-variables".default' "$f")
    [ "$default" = "{}" ] || fail "$w.yml's environment-variables default is '$default', expected {}"
    steps=$(yq -r '[.jobs[].steps[]? | select((.run? // "") | test("release/(build-env|env-json).sh"))] | length' "$f")
    [ "$steps" -ge 1 ] || fail "$w.yml declares environment-variables but never publishes it"
  done
}

@test "every workflow declares on.workflow_call" {
  for w in "${WORKFLOWS[@]}"; do
    has=$(yq -r 'has("on") and (.on | has("workflow_call"))' "$w")
    [ "$has" = "true" ]
  done
}

# build-prepare is the one exception: its prepare job must take the caller's
# grant as-is (contents: write for reserve-tag, actions: read or write for the
# green gate), and any `permissions` block in a called workflow - top-level
# included - replaces the caller's grant with its own. v0.6.0 shipped with
# `contents: read` here and the job's token was `Contents: read, Metadata:
# read` whatever the caller granted (react-native-mobile-template run
# 35429556846, attempt 2). See the comment in the workflow.
@test "every workflow has top-level permissions.contents == read, except build-prepare which has no block at all" {
  for w in "${WORKFLOWS[@]}"; do
    if [ "$(basename "$w")" = "build-prepare.yml" ]; then
      [ "$(yq -r '.permissions // "absent"' "$w")" = "absent" ] \
        || fail "build-prepare.yml has a top-level permissions block; it would replace the caller's grant: $(yq -r '.permissions' "$w")"
      continue
    fi
    perms=$(yq -r '.permissions.contents' "$w")
    [ "$perms" = "read" ] || fail "$(basename "$w") top-level permissions.contents is '$perms', not read"
  done
}

# Empty, so the store notes generator picks the locales from the listings the
# app actually has. A default here won over that: an app with de-DE metadata
# got en-US-only store notes from CI.
@test "store-notes-locales defaults to empty in both workflows that run the store notes generator" {
  for wf in build-prepare pr-store-notes; do
    f="$REPO_ROOT/.github/workflows/$wf.yml"
    got=$(yq -r '.on.workflow_call.inputs."store-notes-locales".default' "$f")
    [ "$got" = "" ] || fail "$wf.yml store-notes-locales defaults to '$got', expected empty"
  done
  [ "$(grep -c '| `store-notes-locales` | `'"''"'` |' "$REPO_ROOT/docs/consumer-guide.md")" -eq 2 ] \
    || fail "the consumer guide does not document the empty store-notes-locales default in both workflows"
}

# The digest step writes an enriched build-info.json into $WORKFLOWS_OUTPUT_DIR; the
# in-job verify has to read *that* one, or artifacts.apkSha256 is never there
# and the lane's apk-sha check silently skips.
@test "build-android's verify reads the build-info carrying the digests" {
  f="$REPO_ROOT/.github/workflows/build-android.yml"
  got=$(yq -r '[.jobs[].steps[] | select(.name == "Fastlane android verify")][0].env.BUILD_INFO_FILE' "$f")
  [ "$got" = '${{ env.WORKFLOWS_OUTPUT_DIR }}/build-info.json' ] \
    || fail "the android verify step reads BUILD_INFO_FILE '$got'"
  n=$(yq -r '[.jobs[].steps[]? | select((.run? // "") | test("release/artifact-hashes.sh"))] | length' "$f")
  [ "$n" -eq 1 ] || fail "build-android does not run artifact-hashes.sh exactly once"
}

# The same digest for the .ipa: recorded once, between the build and verify
# lanes, and carried with the .ipa under its platform name so the release's
# Merge platform build-info step can fold it in.
@test "build-ios records the .ipa digest between build and verify, and uploads it with the .ipa" {
  f="$REPO_ROOT/.github/workflows/build-ios.yml"
  n=$(yq -r '[.jobs[].steps[]? | select((.run? // "") | test("release/artifact-hashes.sh\" ios$"))] | length' "$f")
  [ "$n" -eq 1 ] || fail "build-ios does not run artifact-hashes.sh ios exactly once"
  order="$(yq -r '.jobs[].steps[]?.name' "$f" | grep -nE '^(Fastlane ios build|Record artifact hashes|Fastlane ios verify)$' | cut -d: -f2 | tr '\n' '|')"
  [ "$order" = "Fastlane ios build|Record artifact hashes|Fastlane ios verify|" ] \
    || fail "the digest step is not between the build and verify lanes: $order"
  path="$(yq -r '.jobs[].steps[]? | select(.name == "Upload ios-ipa") | .with.path' "$f")"
  contains "$path" 'build-info.ios.json' || fail "the .ipa upload does not carry build-info.ios.json: $path"
}

# The record publish-github-release.yml keeps a development build off a release
# by. It must follow the same switch as the lane that signs, or a release could
# trust a word the build did not keep.
@test "each build records its signing from the switch its lane signs by" {
  require_cmd yq
  for platform in android ios; do
    f="$REPO_ROOT/.github/workflows/build-$platform.yml"
    got="$(yq -r '.jobs[].steps[]? | select(.name == "Record artifact hashes") | .env.BUILD_SIGNING' "$f")"
    [ "$got" = "\${{ inputs.$platform-signing-enabled && 'release' || 'development' }}" ] \
      || fail "build-$platform records its signing as '$got'"
    lane="$(yq -r ".jobs[].steps[]? | select(.name == \"Fastlane $platform build\") | .env.LANE_ARGS" "$f")"
    contains "$lane" "!inputs.$platform-signing-enabled && 'skip_signing:true'" || fail "the $platform lane signs by another switch: $lane"
  done
}

# A wrong or missing build-info-artifact is a caller wiring mistake, and download-artifact
# fails on it by name. It once ran after Setup, prebuild and (on iOS) pod install, so
# the mistake surfaced only after minutes of runner time, macOS minutes on iOS. The
# download needs only $WORKFLOWS_RELEASE_META_DIR, which the release output step
# publishes, so it runs right after that step and before anything expensive.
@test "the build workflows download build-info before Setup and prebuild" {
  require_cmd yq
  for platform in ios android; do
    f="$REPO_ROOT/.github/workflows/build-$platform.yml"
    names="$(yq -r '.jobs.build.steps[].name' "$f")"
    publish_i="$(grep -nxF 'Publish the release output directories' <<<"$names" | cut -d: -f1)"
    download_i="$(grep -nxF 'Download build-info' <<<"$names" | cut -d: -f1)"
    setup_i="$(grep -nxF 'Setup' <<<"$names" | cut -d: -f1)"
    prebuild_i="$(grep -nxF "Prebuild ($platform)" <<<"$names" | cut -d: -f1)"
    lane_i="$(grep -nxF "Fastlane $platform build" <<<"$names" | cut -d: -f1)"
    [ -n "$publish_i" ] && [ -n "$download_i" ] && [ -n "$setup_i" ] && [ -n "$prebuild_i" ] && [ -n "$lane_i" ] \
      || fail "build-$platform.yml is missing a step this test orders: $names"
    [ "$publish_i" -lt "$download_i" ] \
      || fail "build-$platform.yml downloads build-info before WORKFLOWS_RELEASE_META_DIR is published: $names"
    [ "$download_i" -lt "$setup_i" ] \
      || fail "build-$platform.yml downloads build-info after Setup, so a wrong build-info-artifact fails late: $names"
    [ "$download_i" -lt "$prebuild_i" ] \
      || fail "build-$platform.yml downloads build-info after prebuild, so a wrong build-info-artifact fails late: $names"
    [ "$download_i" -lt "$lane_i" ] \
      || fail "build-$platform.yml downloads build-info after the lane that reads it: $names"
  done
}

# bundletool needs nothing prebuild makes, and a wrong bundletool-version or
# bundletool-sha256 should fail before prebuild is paid for. It stays after Setup:
# it runs a $WORKFLOWS_DIR script, and checks the jar with the java Setup may pin.
@test "build-android installs bundletool after Setup and before prebuild" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/build-android.yml"
  names="$(yq -r '.jobs.build.steps[].name' "$f")"
  setup_i="$(grep -nxF 'Setup' <<<"$names" | cut -d: -f1)"
  bundletool_i="$(grep -nxF 'Install bundletool' <<<"$names" | cut -d: -f1)"
  prebuild_i="$(grep -nxF 'Prebuild (android)' <<<"$names" | cut -d: -f1)"
  [ -n "$setup_i" ] && [ -n "$bundletool_i" ] && [ -n "$prebuild_i" ] \
    || fail "build-android.yml is missing a step this test orders: $names"
  [ "$setup_i" -lt "$bundletool_i" ] || fail "build-android.yml installs bundletool before Setup: $names"
  [ "$bundletool_i" -lt "$prebuild_i" ] || fail "build-android.yml installs bundletool after prebuild: $names"
}

# $WORKFLOWS_DIR is published by the setup composite action, so it exists only
# in the steps after Setup. A step before it - or in a job that never runs
# setup - expands `$WORKFLOWS_DIR/scripts/…` to `/scripts/…` and exits 127 on
# every call, a workflow that cannot work at all, and one no unit test would
# ever reach. v0.6.0 shipped exactly that: four steps moved ahead of Setup kept
# the `$WORKFLOWS_DIR` form and broke every consumer's internal release on its
# next push. Steps before Setup use the literal `.workflows/` prefix.
@test "no run: step uses \$WORKFLOWS_DIR before the setup action has published it" {
  for w in "${WORKFLOWS[@]}"; do
    while read -r j; do
      [ -n "$j" ] || continue
      seen_setup=0
      # One line per step, in order: is-setup|uses-dir|name. This family's own
      # composite action specifically - not actions/setup-node or
      # gradle/actions/setup-gradle, neither of which publishes $WORKFLOWS_DIR.
      while IFS='|' read -r is_setup uses_dir name; do
        [ -n "$is_setup" ] || continue
        # `if`, not `[ ] && …`: a false test as the loop body's last command
        # would make the loop itself fail under bats.
        if [ "$is_setup" = "true" ]; then seen_setup=1; fi
        if [ "$uses_dir" = "true" ] && [ "$seen_setup" -eq 0 ]; then
          fail "$(basename "$w") job '$j' uses \$WORKFLOWS_DIR before the setup action publishes it, in: $name"
        fi
      done <<<"$(yq -r ".jobs.\"$j\".steps[]? | [((.uses // \"\") | test(\"workflows/.github/actions/setup\")), ((.run // \"\") | test(\"WORKFLOWS_DIR/\")), (.name // .uses // \"\")] | join(\"|\")" "$w")"
    done <<<"$(yq -r '.jobs | keys | .[]' "$w")"
  done
}
# Ten steps that ran env-publish.sh were once named "Publish WORKFLOWS_DIR
# environment" while publishing only the output directories, which sent anyone
# chasing an empty WORKFLOWS_DIR (exit 127, the v0.6.0 class) to the wrong step.
# A step's name says what it publishes: the env-publish steps carry the names
# below, and a step named for WORKFLOWS_DIR runs workflows-env.sh, the one script
# that publishes it. Every workflow and composite action, self-* included.
@test "a step is named for what it publishes, and only workflows-env.sh steps are named for WORKFLOWS_DIR" {
  local release_steps=0 e2e_steps=0
  for f in "$REPO_ROOT"/.github/workflows/*.yml "$REPO_ROOT"/.github/actions/*/action.yml; do
    # One line per step: runs-release|runs-e2e|runs-workflows-env|name.
    while IFS='|' read -r release e2e workflows_env name; do
      [ -n "$release" ] || continue
      if [ "$release" = "true" ]; then
        release_steps=$((release_steps + 1))
        [ "$name" = "Publish the release output directories" ] ||
          fail "$(basename "$f"): the step running scripts/release/env-publish.sh is named '$name', not 'Publish the release output directories'"
      fi
      if [ "$e2e" = "true" ]; then
        e2e_steps=$((e2e_steps + 1))
        [ "$name" = "Publish the E2E output directory and run start" ] ||
          fail "$(basename "$f"): the step running scripts/e2e/env-publish.sh is named '$name', not 'Publish the E2E output directory and run start'"
      fi
      case "$name" in
        *WORKFLOWS_DIR*)
          [ "$workflows_env" = "true" ] ||
            fail "$(basename "$f"): step '$name' is named for WORKFLOWS_DIR but does not run scripts/ci/workflows-env.sh, the script that publishes it"
          ;;
      esac
    done <<<"$(yq -r '[.jobs[]?.steps[]?, .runs.steps[]?] | .[] | [((.run // "") | test("scripts/release/env-publish.sh")), ((.run // "") | test("scripts/e2e/env-publish.sh")), ((.run // "") | test("scripts/ci/workflows-env.sh")), (.name // .uses // "")] | join("|")' "$f")"
  done
  # Not vacuous: a yq expression that matched nothing would pass every check above.
  [ "$release_steps" -ge 7 ] || fail "found $release_steps steps running scripts/release/env-publish.sh, expected at least 7"
  [ "$e2e_steps" -ge 3 ] || fail "found $e2e_steps steps running scripts/e2e/env-publish.sh, expected at least 3"
}

# `merge-multiple: true` has no defined order, so two artifacts carrying
# `build-info.json` would make the release's record a coin toss. The per-platform
# record therefore ships under its own name and publish-github-release folds it in
# explicitly, after both downloads and before the upload.
@test "the release's build-info precedence is explicit, not a merge-multiple race" {
  a="$REPO_ROOT/.github/workflows/build-android.yml"
  paths=$(yq -r '[.jobs[].steps[]? | select(.uses? // "" | test("upload-artifact")) | .with.path] | join("\n")' "$a")
  not_contains "$paths" "/build-info.json" \
    || fail "build-android uploads a bare build-info.json, which can collide: $paths"
  contains "$paths" "/build-info.android.json" \
    || fail "build-android never uploads its per-platform build-info: $paths"
  g="$REPO_ROOT/.github/workflows/publish-github-release.yml"
  names=$(yq -r '.jobs.release.steps[].name' "$g")
  # `yq` here is the Go implementation, whose jq subset has no index(); the step
  # order is read out of the numbered list instead.
  step_index() { printf '%s\n' "$names" | grep -nxF "$1" | head -1 | cut -d: -f1; }
  merge_i=$(step_index "Merge platform build-info")
  notes_i=$(step_index "Download release notes")
  assets_i=$(step_index "Download assets")
  upload_i=$(step_index "Release assets")
  [ -n "$merge_i" ] || fail "publish-github-release never merges the platform build-info: $names"
  [ "$notes_i" -lt "$assets_i" ] || fail "publish-github-release stages assets before the release notes: $names"
  [ "$assets_i" -lt "$merge_i" ] || fail "the merge runs before the assets are staged: $names"
  [ "$merge_i" -lt "$upload_i" ] || fail "the merge runs after the upload: $names"
}

# publish-store builds nothing: the binaries its lanes upload were downloaded
# into $WORKFLOWS_ASSETS_DIR. The lanes read $WORKFLOWS_OUTPUT_DIR, so the two have to be
# the same directory here - and only here; the build workflows keep
# WORKFLOWS_OUTPUT_DIR as the directory the lane *writes* to.
@test "publish-store points WORKFLOWS_OUTPUT_DIR at the downloaded artifacts" {
  f="$REPO_ROOT/.github/workflows/publish-store.yml"
  got=$(yq -r '[.jobs.lane.steps[] | select(.name == "Fastlane lane")][0].env.WORKFLOWS_OUTPUT_DIR' "$f")
  [ "$got" = '${{ env.WORKFLOWS_ASSETS_DIR }}' ] \
    || fail "publish-store's lane step sets WORKFLOWS_OUTPUT_DIR to '$got'"
  for w in build-ios build-android; do
    b="$REPO_ROOT/.github/workflows/$w.yml"
    n=$(yq -r '[.jobs[].steps[]? | select((.env.WORKFLOWS_OUTPUT_DIR? // "") != "")] | length' "$b")
    [ "$n" -eq 0 ] || fail "$w.yml overrides WORKFLOWS_OUTPUT_DIR, which is where its lane writes"
  done
}

# A promotion stage builds nothing, so a store with no promote endpoint takes
# its bundle from the release. The download has to land where the artifacts
# land (the lane reads that one directory), come after them and after Setup
# (it runs a $WORKFLOWS_DIR script), and happen only when asked for.
@test "publish-store downloads release assets into the artifacts' directory, after them, only when asked" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-store.yml"
  for input in release-assets release-tag; do
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".default" "$f")" = "" ] || fail "$input does not default to empty"
  done
  step='[.jobs.lane.steps[] | select(.name == "Download release assets")][0]'
  [ "$(yq -r "$step.if" "$f")" = "\${{ inputs.release-assets != '' }}" ] || fail "the release download is not gated on release-assets"
  [ "$(yq -r "$step.env.RELEASE_TAG" "$f")" = '${{ inputs.release-tag }}' ] || fail "the step does not read release-tag"
  [ "$(yq -r "$step.env.RELEASE_ASSETS" "$f")" = '${{ inputs.release-assets }}' ] || fail "the step does not read release-assets"
  contains "$(yq -r "$step.run" "$f")" '"$WORKFLOWS_ASSETS_DIR"' || fail "the release assets do not land in WORKFLOWS_ASSETS_DIR"
  names="$(yq -r '.jobs.lane.steps[].name' "$f")"
  setup_i="$(grep -nx 'Setup' <<<"$names" | cut -d: -f1)"
  artifacts_i="$(grep -nx 'Download artifacts' <<<"$names" | cut -d: -f1)"
  release_i="$(grep -nx 'Download release assets' <<<"$names" | cut -d: -f1)"
  lane_i="$(grep -nx 'Fastlane lane' <<<"$names" | cut -d: -f1)"
  [ -n "$setup_i" ] && [ -n "$artifacts_i" ] && [ -n "$release_i" ] && [ -n "$lane_i" ] || fail "a step is missing: $names"
  [ "$setup_i" -lt "$release_i" ] && [ "$artifacts_i" -lt "$release_i" ] && [ "$release_i" -lt "$lane_i" ] \
    || fail "the release download is out of order: $names"
}

# release-notes-text is the one way a caller hands publish-github-release release notes it
# composed itself, without a job to upload them as an artifact. It has to reach
# the script, where it wins over the notes file.
@test "publish-github-release hands release-notes-text to the release step" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-github-release.yml"
  [ "$(yq -r '.on.workflow_call.inputs."release-notes-text".default' "$f")" = "" ] || fail "release-notes-text does not default to empty"
  [ "$(yq -r '[.jobs.release.steps[] | select(.id == "assets")][0].env.RELEASE_NOTES_TEXT' "$f")" = '${{ inputs.release-notes-text }}' ] \
    || fail "the release step does not read release-notes-text"
}

# pr-release.yml starts the caller's CI on each release PR and its follow-on
# workflows at a cut tag, because GitHub starts no workflow from what
# GITHUB_TOKEN created. Each start is gated on release-please having done the
# thing it follows, and reads release-please's own outputs - a dispatch gated on
# nothing would start the caller's CI on every push, and one reading `pr`
# instead of `prs` would miss the second package's PR.
@test "pr-release starts CI on each release PR and the follow-ons at a cut tag, each only when it happened" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/pr-release.yml"
  for scope in contents pull-requests actions; do
    [ "$(yq -r ".jobs.release.permissions.\"$scope\"" "$f")" = "write" ] || fail "the release job does not ask for $scope: write"
  done
  ci='[.jobs.release.steps[] | select((.run // "") | test("dispatch-release-pr-ci.sh"))][0]'
  [ "$(yq -r "$ci.if" "$f")" = "\${{ steps.release.outputs.prs_created == 'true' && inputs.ci-workflow != '' }}" ] \
    || fail "the CI dispatch is not gated on prs_created and ci-workflow: $(yq -r "$ci.if" "$f")"
  [ "$(yq -r "$ci.env.PRS_JSON" "$f")" = '${{ steps.release.outputs.prs }}' ] || fail "the CI dispatch does not read prs"
  [ "$(yq -r "$ci.env.CI_WORKFLOW" "$f")" = '${{ inputs.ci-workflow }}' ] || fail "the CI dispatch does not read ci-workflow"
  [ "$(yq -r "$ci.env.GH_REPO" "$f")" = '${{ github.repository }}' ] || fail "the CI dispatch does not set GH_REPO"
  tag='[.jobs.release.steps[] | select((.run // "") | test("dispatch-at-tag.sh"))][0]'
  [ "$(yq -r "$tag.if" "$f")" = "\${{ steps.release.outputs.release_created == 'true' && inputs.dispatch-on-release != '' }}" ] \
    || fail "the follow-on dispatch is not gated on release_created and dispatch-on-release: $(yq -r "$tag.if" "$f")"
  [ "$(yq -r "$tag.env.TAG" "$f")" = '${{ steps.release.outputs.tag_name }}' ] || fail "the follow-ons are not started at the new tag"
  pr='[.jobs.release.steps[] | select(.id == "pr")][0]'
  [ "$(yq -r "$pr.if" "$f")" = "\${{ steps.release.outputs.prs_created == 'true' }}" ] || fail "the PR is read when none was created"
  [ "$(yq -r '.jobs.release.outputs."pr-number"' "$f")" = '${{ steps.pr.outputs.number }}' ] || fail "pr-number is not wired from the read"
  app='[.jobs.release.steps[] | select(.id == "app-token")][0]'
  [ "$(yq -r "$app.if" "$f")" = "\${{ env.HAVE_RELEASE_TAGGER_APP == 'true' }}" ] || fail "the App token is minted without the App's secrets"
}

# pr-store-notes.yml's dry run. `dry-run` defaults off and
# `pr-number` keeps meaning what it did, so every existing caller is
# unaffected; the step has to read both new inputs, and the `section` output
# has to be wired from the step through the job to the workflow, or a
# dry run reads an empty string and a consumer's check of it is vacuous.
@test "pr-store-notes declares dry-run, body-file and an optional pr-number, and passes them to the script" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/pr-store-notes.yml"
  [ "$(yq -r '.on.workflow_call.inputs."dry-run".type' "$f")" = "boolean" ] || fail "dry-run is not a boolean input"
  [ "$(yq -r '.on.workflow_call.inputs."dry-run".default' "$f")" = "false" ] || fail "dry-run does not default to false"
  [ "$(yq -r '.on.workflow_call.inputs."body-file".type' "$f")" = "string" ] || fail "body-file is not a string input"
  [ "$(yq -r '.on.workflow_call.inputs."body-file".default' "$f")" = "" ] || fail "body-file has a default"
  [ "$(yq -r '.on.workflow_call.inputs."pr-number".required // false' "$f")" = "false" ] || fail "pr-number is still required"
  [ "$(yq -r '.on.workflow_call.inputs."pr-number".default' "$f")" = "" ] || fail "pr-number has a non-empty default"
  step='.jobs.draft.steps[] | select(.name == "Draft the store notes into the release PR")'
  [ "$(yq -r "$step | .env.DRY_RUN" "$f")" = '${{ inputs.dry-run }}' ] || fail "the step does not pass dry-run as DRY_RUN"
  [ "$(yq -r "$step | .env.PR_BODY_FILE" "$f")" = '${{ inputs.body-file }}' ] || fail "the step does not pass body-file as PR_BODY_FILE"
  [ "$(yq -r "$step | .env.PR_NUMBER" "$f")" = '${{ inputs.pr-number }}' ] || fail "the step does not pass pr-number as PR_NUMBER"
  grep -qF 'scripts/release/pr-store-notes.sh' <<<"$(yq -r "$step | .run" "$f")" || fail "the step no longer runs pr-store-notes.sh"
}

@test "pr-store-notes wires the section output from the step to the workflow, and keeps its write grant" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/pr-store-notes.yml"
  [ "$(yq -r '.on.workflow_call.outputs.section.value' "$f")" = '${{ jobs.draft.outputs.section }}' ] \
    || fail "the workflow's section output does not read the draft job"
  [ "$(yq -r '.jobs.draft.outputs.section' "$f")" = '${{ steps.draft.outputs.section }}' ] \
    || fail "the draft job's section output does not read the step"
  [ "$(yq -r '.jobs.draft.steps[] | select(.name == "Draft the store notes into the release PR") | .id' "$f")" = "draft" ] \
    || fail "the step the output reads is not the one that runs pr-store-notes.sh"
  # A dry run writes nothing, but a dry run must ask for what the real call
  # asks for, or it cannot catch a caller that grants too little.
  [ "$(yq -r '.jobs.draft.permissions."pull-requests"' "$f")" = "write" ] \
    || fail "the draft job no longer asks for pull-requests: write"
  [ "$(yq -r '.jobs.draft.permissions.contents' "$f")" = "read" ] \
    || fail "the draft job does not re-declare contents: read"
}

# Issue #70: a dry run for the store lane. `default: false` is what
# keeps every existing caller unaffected; the Fastlane lane step's DRY_RUN must
# still read `env.DRY_RUN`, not just the new input, or this ships silently
# disarming publish-store-listing.yml - it forwards its own
# `dry-run` input (default true) through environment-variables's DRY_RUN key
# rather than through this input, and a step's own `env:` block wins over a
# same-named value inherited from an earlier step's $GITHUB_ENV write.
@test "publish-store declares dry-run (boolean, default false) and ORs it into the Fastlane lane step's DRY_RUN" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-store.yml"
  [ "$(yq -r '.on.workflow_call.inputs."dry-run".type' "$f")" = "boolean" ] \
    || fail "dry-run is not declared as a boolean input"
  [ "$(yq -r '.on.workflow_call.inputs."dry-run".default' "$f")" = "false" ] \
    || fail "dry-run does not default to false, which would change behaviour for every existing caller"
  expr=$(yq -r '[.jobs.lane.steps[] | select(.name == "Fastlane lane")][0].env.DRY_RUN' "$f")
  grep -qF 'inputs.dry-run' <<<"$expr" \
    || fail "the Fastlane lane step's DRY_RUN does not read the dry-run input: $expr"
  grep -qF 'env.DRY_RUN' <<<"$expr" \
    || fail "the Fastlane lane step's DRY_RUN ignores an env-json-supplied value, which would disarm publish-store-listing.yml's dry-run forwarding: $expr"
}

# The three release pipelines reach every store through publish-store.yml, so
# their own `dry-run` is that workflow's input, passed through job by job, and
# publish-store.yml turns it into DRY_RUN (the test above). The default false
# keeps a real release exactly as it was; a store job that drops the
# pass-through would make a real upload in a run its caller asked to be dry,
# and a job with steps of its own could reach a store without DRY_RUN at all.
@test "publish-internal, publish-beta and publish-production declare dry-run (boolean, default false) and pass it to every store job" {
  require_cmd yq
  for w in publish-internal publish-beta publish-production; do
    f="$REPO_ROOT/.github/workflows/$w.yml"
    [ "$(yq -r '.on.workflow_call.inputs."dry-run".type' "$f")" = "boolean" ] \
      || fail "$w: dry-run is not declared as a boolean input"
    [ "$(yq -r '.on.workflow_call.inputs."dry-run".default' "$f")" = "false" ] \
      || fail "$w: dry-run does not default to false, which would change behaviour for every existing caller"
    direct=$(yq -r '.jobs | to_entries[] | select(.value.steps != null) | .key' "$f")
    [ -z "$direct" ] \
      || fail "$w: job(s) with steps of their own, which no dry-run reaches: $direct"
    jobs=$(yq -r '.jobs | to_entries[] | select(.value.uses == "./.github/workflows/publish-store.yml") | .key' "$f")
    [ -n "$jobs" ] || fail "$w: no job calls publish-store.yml"
    for job in $jobs; do
      [ "$(yq -r ".jobs.\"$job\".with.\"dry-run\"" "$f")" = '${{ inputs.dry-run }}' ] \
        || fail "$w: store job $job does not pass the dry-run input to publish-store.yml"
    done
  done
}

# build-prepare's green gate needs `actions: read`, and `actions: write` when
# `require-green-dispatch` is on. A static job-level block cannot express
# "read, or write when asked", and a called job may never request more than
# the caller granted - so the job declares no permissions and inherits the
# caller's. A block reappearing here would either reject every caller that
# grants `read` (if it said `write`) or make the self-heal impossible (if it
# said `read`).
# The build tag is reserved seconds after the push, while the commit is still
# the default branch tip, because GitHub refuses GITHUB_TOKEN a new tag on a
# commit whose workflow files differ from the tip (scripts/release/reserve-tag.sh).
# After a 35-minute green gate the tip has often moved. So the reservation, and
# the version it needs, come before the gate - and before Setup, which they do
# not need.
@test "build-prepare reserves the build tag before the green gate and before Setup" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/build-prepare.yml"
  names="$(yq -r '.jobs.prepare.steps[].name' "$f")"
  order() { printf '%s\n' "$names" | grep -n -x "$1" | cut -d: -f1; }
  v=$(order "Resolve version"); r=$(order "Reserve build tag"); g=$(order "Require a green upstream run"); s=$(order "Setup")
  [ -n "$v" ] && [ -n "$r" ] && [ -n "$g" ] && [ -n "$s" ] || fail "a step is missing: version=$v reserve=$r gate=$g setup=$s"
  [ "$v" -lt "$r" ] || fail "the tag is reserved before the version is known"
  [ "$r" -lt "$g" ] || fail "the tag is reserved after the green gate: order $r vs $g"
  [ "$g" -lt "$s" ] || fail "the green gate runs after Setup"
}

@test "build-prepare's prepare job inherits the caller's permissions" {
  f="$REPO_ROOT/.github/workflows/build-prepare.yml"
  [ "$(yq -r '.jobs.prepare.permissions // "inherit"' "$f")" = "inherit" ] \
    || fail "build-prepare's prepare job declares permissions, so it cannot take actions: write from a caller that grants it: $(yq -r '.jobs.prepare.permissions' "$f")"
  # A top-level block is the same defect one level up: it applies to every job
  # without its own, and replaced the caller's grant in v0.6.0.
  [ "$(yq -r '.permissions // "absent"' "$f")" = "absent" ] \
    || fail "build-prepare has a top-level permissions block, which replaces the caller's grant: $(yq -r '.permissions' "$f")"
  grep -q 'REQUIRE_GREEN_DISPATCH_REF' "$f" \
    || fail "build-prepare does not wire require-green-dispatch into the gate"
  # The consumer guide is where a caller learns what to grant.
  grep -q 'A caller grants `actions: read` when' "$REPO_ROOT/docs/consumer-guide.md" \
    || fail "the consumer guide does not tell callers when to grant actions: read"
  grep -q 'actions: write' "$REPO_ROOT/docs/consumer-guide.md" \
    || fail "the consumer guide does not tell callers dispatch needs actions: write"
}

@test "no workflow sets a top-level concurrency" {
  for w in "${WORKFLOWS[@]}"; do
    has=$(yq -r 'has("concurrency")' "$w")
    [ "$has" = "false" ]
  done
}

# Two OTA publishes to one channel at once let an older bundle finish last and
# overwrite the newer one users receive, so the publishing job queues per app
# and channel. Queued, never cancelled: a publish stopped half-way leaves the
# channel in an unknown state. The prefix keeps the group apart from a caller's
# own (`release`, `release-internal-<sha>`), which would otherwise deadlock.
@test "publish-ota serialises its publish job per repository and channel" {
  f="$REPO_ROOT/.github/workflows/publish-ota.yml"
  group=$(yq -r '.jobs.publish.concurrency.group // ""' "$f")
  [ -n "$group" ] || fail "publish-ota's publish job has no concurrency group"
  [[ "$group" == shared-workflows-publish-ota-* ]] \
    || fail "publish-ota's group lost its shared-workflows-publish-ota- prefix, which keeps it apart from a caller's group: $group"
  [[ "$group" == *'inputs.channel'* ]] \
    || fail "publish-ota's group is not keyed on inputs.channel, so publishes to different channels would wait on each other: $group"
  [[ "$group" == *'inputs.repository || github.repository'* ]] \
    || fail "publish-ota's group is not keyed on the published repository: $group"
  [ "$(yq -r '.jobs.publish.concurrency."cancel-in-progress"' "$f")" = "false" ] \
    || fail "publish-ota's group must queue (cancel-in-progress: false), never cancel a publish half-way"
  # The one job: publish, upload and smoke are its steps, so one group covers them.
  [ "$(yq -r '.jobs | length' "$f")" = "1" ] \
    || fail "publish-ota gained a job; decide whether it must join the publish job's concurrency group"
}

# eoas 3 exports inside its publish and has no flag to publish an export made
# beforehand, so an export step before it would only build bytes nothing
# publishes. The gate comes first, the upload of eoas's output (source maps) runs
# even when the publish failed, and the smoke check last.
@test "publish-ota gates, publishes (eoas exports), uploads the export and smoke-checks, in that order" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-ota.yml"
  steps="$(yq -r '.jobs.publish.steps[].name' "$f" | grep -E '^(Fingerprint gate|Export update|Publish update|Upload OTA export|Manifest smoke check)$' | tr '\n' '|')"
  [ "$steps" = "Fingerprint gate|Publish update|Upload OTA export|Manifest smoke check|" ] \
    || fail "publish-ota's steps are not gate, publish, upload, smoke: $steps"
  ! grep -q 'scripts/ota/export.sh' "$f" || fail "publish-ota still runs the retired export.sh"
  upload_if="$(yq -r '.jobs.publish.steps[] | select(.name == "Upload OTA export") | .if' "$f")"
  [ "$upload_if" = '${{ !cancelled() }}' ] || fail "the export upload must run when the publish failed: $upload_if"
  upload_path="$(yq -r '.jobs.publish.steps[] | select(.name == "Upload OTA export") | .with.path' "$f")"
  [ "$upload_path" = '${{ env.WORKFLOWS_OTA_DIR }}' ] || fail "the upload is not eoas's output directory: $upload_path"
  smoke_rollout="$(yq -r '.jobs.publish.steps[] | select(.name == "Manifest smoke check") | .env.OTA_ROLLOUT' "$f")"
  # One step checks every platform (the script loops), never a matrix.
  [ "$(yq -r '.jobs.publish.strategy // ""' "$f")" = "" ] || fail "publish-ota's job is a matrix; the smoke script loops over the platforms"
  [ "$(yq -r '.jobs.publish.steps[] | select(.name == "Manifest smoke check") | .env.OTA_SMOKE_PLATFORMS // ""' "$f")" = "" ] \
    || fail "the smoke check pins its platforms instead of checking every one published"
  [ "$smoke_rollout" = '${{ inputs.rollout }}' ] || fail "the smoke check does not know the rollout, so it cannot tell when to hold the update id: $smoke_rollout"
}

# The Expo config is fingerprinted, so the gate and eoas must resolve the
# configuration build-prepare fingerprinted the store build with: publish-ota
# takes environment-variables in the family's shape, publishes it before Setup
# and the gate, and every pipeline that calls it forwards its own.
@test "publish-ota publishes environment-variables before the gate, and every pipeline forwards its own" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-ota.yml"
  [ "$(yq -r '.on.workflow_call.inputs."environment-variables".type' "$f")" = "string" ] || fail "environment-variables is not a string input"
  [ "$(yq -r '.on.workflow_call.inputs."environment-variables".default' "$f")" = "{}" ] || fail "environment-variables does not default to {}"
  steps="$(yq -r '.jobs.publish.steps[].name' "$f" | grep -nE '^(Publish environment-variables|Setup|Fingerprint gate|Publish update)$' | cut -d: -f2 | tr '\n' '|')"
  [ "$steps" = "Publish environment-variables|Setup|Fingerprint gate|Publish update|" ] \
    || fail "environment-variables is not published before Setup and the gate: $steps"
  env_step="$(yq -r '.jobs.publish.steps[] | select(.name == "Publish environment-variables") | [.env.WORKFLOWS_BUILD_ENV, .run] | join("|")' "$f")"
  [ "$env_step" = '${{ inputs.environment-variables }}|bash ".workflows/scripts/release/build-env.sh"' ] \
    || fail "the step does not run build-env.sh on the input from the literal .workflows path: $env_step"
  for wf in publish-internal publish-beta publish-production; do
    got="$(yq -r '.jobs[] | select(.uses == "./.github/workflows/publish-ota.yml") | .with."environment-variables"' "$REPO_ROOT/.github/workflows/$wf.yml")"
    [ "$got" = '${{ inputs.environment-variables }}' ] || fail "$wf does not forward its environment-variables to publish-ota: $got"
  done
}

# runtime-version is every platform's runtime version, and smoke.sh checks iOS
# and Android: one platform's fingerprint there sends the other the wrong
# runtime version, and the smoke check fails after the update is live. Left
# empty, each platform takes its own fingerprint from the baseline.
@test "no caller of publish-ota passes a single platform's fingerprint as runtime-version" {
  require_cmd yq
  local wf got
  for wf in "$REPO_ROOT"/.github/workflows/*.yml "$REPO_ROOT"/test/integration/scenarios/*/caller.yml \
    "$REPO_ROOT"/test/fixtures/consumer-min/.github/workflows/*.yml "$REPO_ROOT"/test/fixtures/consumer-bare/.github/workflows/*.yml; do
    [ -f "$wf" ] || continue
    got="$(yq -r '.jobs[] | select((.uses // "") | test("publish-ota\.yml")) | .with."runtime-version" // ""' "$wf")"
    case "$got" in
      *fingerprint-ios* | *fingerprint-android* | *fingerprint.ios* | *fingerprint.android*)
        fail "${wf#"$REPO_ROOT"/} passes one platform's fingerprint as runtime-version: $got" ;;
    esac
  done
  for wf in publish-internal publish-beta publish-production; do
    got="$(yq -r '.jobs[] | select(.uses == "./.github/workflows/publish-ota.yml") | .with | has("runtime-version")' "$REPO_ROOT/.github/workflows/$wf.yml")"
    [ "$got" = "false" ] || fail "$wf passes runtime-version to publish-ota; empty takes each platform's own fingerprint"
  done
}

# eoas takes --rollout-percentage from 1 to 99 and spells a full rollout as no
# flag, so the input is 1-100 with 100 as the default; 0, the old default, meant
# nothing to it.
@test "publish-ota's rollout defaults to 100, and every in-family caller passes 100" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/publish-ota.yml"
  [ "$(yq -r '.on.workflow_call.inputs.rollout.type' "$f")" = "number" ] || fail "rollout is no longer a number"
  [ "$(yq -r '.on.workflow_call.inputs.rollout.default' "$f")" = "100" ] || fail "rollout's default is not 100"
  for wf in publish-internal publish-beta publish-production; do
    got="$(yq -r '.jobs[] | select(.uses == "./.github/workflows/publish-ota.yml") | .with.rollout' "$REPO_ROOT/.github/workflows/$wf.yml")"
    [ "$got" = "100" ] || fail "$wf passes rollout '$got' to publish-ota, not 100"
  done
}

# A job that calls a reusable workflow cannot carry `timeout-minutes`: GitHub
# rejects the key there, and the called workflow's own jobs hold the bound. So
# the rule is about the jobs that run steps.
@test "every job has timeout-minutes" {
  for w in "${WORKFLOWS[@]}"; do
    missing=$(yq -r '[.jobs[] | select((has("uses") | not) and (has("timeout-minutes") | not))] | length' "$w")
    [ "$missing" -eq 0 ]
  done
}

# A job-level cap is a bound, not a diagnosis: when the 60-minute `android` job
# dies there is nothing in the log saying *which* of its steps hung. These are
# the steps that can hang on something outside our control (a CDN, a pod
# resolve, an emulator boot), so each carries its own bound. The list is named
# rather than derived: renaming a step would otherwise silently drop its
# timeout and this test would still pass.
#
# Deliberately absent: the Maestro suite steps (theirs comes from
# `suite-timeout-minutes` via step-timeout.sh) and download-artifact (it
# retries internally, and a step timeout would cut a legitimate retry short).
@test "test-e2e.yml's hang-prone steps each carry a step-level timeout-minutes" {
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  for spec in \
    "Pod install:20" \
    "Build iOS app:45" \
    "Install Maestro:10" \
    "Wait for Metro:10" \
    "Bake AVD snapshot:20" \
    "Install Android emulator package:15"; do
    name="${spec%:*}"
    want="${spec##*:}"
    found=$(yq -r "[.jobs[].steps[]? | select(.name == \"$name\")] | length" "$f")
    [ "$found" -gt 0 ] || fail "test-e2e.yml has no step named '$name' - was it renamed?"
    # Every occurrence: 'Install Maestro' and 'Wait for Metro' appear in both
    # the ios and the android job.
    bad=$(yq -r "[.jobs[].steps[]? | select(.name == \"$name\") | select(.\"timeout-minutes\" != $want)] | length" "$f")
    [ "$bad" -eq 0 ] || fail "$bad of the $found '$name' steps lack timeout-minutes: $want"
  done
}

# The release builds' twin of the test above. Pod install and the two lanes are
# the steps that hang; without a bound of their own, a hang in build-ios.yml
# burns the job's whole 90 macOS minutes and the log names no step. The values
# are about twice the slowest normal run measured in the template (the comments
# beside them give the numbers), and named here so a renamed step cannot drop
# its bound without this test noticing.
@test "build-ios.yml's and build-android.yml's hang-prone steps each carry a step-level timeout-minutes" {
  require_cmd yq
  for spec in \
    "build-ios.yml:Pod install:10" \
    "build-ios.yml:Fastlane ios build:40" \
    "build-ios.yml:Fastlane ios verify:10" \
    "build-android.yml:Fastlane android build:40" \
    "build-android.yml:Fastlane android verify:10"; do
    file="${spec%%:*}"
    rest="${spec#*:}"
    name="${rest%:*}"
    want="${rest##*:}"
    f="$REPO_ROOT/.github/workflows/$file"
    found=$(yq -r "[.jobs.build.steps[]? | select(.name == \"$name\")] | length" "$f")
    [ "$found" -eq 1 ] || fail "$file's build job has $found steps named '$name', expected one - was it renamed?"
    got=$(yq -r ".jobs.build.steps[] | select(.name == \"$name\") | .\"timeout-minutes\" // \"\"" "$f")
    [ "$got" = "$want" ] || fail "$file's '$name' step has timeout-minutes '$got', expected $want"
  done
}

# A step bound can only fire while the job is still alive. These two jobs hold
# the stronger rule: their step bounds add up to less than the job's, so each
# can fire whatever the others took. (test-e2e.yml's build-ios job does not:
# its 20 and 45 add up to more than its 60.)
@test "build-ios.yml's and build-android.yml's step timeouts add up to less than the job's" {
  require_cmd yq
  for file in build-ios.yml build-android.yml; do
    f="$REPO_ROOT/.github/workflows/$file"
    job=$(yq -r '.jobs.build."timeout-minutes"' "$f")
    sum=$(yq -r '[.jobs.build.steps[] | select(has("timeout-minutes")) | ."timeout-minutes"] | .[] as $t ireduce (0; . + $t)' "$f")
    [ "$sum" -gt 0 ] || fail "$file's build job has no step timeouts"
    [ "$sum" -lt "$job" ] || fail "$file's step timeouts add up to $sum minutes, not less than the job's $job"
  done
}

# Everywhere: a step bound at or above its job's can never fire, because the
# job is cancelled first and the log names no step. Expressions (publish-store's
# job, the Maestro suites' steps) are computed at run time and skipped here.
@test "no step's timeout-minutes reaches its job's" {
  require_cmd yq
  for w in "${WORKFLOWS[@]}"; do
    bad=$(yq -r '.jobs | to_entries[] | .key as $k | .value."timeout-minutes" as $j | select($j | tag == "!!int") | (.value.steps // [])[] | select(has("timeout-minutes") and (."timeout-minutes" | tag == "!!int") and ."timeout-minutes" >= $j) | $k + "/" + .name' "$w")
    [ -z "$bad" ] || fail "$(basename "$w"): step timeout-minutes at or above the job's: $bad"
  done
}

# The audit step's three-part policy, pinned because each part has already
# failed somewhere in the family:
#
#   * `timeout-minutes` is the bound on a stalling advisories/bulk request;
#   * `continue-on-error` is what makes the audit advisory on a PR and blocking
#     on a push, and it must read the toggle, not just the event;
#   * the fetch timeout must live on the *step*. esign aebdd28: a 60s
#     NPM_CONFIG_FETCH_TIMEOUT set at workflow level for an installer's cold
#     path was inherited by the audit step, silently overrode its 5-minute
#     budget, and turned main red at 61s. Hoisting these two variables up to
#     `env:` at workflow or job level is therefore the exact regression to
#     catch: it looks like tidying and it re-arms that bug for any caller that
#     sets a smaller value upstream.
@test "check.yml's audit step keeps its timeout, its soft-on-PR expression and a step-level fetch timeout" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  # Across all jobs, not one named job: the gates are grouped by who acts on a
  # failure, and which group a step sits in is allowed to change.
  step='.jobs[].steps[]? | select(.name == "Audit")'

  found=$(yq -r "[$step] | length" "$f")
  [ "$found" -eq 1 ] || fail "expected exactly one 'Audit' step in check.yml, found $found"

  t=$(yq -r "$step | .\"timeout-minutes\" // \"\"" "$f")
  [ "$t" = "5" ] || fail "the Audit step must carry timeout-minutes: 5, got '$t'"

  coe=$(yq -r "$step | .\"continue-on-error\" // \"\"" "$f")
  grep -qF 'inputs.audit-soft-on-pr' <<<"$coe" \
    || fail "continue-on-error must read the audit-soft-on-pr input: $coe"
  grep -qF "github.event_name == 'pull_request'" <<<"$coe" \
    || fail "continue-on-error must stay hard off a pull_request: $coe"

  # PNPM_CONFIG_ is the one that does the work (audit.sh runs `pnpm audit`, and
  # pnpm 11/12 read PNPM_CONFIG_*, not npm_config_*); NPM_CONFIG_ covers any
  # npm/npx call in the same step. Both must exceed the 5-minute bound above,
  # or the request dies inside the step budget instead of using it.
  for v in PNPM_CONFIG_FETCH_TIMEOUT NPM_CONFIG_FETCH_TIMEOUT; do
    got=$(yq -r "$step | .env.\"$v\" // \"\"" "$f")
    [ -n "$got" ] || fail "the Audit step must set $v in its own env: block"
    # Between "larger than the bound is useless" and "smaller than the bound
    # re-creates the 61s failure": it has to sit just under the step's 300s.
    if ! [ "$got" -ge 240000 ] || ! [ "$got" -le 300000 ]; then
      fail "$v ($got) must sit just under the step's 5-minute timeout-minutes budget"
    fi

    # Workflow- and job-level are where the override bug lives.
    wf=$(yq -r ".env.\"$v\" // \"\"" "$f")
    [ -z "$wf" ] || fail "$v is set at workflow level in check.yml ('$wf') - it must be step-level only (esign aebdd28)"
    jobs=$(yq -r "[.jobs | to_entries[] | select(.value.env.\"$v\") | .key] | join(\", \")" "$f")
    [ -z "$jobs" ] || fail "$v is set at job level in check.yml (job(s): $jobs) - it must be step-level only (esign aebdd28)"
  done
}

# Forensics on a *green* run are what later turns "it passed that time" into a
# diagnosis, and they cost ~50-100 MB per platform per run at the default
# 7-day retention. The lever for that cost is `retention-days`, not `if:` - an
# edit to `failure()` "to save storage" is the regression this pins.
@test "every forensics step runs under always(), not failure()" {
  select='[.jobs[].steps[]? | select(((.uses // "") | test("actions/forensics$")) or ((.run // "") | test("collect-forensics.sh")))]'
  total=0
  for w in "${WORKFLOWS[@]}"; do
    found=$(yq -r "$select | length" "$w")
    total=$((total + found))
    bad=$(yq -r "$select | map(select(.if != \"always()\")) | length" "$w")
    [ "$bad" -eq 0 ] || fail "$(basename "$w") has $bad forensics step(s) that are not 'if: always()'"
  done
  # test-e2e.yml: collect + upload on iOS, upload on Android. build-web.yml: one upload.
  # Without this the selector could stop matching and the loop would pass by
  # examining nothing.
  [ "$total" -ge 4 ] || fail "the forensics selector matched only $total steps - has the action moved?"
}

# One line that runs one script: a file under scripts/ is linted and tested, a block here is not.
@test "every run: step is a single line that runs a bash or node script" {
  for w in "${WORKFLOWS[@]}"; do
    bad=$(yq -r '[.jobs[].steps[]? | select(has("run")) | .run | select(test("^(bash |node [^ ]+\\.mjs$)") | not)] | length' "$w")
    [ "$bad" -eq 0 ] || fail "$(basename "$w") has $bad run: step(s) that are not one line running a script"
  done
}

@test "every android-emulator-runner script: is a single 'bash ...' line" {
  for w in "${WORKFLOWS[@]}"; do
    bad=$(yq -r '[.jobs[].steps[]? | select((.uses? // "") | test("android-emulator-runner")) | (.with.script // "") | select((test("^bash ") | not) or ((split("\n") | length) > 1))] | length' "$w")
    [ "$bad" -eq 0 ]
  done
}

@test "every job with a run: step checks out .workflows from the workflow's own repo/sha" {
  for w in "${WORKFLOWS[@]}"; do
    job_names=$(yq -r '.jobs | keys | .[]' "$w")
    for j in $job_names; do
      has_run=$(yq -r "[.jobs.\"$j\".steps[]? | select(has(\"run\"))] | length" "$w")
      if [ "$has_run" -gt 0 ]; then
        workflows_checkout=$(yq -r "[.jobs.\"$j\".steps[]? | select((.uses? // \"\") | test(\"^actions/checkout@\")) | select(.with.path? == \".workflows\")] | length" "$w")
        [ "$workflows_checkout" -gt 0 ]
      fi
    done
  done
}

@test "the .workflows checkout uses job.workflow_repository and job.workflow_sha (not github.* or any other form) and sets persist-credentials: false" {
  for w in "${WORKFLOWS[@]}"; do
    job_names=$(yq -r '.jobs | keys | .[]' "$w")
    for j in $job_names; do
      workflows_step_count=$(yq -r "[.jobs.\"$j\".steps[]? | select((.uses? // \"\") | test(\"^actions/checkout@\")) | select(.with.path? == \".workflows\")] | length" "$w")
      if [ "$workflows_step_count" -gt 0 ]; then
        repo=$(yq -r "[.jobs.\"$j\".steps[]? | select((.uses? // \"\") | test(\"^actions/checkout@\")) | select(.with.path? == \".workflows\")][0].with.repository" "$w")
        ref=$(yq -r "[.jobs.\"$j\".steps[]? | select((.uses? // \"\") | test(\"^actions/checkout@\")) | select(.with.path? == \".workflows\")][0].with.ref" "$w")
        # persist-credentials: false is what keeps this repo's checkout token out
        # of the consumer workspace; it is as load-bearing as the ref pinning.
        persist=$(yq -r "[.jobs.\"$j\".steps[]? | select((.uses? // \"\") | test(\"^actions/checkout@\")) | select(.with.path? == \".workflows\")][0].with.\"persist-credentials\"" "$w")
        [ "$repo" = '${{ job.workflow_repository }}' ]
        [ "$ref" = '${{ job.workflow_sha }}' ]
        [ "$persist" = "false" ]
      fi
    done
  done
}

# --- commit SHA pins where the signing keys are ---------------------------

# The workflows that decode signing keys (the iOS App Store Connect key and
# match, the Android upload keystore, the Play service account) and every
# composite action of this repository they call. A moving tag there is code
# someone else can change between two runs, executed in the job that holds the
# keys: a step before the decode can rewrite PATH, GITHUB_ENV or the tools the
# lanes run, and a step after it can read the decoded files. Each third-party
# `uses:` is pinned to a full commit SHA with the release it is beside, which
# Dependabot keeps (`.github/dependabot.yml` lists `/.github/actions/*` so the
# composite actions are moved too).
SIGNING_WORKFLOWS=(build-ios build-android publish-store)

# signing_pin_files - each signing workflow, then each composite action under
# .github/actions/ it calls, one path per line.
signing_pin_files() {
  local w name
  for w in "${SIGNING_WORKFLOWS[@]}"; do
    printf '%s\n' "$REPO_ROOT/.github/workflows/$w.yml"
  done
  for w in "${SIGNING_WORKFLOWS[@]}"; do
    grep -oE 'uses: \./\.workflows/\.github/actions/[A-Za-z0-9_-]+' "$REPO_ROOT/.github/workflows/$w.yml" || true
  done | sed 's#.*/##' | sort -u | while read -r name; do
    printf '%s\n' "$REPO_ROOT/.github/actions/$name/action.yml"
  done
}

# signing_pin_offenders FILE... - print FILE:LINE: TEXT for every `uses:` that
# is neither local (`./`) nor `owner/repo[/path]@<40 hex> # vX[.Y[.Z]]`.
signing_pin_offenders() {
  awk '
    /^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]/ {
      ref = $0
      sub(/^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]+/, "", ref)
      if (ref ~ /^\.\//) next
      if (ref ~ /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+@[0-9a-f]{40} # v[0-9]+(\.[0-9]+)*$/) next
      printf "%s:%d: %s\n", FILENAME, FNR, ref
    }
  ' "$@"
}

@test "the signing workflows and the composite actions they call are all found" {
  files="$(signing_pin_files)"
  for f in build-ios.yml build-android.yml publish-store.yml actions/setup/action.yml actions/native-key/action.yml; do
    contains "$files" "/.github/$([ "${f%%/*}" = actions ] || printf 'workflows/')$f" \
      || fail "signing_pin_files no longer lists $f: $files"
  done
  while read -r f; do
    [ -f "$f" ] || fail "signing_pin_files lists a file that does not exist: $f"
  done <<<"$files"
}

@test "every third-party uses: in the signing workflows and their composite actions is pinned to a commit SHA with its version" {
  files=()
  while read -r f; do files+=("$f"); done <<<"$(signing_pin_files)"
  offenders="$(signing_pin_offenders "${files[@]}")"
  [ -z "$offenders" ] \
    || fail "pin these to a full commit SHA with a '# vX.Y.Z' comment (gh api repos/<owner>/<repo>/commits/<tag> --jq .sha): $offenders"
}

@test "Dependabot moves the SHA pins in the workflows and in the composite actions" {
  dirs="$(yq -r '.updates[] | select(.["package-ecosystem"] == "github-actions") | .directories[]?' "$REPO_ROOT/.github/dependabot.yml")"
  grep -qx '/' <<<"$dirs" || fail "Dependabot's github-actions update no longer reads the workflows: $dirs"
  grep -qx '/.github/actions/\*' <<<"$dirs" \
    || fail "Dependabot's github-actions update no longer reads .github/actions/*, so the composite actions' SHA pins would never move: $dirs"
}

# No step in these jobs talks to a git remote with the checkout's token, so no
# checkout leaves it behind for the steps that hold the signing keys. This is
# also what keeps zizmor's artipacked quiet: offline it cannot read a
# checkout's version from a commit SHA and reports a persisted token at medium.
@test "every checkout in the signing workflows sets persist-credentials: false" {
  for w in "${SIGNING_WORKFLOWS[@]}"; do
    f="$REPO_ROOT/.github/workflows/$w.yml"
    checkouts="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("^actions/checkout@"))] | length' "$f")"
    [ "$checkouts" -ge 2 ] || fail "$w.yml has $checkouts checkouts, expected the consumer's and .workflows"
    persisting="$(yq -r '.jobs[].steps[]? | select((.uses // "") | test("^actions/checkout@")) | select(.with."persist-credentials" != false) | .name' "$f")"
    [ -z "$persisting" ] || fail "$w.yml leaves the checkout token in place in: $persisting"
  done
}

@test "zizmor ignores no artipacked finding" {
  [ "$(yq -r '.rules.artipacked // "absent"' "$REPO_ROOT/.github/zizmor.yml")" = "absent" ] \
    || fail "zizmor.yml configures artipacked; set persist-credentials: false on the checkout instead"
}

@test "the SHA pin check names a tag pin, a short SHA and a missing version comment, and passes a local action" {
  f="$BATS_TEST_TMPDIR/action.yml"
  {
    printf 'runs:\n  steps:\n'
    printf '    - uses: ./.workflows/.github/actions/setup\n'
    printf '    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n'
    printf '      uses: gradle/actions/setup-gradle@3f5f9adaf7d9fecd50b5935e54106014257a94e6 # v6.4.0\n'
    printf '    - uses: actions/cache@v6\n'
    printf '    - uses: actions/cache@55cc834 # v6.1.0\n'
    printf '    - uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9\n'
  } >"$f"
  offenders="$(signing_pin_offenders "$f")"
  [ "$(printf '%s\n' "$offenders" | wc -l | tr -d ' ')" -eq 3 ] || fail "expected three offenders: $offenders"
  contains "$offenders" "$f:6: actions/cache@v6" || fail "the tag pin is not named with its line: $offenders"
  contains "$offenders" "$f:7: actions/cache@55cc834 # v6.1.0" || fail "the short SHA is not named: $offenders"
  contains "$offenders" "$f:8: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9" || fail "the missing comment is not named: $offenders"
}

# The self-* workflows are excluded from WORKFLOWS above (they are not reusable),
# but two of their expressions are subtle enough to deserve pinning down.

@test "self-smoke's e2e toggles branch on github.event_name so the schedule run is not a no-op" {
  f="$REPO_ROOT/.github/workflows/self-smoke.yml"
  ios=$(yq -r '.jobs.e2e.with.ios' "$f")
  android=$(yq -r '.jobs.e2e.with.android' "$f")
  # `inputs` is null on a schedule trigger, so a bare inputs.* comparison
  # evaluates false for both platforms and the weekly smoke runs no E2E at all.
  [[ "$ios" == *"github.event_name"* ]] || fail "ios toggle does not branch on github.event_name: $ios"
  [[ "$android" == *"github.event_name"* ]] || fail "android toggle does not branch on github.event_name: $android"
  [[ "$ios" != *"inputs.ios == true"* ]] || fail "ios toggle is a bare inputs comparison again: $ios"
  [[ "$android" != *"inputs.android != false"* ]] || fail "android toggle is a bare inputs comparison again: $android"
}

@test "self-smoke builds the template's iOS app unsigned on every run, with no signing secret" {
  f="$REPO_ROOT/.github/workflows/self-smoke.yml"
  [ "$(yq -r '.jobs."build-ios".uses' "$f")" = "./.github/workflows/build-ios.yml" ] || fail "build-ios job does not call build-ios.yml"
  [ "$(yq -r '.jobs."build-ios".with."ios-signing-enabled"' "$f")" = "false" ] || fail "signing is not off"
  [ "$(yq -r '.jobs."build-ios".secrets // "none"' "$f")" = "none" ] || fail "the build-ios job passes secrets"
  [ "$(yq -r '.jobs."build-ios".with."macos-runner" // "default"' "$f")" = "default" ] || fail "the runner is passed, not build-ios's default"
  [ "$(yq -r '.on | has("schedule")' "$f")" = "true" ] || fail "self-smoke has no schedule"
  cond=$(yq -r '.jobs."build-ios".if // ""' "$f")
  [[ "$cond" != *"inputs.ios"* ]] || fail "build-ios is gated on the ios dispatch input: $cond"
  [[ "$cond" != *"inputs"* ]] || fail "build-ios is gated on a dispatch-only input: $cond"
  prep=$(yq -r '.jobs.prepare.if' "$f")
  [[ "$prep" == *"github.event_name != 'workflow_dispatch'"* ]] || fail "prepare does not branch on github.event_name: $prep"
  [ "$(yq -r '.jobs.prepare.with."reserve-tag"' "$f")" = "false" ] || fail "the smoke reserves a real tag on the consumer"
}

@test "pr-release.yml releases by default, and create-releases: false leaves only the release PRs" {
  f="$REPO_ROOT/.github/workflows/pr-release.yml"
  [ "$(yq -r '.on.workflow_call.inputs."create-releases".default' "$f")" = true ] || fail "an app that passes nothing no longer gets its releases"
  # shellcheck disable=SC2016 # the expression is GitHub's, not the shell's
  [ "$(yq -r '.jobs.release.steps[] | select(.id == "release") | .with."skip-github-release"' "$f")" = '${{ !inputs.create-releases }}' ] || fail "create-releases does not reach release-please"
}

# ---------------------------------------------------------------------------
# publish-badges.yml — the only write path in the family.
# ---------------------------------------------------------------------------

# A badge publish pushes a branch. Nearly every job in this repo is read-only,
# so the write scope is pinned to the exact three jobs that need it - the two
# gh-pages publishers and the one that cuts a GitHub release. Any new one has to
# be added here deliberately.
# The pipelines' jobs that write are exactly the ones that call a leaf which
# writes (the build tag, a release): a called workflow can only narrow its
# caller's token, so the grant has to be made on the calling job.
@test "contents: write is asked for by exactly the jobs that write" {
  got=""
  for w in "${WORKFLOWS[@]}"; do
    while read -r j; do
      [ -n "$j" ] || continue
      perm=$(yq -r ".jobs.\"$j\".permissions.contents // \"\"" "$w")
      [ "$perm" = "write" ] && got="$got$(basename "$w"):$j "
    done <<<"$(yq -r '.jobs | keys | .[]' "$w")"
  done
  want="pr-closed.yml:badges-cleanup pr-release.yml:release publish-badges.yml:badges"
  want="$want publish-beta.yml:github-release publish-beta.yml:store-notes publish-github-release.yml:release"
  want="$want publish-internal.yml:prepare publish-internal.yml:github-prerelease"
  want="$want publish-production.yml:github-release publish-production.yml:stage-append "
  [ "$got" = "$want" ] || fail "jobs asking for contents: write are now: $got"
}

@test "in a pipeline, every job that writes calls build-prepare or publish-github-release" {
  for w in publish-internal publish-beta publish-production; do
    f="$REPO_ROOT/.github/workflows/$w.yml"
    while read -r j; do
      [ -n "$j" ] || continue
      uses=$(yq -r ".jobs.\"$j\".uses" "$f")
      case "$uses" in
        ./.github/workflows/build-prepare.yml | ./.github/workflows/publish-github-release.yml) ;;
        *) fail "$w.yml: job $j writes contents but calls $uses" ;;
      esac
    done <<<"$(yq -r '.jobs | to_entries | .[] | select(.value.permissions.contents == "write") | .key' "$f")"
  done
}

@test "publish-badges.yml keeps contents: read at the top and escalates only on its job" {
  f="$REPO_ROOT/.github/workflows/publish-badges.yml"
  [ "$(yq -r '.permissions.contents' "$f")" = "read" ]
  [ "$(yq -r '.jobs.badges.permissions | keys | join(",")' "$f")" = "contents" ] \
    || fail "the badges job asks for more than contents: $(yq -r '.jobs.badges.permissions' "$f")"
}

# The five exclusions are the whole safety story of a job that runs under
# always(): each one is a case where publishing would be wrong (a cancelled or
# never-run upstream, both suites skipped by their classes) or impossible (a
# fork's token). Two are re-asserted here because the caller cannot be trusted
# to have copied them.
@test "the badges job skips cancelled upstreams, docs-only and both-skipped changes, releases and fork PRs" {
  cond=$(yq -r '.jobs.badges.if' "$REPO_ROOT/.github/workflows/publish-badges.yml")
  for needle in \
    "inputs.unit-result != 'cancelled'" \
    "inputs.e2e-result != 'cancelled'" \
    "inputs.docs-only != 'true'" \
    "!(inputs.unit-result == 'skipped' && inputs.e2e-result == 'skipped')" \
    "github.event_name != 'release'" \
    "github.event.pull_request.head.repo.full_name == github.repository"; do
    grep -qF "$needle" <<<"$cond" || fail "publish-badges.yml's guard no longer contains [$needle]: $cond"
  done
}

# The rule that makes a docs-only or cancelled run harmless: the coverage
# artifact is fetched only for a green Unit. A failed Unit renders the red
# placeholder from no input at all, and a skipped one renders no coverage badge,
# so the published one survives.
@test "publish-badges.yml downloads coverage only when the unit job succeeded" {
  f="$REPO_ROOT/.github/workflows/publish-badges.yml"
  cond=$(yq -r '[.jobs.badges.steps[] | select((.uses // "") | test("download-artifact"))][0].if' "$f")
  [ "$cond" = '${{ inputs.unit-result == '"'"'success'"'"' }}' ] \
    || fail "the coverage download is gated on '$cond'"
}

# Rendering moved here from the consumer: gen-badges.sh runs the package's
# gen-badges unless the caller names a script of its own, so the default
# has to stay empty and the step has to hand the input over as RENDER_SCRIPT.
@test "the badges job renders with the package's program unless badges-script names a consumer script" {
  f="$REPO_ROOT/.github/workflows/publish-badges.yml"
  run_line=$(yq -r '[.jobs.badges.steps[] | select(.name == "Render badges")][0].run' "$f")
  [ "$run_line" = 'bash "$WORKFLOWS_DIR/scripts/ci/gen-badges.sh"' ] \
    || fail "the render step no longer runs gen-badges.sh: $run_line"
  [ "$(yq -r '[.jobs.badges.steps[] | select(.name == "Render badges")][0].env.RENDER_SCRIPT' "$f")" \
    = '${{ inputs.badges-script }}' ] || fail "the render step does not hand badges-script over as RENDER_SCRIPT"
  [ "$(yq -r '.on.workflow_call.inputs."badges-script".default' "$f")" = "" ] \
    || fail "badges-script has a default, so every caller renders with a consumer script"
  n=$(yq -r '[.jobs.badges.steps[] | select((.run // "") | test("publish-badges.sh"))] | length' "$f")
  [ "$n" -eq 1 ] || fail "publish-badges.yml runs publish-badges.sh $n times"
}

# A suite skipped by its class must not overwrite its published status badge,
# and publish-badges.sh can only tell if it is handed both results.
@test "publish-badges.yml hands publish-badges.sh both suite results" {
  f="$REPO_ROOT/.github/workflows/publish-badges.yml"
  env=$(yq -r '[.jobs.badges.steps[] | select(.name == "Publish to gh-pages")][0].env' "$f")
  contains "$env" 'BADGE_UNIT: ${{ inputs.unit-result }}' || fail "no BADGE_UNIT on the publish step: $env"
  contains "$env" 'BADGE_E2E: ${{ inputs.e2e-result }}' || fail "no BADGE_E2E on the publish step: $env"
}

# The caller half: without always() the job never runs on a red Unit, which is
# precisely the run whose badge matters most.
@test "the fixture caller runs badges under always() and passes both job results" {
  f="$FIXTURES/consumer-min/.github/workflows/ci.yml"
  cond=$(yq -r '.jobs.badges.if' "$f")
  contains "$cond" "always()" || fail "the fixture's badges job is not under always(): $cond"
  contains "$cond" "docs-only != 'true'" || fail "no docs-only guard on the caller: $cond"
  [ "$(yq -r '.jobs.badges.with."unit-result"' "$f")" = '${{ needs.unit.result }}' ]
  [ "$(yq -r '.jobs.badges.with."e2e-result"' "$f")" = '${{ needs.e2e.result }}' ]
  [ "$(yq -r '.jobs.badges.permissions.contents' "$f")" = "write" ]
}

# --- values a workflow advertises as configurable must not be baked in --------

@test "every native cache key interpolates native-cache-version, none bakes in a literal" {
  require_cmd yq
  # The input's own description, build-ios.yml's, and docs/cache-keys.md all
  # promise that bumping this invalidates *every* native cache. The Android
  # system-image and AVD keys baked in `v1`, so someone chasing a stale-AVD
  # failure bumped the input, those two caches stayed warm, and the failure
  # outlived the fix.
  for w in "${WORKFLOWS[@]}"; do
    keys=$(yq -r '[.jobs[].steps[]? | select((.uses? // "") | test("actions/cache")) | .with.key // ""] | .[]' "$w")
    while read -r k; do
      [ -n "$k" ] || continue
      case "$k" in
        *'-v'[0-9]*)
          contains "$k" 'inputs.native-cache-version' \
            || fail "$(basename "$w") bakes a cache version into a key instead of using the input: $k"
          ;;
      esac
    done <<<"$keys"
  done
}

@test "the Gradle cache write branch comes from an input, not a hardcoded main" {
  require_cmd yq
  # A consumer whose default branch is `master` never wrote the cache at all and
  # paid a cold Gradle on every run, including on its own default branch.
  for w in test-e2e build-android; do
    f="$REPO_ROOT/.github/workflows/$w.yml"
    [ "$(yq -r '.on.workflow_call.inputs | has("default-branch")' "$f")" = "true" ] \
      || fail "$w.yml does not declare a default-branch input"
    [ "$(yq -r '.on.workflow_call.inputs."default-branch".default' "$f")" = "refs/heads/main" ] \
      || fail "$w.yml's default-branch default changed"
    ! grep -qF "github.ref != 'refs/heads/main'" "$f" \
      || fail "$w.yml still compares github.ref against a hardcoded refs/heads/main"
    grep -qF 'github.ref != inputs.default-branch' "$f" \
      || fail "$w.yml does not compare github.ref against the input"
  done
}

@test "every setup-gradle step leaves the transforms out of the Gradle cache" {
  require_cmd yq
  # The transforms entry carried the app's own compiled config, so setup-gradle
  # saved the whole entry again (600 MB) on every push, an identical commit
  # included, and pushed the iOS app out of a full 10 GB repository cache.
  # Rebuilding the transforms costs about two minutes of Linux time a build.
  found=0
  for f in "$REPO_ROOT"/.github/workflows/*.yml; do
    n=$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("^gradle/actions/setup-gradle@"))] | length' "$f")
    [ "$n" -gt 0 ] || continue
    found=$((found + n))
    for i in $(seq 0 $((n - 1))); do
      excludes=$(yq -r "[.jobs[].steps[]? | select((.uses // \"\") | test(\"^gradle/actions/setup-gradle@\"))][$i].with.\"gradle-home-cache-excludes\" // \"\"" "$f")
      for path in 'caches/transforms-4' 'caches/*/transforms'; do
        printf '%s\n' "$excludes" | grep -qxF "$path" \
          || fail "$(basename "$f"): setup-gradle step $((i + 1)) does not exclude $path from the cache"
      done
    done
  done
  [ "$found" -ge 2 ] || fail "expected the setup-gradle steps of build-android.yml and test-e2e.yml, found $found"
}

@test "test-e2e.yml saves its caches only on the default branch" {
  require_cmd yq
  # A branch's saves land in that branch's own cache scope, which the default
  # branch never reads, but they count against the same 10 GB. The release
  # PR's CI saved the iOS app, Pods and a pnpm store there on every push to
  # main, and pushed the default branch's own iOS app out. Restores still read
  # the default branch's entries from any branch.
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  gate='github.ref == inputs.default-branch'
  combined=$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("^actions/cache@")) | .name] | join(", ")' "$f")
  [ -z "$combined" ] || fail "test-e2e.yml uses actions/cache, which saves on any branch: $combined"
  saves=$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("^actions/cache/save@"))] | length' "$f")
  [ "$saves" -ge 5 ] || fail "expected the five saves (iOS app, Pods, APK, system image, AVD), found $saves"
  ungated=$(yq -r "[.jobs[].steps[]? | select((.uses // \"\") | test(\"^actions/cache/save@\")) | select(((.if // \"\") | contains(\"$gate\")) | not) | .name] | join(\", \")" "$f")
  [ -z "$ungated" ] || fail "test-e2e.yml saves without checking the default branch: $ungated"
  # Every save writes a key some restore in the same job reads.
  for j in $(yq -r '.jobs | keys | .[]' "$f"); do
    for k in $(yq -r ".jobs.\"$j\".steps[]? | select((.uses // \"\") | test(\"^actions/cache/save@\")) | .with.key" "$f" | tr -d ' '); do
      yq -r ".jobs.\"$j\".steps[]? | select((.uses // \"\") | test(\"^actions/cache/restore@\")) | .with.key" "$f" | tr -d ' ' | grep -qxF "$k" \
        || fail "test-e2e.yml job $j saves $k, which no restore in that job reads"
    done
  done
  maestro=$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("/actions/maestro$"))] | length' "$f")
  [ "$maestro" -ge 2 ] || fail "expected the ios and android jobs' maestro steps, found $maestro"
  wrong=$(yq -r "[.jobs[].steps[]? | select((.uses // \"\") | test(\"/actions/maestro\$\")) | select(.with.\"save-cache\" != \"\${{ $gate }}\") | .name] | join(\", \")" "$f")
  [ -z "$wrong" ] || fail "test-e2e.yml's maestro steps do not pass save-cache: \${{ $gate }}: $wrong"
}

# environment-variables reached only the iOS build once: build-android never
# published it, and neither suite job did before Metro, though a Debug app
# (every Android one) loads its JavaScript from Metro, which inlines
# EXPO_PUBLIC_* as it serves the bundle. Each build publishes it before its
# prebuild, on a miss, with the value in the key it restores; each suite job
# publishes it before Metro, the mock API and the setup hook, always: a Release
# iOS app skips Metro, but the mock API, the hook and the flows still read the
# variables, as they do on Android.
@test "test-e2e.yml publishes environment-variables before each prebuild, and always before each suite job's Metro, mock API and setup script, and keys both builds on it" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  miss="\${{ steps.restore.outputs.cache-hit != 'true' }}"
  for pair in build-ios:'Prebuild (ios)' build-android:'Prebuild (android)' \
    ios:'Start Metro' android:'Start Metro' ios:'Start mock API' android:'Start mock API' \
    ios:'E2E setup script' android:'E2E setup script'; do
    job="${pair%%:*}" before="${pair#*:}"
    names="$(yq -r ".jobs.\"$job\".steps[].name" "$f")"
    publish_i="$(grep -nxF 'Publish environment-variables' <<<"$names" | cut -d: -f1)"
    before_i="$(grep -nxF "$before" <<<"$names" | cut -d: -f1)"
    [ -n "$publish_i" ] || fail "test-e2e.yml job $job never publishes environment-variables: $names"
    [ -n "$before_i" ] || fail "test-e2e.yml job $job has no step '$before': $names"
    [ "$publish_i" -lt "$before_i" ] || fail "test-e2e.yml job $job publishes environment-variables after '$before': $names"
    step="$(yq -r ".jobs.\"$job\".steps[] | select(.name == \"Publish environment-variables\") | [.env.WORKFLOWS_BUILD_ENV, .run] | join(\"|\")" "$f")"
    [ "$step" = '${{ inputs.environment-variables }}|bash "$WORKFLOWS_DIR/scripts/release/build-env.sh"' ] \
      || fail "test-e2e.yml job $job does not run build-env.sh on the input: $step"
  done
  for job in ios android; do
    got="$(yq -r ".jobs.\"$job\".steps[] | select(.name == \"Publish environment-variables\") | .if // \"\"" "$f")"
    [ -z "$got" ] || fail "test-e2e.yml job $job publishes environment-variables only under '$got'; the mock API, the setup hook and the flows read them in every configuration"
  done
  for job in build-ios build-android; do
    got="$(yq -r ".jobs.\"$job\".steps[] | select(.name == \"Publish environment-variables\") | .if" "$f")"
    [ "$got" = "$miss" ] || fail "test-e2e.yml job $job publishes environment-variables under '$got', expected the cache miss"
    key_input="$(yq -r ".jobs.\"$job\".steps[] | select(.id == \"keys\") | .with.\"environment-variables\"" "$f")"
    [ "$key_input" = '${{ inputs.environment-variables }}' ] \
      || fail "test-e2e.yml job $job does not fold environment-variables into its cache key: $key_input"
  done
}

@test "the iOS and Android artifact uploads in test-e2e.yml guard on the build the same way" {
  require_cmd yq
  # The Android upload ran under always() with if-no-files-found: error, so a
  # failed build produced a second red step - a missing APK - stacked on top of
  # the real error. The iOS twin already had the right condition.
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  expected="\${{ !cancelled() && steps.build.conclusion != 'failure' }}"
  for name in "Upload iOS app" "Upload APK"; do
    cond=$(yq -r ".jobs[].steps[]? | select(.name == \"$name\") | .if // \"\"" "$f")
    [ "$cond" = "$expected" ] \
      || fail "'$name' guards on '$cond', expected '$expected'"
  done
  # The condition is meaningless without the id it names.
  ids=$(yq -r '[.jobs[].steps[]? | select(.id == "build")] | length' "$f")
  [ "$ids" -ge 2 ] || fail "test-e2e.yml has $ids steps with id: build, expected one per platform"
}

# One gate in check.yml costs minutes rather than seconds: check:prebuild
# prebuilds both platforms. It is opt-in so a consumer decides where that wall
# clock is worth paying. Flipping the default to true silently adds those
# minutes to every PR of every consumer of this family, which is the kind of
# change nobody notices in review. (The bundle scan, the other expensive one,
# is check-security.yml's `bundle` job, off by default there.)
@test "the expensive checks stay opt-in" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  for i in prebuild; do
    [ "$(yq -r ".on.workflow_call.inputs.\"$i\" | has(\"default\")" "$f")" = "true" ] \
      || fail "check.yml has no $i input"
    [ "$(yq -r ".on.workflow_call.inputs.\"$i\".default" "$f")" = "false" ] \
      || fail "$i defaults to $(yq -r ".on.workflow_call.inputs.\"$i\".default" "$f"), which adds minutes to every consumer's PR"
  done
  # The cheap one is on by default: it ran in no CI job at all before, while
  # `make check-dependencies` ran it locally.
  [ "$(yq -r '.on.workflow_call.inputs.licenses.default' "$f")" = "true" ] \
    || fail "the licenses check is not on by default"
}

# A gate whose step can hang without the job cap being a useful diagnosis.
@test "the expensive check carries its own step timeout" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  for name in "Prebuild"; do
    t=$(yq -r ".jobs[].steps[]? | select(.name == \"$name\") | .\"timeout-minutes\" // \"\"" "$f")
    [ -n "$t" ] || fail "the '$name' step has no timeout-minutes"
  done
}

# --- a build that does not need a store account ------------------------------
#
# Both build lanes used to require store credentials before they compiled
# anything, so a consumer with none had a red pipeline from its first push -
# on a template, that lands on every app created from it. The lanes already
# supported an unsigned mode; no workflow could reach it.

@test "the platform builds can run without signing credentials" {
  require_cmd yq
  for pair in "build-ios|ios-signing-enabled" "build-android|android-signing-enabled"; do
    w="${pair%%|*}"
    input="${pair##*|}"
    f="$REPO_ROOT/.github/workflows/$w.yml"
    [ -f "$f" ] || continue
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\" | has(\"default\")" "$f")" = "true" ] \
      || fail "$w.yml has no $input input"
    # Default true: an existing consumer that says nothing keeps signing.
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".default" "$f")" = "true" ] \
      || fail "$w.yml's $input does not default to true, which changes behaviour for consumers that never asked"
    grep -qF "skip_signing:true" "$f" \
      || fail "$w.yml declares $input but never passes skip_signing to the lane"
  done
}

@test "an unsigned iOS build does not try to upload an .ipa it never packaged" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/build-ios.yml"
  cond=$(yq -r '.jobs[].steps[] | select(.name == "Upload ios-ipa") | .if // ""' "$f")
  contains "$cond" "inputs.ios-signing-enabled" \
    || fail "the ios-ipa upload is not gated on ios-signing-enabled, and its if-no-files-found is error: $cond"
}

# --- a run should read as sentences, not job ids ------------------------------
#
# GitHub falls back to the job *id* when a job has no `name:`, and a reusable
# call renders as `<caller job> / <called job>`. With neither side named, a
# consumer's run graph read `checks / code` where esign reads `Checks / Code` -
# the machinery leaking into the UI. The called half is this repo's to fix.
#
# The companion rule for steps ("every step has a name") has existed since the
# beginning; jobs were simply never covered.
@test "every job in every workflow has a name" {
  require_cmd yq
  for w in "$REPO_ROOT"/.github/workflows/*.yml; do
    unnamed=$(yq -r '.jobs | to_entries[] | select((.value.name // "") == "") | .key' "$w")
    [ -z "$unnamed" ] \
      || fail "$(basename "$w") has jobs with no name, so they show as raw ids: $(tr '\n' ' ' <<<"$unnamed")"
  done
}

# One workflow serves upload, promote, rollout and halt, and the *caller's* job
# name says which ("Upload iOS", "Halt Android"). This job's name is therefore
# fixed, and fastlane's own vocabulary stays out of every display name: a
# reader of a run graph should not need to know what a lane is.
@test "the store job has a fixed name and no display name says lane" {
  require_cmd yq
  n=$(yq -r '.jobs.lane.name' "$REPO_ROOT/.github/workflows/publish-store.yml")
  [ "$n" = "Store" ] || fail "publish-store's job is named '$n', expected 'Store'"
  for w in "$REPO_ROOT"/.github/workflows/*.yml; do
    names=$(yq -r '[.name] + [.jobs[].name] | .[] | select(. != null)' "$w")
    if grep -qi 'lane' <<<"$names"; then
      fail "$(basename "$w") puts fastlane vocabulary in a display name: $(grep -i lane <<<"$names" | tr '\n' ' ')"
    fi
  done
}

# ---------------------------------------------------------------------------
# check-security.yml - the second workflow in the family that writes to code
# scanning, and the first whose job graph is decided by a file in the consumer.
# ---------------------------------------------------------------------------

# security-events: write is the whole reason a caller has to grant anything at
# all here, and a called workflow can only ever narrow the caller's token - so
# an escalation that spreads to a scanner job would make every caller grant more
# than the one job that needs it. Naming `permissions:` also resets the unnamed
# scopes to none, which is why contents: read is re-declared rather than assumed.
@test "check-security.yml escalates permissions only on its verdict job" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  [ "$(yq -r '.jobs.verdict.permissions.contents' "$f")" = "read" ] \
    || fail "verdict does not re-declare contents: read, so its own checkouts would lose it"
  [ "$(yq -r '.jobs.verdict.permissions.actions' "$f")" = "read" ] \
    || fail "verdict does not declare actions: read, which the SARIF upload needs"
  [ "$(yq -r '.jobs.verdict.permissions."security-events"' "$f")" = "write" ] \
    || fail "verdict does not declare security-events: write"
  [ "$(yq -r '.jobs.verdict.permissions | keys | length' "$f")" -eq 3 ] \
    || fail "verdict asks for more than three scopes: $(yq -r '.jobs.verdict.permissions' "$f")"
  escalating="$(yq -r '[.jobs | to_entries[] | select(.value.permissions) | .key] | join(",")' "$f")"
  [ "$escalating" = "verdict" ] \
    || fail "jobs declaring their own permissions in check-security.yml: $escalating - only verdict may"
}

# A job-level `if:` cannot read a file, so the consumer's security-settings.json
# reaches the graph only through the settings job's outputs. The effective setting
# is the AND of the caller's input and the consumer's policy: a caller may
# narrow (a pull request has no binaries to scan) and may never widen.
SECURITY_JOBS="dependencies code policy sbom bundle mobile binaries review review-codebase"

@test "check-security.yml's scanner jobs are the AND of the caller's input and the consumer's policy" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  for job in $SECURITY_JOBS; do
    out="$(yq -r ".jobs.settings.outputs.\"$job\"" "$f")"
    [ "$out" = "\${{ steps.resolve.outputs.$job }}" ] \
      || fail "the settings job does not publish the consumer's setting for $job: $out"
    cond="$(yq -r ".jobs.\"$job\".if" "$f")"
    contains "$cond" "inputs.$job" || fail "the $job job ignores its own input: $cond"
    contains "$cond" "needs.settings.outputs.$job == 'true'" \
      || fail "the $job job ignores the consumer's policy: $cond"
    contains "$cond" "needs.settings.outputs.enabled == 'true'" \
      || fail "the $job job ignores the master switch: $cond"
    needs="$(yq -r ".jobs.\"$job\".needs" "$f")"
    [ "$needs" = "settings" ] || fail "the $job job needs '$needs', expected settings"
  done
  # !cancelled(), not success(): a scanner that was switched off, or one that
  # crashed, must still reach the verdict. A crash keeps the run red on its own
  # job; the verdict's business is to say what was and was not scanned.
  vcond="$(yq -r '.jobs.verdict.if' "$f")"
  contains "$vcond" '!cancelled()' || fail "the verdict never runs after a skipped or failed scanner: $vcond"
  contains "$vcond" "needs.settings.outputs.enabled == 'true'" \
    || fail "the verdict ignores the master switch: $vcond"
  vneeds="$(yq -r '.jobs.verdict.needs | join(",")' "$f")"
  [ "$vneeds" = "settings,$(tr ' ' ',' <<<"$SECURITY_JOBS")" ] || fail "verdict needs '$vneeds'"
  # The download is guarded on any scanner having succeeded: download-artifact
  # fails when its pattern matches nothing. A job missing from the guard would
  # leave a run where only that job reported with nothing downloaded.
  guard="$(yq -r '.jobs.verdict.steps[] | select(.name == "Download scanner SARIF") | .if' "$f")"
  for job in $SECURITY_JOBS; do
    contains "$guard" "needs.$job.result == 'success'" || fail "the download guard forgets $job: $guard"
  done
}

# This family owns every scanner, the resolver and the merge; the consumer keeps
# only its settings. Each scanner job goes through run-job.sh to a runner of its
# own name under scripts/security/, and the Node modules live once, in the
# package, where check-security on a laptop finds the same files.
@test "check-security.yml runs this family's runners, one per job, and the modules live in the package" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  for job in $SECURITY_JOBS; do
    line="$(yq -r ".jobs.\"$job\".steps[] | select(.id == \"scan\") | .run" "$f")"
    contains "$line" 'scripts/security/run-job.sh' \
      || fail "the $job job does not go through run-job.sh, which insists the runner reported: $line"
    [ -f "$REPO_ROOT/scripts/security/$job.sh" ] || fail "the $job job has no runner at scripts/security/$job.sh"
  done
  ! ls "$REPO_ROOT"/scripts/security/*.mjs >/dev/null 2>&1 \
    || fail "a security module under scripts/security/; the modules live once, in packages/app-tooling/src/lib/security-*.mts"
  for module in settings sarif verdict; do
    [ -f "$REPO_ROOT/packages/app-tooling/src/lib/security-$module.mts" ] || fail "no packages/app-tooling/src/lib/security-$module.mts"
    [ -f "$REPO_ROOT/packages/app-tooling/dist/lib/security-$module.mjs" ] || fail "no packages/app-tooling/dist/lib/security-$module.mjs, the copy the runners load"
  done
  vline="$(yq -r '.jobs.verdict.steps[] | select(.id == "verdict") | .run' "$f")"
  contains "$vline" 'scripts/security/verdict.sh' || fail "the verdict step does not go through verdict.sh: $vline"
}

# One Setup, installing, in every job. The runners and modules come from the
# .workflows checkout and import nothing from node_modules, but the bundle and
# mobile runners call the consumer's expo out of it, and one job shape keeps the
# node every job resolves the settings with the same. v0.19.0 ran the jobs with
# install: 'false', which ended in ERR_MODULE_NOT_FOUND while the modules were
# still the consumer's.
@test "every check-security.yml job installs the consumer's dependencies before its scripts run" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  # One Setup per job, and every one of them through the setup action.
  setups="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("workflows/.github/actions/setup"))] | length' "$f")"
  [ "$setups" -eq 11 ] || fail "expected one Setup step per job, found $setups"
  # Quoted 'true' in the workflow on purpose: the composite action's inputs are
  # strings, and yq -r prints the quoted value as the word.
  for job in settings $SECURITY_JOBS verdict; do
    install="$(yq -r ".jobs.\"$job\".steps[] | select(.name == \"Setup\") | .with.install" "$f")"
    [ "$install" = "true" ] \
      || fail "the $job job runs Setup with install '$install'; every job installs, one shape for all"
  done
  jobs="$(yq -r '.jobs | keys | join(" ")' "$f")"
  [ "$(wc -w <<<"$jobs" | tr -d ' ')" -eq "$(wc -w <<<"settings $SECURITY_JOBS verdict" | tr -d ' ')" ] \
    || fail "check-security.yml has a job this test does not check: $jobs"
  ! grep -n 'no job in this workflow reads node_modules\|zero-dependency' "$f" \
    || fail "check-security.yml still claims its jobs need no node_modules"
}

# Every SARIF upload makes code scanning add checks under GitHub's fixed "Code
# scanning results" heading, one per tool. On a pull request they only repeated
# the Security / * jobs, so the upload happens from the default branch alone -
# which also covers a fork, whose token could not upload anyway. The labelling
# step runs under the same guard, since it exists only for the upload.
@test "check-security.yml uploads SARIF from the default branch only, labelled, and says so elsewhere" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  upload="$(yq -r '.jobs.verdict.steps[] | select((.uses // "") | test("upload-sarif")) | .if' "$f")"
  [ -n "$upload" ] || fail "check-security.yml has no upload-sarif step"
  contains "$upload" "github.event_name != 'pull_request'" \
    || fail "the upload runs on pull requests, where its checks repeat the Security jobs: $upload"
  contains "$upload" "github.ref_name == (github.event.repository.default_branch || 'main')" \
    || fail "the upload is not held to the default branch: $upload"
  contains "$upload" 'hashFiles' \
    || fail "the upload is not guarded on a SARIF actually existing, and upload-sarif dies on an empty directory: $upload"
  label="$(yq -r '.jobs.verdict.steps[] | select((.run // "") | test("label-sarif.sh")) | .if' "$f")"
  [ "$label" = "$upload" ] || fail "the labelling step does not run exactly when the upload does: $label"
  order="$(yq -r '[.jobs.verdict.steps[] | .name] | join(",")' "$f")"
  contains "$order" 'Verdict,Label the SARIF by job,Upload to code scanning' \
    || fail "labelling must come after the verdict has read the files and before the upload: $order"
  notes="$(yq -r '[.jobs.verdict.steps[] | select((.run // "") | test("sarif-upload-skipped.sh"))] | length' "$f")"
  [ "$notes" -eq 2 ] \
    || fail "expected two steps explaining a missing upload (another branch, and sarif-upload-enabled: false), found $notes"
  branch="$(yq -r '.jobs.verdict.steps[] | select(.name == "Note the branch upload") | .run' "$f")"
  contains "$branch" '--summary-only' \
    || fail "a by-design skip on every pull request would put a warning on every change: $branch"
}

# The Security badge's input: a step after the Verdict step that still runs
# when the Verdict step failed on findings, told whether a scanner crashed, and
# carried out through the job's and the workflow's `verdict` output.
@test "check-security.yml hands its verdict out for the badge, even from a failed run" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  step() { yq -r ".jobs.verdict.steps[] | select(.name == \"Verdict output\") | $1" "$f"; }
  # .workflows/, not $WORKFLOWS_DIR: Setup exports that, and the output step
  # has to run after a failed Setup too.
  [ "$(step '.run')" = 'bash ".workflows/scripts/security/verdict-output.sh"' ] \
    || fail "no Verdict output step running verdict-output.sh without Setup: $(step '.run')"
  [ "$(step '.if')" = '${{ !cancelled() }}' ] \
    || fail "the output step must run after a Verdict step that failed on findings: $(step '.if')"
  [ "$(step '.env.SCANNER_FAILED')" = "\${{ contains(needs.*.result, 'failure') }}" ] \
    || fail "the output step is not told a scanner crashed: $(step '.env.SCANNER_FAILED')"
  [ "$(step '.env.VERDICT_OUTCOME')" = '${{ steps.verdict.outcome }}' ] \
    || fail "the output step is not told how the Verdict step ended: $(step '.env.VERDICT_OUTCOME')"
  [ "$(step '.id')" = output ] || fail "the output step's id is not output: $(step '.id')"
  [ "$(yq -r '.jobs.verdict.outputs.verdict' "$f")" = '${{ steps.output.outputs.verdict }}' ] \
    || fail "the verdict job does not expose the step's output"
  value="$(yq -r '.on.workflow_call.outputs.verdict.value' "$f")"
  contains "$value" 'jobs.verdict.outputs.verdict' || fail "the workflow output does not read the verdict job: $value"
  contains "$value" "jobs.settings.outputs.enabled == 'false' && '{\"verdict\":\"disabled\"}'" \
    || fail "a gate switched off in security-settings.json does not read as disabled: $value"
  contains "$value" "jobs.settings.outputs.enabled == '' && '{\"verdict\":\"fail\"}'" \
    || fail "a failed settings job (a broken security-settings.json) does not read as fail: $value"
}

# label-sarif.sh carries the job names as a map, because a step cannot read its
# own job's display name. The map and the workflow must name each job the same.
@test "label-sarif.sh names each scanner exactly as check-security.yml names its job" {
  require_cmd yq
  require_cmd jq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/consumer"
  mkdir -p "$GITHUB_WORKSPACE/.security"
  for job in $SECURITY_JOBS; do
    printf '{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"x"}}}]}' > "$GITHUB_WORKSPACE/.security/$job.sarif"
  done
  run bash "$REPO_ROOT/scripts/security/label-sarif.sh"
  [ "$status" -eq 0 ] || fail "$output"
  for job in $SECURITY_JOBS; do
    want="$(yq -r ".jobs.\"$job\".name" "$f")"
    got="$(jq -r '.runs[0].tool.driver.name' "$GITHUB_WORKSPACE/.security/$job.sarif")"
    [ "$got" = "$want" ] || fail "the $job job is '$want' in the workflow but uploads as '$got'"
  done
}

# One artifact per scanner, each carrying a file named after its own job. The
# release's build-info taught this family what merge-multiple does to two
# artifacts carrying the same filename: the winner is a coin toss. Here the
# filenames differ by construction, which is the only reason merge-multiple is
# safe - so both halves are pinned.
@test "each scanner's SARIF travels under its own artifact name and its own filename" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  stem='${{ needs.settings.outputs.artifact-prefix }}'
  names="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("upload-artifact")) | .with.name | select(test("security-sarif-"))] | join("\n")' "$f")"
  [ "$(grep -c . <<<"$names")" -eq 9 ] || fail "expected nine SARIF uploads, got: $names"
  [ "$(sort -u <<<"$names" | grep -c .)" -eq 9 ] || fail "two scanner jobs upload under one artifact name: $names"
  for job in $SECURITY_JOBS; do
    grep -qxF "${stem}security-sarif-$job" <<<"$names" || fail "the $job SARIF is not uploaded as ${stem}security-sarif-$job: $names"
  done
  paths="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("upload-artifact")) | .with.path] | join("\n")' "$f")"
  for job in $SECURITY_JOBS; do
    contains "$paths" "/.security/$job.sarif" || fail "no upload of $job.sarif: $paths"
  done
  # The bill of materials is for people, not for the verdict: its own artifact,
  # kept long enough to answer a later advisory, and outside the security-sarif-*
  # pattern the verdict downloads.
  sbom="${stem}security-sbom"
  [ "$(yq -r ".jobs.sbom.steps[] | select(.with.name == \"$sbom\") | .with.path" "$f")" \
    = '${{ inputs.working-directory }}/.security/sbom.cdx.json' ] || fail "the sbom job does not keep sbom.cdx.json as $sbom"
  [ "$(yq -r ".jobs.sbom.steps[] | select(.with.name == \"$sbom\") | .with.\"retention-days\"" "$f")" -ge 90 ] \
    || fail "the bill of materials is not kept for at least 90 days"
  pattern="$(yq -r '.jobs.verdict.steps[] | select(.name == "Download scanner SARIF") | .with.pattern' "$f")"
  [ "$pattern" = "${stem}security-sarif-*" ] \
    || fail "the verdict downloads '$pattern', which would pull in the bill of materials or another call's SARIF"
  merge="$(yq -r '[.jobs.verdict.steps[] | select((.uses // "") | test("download-artifact"))][0].with."merge-multiple"' "$f")"
  [ "$merge" = "true" ] || fail "the verdict does not merge the scanner artifacts into one directory: $merge"
}

# Two calls in one workflow run share one artifact namespace. The prefix keeps
# them apart: an input, empty by default so an existing caller's names do not
# move, checked by artifact-prefix.sh in the Settings job before the settings
# are resolved (a refused prefix leaves `enabled` empty, so every scanner skips
# and the verdict output reads fail), and then leading every artifact name, the
# verdict's download pattern and the code scanning category.
@test "check-security.yml takes artifact-prefix, empty by default, checked before the settings resolve" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  [ "$(yq -r '.on.workflow_call.inputs."artifact-prefix".type' "$f")" = "string" ] || fail "artifact-prefix is not a string input"
  [ "$(yq -r '.on.workflow_call.inputs."artifact-prefix" | has("default")' "$f")" = "true" ] \
    || fail "artifact-prefix has no explicit default"
  [ "$(yq -r '.on.workflow_call.inputs."artifact-prefix".default' "$f")" = "" ] \
    || fail "artifact-prefix does not default to empty, which renames every existing caller's artifacts"
  step() { yq -r ".jobs.settings.steps[] | select(.id == \"artifact-prefix\") | $1" "$f"; }
  [ "$(step '.run')" = 'bash ".workflows/scripts/security/artifact-prefix.sh" "$ARTIFACT_PREFIX"' ] \
    || fail "the Settings job does not check the prefix with artifact-prefix.sh: $(step '.run')"
  [ "$(step '.env.ARTIFACT_PREFIX')" = '${{ inputs.artifact-prefix }}' ] \
    || fail "the input reaches the script other than through ARTIFACT_PREFIX: $(step '.env.ARTIFACT_PREFIX')"
  [ "$(yq -r '.jobs.settings.outputs."artifact-prefix"' "$f")" = '${{ steps.artifact-prefix.outputs.artifact-prefix }}' ] \
    || fail "the Settings job does not publish the checked prefix"
  ids="$(yq -r '[.jobs.settings.steps[] | (.id // .name)] | join(",")' "$f")"
  [[ "$ids" == *"artifact-prefix"*"resolve"* ]] \
    || fail "the prefix is checked after the settings resolve, so a refused prefix still writes enabled: $ids"
  # Nothing reads the raw input but that one step: everything else takes the
  # checked stem from the Settings job.
  raw="$(grep -cF 'inputs.artifact-prefix' "$f")"
  [ "$raw" -eq 1 ] || fail "inputs.artifact-prefix is read on $raw lines; every use goes through needs.settings.outputs.artifact-prefix"
  category="$(yq -r '.jobs.verdict.steps[] | select((.uses // "") | test("upload-sarif")) | .with.category' "$f")"
  [ "$category" = '${{ needs.settings.outputs.artifact-prefix }}security' ] \
    || fail "the code scanning category is '$category'; two calls under one category replace each other's alerts"
}

# Every upload-artifact step, the scanners' and the bill of materials', starts
# its name with the prefix and overwrites: a re-run of a failed job replaces
# what its first attempt uploaded instead of failing on the name. The one
# download is anchored to the prefix the same way.
@test "every upload-artifact in check-security.yml is named after the prefix and overwrites, and the download is anchored to it" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  uploads="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("upload-artifact"))] | length' "$f")"
  [ "$uploads" -eq 10 ] || fail "expected ten artifact uploads (nine SARIF, one bill of materials), found $uploads"
  names="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("upload-artifact")) | .with.name] | join("\n")' "$f")"
  while IFS= read -r name; do
    [[ "$name" == '${{ needs.settings.outputs.artifact-prefix }}security-'* ]] \
      || fail "the upload '$name' is not named after artifact-prefix"
  done <<<"$names"
  bad="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("upload-artifact")) | select(.with.overwrite != true) | .with.name] | join(",")' "$f")"
  [ -z "$bad" ] || fail "uploads without overwrite: true, which fail on a re-run: $bad"
  uploaders="$(yq -r '.jobs | to_entries[] | select([.value.steps[]? | select((.uses // "") | test("upload-artifact"))] | length > 0) | .key' "$f")"
  for job in $uploaders; do
    [ "$(yq -r ".jobs.\"$job\".needs" "$f")" = "settings" ] || fail "the $job job uploads but does not need settings, where the prefix comes from"
  done
  downloads="$(yq -r '[.jobs[].steps[]? | select((.uses // "") | test("download-artifact")) | (.with.pattern // .with.name)] | join(",")' "$f")"
  [ "$downloads" = '${{ needs.settings.outputs.artifact-prefix }}security-sarif-*' ] \
    || fail "a download in check-security.yml is not anchored to the prefix: $downloads"
}

# The provider keys are the only secrets here besides the consumer token, and
# they reach exactly the two steps that call a model. A key on a job's env, or on
# any other step, is a key every script in that job - the setup action, the
# artifact upload - can read.
@test "check-security.yml hands the LLM keys to the review and OpenAnt scan steps and nowhere else" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  for key in OPENAI_API_KEY ANTHROPIC_API_KEY; do
    [ "$(yq -r ".on.workflow_call.secrets.$key.required" "$f")" = "false" ] || fail "$key is not an optional secret"
    where="$(yq -r "[.jobs | to_entries[] | .key as \$job | .value.steps[]? | select(.env.$key) | \$job + \":\" + (.id // .name)] | join(\",\")" "$f")"
    [ "$where" = "review:scan,review-codebase:scan" ] || fail "$key reaches '$where', expected review:scan,review-codebase:scan"
    jobwide="$(yq -r "[.jobs[] | select(.env.$key)] | length" "$f")"
    [ "$jobwide" -eq 0 ] || fail "$key is set on a whole job's env"
  done
}

# The binaries are the release's own assets, fetched before the consumer's
# runner looks for them. Order matters: a scan before the download would find
# no binaries and report skipped on every production dispatch.
@test "check-security.yml fetches the release binaries, by tag, before the binaries scan" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  names="$(yq -r '.jobs.binaries.steps[].name' "$f")"
  fetch_at="$(grep -n 'Download the release binaries' <<<"$names" | cut -d: -f1)"
  scan_at="$(grep -n 'Check the release binaries' <<<"$names" | cut -d: -f1)"
  [ -n "$fetch_at" ] && [ -n "$scan_at" ] || fail "binaries job steps: $names"
  [ "$fetch_at" -lt "$scan_at" ] || fail "the scan runs before the download"
  run_line="$(yq -r '.jobs.binaries.steps[] | select(.name == "Download the release binaries") | .run' "$f")"
  contains "$run_line" 'scripts/security/binaries-fetch.sh' || fail "the download does not go through binaries-fetch.sh: $run_line"
  tag="$(yq -r '.jobs.binaries.steps[] | select(.name == "Download the release binaries") | .env.RELEASE_TAG' "$f")"
  [ "$tag" = '${{ inputs.release-tag }}' ] || fail "the download is not keyed on the release-tag input: $tag"
  [ "$(yq -r '.on.workflow_call.inputs."release-tag".default' "$f")" = "" ] || fail "release-tag has a default"
}

# The review diffs against a base commit or the last release tag, and neither
# exists in a shallow clone.
@test "check-security.yml's review checks out full history and knows its range" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  depth="$(yq -r '.jobs.review.steps[] | select(.name == "Checkout consumer") | .with."fetch-depth"' "$f")"
  [ "$depth" = "0" ] || fail "the review's checkout is shallow (fetch-depth: $depth)"
  base="$(yq -r '.jobs.review.steps[] | select(.id == "scan") | .env.SECURITY_REVIEW_BASE' "$f")"
  [ "$base" = '${{ github.event.pull_request.base.sha }}' ] || fail "SECURITY_REVIEW_BASE is '$base'"
  full="$(yq -r '.jobs.review.steps[] | select(.id == "scan") | .env.SECURITY_REVIEW_FULL_RANGE' "$f")"
  [ "$full" = '${{ inputs.review-full-range }}' ] || fail "SECURITY_REVIEW_FULL_RANGE is '$full'"
}

# A SECURITY_* twin passed through environment-variables changes what settings.mjs resolves,
# what a runner does and what the verdict applies - so every job publishes it,
# and before the setup action and any consumer script run.
@test "every check-security.yml job publishes environment-variables before its Setup step" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  for job in settings $SECURITY_JOBS verdict; do
    names="$(yq -r ".jobs.\"$job\".steps[].name" "$f")"
    publish_at="$(grep -n '^Publish environment-variables$' <<<"$names" | cut -d: -f1)"
    setup_at="$(grep -n '^Setup$' <<<"$names" | cut -d: -f1)"
    [ -n "$publish_at" ] || fail "the $job job never publishes environment-variables"
    [ "$publish_at" -lt "$setup_at" ] || fail "the $job job publishes environment-variables after Setup"
  done
}

# Each scanner input is off unless a stage turns it on - except the three that
# existed before the release stage did, whose default stays what callers have
# relied on since.
@test "check-security.yml's release-stage inputs default to off" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check-security.yml"
  for input in dependencies code policy; do
    [ "$(yq -r ".on.workflow_call.inputs.$input.default" "$f")" = "true" ] || fail "$input no longer defaults to true"
  done
  for input in sbom bundle mobile binaries review review-codebase review-full-range; do
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".default" "$f")" = "false" ] || fail "$input does not default to false"
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".type" "$f")" = "boolean" ] || fail "$input is not a boolean switch"
  done
}

# The native stack: one input, empty by default, read by exactly the steps whose
# behaviour depends on it, each through NATIVE_STACK.
@test "check.yml and check-security.yml take native-stack, empty by default, and hand it to the steps that read it" {
  require_cmd yq
  local f where
  for f in check check-security; do
    f="$REPO_ROOT/.github/workflows/$f.yml"
    [ "$(yq -r '.on.workflow_call.inputs."native-stack".type' "$f")" = "string" ] || fail "$f: native-stack is not a string input"
    [ "$(yq -r '.on.workflow_call.inputs."native-stack".default' "$f")" = "" ] || fail "$f: native-stack does not default to empty"
  done
  where="$(yq -r '[.jobs | to_entries[] | .key as $job | .value.steps[]? | select(.env.NATIVE_STACK) | $job + ":" + .name + "=" + .env.NATIVE_STACK] | join(",")' "$REPO_ROOT/.github/workflows/check.yml")"
  [ "$where" = 'contract:Check the consumer contract=${{ inputs.native-stack }},dependencies:Expo health=${{ inputs.native-stack }}' ] \
    || fail "check.yml hands NATIVE_STACK to '$where'"
  where="$(yq -r '[.jobs | to_entries[] | .key as $job | .value.steps[]? | select(.env.NATIVE_STACK) | $job + ":" + .id + "=" + .env.NATIVE_STACK] | join(",")' "$REPO_ROOT/.github/workflows/check-security.yml")"
  [ "$where" = 'bundle:scan=${{ inputs.native-stack }},mobile:scan=${{ inputs.native-stack }}' ] \
    || fail "check-security.yml hands NATIVE_STACK to '$where'"
}

@test "check.yml's Expo health gate keeps its input on and runs through expo-only.sh" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  [ "$(yq -r '.on.workflow_call.inputs."expo-health".default' "$f")" = "true" ] || fail "expo-health no longer defaults to true"
  run="$(yq -r '.jobs.dependencies.steps[] | select(.name == "Expo health") | .run' "$f")"
  [ "$run" = "bash \"\$WORKFLOWS_DIR/scripts/checks/expo-only.sh\" 'check:expo-health' scripts/checks/expo-health.sh" ] \
    || fail "the Expo health step runs '$run', not the stack-aware wrapper"
}

@test "check.yml hands i18n-paths and graphql-paths, empty by default, to the generated gate" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/check.yml"
  for input in i18n-paths graphql-paths; do
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".type" "$f")" = "string" ] || fail "$input is not a string input"
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".default" "$f")" = "" ] || fail "$input does not default to empty"
  done
  step='.jobs.generated.steps[] | select(.name == "Generated")'
  [ "$(yq -r "$step | .env.I18N_PATHS" "$f")" = '${{ inputs.i18n-paths }}' ] || fail "I18N_PATHS is not the input"
  [ "$(yq -r "$step | .env.GRAPHQL_PATHS" "$f")" = '${{ inputs.graphql-paths }}' ] || fail "GRAPHQL_PATHS is not the input"
}

# The native pipeline: every workflow that runs a native step takes native-stack,
# empty by default, and puts it in the environment of every job, where
# scripts/lib/native-stack.sh reads it as WORKFLOWS_NATIVE_STACK_INPUT - the
# native-key action's cache hash and the scripts alike.
@test "every native workflow takes native-stack, empty by default, and hands it to every job" {
  require_cmd yq
  local wf f jobs job
  for wf in test-e2e build-ios build-android build-prepare; do
    f="$REPO_ROOT/.github/workflows/$wf.yml"
    [ "$(yq -r '.on.workflow_call.inputs."native-stack".type' "$f")" = "string" ] || fail "$wf.yml: native-stack is not a string input"
    [ "$(yq -r '.on.workflow_call.inputs."native-stack".default' "$f")" = "" ] || fail "$wf.yml: native-stack does not default to empty"
    jobs="$(yq -r '.jobs | keys | .[]' "$f")"
    [ -n "$jobs" ] || fail "$wf.yml: read no jobs"
    for job in $jobs; do
      [ "$(yq -r ".jobs.\"$job\".env.WORKFLOWS_NATIVE_STACK_INPUT" "$f")" = '${{ inputs.native-stack }}' ] \
        || fail "$wf.yml job '$job' does not put native-stack in WORKFLOWS_NATIVE_STACK_INPUT"
    done
  done
}

# test-e2e.yml takes the three identifiers the build workflows take, empty by
# default, and every job exports them under the names both stacks'
# app-config.sh read first: IOS_BUNDLE_ID, ANDROID_PACKAGE and IOS_SCHEME. Empty
# leaves the identifier to the app itself.
@test "test-e2e takes ios-bundle-id, android-package and ios-scheme, empty by default, and every job exports them" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" pair input variable jobs job
  jobs="$(yq -r '.jobs | keys | .[]' "$f")"
  [ -n "$jobs" ] || fail "test-e2e.yml: read no jobs"
  for pair in ios-bundle-id:IOS_BUNDLE_ID android-package:ANDROID_PACKAGE ios-scheme:IOS_SCHEME; do
    input="${pair%%:*}" variable="${pair#*:}"
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".type" "$f")" = "string" ] || fail "$input is not a string input"
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\" | has(\"default\")" "$f")" = true ] || fail "$input has no default"
    [ "$(yq -r ".on.workflow_call.inputs.\"$input\".default" "$f")" = "" ] || fail "$input does not default to empty"
    for job in $jobs; do
      [ "$(yq -r ".jobs.\"$job\".env.$variable" "$f")" = "\${{ inputs.$input }}" ] \
        || fail "test-e2e.yml job '$job' does not export $variable from the $input input"
    done
  done
}

# build-prepare computes the fingerprint, and the bare stack's folds in the
# native-extra-globs matches - the same globs test-e2e.yml and build-ios.yml
# fold into the cache key.
@test "build-prepare hands native-extra-globs to the fingerprint as NATIVE_EXTRA_GLOBS" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/build-prepare.yml"
  [ "$(yq -r '.on.workflow_call.inputs."native-extra-globs".default' "$f")" = "" ] || fail "native-extra-globs does not default to empty"
  [ "$(yq -r '.jobs.prepare.env.NATIVE_EXTRA_GLOBS' "$f")" = '${{ inputs.native-extra-globs }}' ] || fail "NATIVE_EXTRA_GLOBS is not the input"
}

# Every workflow that runs a lane or reads the store metadata takes
# fastlane-directory, defaulting to fastlane, and every job of it exports
# WORKFLOWS_FASTLANE_DIRECTORY: fastlane.sh, the verify lanes and the store
# notes generator all read it there.
@test "every lane and store-notes workflow takes fastlane-directory, fastlane by default, and hands it to its jobs" {
  require_cmd yq
  local wf f job lanes
  for wf in build-ios build-android publish-store build-prepare pr-store-notes; do
    f="$REPO_ROOT/.github/workflows/$wf.yml"
    [ "$(yq -r '.on.workflow_call.inputs."fastlane-directory".type' "$f")" = "string" ] || fail "$wf.yml: fastlane-directory is not a string input"
    [ "$(yq -r '.on.workflow_call.inputs."fastlane-directory".default' "$f")" = "fastlane" ] || fail "$wf.yml: fastlane-directory does not default to fastlane"
    for job in $(yq -r '.jobs | keys | .[]' "$f"); do
      [ "$(yq -r ".jobs.\"$job\".env.WORKFLOWS_FASTLANE_DIRECTORY" "$f")" = '${{ inputs.fastlane-directory }}' ] \
        || fail "$wf.yml job '$job' does not export WORKFLOWS_FASTLANE_DIRECTORY"
    done
  done
  # And nothing that runs a lane is left out of that list.
  for f in "${WORKFLOWS[@]}"; do
    lanes="$(yq -r '[.jobs[].steps[]? | select((.run? // "") | test("release/(fastlane|gen-store-notes|pr-store-notes).sh"))] | length' "$f")"
    [ "$lanes" -eq 0 ] || [ "$(yq -r '.on.workflow_call.inputs | has("fastlane-directory")' "$f")" = true ] \
      || fail "$(basename "$f") runs a lane or the store notes but takes no fastlane-directory"
  done
}

# A check.yml job whose every working step is gated on toggles that default
# off used to run anyway under the default inputs: checkout, mise and pnpm install, then every
# step skipped - runner minutes on every push, for every consumer. A job like
# that names each of its step toggles in its own if:, so it is skipped
# outright, which a required check reads as passing. App suites set the shape.
@test "a check.yml job whose every working step is toggled off by default is skipped outright" {
  wf="$REPO_ROOT/.github/workflows/check.yml"
  # The plumbing every job runs before its own work.
  plumbing='.name != "Checkout consumer" and .name != "Checkout shared-workflows" and .name != "Setup"'
  bad=""
  for job in $(yq -r '.jobs | keys | .[]' "$wf"); do
    work="$(yq -o=json ".jobs[\"$job\"].steps | map(select($plumbing))" "$wf")"
    [ "$(printf '%s' "$work" | yq -p=json 'length')" -gt 0 ] || continue
    [ "$(printf '%s' "$work" | yq -p=json 'map(select(has("if") | not)) | length')" -eq 0 ] || continue
    toggles="$(printf '%s' "$work" | yq -p=json -r '.[].if' | grep -oE 'inputs\.[a-z0-9-]+' | sort -u)"
    # Only a job that has nothing to do under the default inputs: one toggle
    # that defaults on means the job works on every push, as code and docs do.
    default_on=0
    for toggle in $toggles; do
      [ "$(yq -r ".on.workflow_call.inputs[\"${toggle#inputs.}\"].default" "$wf")" = "false" ] || default_on=1
    done
    [ "$default_on" -eq 0 ] || continue
    job_if="$(yq -r ".jobs[\"$job\"].if // \"\"" "$wf")"
    for toggle in $toggles; do
      contains "$job_if" "$toggle" || bad="$bad $job($toggle)"
    done
  done
  [ -z "$bad" ] || fail "jobs that would run only to skip every step - add the toggle to the job's if:$bad"
}

# Without overwrite: true, upload-artifact refuses a name that already exists
# in the run, so re-running a failed job, or a second upload under the same
# name, fails on the leftover artifact instead of replacing it. Read step by
# step from every workflow (self-* included) and every composite action; the
# two counts keep the check from passing on a query that matches nothing.
@test "every upload-artifact step, in every workflow and composite action, sets overwrite: true" {
  require_cmd yq
  local f uploads missing step in_workflows=0 in_actions=0 bad=()
  # Each step paired with where it sits: the job in a workflow, the action
  # itself in a composite action. Step names repeat across jobs, so the job is
  # what makes the failure message point at one step.
  local steps='(((.jobs // {}) | to_entries[] | .key as $job | .value.steps[]? | {"where": "job " + $job, "step": .}),
    (.runs.steps[]? | {"where": "action", "step": .}))
    | select((.step.uses // "") | test("^actions/upload-artifact@"))'
  for f in "$REPO_ROOT"/.github/workflows/*.yml "$REPO_ROOT"/.github/actions/*/action.yml; do
    uploads="$(yq -r "[$steps] | length" "$f")"
    case "$f" in
      */.github/actions/*) in_actions=$((in_actions + uploads)) ;;
      *) in_workflows=$((in_workflows + uploads)) ;;
    esac
    missing="$(yq -r "$steps | select(.step.with.overwrite != true) | .where + \", step '\" + (.step.name // .step.uses) + \"'\"" "$f")"
    while IFS= read -r step; do
      if [ -n "$step" ]; then
        bad+=("${f#"$REPO_ROOT"/}: $step")
      fi
    done <<<"$missing"
  done
  [ "$in_workflows" -gt 0 ] || fail "found no upload-artifact step under .github/workflows: the step query is broken"
  [ "$in_actions" -gt 0 ] || fail "found no upload-artifact step under .github/actions: the step query is broken"
  [ "${#bad[@]}" -eq 0 ] || fail "upload-artifact steps without overwrite: true:$(printf '\n  %s' "${bad[@]}")"
}

# Every Setup leaves out the mise tools its job does not use. Most jobs run only
# node and pnpm, so Java and Ruby were a download on every mise cache miss (a
# Ruby compile on macOS) and weight in every restore. The jobs below keep Java
# because something they run needs it; a new job that needs Java joins the list
# here, and a job on the list that no longer exists fails it, so the list cannot
# rot. Ruby is left out everywhere it is not needed or setup-ruby provides it
# (ruby-enabled), except publish-store's lane: with ruby-enabled off, fastlane.sh
# falls back to whatever `bundle` is on PATH.
@test "every Setup skips the mise tools its job does not use" {
  require_cmd yq
  java_jobs="build-android.yml:build test-e2e.yml:ios test-e2e.yml:build-android test-e2e.yml:android check-security.yml:binaries publish-store.yml:lane"
  ruby_kept="publish-store.yml:lane"
  seen=""
  for f in "${WORKFLOWS[@]}"; do
    base="$(basename "$f")"
    calls="$(yq -r '.jobs | to_entries[] | .key as $job | .value.steps[]? | select((.uses // "") | test("workflows/.github/actions/setup$")) | [$job, (.with."skip-tools" // ""), (.with."ruby-enabled" // "")] | join("|")' "$f")"
    [ -n "$calls" ] || continue
    while IFS='|' read -r job skip ruby_enabled; do
      # yq prints an empty line for a job with no matching step.
      [ -n "$job" ] || continue
      id="$base:$job"
      seen="$seen $id"
      if [[ " $java_jobs " == *" $id "* ]]; then
        [[ " $skip " != *" java "* ]] || fail "$id skips java, which it needs"
      else
        [[ " $skip " == *" java "* ]] || fail "$id installs java, which nothing in it uses: skip-tools is '$skip'"
      fi
      if [[ " $ruby_kept " == *" $id "* ]]; then
        [[ " $skip " != *" ruby "* ]] || fail "$id skips ruby, which fastlane.sh can fall back to"
      else
        [[ " $skip " == *" ruby "* || "$ruby_enabled" == "true" ]] \
          || fail "$id installs mise's ruby, which nothing in it uses: skip-tools is '$skip'"
      fi
    done <<<"$calls"
  done
  for id in $java_jobs $ruby_kept; do
    [[ "$seen " == *" $id "* ]] || fail "$id is listed here but has no Setup step"
  done
}

# The security scanners (osv-scanner, mobsfscan, semgrep) are installed only
# where they run: semgrep's pip install alone cost every other job about 40
# seconds, and pr-title's and pr-store-notes' over 90. Every check-security job
# asks for all three, so no scan is ever short of a scanner; any other job that
# asks is installing them for nothing.
@test "only check-security's jobs install the security scanners, and every one of them does" {
  require_cmd yq
  scanning=0
  for f in "${WORKFLOWS[@]}"; do
    base="$(basename "$f")"
    calls="$(yq -r '.jobs | to_entries[] | .key as $job | .value.steps[]? | select((.uses // "") | test("workflows/.github/actions/setup$")) | [$job, (.with."security-tools" // "")] | join("|")' "$f")"
    [ -n "$calls" ] || continue
    while IFS='|' read -r job security; do
      [ -n "$job" ] || continue
      if [ "$base" = "check-security.yml" ]; then
        [ "$security" = "true" ] || fail "check-security.yml:$job does not ask for the security scanners (security-tools: '$security')"
        scanning=$((scanning + 1))
      else
        [ -z "$security" ] || [ "$security" = "false" ] \
          || fail "$base:$job installs the security scanners, which only check-security's jobs run (security-tools: '$security')"
      fi
    done <<<"$calls"
  done
  [ "$scanning" -gt 0 ] || fail "found no Setup step in check-security.yml"
}

# The APP_ENV_FILE secret is written before prebuild (Expo reads .env while it
# generates the projects) and removed straight after the build lane, whatever
# its result, so no later step or job finds it; and publish-internal.yml hands
# both builds the secret and the path its caller gives.
@test "each build writes the app env file before prebuild and removes it after its build lane, always" {
  require_cmd yq
  for platform in ios android; do
    f="$REPO_ROOT/.github/workflows/build-$platform.yml"
    names="$(yq -r '.jobs.build.steps[].name' "$f")"
    at() { grep -nxF "$1" <<<"$names" | cut -d: -f1; }
    write_at="$(at 'Write the app env file')"
    remove_at="$(at 'Remove the app env file')"
    lane_at="$(at "Fastlane $platform build")"
    [ -n "$write_at" ] && [ -n "$remove_at" ] || fail "build-$platform.yml lacks a step: $names"
    [ "$write_at" -gt "$(at 'Publish environment-variables')" ] || fail "build-$platform.yml writes it before publishing environment-variables"
    [ "$write_at" -lt "$(at "Prebuild ($platform)")" ] || fail "build-$platform.yml writes it after prebuild"
    [ "$remove_at" -eq $((lane_at + 1)) ] || fail "build-$platform.yml does not remove it straight after its build lane"
    step="$(yq -r '.jobs.build.steps[] | select(.name == "Write the app env file") | [.env.WORKFLOWS_APP_ENV, .env.WORKFLOWS_APP_ENV_FILE, .run] | join("|")' "$f")"
    # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
    [ "$step" = '${{ secrets.APP_ENV_FILE }}|${{ inputs.app-env-file }}|bash "$WORKFLOWS_DIR/scripts/release/app-env-file.sh" write' ] || fail "build-$platform.yml writes: $step"
    step="$(yq -r '.jobs.build.steps[] | select(.name == "Remove the app env file") | [.if, .run] | join("|")' "$f")"
    # shellcheck disable=SC2016
    [ "$step" = '${{ always() }}|bash "$WORKFLOWS_DIR/scripts/release/app-env-file.sh" remove' ] || fail "build-$platform.yml removes: $step"
    [ "$(yq -r '.on.workflow_call.inputs."app-env-file".default' "$f")" = ".env" ] || fail "build-$platform.yml's app-env-file default"
    [ "$(yq -r '.on.workflow_call.secrets.APP_ENV_FILE.required' "$f")" = "false" ] || fail "build-$platform.yml's APP_ENV_FILE is not optional"
  done
  f="$REPO_ROOT/.github/workflows/publish-internal.yml"
  for job in build-ios build-android; do
    # shellcheck disable=SC2016
    [ "$(yq -r ".jobs.\"$job\".with.\"app-env-file\"" "$f")" = '${{ inputs.app-env-file }}' ] || fail "$job is not given app-env-file"
    # shellcheck disable=SC2016
    [ "$(yq -r ".jobs.\"$job\".secrets.APP_ENV_FILE" "$f")" = '${{ secrets.APP_ENV_FILE }}' ] || fail "$job is not given APP_ENV_FILE"
  done
  [ "$(yq -r '.on.workflow_call.inputs."app-env-file".default' "$f")" = ".env" ] || fail "publish-internal.yml's app-env-file default"
}

# A self-hosted macOS runner keeps ~/Library/Caches/CocoaPods warm between jobs
# (scripts/runner/job-cleanup.sh caps it); restoring it there is pointless and
# saving it would upload every repository's pods, so both steps skip themselves.
@test "test-e2e.yml's CocoaPods restore and save skip self-hosted runners" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" name cond
  for name in "Restore CocoaPods" "Save CocoaPods"; do
    cond="$(yq -r ".jobs[].steps[]? | select(.name == \"$name\") | .if" "$f")"
    [ -n "$cond" ] || fail "test-e2e.yml has no step named '$name' - was it renamed?"
    contains "$cond" "&& runner.environment != 'self-hosted' }}" || fail "'$name' runs on self-hosted runners: if is '$cond'"
  done
}

# A self-hosted Linux runner keeps the Android system image in its SDK and its
# virtual device under ~/.android/avd between jobs, so the four Actions cache
# steps that carry them skip themselves there, as the CocoaPods ones do; their
# existing conditions stay as they were for a GitHub-hosted runner.
@test "test-e2e.yml's system image and AVD restore and save skip self-hosted runners" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" spec name want cond
  for spec in \
    "Restore Android system image|\${{ runner.environment != 'self-hosted' }}" \
    "Restore AVD|\${{ runner.environment != 'self-hosted' }}" \
    "Save Android system image|\${{ steps.sysimg.outputs.cache-hit != 'true' && github.ref == inputs.default-branch && runner.environment != 'self-hosted' }}" \
    "Save AVD|\${{ steps.avd.outputs.cache-hit != 'true' && github.ref == inputs.default-branch && runner.environment != 'self-hosted' }}"; do
    name="${spec%%|*}"
    want="${spec#*|}"
    cond="$(yq -r ".jobs.android.steps[] | select(.name == \"$name\") | .if" "$f")"
    [ "$cond" != "" ] && [ "$cond" != null ] || fail "test-e2e.yml's android job has no condition on '$name' - was it renamed?"
    [ "$cond" = "$want" ] || fail "'$name' is '$cond', expected '$want'"
  done
}

# Each self-hosted Linux runner's .env sets WORKFLOWS_EMULATOR_PORT (5554, 5556,
# ...), which is the runner's process environment, not the `env` expression
# context, so a step publishes it (scripts/e2e/emulator-port.sh, its own test)
# with the device name that goes with it: the action keeps every device under
# ~/.android/avd whatever ANDROID_AVD_HOME says, so two runners of one user
# need two names, and on a self-hosted runner the name carries a hash of the
# AVD cache key. Both emulator steps boot that device on that port.
@test "test-e2e.yml boots both Android emulators on the runner's own port and device" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" names at_port at_restore at_bake got name key
  names="$(yq -r '.jobs.android.steps[].name' "$f")"
  at() { grep -nxF "$1" <<<"$names" | cut -d: -f1; }
  at_port="$(at 'Emulator port')"
  at_restore="$(at 'Restore AVD')"
  at_bake="$(at 'Bake AVD snapshot')"
  [ -n "$at_port" ] || fail "test-e2e.yml's android job has no 'Emulator port' step: $names"
  [ "$at_port" -gt "$at_restore" ] && [ "$at_port" -lt "$at_bake" ] ||
    fail "'Emulator port' is step $at_port, not between 'Restore AVD' ($at_restore) and 'Bake AVD snapshot' ($at_bake)"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Emulator port") | [.id, .run, (.if // "always")] | join("|")' "$f")"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$got" = 'emulator|bash "$WORKFLOWS_DIR/scripts/e2e/emulator-port.sh"|always' ] ||
    fail "'Emulator port' is '$got'"
  # On a self-hosted runner the name carries a hash of the AVD cache key, so
  # apps with different keys on one runner keep a device each: the step is
  # given the key the cache and the warm check use.
  key="$(yq -r '.jobs.android.steps[] | select(.name == "Restore AVD") | .with.key' "$f")"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Emulator port") | .env.WORKFLOWS_AVD_KEY' "$f")"
  [ "$got" = "$key" ] || fail "'Emulator port' names the device for key '$got', the cache is '$key'"
  got="$(yq -r '[.jobs.android.steps[] | select((.uses // "") | test("android-emulator-runner"))] | length' "$f")"
  [ "$got" -eq 2 ] || fail "expected two android-emulator-runner steps, found $got"
  for name in "Bake AVD snapshot" "Maestro suite (Android)"; do
    got="$(yq -r ".jobs.android.steps[] | select(.name == \"$name\") | [.with.\"emulator-port\", .with.\"avd-name\"] | join(\"|\")" "$f")"
    # shellcheck disable=SC2016
    [ "$got" = '${{ steps.emulator.outputs.port }}|${{ steps.emulator.outputs.avd-name }}' ] ||
      fail "'$name' does not boot the runner's device on its port: '$got'"
  done
}

# On a self-hosted runner every runner shares one SDK, and android-sdk-install.sh
# installs, under its lock, what android-emulator-runner will ask for, so the
# action's unlocked sdkmanager finds it current (its own test). It learns what
# that is from the step's env, which must be what both emulator steps pass.
@test "test-e2e.yml tells android-sdk-install.sh the API level, target and arch android-emulator-runner is given" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" got want name
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Install Android emulator package") | .run' "$f")"
  # shellcheck disable=SC2016 # the expressions are GitHub's, not the shell's
  [ "$got" = 'bash "$WORKFLOWS_DIR/scripts/ci/android-sdk-install.sh" emulator' ] || fail "'Install Android emulator package' runs '$got'"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Install Android emulator package") | [.env.WORKFLOWS_ANDROID_API_LEVEL, .env.WORKFLOWS_ANDROID_TARGET, .env.WORKFLOWS_ANDROID_ARCH] | join("|")' "$f")"
  for name in "Bake AVD snapshot" "Maestro suite (Android)"; do
    want="$(yq -r ".jobs.android.steps[] | select(.name == \"$name\") | [.with.\"api-level\", .with.target, .with.arch] | join(\"|\")" "$f")"
    [ "$got" = "$want" ] || fail "'Install Android emulator package' passes '$got', '$name' gives the action '$want'"
  done
  # shellcheck disable=SC2016
  [ "$got" = '${{ inputs.android-api-level }}|default|x86_64' ] || fail "env: '$got'"
}

# With the AVD restore skipped on a self-hosted runner its cache-hit is always
# empty, and the bake would run every job over a device that is already warm.
# There the device on disk decides (scripts/e2e/avd-warm.sh, its own test),
# keyed as the cache is so a native-cache-version bump still reaches it. On a
# GitHub-hosted runner that step is skipped, its output is empty, and the bake
# runs on a cache miss exactly as before; it must not run there, because a
# restored device carries no recorded key and would be thrown away.
@test "test-e2e.yml bakes the AVD snapshot on a self-hosted runner only when the device on disk is not warm" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" names at_port at_warm at_bake got key
  names="$(yq -r '.jobs.android.steps[].name' "$f")"
  at() { grep -nxF "$1" <<<"$names" | cut -d: -f1; }
  at_port="$(at 'Emulator port')"
  at_warm="$(at 'Check the warm AVD')"
  at_bake="$(at 'Bake AVD snapshot')"
  [ -n "$at_warm" ] || fail "test-e2e.yml's android job has no 'Check the warm AVD' step: $names"
  [ "$at_warm" -gt "$at_port" ] && [ "$at_warm" -lt "$at_bake" ] ||
    fail "'Check the warm AVD' is step $at_warm, not between 'Emulator port' ($at_port) and 'Bake AVD snapshot' ($at_bake)"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Check the warm AVD") | [.id, .if, .run, .env.WORKFLOWS_AVD_NAME] | join("|")' "$f")"
  [ "$got" = "warm|\${{ runner.environment == 'self-hosted' }}|bash \"\$WORKFLOWS_DIR/scripts/e2e/avd-warm.sh\"|\${{ steps.emulator.outputs.avd-name }}" ] ||
    fail "'Check the warm AVD' is '$got'"
  key="$(yq -r '.jobs.android.steps[] | select(.name == "Restore AVD") | .with.key' "$f")"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Check the warm AVD") | .env.WORKFLOWS_AVD_KEY' "$f")"
  [ "$got" = "$key" ] || fail "the warm device is keyed '$got', the cache '$key'"
  got="$(yq -r '.jobs.android.steps[] | select(.name == "Bake AVD snapshot") | .if' "$f")"
  [ "$got" = "\${{ steps.avd.outputs.cache-hit != 'true' && steps.warm.outputs.warm != 'true' }}" ] ||
    fail "'Bake AVD snapshot' runs when '$got'"
}

# The same holds for build-ios.yml's CocoaPods cache, in the job that holds the
# signing keys: a miss there would save the runner's shared download cache, other
# repositories' pods included, into this repository's Actions cache, and a hit
# would extract an old snapshot over the warm one.
@test "build-ios.yml's CocoaPods cache skips self-hosted runners" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/build-ios.yml" cond
  cond="$(yq -r '.jobs[].steps[]? | select(.name == "Cache CocoaPods") | .if' "$f")"
  [ -n "$cond" ] || fail "build-ios.yml has no step named 'Cache CocoaPods' - was it renamed?"
  [ "$cond" = "runner.environment != 'self-hosted'" ] || fail "'Cache CocoaPods' runs on self-hosted runners: if is '$cond'"
}

# The port offset belongs to a self-hosted runner's .env, and job-level env
# beats a runner's .env: a workflow that set WORKFLOWS_PORT_OFFSET would put
# every runner on a Mac back on the same ports. The test jobs need the mock
# API's base; the build job does not, because nothing bakes a port into the app
# (it is told its ports at launch, by app-launch.sh and the Maestro variables).
@test "test-e2e.yml gives the test jobs the mock API's base, the build job none, and no workflow sets the port offset" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  for job in ios android; do
    [ "$(yq -r ".jobs.\"$job\".env.WORKFLOWS_MOCK_API_PORT" "$f")" = '${{ inputs.mock-api-port }}' ] ||
      fail "test-e2e.yml's $job job does not set WORKFLOWS_MOCK_API_PORT from the mock-api-port input"
  done
  [ "$(yq -r '.jobs."build-ios".env.WORKFLOWS_MOCK_API_PORT' "$f")" = null ] ||
    fail "test-e2e.yml's build-ios job sets WORKFLOWS_MOCK_API_PORT, but the build bakes in no port"
  run grep -rnE '^[[:space:]]*WORKFLOWS_PORT_OFFSET[[:space:]]*:|WORKFLOWS_PORT_OFFSET=' "$REPO_ROOT/.github/workflows" "$REPO_ROOT/.github/actions"
  [ "$status" -eq 1 ] || fail "a workflow or action sets WORKFLOWS_PORT_OFFSET, which belongs to the runner's .env: $output"
}

# The Expo dev client gives its manifest request 10 seconds, and a hosted macOS
# runner does not answer it in time while Expo fingerprints the project
# (decision 0029); a bare app has no dev client. So the input is empty by
# default and build-ios chooses by the stack (ios-configuration.sh, its own
# test), before the cache keys that carry it, and every later use reads that
# choice, never the raw input.
@test "test-e2e.yml chooses the iOS configuration in build-ios and every iOS step reads that choice" {
  require_cmd yq
  local f="$REPO_ROOT/.github/workflows/test-e2e.yml" description steps choose keys raw
  [ "$(yq -r '.on.workflow_call.inputs."ios-configuration".default' "$f")" = "" ] ||
    fail "ios-configuration has a default, so the stack never chooses"
  description="$(yq -r '.on.workflow_call.inputs."ios-configuration".description' "$f")"
  for phrase in "Release for an Expo app, Debug for a bare" "environment-variables" "decision 0029"; do
    contains "$description" "$phrase" || fail "the description does not say '$phrase': $description"
  done
  steps='.jobs."build-ios".steps'
  choose="$(yq -r "[$steps[] | .id] | to_entries[] | select(.value == \"configuration\") | .key" "$f")"
  keys="$(yq -r "[$steps[] | .id] | to_entries[] | select(.value == \"keys\") | .key" "$f")"
  [ -n "$choose" ] || fail "build-ios has no configuration step"
  [ "$choose" -lt "$keys" ] || fail "the configuration is chosen at step $choose, after the cache keys at step $keys"
  [ "$(yq -r "$steps[$choose].run" "$f")" = 'bash ".workflows/scripts/e2e/ios-configuration.sh"' ] ||
    fail "the configuration step does not run ios-configuration.sh"
  [ "$(yq -r "$steps[$choose].env.WORKFLOWS_IOS_CONFIGURATION_INPUT" "$f")" = '${{ inputs.ios-configuration }}' ] ||
    fail "the configuration step is not given the input"
  [ "$(yq -r '.jobs."build-ios".outputs."ios-configuration"' "$f")" = '${{ steps.configuration.outputs.configuration }}' ] ||
    fail "build-ios does not hand its choice to the iOS job"
  [ "$(yq -r '.jobs.ios.env.WORKFLOWS_DEV_CLIENT' "$f")" = "\${{ needs.build-ios.outputs.ios-configuration == 'Release' && 'false' || inputs.dev-client }}" ] ||
    fail "the iOS job does not turn the dev client off for a Release build"
  raw="$(grep -n 'inputs.ios-configuration' "$f" | grep -v 'WORKFLOWS_IOS_CONFIGURATION_INPUT' || true)"
  [ -z "$raw" ] || fail "a step reads the raw input instead of the choice: $raw"
}

# The Pods are restored by their exact key only (test/native-keys.bats says
# why): a restore-keys prefix once gave the bare test app the template's Pods,
# and pod install failed on hermes-engine. No step that restores ios/Pods may
# fall back to another key, and the native-key action offers no prefix.
@test "no CocoaPods cache step restores by a prefix" {
  require_cmd yq
  local f step
  for f in "$REPO_ROOT"/.github/workflows/*.yml; do
    while IFS= read -r step; do
      [ -n "$step" ] || continue
      fail "$(basename "$f"): '$step' caches ios/Pods with restore-keys"
    done < <(yq -r '.jobs[].steps[]? | select((.with.path // "") | test("ios/Pods")) | select(.with | has("restore-keys")) | .name' "$f")
  done
  for f in build-ios test-e2e; do
    [ "$(yq -r '[.jobs[].steps[]? | select((.with.path // "") | test("ios/Pods"))] | length' "$REPO_ROOT/.github/workflows/$f.yml")" -gt 0 ] ||
      fail "$f.yml has no step caching ios/Pods - was it moved?"
  done
  [ "$(yq -r '.outputs | has("pods-restore-key")' "$REPO_ROOT/.github/actions/native-key/action.yml")" = false ] ||
    fail "the native-key action still offers pods-restore-key"
}

# --- test-stories.yml: the user stories -------------------------------------

@test "test-stories.yml: every adapter is off until the caller turns it on" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  for adapter in jest browser emulator; do
    [ "$(yq -r ".on.workflow_call.inputs.$adapter.default" "$f")" = none ] || fail "$adapter is not off by default"
    [[ "$(yq -r ".jobs.$adapter.if" "$f")" == *"inputs.$adapter != 'none'"* ]] || fail "$adapter starts a job when it is off"
  done
}

@test "test-stories.yml: each adapter waits for the cheaper ones, and passes over one that is off" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  [ "$(yq -r '.jobs.browser.needs | join(" ")' "$f")" = "plan jest" ] || fail "browser needs $(yq -r '.jobs.browser.needs' "$f")"
  [ "$(yq -r '.jobs.emulator.needs | join(" ")' "$f")" = "plan jest browser" ] || fail "emulator needs $(yq -r '.jobs.emulator.needs' "$f")"
  for pair in browser:jest emulator:jest emulator:browser; do
    condition="$(yq -r ".jobs.${pair%:*}.if" "$f")"
    before="${pair#*:}"
    [[ "$condition" == *"needs.$before.result == 'success' || needs.$before.result == 'skipped'"* ]] \
      || fail "${pair%:*} does not wait for $before: $condition"
    [[ "$condition" == *"inputs.keep-going ||"* ]] || fail "${pair%:*} ignores keep-going: $condition"
    # Without a status function GitHub adds success(), and a skipped job before it skips it too.
    [[ "$condition" == *'!cancelled()'* ]] || fail "${pair%:*} is skipped with an adapter that is off: $condition"
  done
}

@test "test-stories.yml: the summary always runs, is told of every adapter, and needs them all" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  [ "$(yq -r '.jobs.summary.if' "$f")" = "always()" ] || fail "summary can be skipped"
  [ "$(yq -r '.jobs.summary.needs | join(" ")' "$f")" = "plan jest browser emulator" ] || fail "summary misses a job"
  for adapter in jest browser emulator; do
    key="STORIES_$(tr '[:lower:]' '[:upper:]' <<<"$adapter")"
    environment="$(yq -r '.jobs.summary.steps[] | select(.name == "Summary") | .env' "$f")"
    size="\${{ inputs.$adapter }}"
    # What Jest was given, or what was asked of it when the plan itself failed.
    [ "$adapter" != jest ] || size="\${{ needs.plan.outputs.jest-size || inputs.jest }}"
    for line in "$key: $size" "${key}_RESULT: \${{ needs.$adapter.result }}" "${key}_SHARDS: \${{ needs.plan.outputs.$adapter-shards }}"; do
      grep -qF "$line" <<<"$environment" || fail "the summary is not given $line"
    done
  done
}

# A pull request picks its stories by the record a run of the default branch kept. A record
# kept from anywhere else would say what another branch's stories run.
@test "test-stories.yml: only the default branch keeps the record, and Jest reads the same place" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  keep="$(yq -o=json '.jobs.summary.steps[] | select(.uses // "" | test("^actions/cache/save@"))' "$f")"
  read="$(yq -o=json '.jobs.jest.steps[] | select(.name == "Restore which files each story runs")' "$f")"
  [[ "$(jq -r .if <<<"$keep")" == *"jest-size == 'record' && "*" && github.ref_name == github.event.repository.default_branch"* ]] \
    || fail "any branch keeps it: $keep"
  [[ "$(jq -r .if <<<"$keep")" == *'contains(fromJSON('"'"'["push", "schedule", "workflow_dispatch"]'"'"'), github.event_name)'* ]] \
    || fail "an event that runs a pull request's code on the default branch keeps it: $keep"
  [[ "$(jq -r .if <<<"$keep")" == *"inputs.ref == '' && inputs.repository == ''"* ]] \
    || fail "a run of another branch's code keeps it: $keep"
  # Two apps of one repository do not read each other's.
  [[ "$(jq -r .with.key <<<"$keep")" == *'inputs.working-directory'*'inputs.config'* ]] || fail "the record is not of one app: $keep"
  [ "$(jq -r .with.path <<<"$keep")" = "$(jq -r .with.path <<<"$read")" ] || fail "kept in one place and read from another"
  [ "$(jq -r .with.key <<<"$keep")" = "$(jq -r .with.key <<<"$read")" ] || fail "kept by one name and read by another"
  prefix="$(jq -r '.with["restore-keys"]' <<<"$read")"
  [[ "$(jq -r .with.key <<<"$keep")" == "$prefix"* ]] || fail "the last record's name does not start with $prefix"
  [ "$(yq -r '.jobs.jest.steps[] | select(.name == "Stories") | .env.STORIES_RECORD' "$f")" = "\${{ github.workspace }}/$(jq -r .with.path <<<"$read")/files-run.json" ] \
    || fail "the stories are given another file"
  # A red story fails the summary; the record of the green ones is kept before that.
  [ "$(yq -r '[.jobs.summary.steps[].name] | join(",")' "$f")" = "Checkout shared-workflows,Download results,Put together which files each story runs,Keep which files each story runs,Summary" ] \
    || fail "the summary's steps: $(yq -r '[.jobs.summary.steps[].name] | join(",")' "$f")"
  [ "$(yq -r '.jobs.summary.steps[] | select(.name == "Summary") | .if' "$f")" = "always()" ] || fail "no summary when the record fails"
}

# A pull request reads the default branch's caches, so nothing else may write one, and a run of a
# few stories may not leave a part of it under the name of the whole.
@test "test-stories.yml: what Jest compiled is used again, and only a full run of the default branch keeps it" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  [ "$(yq -r '.on.workflow_call.inputs.jest-cache.default' "$f")" = true ] || fail "off by default"
  keep="$(yq -o=json '.jobs.jest.steps[] | select(.name == "Keep what Jest compiled")' "$f")"
  read="$(yq -o=json '.jobs.jest.steps[] | select(.name == "Restore what Jest compiled")' "$f")"
  [ "$(jq -r .if <<<"$read")" = "inputs.jest-cache" ] || fail "restored although off: $read"
  for part in "inputs.jest-cache" "steps.compiled.outputs.cache-hit != 'true'" "startsWith(matrix.shard, '1/')" \
    "contains(fromJSON('[\"full\", \"record\"]'), needs.plan.outputs.jest-size)" "inputs.ref == '' && inputs.repository == ''" \
    "github.ref_name == github.event.repository.default_branch" "contains(fromJSON('[\"push\", \"schedule\", \"workflow_dispatch\"]'), github.event_name)"; do
    contains "$(jq -r .if <<<"$keep")" "$part" || fail "it keeps one without: $part"
  done
  [ "$(jq -r .with.path <<<"$keep")" = "$(jq -r .with.path <<<"$read")" ] || fail "kept in one place and read from another"
  [ "$(jq -r .with.key <<<"$keep")" = "\${{ steps.$(jq -r .id <<<"$read").outputs.cache-primary-key }}" ] || fail "kept by another name"
  [[ "$(jq -r .with.key <<<"$read")" == "$(jq -r '.with["restore-keys"]' <<<"$read")"* ]] || fail "an older one is not found"
  # Jest searches the app's folder, so what it compiled is kept outside it, and it is told where.
  [ "$(jq -r .with.path <<<"$read")" = "\${{ runner.temp }}/jest-compiled" ] || fail "in the app: $(jq -r .with.path <<<"$read")"
  [ "$(yq -r '.jobs.jest.steps[] | select(.name == "Stories") | .env.STORIES_JEST_CACHE' "$f")" = "\${{ inputs.jest-cache && format('{0}/jest-compiled', runner.temp) || '' }}" ] \
    || fail "Jest is told another place"
}

# story-contract plays them in the machine's own Chrome through playwright-core, which an app
# that has no Playwright suite does not install as the full `playwright`.
@test "test-stories.yml: the browser stories ask for no Playwright install of the app's" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  steps="$(yq -r '.jobs.browser.steps[] | (.name // "") + " " + (.uses // "") + " " + (.run // "")' "$f")"
  grep -q "run-stories.sh" <<<"$steps" || fail "the browser job no longer runs the stories: $steps"
  if grep -qi playwright <<<"$steps"; then fail "the browser job needs the app's Playwright: $steps"; fi
}

# The emulator's app is uploaded as an artifact, which anyone can download from a public
# repository, so a secret built into it is published.
@test "test-stories.yml: why stories were left out reaches the summary" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  [ "$(yq -r '.jobs.plan.outputs.without-why' "$f")" = '${{ steps.plan.outputs.without-why }}' ] || fail "the plan does not pass it on"
  yq -r '.jobs.summary.steps[].env.STORIES_WITHOUT_WHY' "$f" | grep -qxF '${{ needs.plan.outputs.without-why }}' || fail "the summary is not told"
}

@test "test-stories.yml: the secrets go to the story steps alone, never to the emulator" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-stories.yml"
  [ "$(yq -r '.jobs.emulator.secrets | keys | join(" ")' "$f")" = consumer-token ] || fail "the emulator is given secrets"
  [[ "$(yq -r '.jobs.emulator.with.suite-command' "$f")" == *"STORIES_WITHOUT='\${{ inputs.needs-secrets }}'"* ]] \
    || fail "the emulator does not leave out the stories that need a secret"
  steps="$(yq -r '[.jobs[].steps[]? | select((.env // {}) | tostring | contains("secrets.stories-secrets }}")) | .name] | unique | join(",")' "$f")"
  # The plan only asks whether each is there.
  [ "$steps" = "Plan the run,Stories" ] || fail "steps given stories-secrets: $steps"
}

@test "test-e2e.yml: without a suite command the Android job is the one job it was" {
  require_cmd yq
  f="$REPO_ROOT/.github/workflows/test-e2e.yml"
  [ "$(yq -r '.on.workflow_call.inputs.suite-command.default' "$f")" = "" ] || fail "a suite command by default"
  [ "$(yq -r '.on.workflow_call.inputs.android-shards.default' "$f")" = '["1/1"]' ] || fail "split by default"
  # A caller requires the check by name and downloads the artifact by name.
  [ "$(yq -r '.jobs.android.name' "$f")" = "Android\${{ strategy.job-total != 1 && format(' ({0})', matrix.shard) || '' }}" ] \
    || fail "the job's name: $(yq -r '.jobs.android.name' "$f")"
  [ "$(yq -r '.jobs.android.steps[] | select(.name == "Upload forensics") | .with.name' "$f")" = "\${{ inputs.android-forensics-artifact }}\${{ strategy.job-total != 1 && format('-{0}', strategy.job-index) || '' }}" ] \
    || fail "the artifact's name changed for a single job"
}
