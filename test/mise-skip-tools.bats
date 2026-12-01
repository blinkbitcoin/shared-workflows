#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/ci/mise-skip-tools.sh: the `setup` composite action leaves the tools a
# job does not use out of mise. It publishes MISE_DISABLE_TOOLS for the rest of
# the job and a cache-key suffix for mise-action, whose default key does not
# read that variable.
#
# Covers: the security scanners left out by default and kept with
# SECURITY_TOOLS=true; nothing skipped publishing no variable and an empty
# suffix (the key unchanged); a list published comma-separated, sorted and
# without repeats, whatever order or spacing the caller wrote it in, beside the
# scanners; ruby-enabled adding ruby, once, and only when it is 'true'; a
# security-tools other than 'true' or 'false' being fatal; a name that is not a
# tool name being fatal with nothing published, including a `*` that must not
# expand against files; real mise leaving out the scanners an app keys and
# skipping nothing for an app without them; and stdout when there is no $GITHUB_OUTPUT.

load test_helper

setup() {
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  GITHUB_ENV="$BATS_TEST_TMPDIR/env"
  : > "$GITHUB_OUTPUT"
  : > "$GITHUB_ENV"
  export GITHUB_OUTPUT GITHUB_ENV
  unset SKIP_TOOLS RUBY_ENABLED SECURITY_TOOLS MISE_DISABLE_TOOLS
}

script() { run bash "$REPO_ROOT/scripts/ci/mise-skip-tools.sh"; }

# Sorted as `env LC_ALL=C sort` sorts them, as the script publishes them.
scanners="osv-scanner,pypi:mobsfscan,semgrep"

@test "by default the security scanners are left out" {
  script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=$scanners" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-osv-scanner-pypi:mobsfscan-semgrep" ] \
    || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "security-tools 'false' leaves the scanners out, as the default does" {
  SECURITY_TOOLS=false script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=$scanners" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
}

@test "skip-tools still works beside the left-out scanners, sorted in among them" {
  SKIP_TOOLS="java ruby" script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=java,osv-scanner,pypi:mobsfscan,ruby,semgrep" ] \
    || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-java-osv-scanner-pypi:mobsfscan-ruby-semgrep" ] \
    || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "security-tools other than 'true' or 'false' is fatal and publishes nothing" {
  for bad in "yes" "TRUE" "1"; do
    : > "$GITHUB_OUTPUT"
    SECURITY_TOOLS="$bad" script
    [ "$status" -ne 0 ] || fail "'$bad' was accepted: $output"
    contains "$output" "security-tools is \"$bad\"" || fail "the error does not name '$bad': $output"
    [ ! -s "$GITHUB_ENV" ] || fail "'$bad' published a variable: $(cat "$GITHUB_ENV")"
    [ ! -s "$GITHUB_OUTPUT" ] || fail "'$bad' published an output: $(cat "$GITHUB_OUTPUT")"
  done
}

# Real mise over a throwaway app: the names must be the [tools] keys an app
# writes, or mise matches nothing and installs the scanners anyway, and a name
# the app does not have must skip nothing. (pypi:mobsfscan is held by the
# default case's exact list: a mise older than its pypi backend cannot read it.)
mise_lists() {
  local app="$1" disabled
  disabled="$(sed -n 's/^MISE_DISABLE_TOOLS=//p' "$GITHUB_ENV")"
  (cd "$app" && MISE_DISABLE_TOOLS="$disabled" MISE_TRUSTED_CONFIG_PATHS="$app" \
    MISE_GLOBAL_CONFIG_FILE="$BATS_TEST_TMPDIR/no-global.toml" \
    mise ls --current --no-header 2>/dev/null | awk '{print $1}' | tr '\n' ' ')
}

@test "mise leaves out the scanners an app's .mise.toml keys, unless the job asks" {
  require_cmd mise
  app="$BATS_TEST_TMPDIR/app"
  mkdir -p "$app"
  printf '[tools]\nyq = "4.53.6"\nosv-scanner = "2.6.0"\nsemgrep = "1.177.0"\n' > "$app/.mise.toml"
  script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(mise_lists "$app")" = "yq " ] || fail "by default mise lists: $(mise_lists "$app")"
  : > "$GITHUB_ENV"
  SECURITY_TOOLS=true script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(mise_lists "$app")" = "osv-scanner semgrep yq " ] || fail "with security-tools mise lists: $(mise_lists "$app")"
}

# An app without the scanners in its .mise.toml: mise skips nothing for a name
# it does not have, so the job installs exactly what the file lists.
@test "an app without the scanners installs everything else, nothing missing" {
  require_cmd mise
  app="$BATS_TEST_TMPDIR/app"
  mkdir -p "$app"
  printf '[tools]\nyq = "4.53.6"\n' > "$app/.mise.toml"
  script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(mise_lists "$app")" = "yq " ] || fail "mise lists '$(mise_lists "$app")' for an app with only yq"
}

@test "security-tools 'true' with nothing skipped publishes no variable and an empty suffix" {
  SECURITY_TOOLS=true script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -s "$GITHUB_ENV" ] || fail "it published a variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "skipped tools are published comma-separated, with the matching suffix" {
  SECURITY_TOOLS=true SKIP_TOOLS="java ruby" script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=java,ruby" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-java-ruby" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  contains "$output" "java,ruby" || fail "the log does not say what was skipped: $output"
}

# The same set must always make the same cache key.
@test "order, repeats and spacing do not change what is published" {
  SECURITY_TOOLS=true SKIP_TOOLS=$'  ruby\tjava   ruby java ' script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=java,ruby" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-java-ruby" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "ruby-enabled adds ruby, because setup-ruby provides it" {
  SECURITY_TOOLS=true RUBY_ENABLED=true script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=ruby" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-ruby" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "ruby-enabled and a listed ruby skip it once" {
  SECURITY_TOOLS=true SKIP_TOOLS="ruby java" RUBY_ENABLED=true script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=java,ruby" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
}

@test "ruby-enabled other than 'true' adds nothing" {
  SECURITY_TOOLS=true SKIP_TOOLS="java" RUBY_ENABLED=false script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_ENV")" = "MISE_DISABLE_TOOLS=java" ] || fail "wrong variable: $(cat "$GITHUB_ENV")"
  [ "$(cat "$GITHUB_OUTPUT")" = "cache-key-suffix=-without-java" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "a name that is not a tool name is fatal and publishes nothing" {
  for bad in "Java" "java,ruby" "-java" "java/ruby"; do
    : > "$GITHUB_OUTPUT"
    SKIP_TOOLS="ruby $bad" script
    [ "$status" -ne 0 ] || fail "'$bad' was accepted: $output"
    contains "$output" "$bad" || fail "the error does not name '$bad': $output"
    [ ! -s "$GITHUB_ENV" ] || fail "'$bad' published a variable: $(cat "$GITHUB_ENV")"
    [ ! -s "$GITHUB_OUTPUT" ] || fail "'$bad' published an output: $(cat "$GITHUB_OUTPUT")"
  done
}

# An unquoted `for name in $SKIP_TOOLS` would expand `*` to these files, which
# are valid tool names, and skip them.
@test "a * is refused, not expanded against the working directory" {
  mkdir -p "$BATS_TEST_TMPDIR/work"
  touch "$BATS_TEST_TMPDIR/work/java" "$BATS_TEST_TMPDIR/work/node"
  cd "$BATS_TEST_TMPDIR/work"
  SKIP_TOOLS="*" script
  [ "$status" -ne 0 ] || fail "'*' was accepted: $output"
  [ ! -s "$GITHUB_ENV" ] || fail "'*' expanded and published: $(cat "$GITHUB_ENV")"
}

@test "without GITHUB_OUTPUT the suffix is printed on stdout" {
  unset GITHUB_OUTPUT GITHUB_ENV
  SECURITY_TOOLS=true SKIP_TOOLS="java" script
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "cache-key-suffix=-without-java" || fail "the suffix is not on stdout: $output"
}
