#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/run-stories.sh: one machine's part of the user stories, through a fake pnpm
# that records how story-contract was called.
load test_helper

setup() {
  require_cmd jq
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/app" WORKING_DIRECTORY=.
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out"
  mkdir -p "$GITHUB_WORKSPACE" "$WORKFLOWS_OUT"
  unset ANDROID_SERIAL GITHUB_ACTIONS STORIES_SHARD STORIES_PHONE STORIES_WITHOUT STORIES_SECRETS STORIES_SERVICES_SCRIPT STORIES_OUT STORIES_RECORD STORIES_JEST_CACHE
  export STORIES_ADAPTER=jest STORIES_SIZE=full STORIES_CONFIG=stories/c.mts
  RESULTS="$WORKFLOWS_OUT/forensics/stories"
  stub_cmd pnpm 'exit "${STORIES_STATUS:-0}"'
}

stories() { run bash "$REPO_ROOT/scripts/e2e/run-stories.sh" "$@"; }
# What the fake story-contract is told to write its reports to.
REPORTS='for word; do [ "${last:-}" != --reports ] || reports="$word"; last="$word"; done' 
part() { jq -r "$1" "$RESULTS/part.json"; }

@test "Jest: runs its part as its phone, and says what it was" {
  STORIES_PHONE=ios STORIES_SHARD=2/4 stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" "exec story-contract run --config stories/c.mts --shard 2/4 --reports " \
    || fail "pnpm: $(stub_calls pnpm)"
  contains "$(stub_calls pnpm)" " --jest --phone ios" || fail "pnpm: $(stub_calls pnpm)"
  [ "$(part '[.adapter, .phone, .shard, .state, (.down | length | tostring)] | join(" ")')" = "jest ios 2/4 finished 0" ] \
    || fail "$(cat "$RESULTS/part.json")"
  traced "$output" "Stories (jest, ios, 2/4)"
}

@test "the browser keeps its pictures, and a smoke run asks for the smoke set" {
  STORIES_ADAPTER=browser STORIES_SIZE=smoke stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" " --web --shots --smoke" || fail "pnpm: $(stub_calls pnpm)"
}

# An app cloned as a job's checkout is, one commit deep, and the commit the record is of.
shallow_app() {
  local origin="$BATS_TEST_TMPDIR/origin"
  git init -q -b main "$origin"
  git -C "$origin" config uploadpack.allowReachableSHA1InWant true
  for at in 1 2; do
    git -C "$origin" -c user.name=a -c user.email=a@example.com commit -q --allow-empty -m "$at"
  done
  rm -r "$GITHUB_WORKSPACE"
  git clone -q --depth=1 "file://$origin" "$GITHUB_WORKSPACE"
  COMMIT="$(git -C "$origin" rev-parse HEAD~1)"
  export STORIES_RECORD="$BATS_TEST_TMPDIR/files-run.json" STORIES_SIZE=affected
}

@test "affected: fetches the recorded commit, and hands the record over" {
  shallow_app
  printf '{"commit":"%s"}' "$COMMIT" >"$STORIES_RECORD"
  ! git -C "$GITHUB_WORKSPACE" cat-file -e "$COMMIT" 2>/dev/null || fail "the checkout is not shallow"
  stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  git -C "$GITHUB_WORKSPACE" cat-file -e "$COMMIT" || fail "the commit was not fetched: $output"
  contains "$(stub_calls pnpm)" " --jest --affected $STORIES_RECORD" || fail "pnpm: $(stub_calls pnpm)"
  # A second machine step, with the commit there, asks nothing of the remote.
  git -C "$GITHUB_WORKSPACE" remote remove origin
  stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "could not be fetched" || fail "$output"
}

@test "affected: a commit that cannot be had, or no record, still runs the stories" {
  shallow_app
  printf '{"commit":"%s"}' "$(printf 'd%.0s' {1..40})" >"$STORIES_RECORD"
  stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "could not be fetched" || fail "$output"
  for record in '{"commit":"--upload-pack=x"}' '{' none; do
    printf '%s' "$record" >"$STORIES_RECORD"
    [ "$record" != none ] || rm "$STORIES_RECORD"
    stories
    [ "$status" -eq 0 ] || fail "$record exited $status: $output"
    not_contains "$output" "could not be fetched" || fail "$record was handed to git: $output"
    contains "$(stub_calls pnpm)" " --affected $STORIES_RECORD" || fail "pnpm: $(stub_calls pnpm)"
  done
}

@test "affected: without the record's path it fails, naming it" {
  STORIES_SIZE=affected stories
  [ "$status" -ne 0 ] || fail "passed: $output"
  contains "$output" "STORIES_RECORD" || fail "$output"
}

@test "a recorded run asks for the record beside the report" {
  STORIES_SIZE=record stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" " --jest --record" || fail "pnpm: $(stub_calls pnpm)"
}

@test "the emulator is the one that is up, or the one the runner names" {
  STORIES_ADAPTER=emulator STORIES_WITHOUT="credentials:a backend:b" stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" " --without credentials:a --without backend:b" || fail "pnpm: $(stub_calls pnpm)"
  STORIES_ADAPTER=emulator ANDROID_SERIAL=emulator-5556 stories
  contains "$(stub_calls pnpm)" "--device emulator-5556" || fail "pnpm: $(stub_calls pnpm)"
}

@test "the secrets reach the stories, and are masked in a job's log" {
  stub_cmd pnpm 'printf "%s\n" "$PAY_KEY" >"$WORKFLOWS_OUT/key"'
  STORIES_SECRETS=$'PAY_KEY=a=b c d e f\n\nOTHER=x1234567' GITHUB_ACTIONS=true stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$WORKFLOWS_OUT/key")" = "a=b c d e f" ] || fail "got: $(cat "$WORKFLOWS_OUT/key")"
  contains "$output" "::add-mask::a=b c d e f" || fail "not masked: $output"
  STORIES_SECRETS=$'OTHER=unseen-value' stories
  not_contains "$output" "unseen" || fail "printed outside a job: $output"
}

@test "no secret is in what is left behind, however a report or an address writes it" {
  stub_cmd pnpm "$REPORTS"'
    mkdir -p "$reports/red"
    jq -n --arg said "refused $PAY_KEY" "{reason: \$said}" >"$reports/run-jest.json"
    printf "%s\n%s\nstays" "$PAY_KEY" "$LONGER" >"$reports/red/log.txt"
    exit 1'
  printf 'echo "GET /ping?key=$(jq -rn "env.PAY_KEY | @uri"): 503"; exit 1\n' >"$GITHUB_WORKSPACE/services.sh"
  export STORIES_SECRETS=$'PAY_KEY=a "quoted" key\nLONGER=a "quoted" key and more'
  stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [ "$(jq -r .reason "$RESULTS/run-jest.json")" = "refused ***" ] || fail "$(cat "$RESULTS/run-jest.json")"
  [ "$(cat "$RESULTS/red/log.txt")" = $'***\n***\nstays' ] || fail "$(cat "$RESULTS/red/log.txt")"
  STORIES_SERVICES_SCRIPT=services.sh stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [ "$(part '.down[0]')" = "GET /ping?key=***: 503" ] || fail "$(cat "$RESULTS/part.json")"
}

@test "reports the secrets cannot be taken out of are not kept" {
  stub_cmd pnpm "$REPORTS"'
    printf "%s" "$PAY_KEY" >"$reports/run-jest.json"'
  stub_cmd perl 'exit 1'
  STORIES_SECRETS=PAY_KEY=not-a-real-key stories
  contains "$output" "the reports are not kept" || fail "$output"
  [ ! -e "$RESULTS/run-jest.json" ] || fail "kept: $(cat "$RESULTS/run-jest.json")"
}

@test "Jest is told where to keep what it compiled, and another adapter is not" {
  export STORIES_JEST_CACHE="$BATS_TEST_TMPDIR/compiled"
  mkdir -p "$STORIES_JEST_CACHE"; echo "module.exports = 1" >"$STORIES_JEST_CACHE/a.js"
  STORIES_SECRETS=PAY_KEY=not-a-real-key stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" " --jest --cache $STORIES_JEST_CACHE" || fail "pnpm: $(stub_calls pnpm)"
  [ -f "$STORIES_JEST_CACHE/a.js" ] || fail "what holds no secret was not kept: $output"
  STORIES_ADAPTER=browser stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$(stub_calls pnpm | tail -1)" "--cache" || fail "pnpm: $(stub_calls pnpm)"
}

@test "what Jest compiled is not kept with a secret written into it" {
  export STORIES_JEST_CACHE="$BATS_TEST_TMPDIR/compiled"
  mkdir -p "$STORIES_JEST_CACHE/ab"; echo 'pay("not-a-real-key");' >"$STORIES_JEST_CACHE/ab/a.js"
  STORIES_SECRETS=PAY_KEY=not-a-real-key stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$STORIES_JEST_CACHE" ] || fail "kept: $(find "$STORIES_JEST_CACHE")"
  contains "$output" "what Jest compiled is not kept" || fail "$output"
  not_contains "$output" "not-a-real-key" || fail "the secret is in the log: $output"
}

@test "a secret that is empty, or too short to take out of a report, fails by its name" {
  STORIES_SECRETS=PAY_KEY= stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "PAY_KEY in stories-secrets is empty" || fail "$output"
  STORIES_SECRETS=MODE=q7 stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "MODE in stories-secrets is shorter than 8 characters" || fail "$output"
  not_contains "$output" "q7" || fail "printed it: $output"
}

@test "begin says which part the machine is given, needing none of what its setup brings" {
  unset STORIES_SIZE STORIES_CONFIG
  STORIES_PHONE=ios STORIES_SHARD=2/4 stories begin
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(part '[.phone, .shard, .state] | join(" ")')" = "ios 2/4 given" ] || fail "$(cat "$RESULTS/part.json")"
  [ -z "$(stub_calls pnpm)" ] || fail "ran: $(stub_calls pnpm)"
  stories start
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "usage: run-stories.sh [begin]" || fail "$output"
}

@test "a secret that is not there is passed over where its stories are left out, and the others are given" {
  STORIES_WITHOUT=credentials:payments STORIES_SECRETS=$'PAY_KEY=\nMAP_KEY=not-a-real-key' stories
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(stub_calls pnpm)" "--without credentials:payments" || fail "pnpm: $(stub_calls pnpm)"
}

@test "a line of secrets that is no NAME=value fails without printing it" {
  STORIES_SECRETS="just-a-key" stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "is not NAME=value" || fail "$output"
  not_contains "$output" "just-a-key" || fail "printed it: $output"
}

@test "a red run fails with the run's status, and asks whether the services still answer" {
  printf 'echo asked >>"$WORKFLOWS_OUT/asked"\n' >"$GITHUB_WORKSPACE/services.sh"
  STORIES_STATUS=1 STORIES_SERVICES_SCRIPT=services.sh stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [ "$(grep -c asked "$WORKFLOWS_OUT/asked")" -eq 2 ] || fail "asked: $(cat "$WORKFLOWS_OUT/asked")"
  [ "$(part '.down | length')" -eq 0 ] || fail "$(cat "$RESULTS/part.json")"
}

@test "a service that is down before the stories stops them, and is named" {
  printf 'echo "The payment network does not answer"; exit 1\n' >"$GITHUB_WORKSPACE/services.sh"
  STORIES_SERVICES_SCRIPT=services.sh stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "no story ran, for what they need does not answer: The payment network" || fail "$output"
  [ -z "$(stub_calls pnpm)" ] || fail "ran anyway: $(stub_calls pnpm)"
  [ "$(part '.state + ": " + .down[0]')" = "not-run: The payment network does not answer" ] || fail "$(cat "$RESULTS/part.json")"
}

@test "a service that goes down during the run is named beside the reds" {
  printf '[ -e up ] && { rm up; exit 0; }\nexit 1\n' >"$GITHUB_WORKSPACE/services.sh"
  touch "$GITHUB_WORKSPACE/up"
  STORIES_STATUS=1 STORIES_SERVICES_SCRIPT=services.sh stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "stopped answering during the run: services.sh failed and named no service" || fail "$output"
  [ "$(part '.down[0]')" = "services.sh failed and named no service" ] || fail "$(cat "$RESULTS/part.json")"
}

@test "a services script that is not there fails as that, not as an outage" {
  STORIES_SERVICES_SCRIPT=gone.sh stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "STORIES_SERVICES_SCRIPT points at a missing file" || fail "$output"
}

@test "an adapter or a size it does not know, or none at all, fails" {
  STORIES_ADAPTER=simulator stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "jest, browser or emulator" || fail "$output"
  STORIES_SIZE=none stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "smoke or full" || fail "$output"
  STORIES_CONFIG="" stories
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  contains "$output" "STORIES_CONFIG" || fail "$output"
}
