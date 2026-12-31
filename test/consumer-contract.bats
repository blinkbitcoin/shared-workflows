#!/usr/bin/env bats
# The published contract, held together inside this repository:
#   1. every script docs/consumer-guide.md's script-contract table marks "yes"
#      exists in the fixture consumer's package.json - the table is *parsed*, so
#      adding a row to the guide immediately becomes an assertion;
#   2. every input a reusable workflow declares is documented in that workflow's
#      own section of the guide;
#   3. the guide's caller examples are the fixture's files, byte for byte;
#   4. contract.json names every script CI runs, which is what each consumer's
#      Contract job reads to hold that consumer's `make ci` to CI.
# Everything here reads this repository and test/fixtures/consumer-min only. A
# real consumer is never checked out: it is held to the contract by its own
# Contract job (packages/app-tooling/dist/bin/check-contract.mjs), against the
# version of this repository it calls, and fails its own PR when it drifts.
load test_helper

GUIDE="$REPO_ROOT/docs/consumer-guide.md"
# Exported: the contract-table cases at the bottom read it from node's process.env.
export GUIDE
CONSUMER="$FIXTURES/consumer-min"
BARE="$FIXTURES/consumer-bare"

require_consumer() {
  [ -f "$CONSUMER/package.json" ] || fail "no package.json in the fixture consumer at $CONSUMER"
}

# Prints the consumer's package.json script names, one per line.
consumer_scripts() {
  node -e 'const p=require(process.argv[1]);console.log(Object.keys(p.scripts||{}).join("\n"))' \
    "$CONSUMER/package.json"
}

# Prints the script names from the "## Script contract" table whose
# "Present in the template?" cell starts with "yes", one per line.
guide_table_yes_scripts() {
  awk -F'|' '
    /^## Script contract/ { inside = 1; next }
    inside && /^#+ / { exit }
    inside && NF >= 5 {
      cell = $4
      gsub(/^[ \t]+/, "", cell); gsub(/[ \t]+$/, "", cell)
      if (cell !~ /^yes/) next
      if (match($2, /`[^`]+`/)) print substr($2, RSTART + 1, RLENGTH - 2)
    }
  ' "$GUIDE"
}

# Prints the section of the guide under the heading "### `NAME`", stopping at
# the next heading of any level.
guide_section() {
  awk -v want="### \`$1\`" '
    $0 == want { inside = 1; next }
    inside && /^#+ / { exit }
    inside { print }
  ' "$GUIDE"
}

# Prints the Nth ```yaml block of the guide (1-based), dropping a leading
# "# .github/workflows/..." filename comment if present.
guide_yaml_block() {
  awk -v want="$1" '
    /^```yaml$/ { n++; if (n == want) inside = 1; next }
    inside && /^```$/ { exit }
    inside { print }
  ' "$GUIDE" | awk 'NR == 1 && /^# \.github\/workflows\// { next } { print }'
}

@test "every script the guide's contract table marks yes exists in the consumer" {
  require_consumer
  wanted="$(guide_table_yes_scripts)"
  [ "$(grep -c . <<<"$wanted")" -ge 10 ] \
    || fail "parsed only '$wanted' from the guide's script-contract table"
  scripts="$(consumer_scripts)"
  missing=()
  while read -r name; do
    [ -n "$name" ] || continue
    grep -qxF "$name" <<<"$scripts" || missing+=("$name")
  done <<<"$wanted"
  [ "${#missing[@]}" -eq 0 ] \
    || fail "the guide marks these 'yes' but $CONSUMER has no such script: ${missing[*]}"
}

@test "knip is a consumer devDependency (the guide's binary-fallback claim)" {
  require_consumer
  run node -e 'const p=require(process.argv[1]);process.exit(p.devDependencies&&p.devDependencies.knip?0:1)' \
    "$CONSUMER/package.json"
  [ "$status" -eq 0 ]
}

@test "knip is deliberately NOT a consumer package.json script" {
  require_consumer
  run grep -qxF knip <<<"$(consumer_scripts)"
  [ "$status" -ne 0 ]
}

@test "the guide's caller examples match the fixture's workflow files byte for byte" {
  # `name:block` rather than a running counter: the guide has ```yaml blocks
  # that are not caller examples (the trustPolicyExclude snippet is block 1, the secrets-policy snippet block 7), so the
  # index and the position in this list stopped being the same number once
  # check-code-scanning.yml's section landed further down the page.
  for spec in ci:2 ci-web:3 cd-web:4 pr-closed:5 pr-title:6 ci-code-scanning:8 ci-security:10 ci-dependency-age:11; do
    wf="${spec%:*}"
    n="${spec##*:}"
    file="$FIXTURES/consumer-min/.github/workflows/$wf.yml"
    [ -f "$file" ] || fail "missing fixture caller $file"
    diff -u "$file" <(guide_yaml_block "$n") \
      || fail "the guide's $wf.yml example has drifted from $file"
  done
}

# A caller pinned to a release from before its workflow existed cannot run: the
# weekly dependency check was once shipped to new apps that way.
@test "every workflow an example, a fixture or a starter file calls exists at the commit it is pinned to" {
  calls="$(grep -rhoE 'blinkbitcoin/shared-workflows/\.github/workflows/[A-Za-z0-9_.-]+@[0-9a-f]{40}' \
    "$REPO_ROOT/README.md" "$REPO_ROOT/docs/consumer-guide.md" "$REPO_ROOT/docs/ota.md" \
    "$REPO_ROOT/test/fixtures" "$REPO_ROOT/packages/app-tooling/sync/files" | sort -u)" || fail "found no pinned call"
  [ "$(grep -c . <<< "$calls")" -ge 15 ] || fail "found only: $calls"
  missing=()
  while IFS= read -r call; do
    pin="${call##*@}"
    file="${call#blinkbitcoin/shared-workflows/}"
    git -C "$REPO_ROOT" cat-file -e "$pin^{commit}" 2> /dev/null ||
      fail "this clone lacks the pinned commit $pin: fetch the whole history (git fetch --unshallow)"
    git -C "$REPO_ROOT" cat-file -e "$pin:${file%@*}" 2> /dev/null || missing+=("$call")
  done <<< "$calls"
  [ "${#missing[@]}" -eq 0 ] || fail "not at the commit it is pinned to: ${missing[*]}"
}

# The bare consumer's callers are the guide's "Expo or bare" examples, held the
# same way: what a bare app copies is what the fixture is.
@test "the guide's bare caller examples match the bare fixture's workflow files byte for byte" {
  for spec in ci:23 cd-internal:24; do
    wf="${spec%:*}"
    n="${spec##*:}"
    file="$BARE/.github/workflows/$wf.yml"
    [ -f "$file" ] || fail "missing bare fixture caller $file"
    diff -u "$file" <(guide_yaml_block "$n") \
      || fail "the guide's bare $wf.yml example has drifted from $file"
  done
}

# The point of the fixture: every call it makes to a workflow that takes
# native-stack names the bare stack, and its E2E launches plainly.
@test "the bare fixture passes native-stack: bare to every workflow it calls that takes it, and dev-client: false" {
  require_cmd yq
  calls=0
  for f in "$BARE"/.github/workflows/*.yml; do
    while IFS=$'\t' read -r job called; do
      [ -n "$called" ] || continue
      wf="$(basename "${called%@*}" .yml)"
      [ "$(yq -r '.on.workflow_call.inputs | has("native-stack")' "$REPO_ROOT/.github/workflows/$wf.yml")" = true ] || continue
      calls=$((calls + 1))
      [ "$(yq -r ".jobs.\"$job\".with.\"native-stack\"" "$f")" = bare ] \
        || fail "$(basename "$f") job '$job' calls $wf.yml without native-stack: bare"
    done < <(yq -r '.jobs | to_entries[] | select(.value.uses != null) | .key + "\t" + .value.uses' "$f")
  done
  [ "$calls" -ge 5 ] || fail "found only $calls calls that take native-stack - has the fixture changed shape?"
  [ "$(yq -r '.jobs.e2e.with."dev-client"' "$BARE/.github/workflows/ci.yml")" = false ] \
    || fail "the bare fixture's E2E still asks for the dev-client deep link"
}

# Held to the script table where it applies: every script the guide marks yes,
# except the ones only an Expo app (check:expo-health, check:prebuild), a web
# build (build:web, test:e2e:web) or the generated gate's fallback (gen:i18n,
# gen:graphql) is asked for - its callers turn none of those on.
@test "every script the guide marks yes that a bare app's callers run exists in the bare fixture" {
  wanted="$(guide_table_yes_scripts | grep -vxE 'check:expo-health|check:prebuild|build:web|test:e2e:web|gen:i18n|gen:graphql')"
  [ "$(grep -c . <<<"$wanted")" -ge 10 ] || fail "parsed only '$wanted' from the guide's script-contract table"
  scripts="$(CONSUMER="$BARE" consumer_scripts)"
  missing=()
  while read -r name; do
    [ -n "$name" ] || continue
    grep -qxF "$name" <<<"$scripts" || missing+=("$name")
  done <<<"$wanted"
  [ "${#missing[@]}" -eq 0 ] || fail "the bare fixture has no such script: ${missing[*]}"
  run node -e 'const p=require(process.argv[1]);process.exit((p.dependencies||{}).expo||(p.devDependencies||{}).expo?1:0)' "$BARE/package.json"
  [ "$status" -eq 0 ] || fail "the bare fixture depends on expo"
}

# Everything from `on:` up to the next top-level key.
on_block() {
  awk '/^on:/ { inside = 1; print; next }
       inside && /^[^[:space:]#]/ { exit }
       inside { print }' "$1"
}

# The caller the guide tells consumers to copy must not carry a `paths-ignore`:
# that would be a second, narrower docs rule competing with check.yml's
# classifier, the exact defect PR 3 removed. The fixture is the guide's example
# byte for byte (above), so asserting it here asserts what consumers copy.
@test "the fixture's ci.yml triggers carry no paths-ignore" {
  for file in "$FIXTURES/consumer-min/.github/workflows/ci.yml" "$BARE/.github/workflows/ci.yml"; do
    block="$(on_block "$file")"
    [ "$(grep -c . <<<"$block")" -ge 5 ] \
      || fail "read no trigger block from $file - the parser or the file shape changed"
    ! grep -qE '^[[:space:]]*paths-ignore:' <<<"$block" \
      || fail "$file's triggers carry a paths-ignore, a second docs rule beside check.yml's classifier"
  done
}

# The example runs iOS on pushes to main and keeps it off PRs unless one carries
# the e2e:ios label: iOS takes three times Android's wall-clock, and E2E_IOS=true
# alone would put that wait on every PR. Asserted on the fixture for the same
# reason as above - it is what consumers copy.
@test "the fixture's ci.yml runs iOS on a PR only with the e2e:ios label" {
  file="$FIXTURES/consumer-min/.github/workflows/ci.yml"
  ios=$(yq -r '.jobs.e2e.with.ios' "$file")
  [[ "$ios" == *"(github.event_name != 'pull_request' && vars.E2E_IOS == 'true')"* ]] \
    || fail "E2E_IOS reaches PRs, not only pushes to main: $ios"
  [[ "$ios" == *"|| contains(github.event.pull_request.labels.*.name, 'e2e:ios')"* ]] \
    || fail "the e2e:ios label no longer opts a PR in: $ios"
  grep -qE '^[[:space:]]+types: \[.*\blabeled\b.*\]' "$file" \
    || fail "$file has no labeled trigger, so adding the label starts no run"
}

# The self-hosted Linux runner is chosen the way the Mac one is: a repository
# variable, with the GitHub-hosted label as the fallback, so an app that sets
# WORKFLOWS_LINUX_RUNNER moves the Android jobs without editing a caller.
@test "the guide's E2E callers pass linux-runner from WORKFLOWS_LINUX_RUNNER, falling back to ubuntu-latest" {
  want="\${{ vars.WORKFLOWS_LINUX_RUNNER || 'ubuntu-latest' }}"
  # The fixtures, and the callers sync-tooling writes into an app.
  for file in "$CONSUMER/.github/workflows/ci.yml" "$BARE/.github/workflows/ci.yml" \
    "$REPO_ROOT/packages/app-tooling/sync/files/expo/workflows/ci.yml" \
    "$REPO_ROOT/packages/app-tooling/sync/files/bare/workflows/ci.yml"; do
    [ "$(yq -r '.jobs.e2e.with."linux-runner"' "$file")" = "$want" ] \
      || fail "$file does not pass linux-runner: $want"
  done
  for n in 2 23; do
    guide_yaml_block "$n" | grep -qxF "      linux-runner: $want" \
      || fail "the guide's caller block $n does not pass linux-runner: $want"
  done
  grep -q 'WORKFLOWS_LINUX_RUNNER' "$REPO_ROOT/docs/runners.md" \
    || fail "docs/runners.md does not name WORKFLOWS_LINUX_RUNNER"
  tr '\n' ' ' <"$GUIDE" | grep -q 'must not be a `no-android-e2e` runner' \
    || fail "the guide does not say a no-android-e2e runner is never the E2E call's"
}

# The guide's `docs-patterns` row restates changed-class.sh's default pattern by
# hand, with markdown pipe escaping. Two hand-maintained copies of a regex is
# exactly the kind of drift this suite exists to catch.
# Same rule as ci.yml above, for the same reason: check-code-scanning.yml's `changes` job is
# the single docs classifier, so a `paths-ignore` on the caller's triggers would
# be a second, narrower copy of it. esign's caller still carries one; ours must
# not grow one back. The schedule trigger is asserted too - it is what makes a
# newly published query re-scan an idle main, and it is the one trigger a
# reviewer is most likely to think is redundant.
@test "the fixture's ci-code-scanning.yml has no paths-ignore and keeps its weekly schedule" {
  require_consumer
  file="$CONSUMER/.github/workflows/ci-code-scanning.yml"
  [ -f "$file" ] || fail "no ci-code-scanning.yml at $file"
  block="$(on_block "$file")"
  [ "$(grep -c . <<<"$block")" -ge 5 ] \
    || fail "read no trigger block from $file - the parser or the file shape changed"
  ! grep -qE '^[[:space:]]*paths-ignore:' <<<"$block" \
    || fail "$file's triggers carry a paths-ignore, a second docs rule beside check-code-scanning.yml's classifier"
  grep -q 'schedule' <<<"$block" \
    || fail "$file has no schedule trigger, so a new query never re-scans an idle main"
}

# Whether a pin is too old moves with each release upstream, not with the
# change, so the age check must never gate a pull request: a change that touches
# no dependency would go red the day a package it never named shipped a major.
# The caller runs on its weekly schedule and on dispatch, nothing else, and the
# schedule keeps off the top of the hour, where every repository's cron lands.
# Whether a cron line runs once a week at a minute past the hour: minute 1-59,
# hour 0-23, any day of the month and month, one weekday 0-6.
weekly_off_the_hour() {
  grep -Eqx '([1-9]|[1-5][0-9]) ([0-9]|1[0-9]|2[0-3]) \* \* [0-6]' <<<"$1"
}

@test "the weekly schedule pattern takes a minute 1-59, an hour 0-23 and one weekday, and nothing else" {
  for cron in '41 5 * * 1' '1 0 * * 0' '59 23 * * 6' '9 19 * * 3'; do
    weekly_off_the_hour "$cron" || fail "'$cron' should read as weekly off the hour"
  done
  for cron in '0 5 * * 1' '60 5 * * 1' '99 5 * * 1' '41 24 * * 1' '41 99 * * 1' '41 5 * * 7' \
    '05 5 * * 1' '41 05 * * 1' '41 5 1 * 1' '41 5 * * 1-5' '*/15 5 * * 1'; do
    ! weekly_off_the_hour "$cron" || fail "'$cron' should not read as weekly off the hour"
  done
}

@test "the fixture's ci-dependency-age.yml runs weekly and on dispatch, never on a push or a pull request" {
  require_cmd yq
  require_consumer
  file="$CONSUMER/.github/workflows/ci-dependency-age.yml"
  [ -f "$file" ] || fail "no ci-dependency-age.yml at $file"
  triggers="$(yq -r '.on | keys | join(",")' "$file")" || fail "yq could not read the triggers of $file"
  [ "$triggers" = "schedule,workflow_dispatch" ] \
    || fail "$file triggers on '$triggers', expected schedule,workflow_dispatch alone"
  cron="$(yq -r '.on.schedule[0].cron' "$file")"
  weekly_off_the_hour "$cron" \
    || fail "$file's schedule '$cron' is not weekly at a minute past the hour"
  [ "$(yq -r '.on.schedule | length' "$file")" = 1 ] || fail "$file has more than one schedule"
  [ "$(yq -r '.permissions | to_entries | map(.key + "=" + .value) | join(",")' "$file")" = "contents=read" ] \
    || fail "$file grants more than contents: read"
  [ "$(yq -r '.jobs[].uses' "$file")" = "blinkbitcoin/shared-workflows/.github/workflows/check-dependency-age.yml@3ec826bdaf20eaed38774915bd9924ca447c9538" ] \
    || fail "$file does not call check-dependency-age.yml at the pin in one job"
}

@test "the guide's docs-patterns row quotes changed-class.sh's default pattern" {
  script=$(sed -n "s/^default_docs_globs='\(.*\)'$/\1/p" "$REPO_ROOT/scripts/ci/changed-class.sh")
  [ -n "$script" ] || fail "could not read default_docs_globs from scripts/ci/changed-class.sh"
  # The row's first backticked run starting with ^docs/, with \| unescaped.
  row=$(grep -F '| `docs-patterns` |' "$GUIDE" | head -1)
  [ -n "$row" ] || fail "no docs-patterns row in $GUIDE"
  quoted=$(grep -oE '`\^docs/[^`]*`' <<<"$row" | head -1 | tr -d '`' | sed 's/\\|/|/g')
  [ "$quoted" = "$script" ] \
    || fail "the guide's docs-patterns row quotes '$quoted' but changed-class.sh defaults to '$script'"
}

@test "every workflow_call input is documented in the guide's table for that workflow" {
  require_cmd yq
  missing=()
  for wf in check test-unit test-e2e test-stories build-web publish-badges pr-title check-code-scanning \
    check-security check-dependency-age build-prepare build-ios build-android \
    publish-store publish-github-release publish-ota pr-store-notes publish-retry pr-release \
    publish-internal publish-beta publish-production publish-store-listing; do
    file="$REPO_ROOT/.github/workflows/$wf.yml"
    section="$(guide_section "$wf.yml")"
    [ -n "$section" ] || fail "no '### \`$wf.yml\`' section in docs/consumer-guide.md"
    inputs="$(yq -r '.on.workflow_call.inputs | keys | .[]' "$file")" \
      || fail "yq failed to read inputs from $file"
    # Every one of these declares at least the six common inputs; an empty read
    # means the file moved or its shape changed, not that it has no inputs.
    [ "$(grep -c . <<<"$inputs")" -ge 6 ] || fail "read only '$inputs' from $file"
    while read -r input; do
      [ -n "$input" ] || continue
      grep -qF -- "\`$input\`" <<<"$section" || missing+=("$wf.yml:$input")
    done <<<"$inputs"
  done
  [ "${#missing[@]}" -eq 0 ] || fail "undocumented inputs: ${missing[*]}"
}

@test "every default the guide gives as one value is the workflow's own default" {
  # A row whose Default cell is a single backticked value (`''`, `false`,
  # `2.12.0`) states the default exactly, so it must be the workflow's: a bumped
  # pin (maestro-version, bundletool-version) or a flipped toggle otherwise
  # leaves the published contract naming the old one. A cell with a note beside
  # the value says something the workflow file cannot, and is left to a reader.
  require_cmd yq
  stale=()
  for wf in check test-unit test-e2e test-stories build-web publish-badges pr-title check-code-scanning \
    check-security check-dependency-age build-prepare build-ios build-android \
    publish-store publish-github-release publish-ota pr-store-notes publish-retry pr-release \
    publish-internal publish-beta publish-production publish-store-listing; do
    file="$REPO_ROOT/.github/workflows/$wf.yml"
    section="$(guide_section "$wf.yml")"
    while IFS= read -r row; do
      name="$(sed -E 's/^\| `([a-z0-9-]+)` \|.*/\1/' <<<"$row")"
      [ "$name" != "$row" ] || continue
      cell="$(awk -F' \\| ' '{ print $2 }' <<<"$row")"
      case "$cell" in
        \`*\`*\`*) continue ;; # more than one backticked value
        \`*\`) ;;
        *) continue ;; # a note beside the value
      esac
      stated="$(sed -E "s/^\`(.*)\`$/\1/; s/^'(.*)'$/\1/" <<<"$cell")"
      actual="$(yq -r ".on.workflow_call.inputs.\"$name\" | select(has(\"default\")) | .default | tostring" "$file")" \
        || fail "yq failed to read $name from $file"
      [ "$stated" = "$actual" ] || stale+=("$wf.yml:$name guide says '$stated', workflow says '$actual'")
    done <<<"$section"
  done
  [ "${#stale[@]}" -eq 0 ] || fail "$(printf '%s\n' "${stale[@]}")"
}

@test "every input the guide documents still exists in that workflow" {
  # The other direction. The case above catches an input added to a workflow and
  # never written down; this one catches a row left behind when an input is
  # removed or renamed - a phantom a reader would try to pass.
  require_cmd yq
  phantom=()
  for wf in check test-unit test-e2e test-stories build-web publish-badges pr-title check-code-scanning \
    check-security check-dependency-age build-prepare build-ios build-android \
    publish-store publish-github-release publish-ota pr-store-notes publish-retry pr-release \
    publish-internal publish-beta publish-production publish-store-listing; do
    file="$REPO_ROOT/.github/workflows/$wf.yml"
    section="$(guide_section "$wf.yml")"
    inputs="$(yq -r '.on.workflow_call.inputs | keys | .[]' "$file")"
    # Only the first column of a table row: prose and "Meaning" cells name
    # plenty of things that are not inputs of this workflow.
    while read -r row; do
      name="$(sed -E 's/^\| `([a-z0-9-]+)`.*/\1/' <<<"$row")"
      [ "$name" != "$row" ] || continue
      # Rows that list several inputs at once ("`repository`, `ref`, ...") are
      # the common quintet, documented as a group on purpose.
      case "$row" in *'`, `'*) continue ;; esac
      grep -qxF "$name" <<<"$inputs" || phantom+=("$wf.yml:$name")
    done <<<"$(grep -E '^\| `[a-z0-9-]+` \|' <<<"$section")"
  done
  [ "${#phantom[@]}" -eq 0 ] || fail "the guide documents inputs that no longer exist: ${phantom[*]}"
}

@test "pr-closed.yml really declares no workflow_call inputs" {
  require_cmd yq
  run yq -r '.on.workflow_call.inputs // "null"' "$REPO_ROOT/.github/workflows/pr-closed.yml"
  [ "$status" -eq 0 ]
  [ "$output" = "null" ]
}

# --- contract.json knows every script CI runs --------------------------------
#
# A consumer's Contract job holds its `make ci` to the gates CI runs
# (gate.make-ci-reaches-ci, gate.ci-runs-make-ci in contract.json). It learns
# which scripts those are from contract.json, never from a YAML parser - it runs
# before setup, on plain node. So contract.json has to name every script a
# checks/unit step runs, with the input that switches it. These cases hold it to
# that, from this repository alone: no consumer checkout is involved.

# The workflows of the profiles contract.json marks makeCi (check.yml and
# test-unit.yml), one file name per line: read from the contract, so these cases
# follow the mapping the checker follows.
make_ci_workflows() {
  node -e '
const c = require(process.argv[1]);
console.log(Object.values(c.profiles).filter((p) => p.makeCi).flatMap((p) => p.workflows).join("\n"));
' "$REPO_ROOT/packages/app-tooling/contract.json"
}

# `script<TAB>condition` for every step of those workflows that runs a consumer
# script: SCRIPT_NAME for run-script.sh, the positional name for
# run-consumer-or.sh and expo-only.sh (a third column, `expo`, for the latter). An expression SCRIPT_NAME (test-unit.yml) is resolved to the
# defaults of the `*-script` inputs it names.
ci_steps() {
  local f files
  files="$(make_ci_workflows)"
  for f in $files; do
    yq -o=json '.' "$REPO_ROOT/.github/workflows/$f"
  done | node -e '
let buf = "";
process.stdin.on("data", (d) => (buf += d)).on("end", () => {
  // yq -o=json prints one document per file, back to back.
  const docs = buf.replace(/}\s*{/g, "}\u0000{").split("\u0000").map((t) => JSON.parse(t));
  for (const wf of docs) {
    const inputs = wf.on.workflow_call.inputs;
    for (const job of Object.values(wf.jobs)) {
      for (const step of job.steps ?? []) {
        const run = step.run ?? "";
        const cond = `${step.if ?? ""} ${step.env?.SCRIPT_NAME ?? ""}`;
        const positional = /(run-consumer-or|expo-only)\.sh" \x27([^\x27]+)\x27/.exec(run);
        // A third column: the stack the step is limited to, by expo-only.sh.
        if (positional) { console.log(`${positional[2]}\t${cond}\t${positional[1] === "expo-only" ? "expo" : ""}`); continue; }
        if (!/run-script\.sh/.test(run)) continue;
        const name = String(step.env?.SCRIPT_NAME ?? "");
        if (!name.includes("${{")) { console.log(`${name}\t${cond}`); continue; }
        for (const m of name.matchAll(/inputs\.([a-z-]+-script)/g)) console.log(`${inputs[m[1]].default}\t${cond}`);
      }
    }
  }
});'
}

@test "every script a checks or unit step runs has a contract requirement gated on that step's input" {
  require_cmd yq
  steps="$(ci_steps)"
  [ "$(grep -c . <<<"$steps")" -ge 15 ] || fail "parsed only '$steps' - has the step shape changed?"
  problems="$(STEPS="$steps" node -e '
const c = require(process.argv[1]);
const out = [];
for (const line of process.env.STEPS.split("\n")) {
  const [script, cond, stack = ""] = line.split("\t");
  // test-unit.yml falls back to plain `test` when coverage is off; the contract
  // names test:coverage for that step, gated on the same input.
  if (script === "test") continue;
  const req = c.requirements.find((r) => ["package-script", "script-or-dep"].includes(r.kind) && r.target === script);
  if (!req) { out.push(`${script}: no requirement in contract.json`); continue; }
  if (req.toggle && !cond.includes(`inputs.${req.toggle.split(":")[1]}`)) out.push(`${script}: contract toggle ${req.toggle} is not what switches the step (${cond.trim()})`);
  // A step only the Expo stack runs is a row only the Expo stack is held to,
  // and the other way round: make ci must reach exactly what CI runs.
  if ((req.stack ?? "") !== stack) out.push(`${script}: the contract says stack "${req.stack ?? ""}", the step runs on "${stack || "either"}"`);
}
console.log(out.join("\n"));
' "$REPO_ROOT/packages/app-tooling/contract.json")"
  [ -z "$problems" ] || fail "contract.json disagrees with the workflows:
$problems"
}

@test "every checks or unit script requirement in the contract is run by some step" {
  require_cmd yq
  names="$(ci_steps | cut -f1 | sort -u)"
  stale="$(NAMES="$names" node -e '
const c = require(process.argv[1]);
const names = new Set(process.env.NAMES.split("\n"));
console.log(c.requirements
  .filter((r) => ["package-script", "script-or-dep"].includes(r.kind) && c.profiles[r.profile].makeCi)
  .filter((r) => !names.has(r.target)).map((r) => r.id).join(" "));
' "$REPO_ROOT/packages/app-tooling/contract.json")"
  [ -z "$stale" ] || fail "contract.json requires scripts no checks/unit step runs: $stale"
}

@test "the contract's App Review names are exactly the secrets publish-store.yml passes" {
  require_cmd yq
  declared="$(yq -r '.on.workflow_call.secrets | keys | .[] | select(test("^APP_REVIEW_"))' \
    "$REPO_ROOT/.github/workflows/publish-store.yml" | sort)"
  contract="$(node -e '
const c = require(process.argv[1]);
console.log(c.requirements.find((r) => r.id === "lane-environment.app-review").target.slice().sort().join("\n"));
' "$REPO_ROOT/packages/app-tooling/contract.json")"
  [ "$(grep -c . <<<"$declared")" -ge 7 ] || fail "found only '$declared' in publish-store.yml"
  [ "$declared" = "$contract" ] || fail "publish-store.yml passes:
$declared
contract.json lists:
$contract"
}

# --- a caller must grant what the workflow it calls asks for -----------------
#
# GitHub only ever lets a called workflow NARROW the caller's token, never widen
# it. So a caller capped at `contents: read` calling a workflow whose job wants
# `security-events: write` does not get a permission error in a step - the whole
# run dies as a `startup_failure` with no jobs at all, which is close to
# undebuggable from the UI.
#
# That is not hypothetical: every CodeQL run on the consumer failed this way
# from the day the repo was pushed, and the caller carried a comment asserting
# the opposite - that the called workflow declaring its own escalation meant
# nothing had to be granted here.
#
# Checked against the fixture, which is what consumers copy.

# The union of permissions every job of a reusable workflow asks for.
callee_permissions() {
  yq -r '[.jobs[].permissions // {} | to_entries[] | select(.value == "write") | .key] | unique | .[]' \
    "$REPO_ROOT/.github/workflows/$1.yml"
}

@test "every fixture caller grants the write permissions its callee needs" {
  require_cmd yq
  for f in "$FIXTURES"/consumer-min/.github/workflows/*.yml "$BARE"/.github/workflows/*.yml; do
    while IFS=$'\t' read -r job called; do
      [ -n "$called" ] || continue
      # Only this family's reusable workflows; an action reference is not one.
      case "$called" in *shared-workflows/.github/workflows/*) ;; *) continue ;; esac
      wf=$(basename "${called%@*}" .yml)
      [ -f "$REPO_ROOT/.github/workflows/$wf.yml" ] || continue
      # Job-level permissions override the workflow's; absent, the workflow's
      # apply to every job. pr-closed.yml grants at the top level, and reading
      # only the job level reported it as under-granted when it is not.
      granted=$(yq -r "((.jobs.\"$job\".permissions // .permissions) // {}) | to_entries[] | select(.value == \"write\") | .key" "$f")
      while read -r need; do
        [ -n "$need" ] || continue
        grep -qxF "$need" <<<"$granted" \
          || fail "$(basename "$f") job '$job' calls $wf.yml, whose jobs need '$need: write', but grants: ${granted:-（none）}
A called workflow cannot widen the caller's token - this run would die as a startup_failure with no jobs."
      done < <(callee_permissions "$wf")
    done < <(yq -r '.jobs | to_entries[] | select(.value.uses != null) | .key + "\t" + .value.uses' "$f")
  done
}

# --- the contract table --------------------------------------------------
#
# packages/app-tooling/contract.json is what the checker reads and what the
# adoption docs are written from. The guide's own tables are the prose version
# of the same facts. Two statements of one contract drift; these hold them
# together in both directions.

@test "every consumer script the contract table names appears in the guide's script table" {
  run node -e '
    const fs = require("fs");
    const contract = require(`${process.env.REPO_ROOT}/packages/app-tooling/contract.json`);
    const guide = fs.readFileSync(process.env.GUIDE, "utf8");
    const table = guide.split("## Script contract")[1] ?? "";
    const missing = contract.requirements
      .filter((r) => r.kind === "package-script" || r.kind === "script-or-dep")
      .map((r) => r.target)
      .filter((name) => !table.includes(`\`${name}\``));
    if (missing.length > 0) {
      throw new Error(`in contract.json but not in the script table of the guide: ${missing.join(", ")}`);
    }
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "every workflow input the contract table gates on exists in that workflow" {
  # A toggle renamed in a workflow and not here would silently make a
  # requirement unconditional - the exact failure this file exists to prevent.
  run node -e '
    const fs = require("fs");
    const root = process.env.REPO_ROOT;
    const contract = require(`${root}/packages/app-tooling/contract.json`);
    const wrong = [];
    for (const req of contract.requirements) {
      if (!req.toggle) continue;
      const [workflow, input] = req.toggle.split(":");
      const text = fs.readFileSync(`${root}/.github/workflows/${workflow}`, "utf8");
      const block = text.split(/^    secrets:$|^    outputs:$/m)[0];
      if (!new RegExp(`^      ${input}:$`, "m").test(block)) {
        wrong.push(`${req.id} gates on ${req.toggle}, which ${workflow} does not declare`);
      }
    }
    if (wrong.length > 0) throw new Error(wrong.join("; "));
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "the contract table agrees with each workflow about that input's default" {
  # `defaultOn` decides whether an absent script is a finding at all. A default
  # flipped in the workflow and not here makes the report wrong in the one
  # direction that matters: silence about a gate that is in fact running.
  run node -e '
    const fs = require("fs");
    const root = process.env.REPO_ROOT;
    const contract = require(`${root}/packages/app-tooling/contract.json`);
    const wrong = [];
    for (const req of contract.requirements) {
      if (!req.toggle) continue;
      const [workflow, input] = req.toggle.split(":");
      const text = fs.readFileSync(`${root}/.github/workflows/${workflow}`, "utf8");
      const after = text.split(new RegExp(`^      ${input}:$`, "m"))[1] ?? "";
      const declared = /^        default: (true|false)$/m.exec(after.split(/^      [a-z]/m)[0]);
      if (!declared) continue;
      const on = declared[1] === "true";
      if (on !== req.defaultOn) {
        wrong.push(`${req.id}: contract says defaultOn=${req.defaultOn}, ${workflow} defaults ${input} to ${declared[1]}`);
      }
    }
    if (wrong.length > 0) throw new Error(wrong.join("; "));
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "every guide anchor the contract table points at exists in the guide" {
  run node -e '
    const fs = require("fs");
    const contract = require(`${process.env.REPO_ROOT}/packages/app-tooling/contract.json`);
    const guide = fs.readFileSync(process.env.GUIDE, "utf8");
    // GitHub derives an anchor by lowercasing a heading, dropping anything but
    // word characters, spaces and hyphens, then replacing EACH remaining space
    // with a hyphen - not each run of them. "The Playwright / export contract"
    // becomes the-playwright--export-contract, with two hyphens where the
    // slash was, and a /\s+/ collapse here would report the guide as linking
    // to an anchor it does not have when in fact it links correctly.
    const anchors = new Set(
      [...guide.matchAll(/^#+ (.+)$/gm)].map(([, h]) =>
        h.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-"),
      ),
    );
    const missing = [...new Set(contract.requirements.map((r) => r.guide))].filter((a) => !anchors.has(a));
    if (missing.length > 0) throw new Error(`contract.json points at anchors the guide does not have: ${missing.join(", ")}`);
  '
  [ "$status" -eq 0 ] || fail "$output"
}

# The same rule through every level of calls, for every complete caller the
# guide shows, fixture or not: scripts/integration/permissions.mjs resolves each
# job's token the way GitHub does and exits 1 naming the job and scope when a
# called job asks for more than its caller grants. The guide's publish-production
# caller once left out the pages and id-token write that its web job's deploy
# asks for, so an app copying it got a run GitHub refused before it started.
@test "every caller the guide shows grants what its called jobs ask for, at every level" {
  require_cmd yq
  dir="$BATS_TEST_TMPDIR/guide/.github/workflows"
  mkdir -p "$dir"
  count="$(grep -c '^```yaml$' "$GUIDE")"
  checked=0
  for n in $(seq 1 "$count"); do
    block="$(guide_yaml_block "$n")"
    grep -q '^jobs:' <<<"$block" || continue
    grep -q 'uses: blinkbitcoin/shared-workflows/\.github/workflows/' <<<"$block" || continue
    printf '%s\n' "$block" > "$dir/block-$n.yml"
    run node "$REPO_ROOT/scripts/integration/permissions.mjs" --caller "$dir/block-$n.yml" \
      --repository "blinkbitcoin/shared-workflows=$REPO_ROOT" --default read
    [ "$status" -eq 0 ] || fail "the guide's yaml block $n: $output"
    checked=$((checked + 1))
  done
  [ "$checked" -ge 10 ] || fail "checked only $checked callers in the guide"
}
