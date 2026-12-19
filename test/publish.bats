#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/ota/publish.sh: exporting and publishing an update with the pinned
# eoas (3.x runs `expo export` itself), to a channel at a rollout percentage.
# Covers the flags eoas 3.2.8 defines (--nonInteractive, --disableRepositoryCheck,
# a relative --outputDir, --packageRunner "pnpm exec", --emitMetadata) and none it
# does not (--input-dir, --skip-bundler, --non-interactive); the rollout, 100
# passing no flag and 1-99 passing --rollout-percentage; the token; where it
# runs; the OTA_ENABLED guard; and every way it refuses: no npx, no node, a
# missing channel or rollout, an unpinned CLI, a rollout that is not an
# integer from 1 to 100 (0 and 101 included), an output directory that is the
# consumer root, a working directory that does not exist, and a failing CLI.
load test_helper

setup() {
  ROOT="$BATS_TEST_TMPDIR/app"
  mkdir -p "$ROOT"
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR" WORKING_DIRECTORY=app
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out" RUNNER_TEMP="$BATS_TEST_TMPDIR/tmp"
  export WORKFLOWS_OTA_DIR="$BATS_TEST_TMPDIR/tmp/ota" WORKFLOWS_ASSETS_DIR="$BATS_TEST_TMPDIR/assets"
  mkdir -p "$RUNNER_TEMP"
  unset GITHUB_ENV OTA_ENABLED OTA_CLI_VERSION OTA_PUBLISH_TOKEN EXPO_TOKEN
  # The fake eoas: npx records its arguments one per line, the token, the
  # working directory and CI, and exits with $WORKFLOWS_TEST_NPX_STATUS.
  stub_cmd npx '
printf "%s\n" "$@" > "$BATS_TEST_TMPDIR/npx.argv"
printf "EXPO_TOKEN=%s\ncwd=%s\nCI=%s\n" "${EXPO_TOKEN-}" "$PWD" "${CI-}" > "$BATS_TEST_TMPDIR/npx.env"
exit "${WORKFLOWS_TEST_NPX_STATUS:-0}"'
}

publish() { run bash "$REPO_ROOT/scripts/ota/publish.sh" "$@"; }
argv() { cat "$BATS_TEST_TMPDIR/npx.argv" 2>/dev/null; }
# has_arg FLAG [VALUE] - FLAG is in the recorded argv, followed by VALUE when given.
has_arg() {
  local prev="" a
  while IFS= read -r a; do
    if [ $# -eq 1 ] && [ "$a" = "$1" ]; then return 0; fi
    if [ $# -eq 2 ] && [ "$prev" = "$1" ] && [ "$a" = "$2" ]; then return 0; fi
    prev="$a"
  done < "$BATS_TEST_TMPDIR/npx.argv"
  return 1
}

@test "publish runs the pinned eoas with the flags eoas 3.2.8 defines, and the token" {
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 OTA_PUBLISH_TOKEN=tok-123 publish beta 25
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(argv | head -3 | tr '\n' ' ')" = "--yes eoas@3.2.8 publish " ] || fail "the CLI is not pinned: $(argv)"
  has_arg --branch beta || fail "wrong channel: $(argv)"
  has_arg --rollout-percentage 25 || fail "wrong rollout: $(argv)"
  has_arg --nonInteractive || fail "not non-interactive: $(argv)"
  has_arg --disableRepositoryCheck || fail "a dirty checkout would abort the publish: $(argv)"
  has_arg --packageRunner "pnpm exec" || fail "expo is not run through pnpm exec: $(argv)"
  has_arg --emitMetadata || fail "no update metadata for the smoke check: $(argv)"
  has_arg --outputDir ../tmp/ota || fail "the output directory is not WORKFLOWS_OTA_DIR relative to the consumer root: $(argv)"
  for gone in --input-dir --skip-bundler --non-interactive; do
    ! has_arg "$gone" || fail "passed $gone, which eoas 3.2.8 does not define: $(argv)"
  done
  grep -qx 'EXPO_TOKEN=tok-123' "$BATS_TEST_TMPDIR/npx.env" || fail "OTA_PUBLISH_TOKEN never reached the CLI: $(cat "$BATS_TEST_TMPDIR/npx.env")"
  grep -qx 'CI=1' "$BATS_TEST_TMPDIR/npx.env" || fail "CI is not set for the CLI: $(cat "$BATS_TEST_TMPDIR/npx.env")"
  traced "$output" "Publish OTA update" || fail "the publish is not a timed group: $output"
}

@test "a rollout of 100 passes no --rollout-percentage, which is eoas's full rollout" {
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 100
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! has_arg --rollout-percentage || fail "passed a percentage for a full rollout: $(argv)"
  contains "$output" "publishing to beta at 100%" || fail "unexpected message: $output"
}

@test "every rollout from 1 to 99 is passed as --rollout-percentage, a leading zero read as decimal" {
  for r in 1 50 99 08; do
    OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta "$r"
    [ "$status" -eq 0 ] || fail "rejected the rollout $r: $output"
    has_arg --rollout-percentage "$((10#$r))" || fail "did not publish at $r: $(argv)"
  done
}

@test "a rollout outside 1-100 or not an integer is refused with the fix, before anything is published" {
  for r in 0 101 10.5 abc -1; do
    rm -f "$BATS_TEST_TMPDIR/npx.argv"
    OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta "$r"
    [ "$status" -eq 1 ] || fail "accepted the rollout '$r': $output"
    contains "$output" "rollout must be an integer from 1 to 100 (got '$r')" || fail "unexpected message for '$r': $output"
    contains "$output" "Fix: pass rollout: 100 for every device, or 1-99 for a staged rollout" || fail "no fix for '$r': $output"
    [ ! -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "published despite the rollout '$r': $(argv)"
  done
}

@test "publish without a token still runs, and says so" {
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 100
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "OTA_PUBLISH_TOKEN is not set" || fail "unexpected message: $output"
  grep -qx 'EXPO_TOKEN=' "$BATS_TEST_TMPDIR/npx.env" || fail "an empty token was invented: $(cat "$BATS_TEST_TMPDIR/npx.env")"
}

@test "publish is a no-op unless OTA_ENABLED is exactly true" {
  OTA_CLI_VERSION=3.2.8 publish beta 100
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  OTA_ENABLED=yes OTA_CLI_VERSION=3.2.8 publish beta 100
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "published with OTA_ENABLED not true: $(argv)"
}

# Never publish from an unpinned CLI: the update format can change between runs.
@test "publish without a pinned CLI version is fatal" {
  OTA_ENABLED=true publish beta 100
  [ "$status" -eq 1 ] || fail "published from an unpinned CLI: $output"
  contains "$output" "::error::missing required environment variable: OTA_CLI_VERSION (the pinned eoas version - never publish from an unpinned CLI)" || fail "unexpected message: $output"
}

@test "a missing channel or rollout is fatal, with the usage" {
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish
  [ "$status" -ne 0 ] || fail "published without a channel: $output"
  contains "$output" "usage: publish.sh CHANNEL ROLLOUT" || fail "no usage for a missing channel: $output"
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta
  [ "$status" -ne 0 ] || fail "published without a rollout: $output"
  contains "$output" "usage: publish.sh CHANNEL ROLLOUT" || fail "no usage for a missing rollout: $output"
  [ ! -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "published despite a missing argument"
}

@test "publish runs from the consumer's working directory" {
  OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 10
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  root="$(cd "$ROOT" && pwd -P)"
  grep -qx "cwd=$root" "$BATS_TEST_TMPDIR/npx.env" || fail "did not publish from the consumer root: $(cat "$BATS_TEST_TMPDIR/npx.env")"
}

@test "an output directory that is the consumer root is fatal, since eoas empties it" {
  WORKFLOWS_OTA_DIR="$ROOT" OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 10
  [ "$status" -eq 1 ] || fail "published into the consumer root: $output"
  contains "$output" "is the consumer root itself" || fail "unexpected message: $output"
  [ ! -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "published anyway: $(argv)"
}

@test "a working directory that does not exist is fatal before anything is published" {
  WORKING_DIRECTORY=missing OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 10
  [ "$status" -ne 0 ] || fail "published from a working directory that does not exist: $output"
  [ ! -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "published anyway: $(argv)"
}

@test "a failing publish is fatal" {
  WORKFLOWS_TEST_NPX_STATUS=1 OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 10
  [ "$status" -ne 0 ] || fail "a failed publish was ignored: $output"
  [ -e "$BATS_TEST_TMPDIR/npx.argv" ] || fail "the CLI never ran"
}

@test "without npx or node on PATH it is fatal, and names the command" {
  # A PATH of links to exactly what the script runs before its command check, so
  # an npx or node installed on this machine cannot satisfy the lookup.
  local missing c p dir
  for missing in npx node; do
    dir="$BATS_TEST_TMPDIR/no-$missing"
    mkdir -p "$dir"
    for c in bash dirname mkdir npx node; do
      [ "$c" != "$missing" ] || continue
      p="$(command -v "$c")" && ln -sf "$p" "$dir/$c"
    done
    PATH="$dir" OTA_ENABLED=true OTA_CLI_VERSION=3.2.8 publish beta 10
    [ "$status" -ne 0 ] || fail "ran without $missing: $output"
    contains "$output" "missing command: $missing" || fail "unexpected message without $missing: $output"
  done
}
