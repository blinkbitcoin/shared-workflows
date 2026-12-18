#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/emulator-port.sh: the Android job's emulator console port and
# virtual device name, published for both android-emulator-runner steps. A
# self-hosted Linux runner's .env sets WORKFLOWS_EMULATOR_PORT (5554, 5556,
# 5558, ...), so two runners on one machine boot two emulators side by side;
# a GitHub-hosted runner sets nothing and keeps 5554 and the action's own
# device name, `test`. On a self-hosted runner the device also carries a short
# hash of the AVD cache key (`test-<port>-<8 hex>`): the runners serve every
# app, and apps with different keys taking turns on one runner would
# otherwise delete and rebake the one device on every switch. Covered here:
# the default, an empty value, a runner's own port and the name it gives, a
# leading zero, the self-hosted name and its key, the refusals (not a number,
# odd, below and above the action's range, a self-hosted runner without the
# key), that a refusal publishes nothing, and standard output as the channel
# when there is no GITHUB_OUTPUT.

load test_helper

setup() {
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"
  : > "$GITHUB_OUTPUT"
  export GITHUB_OUTPUT
  unset WORKFLOWS_EMULATOR_PORT RUNNER_ENVIRONMENT WORKFLOWS_AVD_KEY
  # Two AVD cache keys as test-e2e.yml builds them, held in names gitleaks'
  # generic-api-key rule does not read as a credential's.
  cache_v1=avd-v1-37.0-x86_64-default-hidedialogs
  cache_v2=avd-v2-37.0-x86_64-default-hidedialogs
}

@test "without WORKFLOWS_EMULATOR_PORT the port is 5554 and the device the action's own 'test'" {
  # A GitHub-hosted runner: the same port and device name the action used
  # before, so its cached virtual device still matches.
  run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  run cat "$GITHUB_OUTPUT"
  [ "$output" = "port=5554
avd-name=test" ] || fail "wrong output: $output"
}

@test "an empty WORKFLOWS_EMULATOR_PORT takes the default rather than being refused" {
  WORKFLOWS_EMULATOR_PORT="" run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "an empty value must take the default: $status $output"
  run cat "$GITHUB_OUTPUT"
  [ "$output" = "port=5554
avd-name=test" ] || fail "wrong output: $output"
}

@test "a runner's own port is published with a device name of its own" {
  # The action keeps every device under ~/.android/avd whatever
  # ANDROID_AVD_HOME says, so two runners of one user would share `test` and
  # the second emulator would refuse it. The port is unique on the machine.
  WORKFLOWS_EMULATOR_PORT=5556 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  run cat "$GITHUB_OUTPUT"
  [ "$output" = "port=5556
avd-name=test-5556" ] || fail "wrong output: $output"
  contains "$(WORKFLOWS_EMULATOR_PORT=5556 bash "$REPO_ROOT/scripts/e2e/emulator-port.sh" 2>&1 >/dev/null)" "5556" ||
    fail "the port is not logged"
}

@test "on a self-hosted runner the device is named by the port and a short hash of the AVD cache key" {
  # sha256 of the key: 2dc5c61b... for v1, 3a190e99... for v2. Two apps with
  # different keys on one runner get a device each and keep both warm.
  export RUNNER_ENVIRONMENT=self-hosted
  export WORKFLOWS_AVD_KEY="$cache_v1"
  WORKFLOWS_EMULATOR_PORT=5556 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "port=5556
avd-name=test-5556-2dc5c61b" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  contains "$output" "virtual device test-5556-2dc5c61b" || fail "the name is not logged: $output"
  : > "$GITHUB_OUTPUT"
  export WORKFLOWS_AVD_KEY="$cache_v2"
  run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  # 5554 too: the hosted `test` is a cache's name, not a self-hosted device's.
  [ "$(cat "$GITHUB_OUTPUT")" = "port=5554
avd-name=test-5554-3a190e99" ] || fail "wrong output for another key at 5554: $(cat "$GITHUB_OUTPUT")"
}

@test "a GitHub-hosted runner keeps 'test' whatever the key, so its cached device still matches" {
  export RUNNER_ENVIRONMENT=github-hosted
  export WORKFLOWS_AVD_KEY="$cache_v1"
  run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$GITHUB_OUTPUT")" = "port=5554
avd-name=test" ] || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "a self-hosted runner without the AVD cache key is refused, naming it" {
  RUNNER_ENVIRONMENT=self-hosted WORKFLOWS_EMULATOR_PORT=5556 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::" && contains "$output" "WORKFLOWS_AVD_KEY" || fail "the refusal does not name the key: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a name was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "every even port of the action's range is accepted, sixteen runners at a spacing of 2" {
  # One child shell runs the sixteen, so bats traps no loop in the test body.
  run bash -c 'accepted=""
    for runner in $(seq 0 15); do
      port=$((5554 + 2 * runner))
      out="$2/out-$port"
      : >"$out"
      GITHUB_OUTPUT="$out" WORKFLOWS_EMULATOR_PORT=$port bash "$1" >/dev/null 2>&1 &&
        grep -qx "port=$port" "$out" && accepted="$accepted $port"
    done
    printf "%s\n" "${accepted# }"' _ "$REPO_ROOT/scripts/e2e/emulator-port.sh" "$BATS_TEST_TMPDIR"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "5554 5556 5558 5560 5562 5564 5566 5568 5570 5572 5574 5576 5578 5580 5582 5584" ] ||
    fail "accepted only: $output"
}

@test "the top of the action's range is accepted" {
  WORKFLOWS_EMULATOR_PORT=5584 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "5584 is in range: $status $output"
  grep -qx "port=5584" "$GITHUB_OUTPUT" || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "a leading zero is read as decimal, not octal" {
  # Bash reads 05556 as octal (and 05584 not at all); the port is a decimal.
  WORKFLOWS_EMULATOR_PORT=05556 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx "port=5556" "$GITHUB_OUTPUT" || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
  grep -qx "avd-name=test-5556" "$GITHUB_OUTPUT" || fail "wrong output: $(cat "$GITHUB_OUTPUT")"
}

@test "a port that is not a number is refused, naming the variable" {
  WORKFLOWS_EMULATOR_PORT=port5556 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::WORKFLOWS_EMULATOR_PORT must be a non-negative integer (got 'port5556')" ||
    fail "the refusal does not name the variable: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a port was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "an odd port is refused, because the console port is even and adb takes the next" {
  WORKFLOWS_EMULATOR_PORT=5555 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::WORKFLOWS_EMULATOR_PORT is 5555, an odd number" ||
    fail "the refusal does not say why: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a port was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "a port below the emulator's range is refused" {
  WORKFLOWS_EMULATOR_PORT=5552 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::WORKFLOWS_EMULATOR_PORT is 5552, outside 5554 to 5584" ||
    fail "the refusal does not name the range: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a port was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "a port above the action's range is refused" {
  # android-emulator-runner refuses anything past 5584 itself, later and
  # without saying where the port came from.
  WORKFLOWS_EMULATOR_PORT=5586 run bash "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::WORKFLOWS_EMULATOR_PORT is 5586, outside 5554 to 5584" ||
    fail "the refusal does not name the range: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "a port was published after a refusal: $(cat "$GITHUB_OUTPUT")"
}

@test "without GITHUB_OUTPUT the port and name are printed on standard output" {
  unset GITHUB_OUTPUT
  WORKFLOWS_EMULATOR_PORT=5558 run bash -c 'bash "$1" 2>/dev/null' _ "$REPO_ROOT/scripts/e2e/emulator-port.sh"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "port=5558
avd-name=test-5558" ] || fail "expected both on standard output: $output"
}
