#!/usr/bin/env bats
load test_helper

setup() {
  ACTIONS=("$REPO_ROOT"/.github/actions/*/action.yml)
}

@test "at least the five composite actions exist" {
  count=0
  for a in "${ACTIONS[@]}"; do [ -f "$a" ] && count=$((count + 1)); done
  [ "$count" -ge 5 ]
}

@test "every action declares runs.using: composite" {
  for a in "${ACTIONS[@]}"; do
    using=$(yq -r '.runs.using' "$a")
    [ "$using" = "composite" ]
  done
}

@test "every step has a name" {
  for a in "${ACTIONS[@]}"; do
    missing=$(yq -r '[.runs.steps[] | select(has("name") | not)] | length' "$a")
    [ "$missing" -eq 0 ]
  done
}

@test "every run: step starts with 'bash '" {
  for a in "${ACTIONS[@]}"; do
    bad=$(yq -r '[.runs.steps[] | select(has("run")) | .run | select(test("^bash ") | not)] | length' "$a")
    [ "$bad" -eq 0 ]
  done
}

@test "every input has a description and a default" {
  for a in "${ACTIONS[@]}"; do
    bad=$(yq -r '[(.inputs // {}) | to_entries[] | select((.value.description // "") == "" or (.value | has("default") | not))] | length' "$a")
    [ "$bad" -eq 0 ]
  done
}

# native-key computes cache keys and needs only yq. mise also reads the
# consumer's .mise.toml from the checkout, so an unrestricted install pulled in
# every tool the consumer pins - a PyPI failure installing one of them failed
# an Android build in a step that never uses it.
@test "native-key installs yq and nothing else" {
  a="$REPO_ROOT/.github/actions/native-key/action.yml"
  step='[.runs.steps[] | select((.uses // "") | test("^jdx/mise-action@"))]'
  [ "$(yq -r "$step | length" "$a")" -eq 1 ] || fail "native-key no longer has exactly one mise-action step"
  [ "$(yq -r "$step[0].with.install_args" "$a")" = "yq" ] \
    || fail "native-key's mise-action installs more than yq: install_args is '$(yq -r "$step[0].with.install_args" "$a")'"
}

# A job that does not install (install: 'false') used to restore the pnpm store
# and then save it untouched under the current lockfile's key: after a lockfile
# change, a stale store under the exact key every later job hits. And the key
# hashed '**/pnpm-lock.yaml', which also matched .workflows/'s fixture
# lockfiles, so a fixture change moved every consumer's key.
#
# On a self-hosted runner the store is local, kept warm between jobs and capped
# by scripts/runner/job-cleanup.sh; a cache miss there would upload the whole
# store, other repositories' packages included, so the step skips itself.
@test "setup caches the pnpm store only for a job that installs, keyed on the consumer's own lockfile" {
  a="$REPO_ROOT/.github/actions/setup/action.yml"
  cond="$(yq -r '.runs.steps[] | select(.name == "Resolve pnpm store path") | .if' "$a")"
  [ "$cond" = "inputs.install == 'true'" ] || fail "'Resolve pnpm store path' is not gated on install: if is '$cond'"
  cond="$(yq -r '.runs.steps[] | select(.name == "Cache pnpm store") | .if' "$a")"
  [ "$cond" = "inputs.install == 'true' && runner.environment != 'self-hosted'" ] ||
    fail "'Cache pnpm store' is not gated on install and off self-hosted runners: if is '$cond'"
  key="$(yq -r '.runs.steps[] | select(.name == "Cache pnpm store") | .with.key' "$a")"
  [ "$key" = 'pnpm-${{ runner.os }}-${{ steps.store.outputs.lock-hash }}' ] || fail "unexpected pnpm cache key: $key"
  not_contains "$(cat "$a")" "hashFiles(" || fail "setup hashes files by glob again"
}

# A job skips the mise tools it does not use (skip-tools, and Ruby wherever
# setup-ruby provides it). The skip has to be in the environment before
# mise-action runs, or mise installs the tools anyway; and mise-action's default
# key does not read MISE_DISABLE_TOOLS, so the suffix is what keeps a narrowed
# job's cache entry apart from a full one's.
@test "setup chooses the mise tools to skip before installing, and keys the mise cache on them" {
  a="$REPO_ROOT/.github/actions/setup/action.yml"
  skip_at="$(yq -r '.runs.steps | to_entries[] | select(.value.id == "skip") | .key' "$a")"
  mise_at="$(yq -r '.runs.steps | to_entries[] | select((.value.uses // "") | test("^jdx/mise-action@")) | .key' "$a")"
  [ -n "$skip_at" ] || fail "setup has no step with id: skip"
  [ "$(wc -l <<<"$mise_at" | tr -d ' ')" -eq 1 ] || fail "setup no longer has exactly one mise-action step: $mise_at"
  [ "$skip_at" -lt "$mise_at" ] || fail "the skip step ($skip_at) runs after mise-action ($mise_at)"
  run_line="$(yq -r '.runs.steps[] | select(.id == "skip") | .run' "$a")"
  contains "$run_line" "scripts/ci/mise-skip-tools.sh" || fail "the skip step runs something else: $run_line"
  [ "$(yq -r '.runs.steps[] | select(.id == "skip") | .env.SKIP_TOOLS' "$a")" = '${{ inputs.skip-tools }}' ] \
    || fail "the skip step does not read the skip-tools input"
  [ "$(yq -r '.runs.steps[] | select(.id == "skip") | .env.RUBY_ENABLED' "$a")" = '${{ inputs.ruby-enabled }}' ] \
    || fail "the skip step does not read the ruby-enabled input"
  [ "$(yq -r '.runs.steps[] | select(.id == "skip") | .env.SECURITY_TOOLS' "$a")" = '${{ inputs.security-tools }}' ] \
    || fail "the skip step does not read the security-tools input"
  key="$(yq -r ".runs.steps[$mise_at].with.cache_key" "$a")"
  [ "$key" = '{{default}}${{ steps.skip.outputs.cache-key-suffix }}' ] || fail "unexpected mise cache key: $key"
  [ "$(yq -r '.inputs."skip-tools".default' "$a")" = "" ] || fail "skip-tools must default to nothing skipped"
}

# The security scanners are opt-in: semgrep's pip install alone cost every job
# that never scans about 40 seconds. Off by default, so a new job that forgets
# the input pays nothing, and only a scanning job asks (workflow-shape.bats
# holds which jobs those are).
@test "setup leaves the security scanners out unless security-tools asks for them" {
  a="$REPO_ROOT/.github/actions/setup/action.yml"
  [ "$(yq -r '.inputs."security-tools".default' "$a")" = "false" ] \
    || fail "security-tools must default to 'false', the scanners left out"
  contains "$(yq -r '.inputs."security-tools".description' "$a")" "cache key" \
    || fail "the security-tools description does not say the cache key follows it"
}

# Dependabot's `directory: /` reads .github/workflows/ and a root action.yml
# only, so the pins inside the composite actions were never proposed.
@test "dependabot watches the composite actions' pins as well as the workflows'" {
  cfg="$REPO_ROOT/.github/dependabot.yml"
  dirs="$(yq -r '.updates[] | select(.package-ecosystem == "github-actions") | .directories[]' "$cfg")"
  printf '%s\n' "$dirs" | grep -qx '/' || fail "the workflows are not watched: $dirs"
  printf '%s\n' "$dirs" | grep -qxF '/.github/actions/*' || fail "the composite actions are not watched: $dirs"
}

@test "dependabot proposes a shared npm patch after 1 day and a minor or major after 7, as fixes that release the package" {
  cfg="$REPO_ROOT/.github/dependabot.yml"
  npm='.updates[] | select(.package-ecosystem == "npm")'
  [ "$(yq -r "[$npm] | length" "$cfg")" -eq 1 ] || fail "not exactly one npm entry"
  dir="$(yq -r "$npm | .directory" "$cfg")"
  [ "$dir" = "/packages/app-tooling/sync/dev-dependencies" ] || fail "the npm entry watches $dir"
  [ -f "$REPO_ROOT$dir/package.json" ] || fail "no package.json at $dir"
  [ "$(yq -r "$npm | .cooldown.default-days" "$cfg")" = "7" ] || fail "the npm cooldown is not 7 days"
  [ "$(yq -r "$npm | .cooldown.semver-patch-days" "$cfg")" = "1" ] || fail "the npm patch cooldown is not 1 day"
  [ "$(yq -r "$npm | .commit-message.prefix" "$cfg")" = "fix(app-tooling)" ] \
    || fail "an npm bump must be a fix(app-tooling) commit, or release-please never releases it"
}

@test "maestro restores the CLI everywhere and saves it only when the caller says so" {
  # test-e2e.yml passes save-cache: false off the default branch, whose cache
  # scope its own entries would otherwise crowd; the default keeps every other
  # caller saving as before.
  a="$REPO_ROOT/.github/actions/maestro/action.yml"
  [ "$(yq -r '.inputs."save-cache".default' "$a")" = "true" ] || fail "maestro's save-cache input no longer defaults to 'true'"
  [ "$(yq -r '[.runs.steps[] | select((.uses // "") | test("^actions/cache@"))] | length' "$a")" -eq 0 ] \
    || fail "maestro uses actions/cache, which saves whatever the caller asked"
  restore_key=$(yq -r '.runs.steps[] | select((.uses // "") | test("^actions/cache/restore@")) | .with.key' "$a")
  save=$(yq -r '.runs.steps[] | select((.uses // "") | test("^actions/cache/save@"))' "$a")
  [ -n "$restore_key" ] && [ -n "$save" ] || fail "maestro no longer restores and saves its cache in separate steps"
  [ "$(printf '%s' "$save" | yq -r '.with.key')" = "$restore_key" ] || fail "maestro saves under a different key than it restores"
  contains "$(printf '%s' "$save" | yq -r '.if')" "inputs.save-cache == 'true'" || fail "maestro's save is not gated on save-cache"
  contains "$(printf '%s' "$save" | yq -r '.if')" "cache-hit != 'true'" || fail "maestro's save runs on an exact hit too"
}
