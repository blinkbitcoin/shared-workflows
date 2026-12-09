#!/usr/bin/env bats
# scripts/runner/adapters/host.sh - the host adapter host-setup.sh sources:
# RUNNER_COUNT runners directly on the Mac. Each case sources it in a fresh
# bash, after the two libraries host-setup.sh sources first, and calls its
# functions as host-setup.sh does, against the fake Mac of runner_helper.bash.
#
# Covers adapter_check (Xcode missing or only the Command Line Tools; a
# registered runner at an older or unknown version refused, a newer one
# fine; no registration token while a runner is unregistered; no removal token
# while a registered runner is past RUNNER_COUNT); adapter_setup (three runners
# end to end: one download, each runner's directory, hooks, .env with its index,
# simulator and ports, registration, PATH and service; a second run printing
# only ok lines; an existing simulator kept; no iOS runtime, no iPhone device
# type, simctl failing to list or create; the download failing, its checksum,
# its unpack, mktemp; config.sh failing; labels and a group; a login zsh failing
# or printing nothing, a PATH that has mise's shims; svc.sh install, start and
# restart failing; a restart for new settings; an existing .env keeping its
# lines; the token in no file; a runner that updated itself; the hook wrappers
# finding their runner; lowering RUNNER_COUNT removing the runners past it, and
# config.sh failing to unregister one); adapter_status (no runners; each
# runner's name, state, GUI session, busy mark, last job and work directory;
# the disk and the shared caches); and adapter_remove (every runner, the
# toolchain and RUNNER_HOME; nothing to remove; an unregistered runner needing
# no token).
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper
load runner_helper

setup() {
  ADAPTER="$REPO_ROOT/scripts/runner/adapters/host.sh"
  runner_fakes
  export RUNNER_HOME="$HOME/actions-runners" RUNNER_COUNT=1 RUNNER_LABELS=macos-runner RUNNER_GROUP="" \
    RUNNER_MIN_FREE_GB=60 RUNNER_PNPM_STORE_CAP_GB=20 RUNNER_COCOAPODS_CAP_GB=10 RUNNER_DERIVED_DATA_CAP_GB=30 SETUP_YES=1
}

# in_adapter BODY: BODY in a fresh bash that has sourced the adapter the way
# host-setup.sh does, with host-setup.sh's free_gb beside it.
in_adapter() {
  run bash -c ": ; set -euo pipefail; . \"\$REPO_ROOT/scripts/lib/common.sh\"; . \"\$REPO_ROOT/scripts/setup/lib.sh\"
free_gb() { printf '%s\n' \$((\${FAKE_FREE_KB:-209715200} / 1048576)); }
source '$ADAPTER'; $1" </dev/null
}

# set_up [COUNT]: check and set up COUNT runners (default RUNNER_COUNT), with
# a registration token.
set_up() {
  RUNNER_COUNT="${1:-$RUNNER_COUNT}" RUNNER_REGISTRATION_TOKEN=token-for-the-first-run in_adapter 'adapter_check; adapter_setup'
}

@test "adapter_check refuses a Mac without Xcode, or with only the Command Line Tools selected" {
  FAKE_DEVELOPER_DIR="" in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode is not installed. Install it from the App Store" || fail "output: $output"
  FAKE_DEVELOPER_DIR=/Library/Developer/CommandLineTools in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the Command Line Tools are selected (/Library/Developer/CommandLineTools), not Xcode" || fail "output: $output"
}

@test "adapter_check never upgrades a registered runner, and lets one that updated itself through" {
  plant_runner 1
  FAKE_INSTALLED_VERSION=2.300.0 in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the configured runner in $RUNNER_HOME/1 is 2.300.0, not the pinned $ACTIONS_RUNNER_VERSION" || fail "output: $output"
  contains "$output" "cd $RUNNER_HOME/1 && ./svc.sh stop && ./svc.sh uninstall" || fail "output: $output"
  /bin/rm -f "$RUNNER_HOME/1/bin/Runner.Listener"
  in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "is of an unknown version" || fail "output: $output"
  plant_runner 1
  FAKE_INSTALLED_VERSION=9.0.0 in_adapter adapter_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    1 runner in $RUNNER_HOME" || fail "output: $output"
}

@test "adapter_check wants a registration token only while a runner is unregistered" {
  in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_REGISTRATION_TOKEN" || fail "output: $output"
  contains "$output" "gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token" || fail "output: $output"
  plant_runner 1
  in_adapter adapter_check
  [ "$status" -eq 0 ] || fail "a registered runner wanted a token: $output"
}

@test "adapter_check wants a removal token when a registered runner is past RUNNER_COUNT" {
  plant_runner 1
  plant_runner 2
  in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_REMOVAL_TOKEN (RUNNER_COUNT dropped" || fail "output: $output"
  RUNNER_COUNT=2 in_adapter adapter_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    2 runners in $RUNNER_HOME" || fail "output: $output"
}

@test "three runners: one download, and each its own directory, hooks, simulator, ports, registration and service" {
  set_up 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" = 1 ] || fail "curl: $(stub_calls curl)"
  [ "$(stub_calls tar | wc -l | tr -d ' ')" = 3 ] || fail "tar: $(stub_calls tar)"
  local toolchain="$RUNNER_HOME/toolchain" index dir
  [ "$(calls toolchain.sh)" = "toolchain.sh --yes in $toolchain" ] || fail "toolchain.sh: $(calls toolchain.sh)"
  [ "$(calls ios.sh)" = "ios.sh --yes in $toolchain" ] || fail "ios.sh: $(calls ios.sh)"
  [ "$(grep -E '^(node|pnpm|ruby) = ' "$toolchain/.mise.toml")" = "$(grep -E '^(node|pnpm|ruby) = ' "$REPO_ROOT/.mise.toml")" ] ||
    fail "toolchain pins: $(cat "$toolchain/.mise.toml")"
  grep -q '^install:' "$toolchain/Makefile" || fail "Makefile: $(cat "$toolchain/Makefile")"
  for index in 1 2 3; do
    dir="$RUNNER_HOME/$index"
    cmp -s "$dir/hooks/runner/job-cleanup.sh" "$REPO_ROOT/scripts/runner/job-cleanup.sh" || fail "runner $index: the hook was not copied"
    cmp -s "$dir/hooks/lib/common.sh" "$REPO_ROOT/scripts/lib/common.sh" || fail "runner $index: common.sh was not copied"
    grep -qx "ACTIONS_RUNNER_HOOK_JOB_STARTED=$dir/hooks/job-started.sh" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "ACTIONS_RUNNER_HOOK_JOB_COMPLETED=$dir/hooks/job-completed.sh" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "RUNNER_INDEX=$index" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "WORKFLOWS_SIM_NAME=mac-one-$index" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "WORKFLOWS_PORT_OFFSET=$((100 * (index - 1)))" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    ! grep -qE '^WORKFLOWS_(METRO|MOCK_API)_PORT=' "$dir/.env" || fail ".env $index writes a port, not only the offset: $(cat "$dir/.env")"
    grep -qx "RUNNER_MIN_FREE_GB=60" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "RUNNER_PNPM_STORE_CAP_GB=20" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "RUNNER_COCOAPODS_CAP_GB=10" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "RUNNER_DERIVED_DATA_CAP_GB=30" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    stub_calls xcrun | grep -qx "simctl create mac-one-$index com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro com.apple.CoreSimulator.SimRuntime.iOS-18-2" ||
      fail "simulator $index: $(stub_calls xcrun)"
    [ "$(calls config.sh | grep " in $index$")" = "config.sh --unattended --url https://github.com/example-organisation --token token-for-the-first-run --name mac-one-$index --labels macos-runner --work _work --replace in $index" ] ||
      fail "config.sh: $(calls config.sh)"
    [ "$(calls svc.sh | grep " in $index$" | grep -v status)" = $'svc.sh install in '"$index"$'\nsvc.sh start in '"$index" ] || fail "svc.sh: $(calls svc.sh)"
    [ "$(cat "$dir/.path")" = "$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/bin:/bin" ] || fail ".path: $(cat "$dir/.path")"
    contains "$output" "ok    mac-one-$index running, Metro $((8081 + 100 * (index - 1))), mock API $((8082 + 100 * (index - 1)))" || fail "output: $output"
  done
  traced "$output" "Install the GitHub Actions runner $ACTIONS_RUNNER_VERSION" || fail "download not timed: $output"
  traced "$output" "Install the toolchain and check Xcode" || fail "toolchain not timed: $output"
  contains "$output" "ok    labels macos-runner" || fail "output: $output"
  contains "$output" "ok    200 GB free on /" || fail "output: $output"
}

@test "a second run changes nothing and prints only ok lines" {
  export RUNNER_COUNT=2
  set_up
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  : >"$CALLS"
  : >"$(stub_log curl)"
  : >"$(stub_log xcrun)"
  in_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local line
  while IFS= read -r line; do
    case "$line" in
      "  ok    wrote"* | "  ok    set"* | *"installed the service" | *"started the service" | *restarted* | *created*) fail "changed: $line" ;;
      "  ok    "* | "==> "* | "::group::"* | "::endgroup::" | "trace: "* | "") ;;
      *) fail "not an ok line: $line" ;;
    esac
  done <<<"$output"
  [ -z "$(stub_calls curl)" ] || fail "downloaded: $(stub_calls curl)"
  ! stub_calls xcrun | grep -q create || fail "a simulator was created again: $(stub_calls xcrun)"
  [ -z "$(calls config.sh)" ] || fail "registered again: $(calls config.sh)"
  [ "$(calls svc.sh | grep -v status || true)" = "" ] || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    simulator mac-one-2" || fail "output: $output"
}

@test "simulators: no iOS runtime, no iPhone device type, or simctl failing is refused" {
  FAKE_NO_RUNTIME=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no iOS simulator runtime to create mac-one-1 on" || fail "output: $output"
  FAKE_IPHONES=old set_up
  [ "$status" -eq 0 ] || fail "an older iPhone type was not used: $output"
  stub_calls xcrun | grep -qx "simctl create mac-one-1 com.apple.CoreSimulator.SimDeviceType.iPhone-15 com.apple.CoreSimulator.SimRuntime.iOS-18-2" ||
    fail "xcrun: $(stub_calls xcrun)"
  /bin/rm -f "$STATE/sims/mac-one-1"
  FAKE_IPHONES=none in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no iPhone device type ($IOS_SIMULATOR_DEVICE_TYPE_PREFIX...) to create mac-one-1 with" || fail "output: $output"
  FAKE_SIMCTL_CREATE_FAIL=1 in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "xcrun simctl could not create the simulator mac-one-1" || fail "output: $output"
  FAKE_SIMCTL_LIST_FAIL=1 in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "xcrun simctl could not list the simulators" || fail "output: $output"
}

@test "a failed download, a checksum mismatch or a failed unpack installs nothing" {
  FAKE_CURL_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not download https://github.com/actions/runner/releases/download/" || fail "output: $output"
  FAKE_SHA=0000 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "refusing an unverified runner download" || fail "output: $output"
  [ -z "$(stub_calls tar)" ] || fail "unpacked: $(stub_calls tar)"
  FAKE_TAR_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not unpack actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz into $RUNNER_HOME/1" || fail "output: $output"
  [ -z "$(calls config.sh)" ] || fail "config.sh ran: $(calls config.sh)"
}

@test "mktemp failing is refused, for a written file and for the download" {
  stub_cmd mktemp 'exit 1'
  set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create a temporary file for $RUNNER_HOME/toolchain/.mise.toml" || fail "output: $output"
  stub_cmd mktemp 'if [ "${1:-}" = -d ]; then exit 1; fi; exec /usr/bin/mktemp "$@"'
  set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create a temporary directory for the runner download" || fail "output: $output"
}

@test "toolchain.sh or ios.sh failing stops the setup" {
  FAKE_TOOLCHAIN_STATUS=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "toolchain.sh failed; fix what it named and re-run" || fail "output: $output"
  FAKE_IOS_STATUS=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "ios.sh failed; fix what it named and re-run" || fail "output: $output"
}

@test "config.sh failing names the usual cause, and labels and a group reach it" {
  FAKE_CONFIG_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "config.sh could not register mac-one-1 with https://github.com/example-organisation (an expired token" || fail "output: $output"
  : >"$CALLS"
  RUNNER_GROUP=private-repositories RUNNER_LABELS=macos-runner,xcode-26 set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(calls config.sh)" "--name mac-one-1 --labels macos-runner,xcode-26 --runnergroup private-repositories --work _work" ||
    fail "config.sh: $(calls config.sh)"
}

@test "a login zsh failing or printing no PATH is refused, and one that has mise's shims is kept" {
  FAKE_ZSH_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "a login zsh could not print its PATH" || fail "output: $output"
  FAKE_LOGIN_PATH="" set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "a login zsh printed an empty PATH" || fail "output: $output"
  FAKE_LOGIN_PATH="$HOME/.local/share/mise/shims:/usr/bin" set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$RUNNER_HOME/1/.path")" = "$HOME/.local/share/mise/shims:/usr/bin" ] || fail ".path: $(cat "$RUNNER_HOME/1/.path")"
}

@test "svc.sh install, start or restart failing is refused, and a running service is restarted for new settings" {
  FAKE_SVC_INSTALL_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh install failed in $RUNNER_HOME/1" || fail "output: $output"
  FAKE_SVC_START_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh start failed in $RUNNER_HOME/1" || fail "output: $output"
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  FAKE_SVC_STOP_FAIL=1 RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not restart the service in $RUNNER_HOME/1 to read the new settings" || fail "output: $output"
  : >"$CALLS"
  RUNNER_MIN_FREE_GB=80 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls svc.sh | grep -v status)" = $'svc.sh stop in 1\nsvc.sh start in 1' ] || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    restarted the service to read the new settings" || fail "output: $output"
  grep -qx "RUNNER_MIN_FREE_GB=80" "$RUNNER_HOME/1/.env" || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
}

@test "an existing .env keeps its other lines and loses a stale hook, and the token is in no file" {
  mkdir -p "$RUNNER_HOME/1"
  printf 'LANG=en_US.UTF-8\nACTIONS_RUNNER_HOOK_JOB_STARTED=/old/hook.sh\nCUSTOM=kept\n' >"$RUNNER_HOME/1/.env"
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx 'LANG=en_US.UTF-8' "$RUNNER_HOME/1/.env" || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
  grep -qx 'CUSTOM=kept' "$RUNNER_HOME/1/.env" || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
  [ "$(grep -c '^ACTIONS_RUNNER_HOOK_JOB_STARTED=' "$RUNNER_HOME/1/.env")" = 1 ] || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
  ! grep -q /old/hook.sh "$RUNNER_HOME/1/.env" || fail "the stale hook stayed: $(cat "$RUNNER_HOME/1/.env")"
  local found
  found="$(grep -rlF token-for-the-first-run "$HOME" "$STATE" || true)"
  [ -z "$found" ] || fail "the token was written to: $found"
}

# An .env from before the offset holds the ports themselves; left there, the
# offset would be added on top of them (8182 + 100 on runner 2).
@test "an .env from an earlier setup loses its port lines and keeps the offset" {
  mkdir -p "$RUNNER_HOME/1" "$RUNNER_HOME/2"
  printf 'CUSTOM=kept\nWORKFLOWS_METRO_PORT=8081\nWORKFLOWS_MOCK_API_PORT=8082\n' >"$RUNNER_HOME/1/.env"
  printf 'WORKFLOWS_METRO_PORT=8181\nWORKFLOWS_MOCK_API_PORT=8182\n' >"$RUNNER_HOME/2/.env"
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local index
  for index in 1 2; do
    ! grep -qE '^WORKFLOWS_(METRO|MOCK_API)_PORT=' "$RUNNER_HOME/$index/.env" || fail ".env $index kept a port: $(cat "$RUNNER_HOME/$index/.env")"
    grep -qx "WORKFLOWS_PORT_OFFSET=$((100 * (index - 1)))" "$RUNNER_HOME/$index/.env" || fail ".env $index: $(cat "$RUNNER_HOME/$index/.env")"
  done
  grep -qx 'CUSTOM=kept' "$RUNNER_HOME/1/.env" || fail ".env 1: $(cat "$RUNNER_HOME/1/.env")"
  contains "$output" "ok    removed WORKFLOWS_METRO_PORT from .env" || fail "output: $output"
  contains "$output" "ok    removed WORKFLOWS_MOCK_API_PORT from .env" || fail "output: $output"
}

@test "an .env holding nothing but a stale port is left empty, not with a blank line" {
  mkdir -p "$RUNNER_HOME/1"
  printf 'WORKFLOWS_MOCK_API_PORT=8082\n' >"$RUNNER_HOME/1/.env"
  in_adapter 'host_changed=0; host_unset_env_line "$RUNNER_HOME/1" WORKFLOWS_MOCK_API_PORT; host_unset_env_line "$RUNNER_HOME/1" WORKFLOWS_MOCK_API_PORT'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -s "$RUNNER_HOME/1/.env" ] || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
}

@test "a registered runner that updated itself is kept as it is" {
  plant_runner 1
  FAKE_INSTALLED_VERSION=9.0.0 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    runner 9.0.0 in $RUNNER_HOME/1 (updated itself past the pinned $ACTIONS_RUNNER_VERSION)" || fail "output: $output"
  [ -z "$(stub_calls curl)" ] || fail "downloaded: $(stub_calls curl)"
}

@test "the installed hook wrappers run the cleanup with their runner found from their place" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local workspace="$RUNNER_HOME/1/_work/app/app"
  mkdir -p "$workspace"
  printf 'x\n' >"$workspace/file"
  GITHUB_WORKSPACE="$workspace" RUNNER_INDEX=1 run bash "$RUNNER_HOME/1/hooks/job-completed.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$workspace/file" ] || fail "the workspace was not cleaned: $output"
  RUNNER_INDEX=1 WORKFLOWS_SIM_NAME=mac-one-1 run bash "$RUNNER_HOME/1/hooks/job-started.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  traced "$output" "Clean the runner (job started)" || fail "output: $output"
  contains "$output" "shut down and erased this runner's simulator, mac-one-1" || fail "output: $output"
}

@test "lowering RUNNER_COUNT unregisters the runners past it and deletes their simulators and directories" {
  set_up 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/3"
  : >"$CALLS"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local index
  for index in 2 3; do
    [ ! -e "$RUNNER_HOME/$index" ] || fail "runner $index's directory stayed"
    [ ! -e "$STATE/sims/mac-one-$index" ] || fail "runner $index's simulator stayed"
    calls config.sh | grep -qx "config.sh remove --token removal-token in $index" || fail "config.sh: $(calls config.sh)"
    calls svc.sh | grep -qx "svc.sh uninstall in $index" || fail "svc.sh: $(calls svc.sh)"
    contains "$output" "ok    deleted the simulator mac-one-$index" || fail "output: $output"
  done
  [ ! -e "$HOME/.macos-runner/busy/3" ] || fail "a removed runner's busy mark stayed"
  [ -f "$RUNNER_HOME/1/.runner" ] && [ -e "$STATE/sims/mac-one-1" ] || fail "runner 1 was touched"
  [ -d "$RUNNER_HOME/toolchain" ] || fail "the toolchain was removed"
}

@test "a runner config.sh cannot unregister is kept, and one with no simulator left is still removed" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  FAKE_CONFIG_FAIL=1 RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "config.sh could not unregister the runner in $RUNNER_HOME/2" || fail "output: $output"
  [ -d "$RUNNER_HOME/2" ] || fail "the runner was deleted while still registered"
  /bin/rm -f "$STATE/sims/mac-one-2"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    no simulator mac-one-2 to delete" || fail "output: $output"
  [ ! -e "$RUNNER_HOME/2" ] || fail "runner 2 stayed"
}

@test "adapter_status with no runners says so, and shows the disk and the caches" {
  in_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> no runners in $RUNNER_HOME" || fail "output: $output"
  contains "$output" "ok    200 GB free on /" || fail "output: $output"
  contains "$output" "ok    pnpm store   0" || fail "output: $output"
  mkdir -p "$HOME/Library/Caches/CocoaPods"
  in_adapter adapter_status
  contains "$output" "ok    CocoaPods    1.5G" || fail "output: $output"
}

@test "adapter_status shows each runner's name, state, session, busy mark, last job and work, in order" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$RUNNER_HOME/10" "$RUNNER_HOME/1/_diag" "$RUNNER_HOME/1/_work" "$HOME/.macos-runner/busy"
  cp -R "$TEMPLATE/." "$RUNNER_HOME/10/"
  printf '[2026-12-01 INFO JobRunner] Job build completed with result: Failed\n' >"$RUNNER_HOME/1/_diag/Worker_20261201-000000-utc.log"
  printf '[2026-12-02 INFO JobRunner] Job e2e completed with result: Succeeded\n' >"$RUNNER_HOME/1/_diag/Worker_20261202-000000-utc.log"
  touch -t 202001010000 "$RUNNER_HOME/1/_diag/Worker_20261201-000000-utc.log"
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  touch "$STATE/svc-2-installed"
  /bin/rm -f "$STATE/svc-2-started" "$STATE/loaded-actions.runner.example.2"
  : >"$CALLS"
  in_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> runner 1: mac-one-1 ($RUNNER_HOME/1)" || fail "output: $output"
  contains "$output" "ok    state     running, in the logged-in screen session, running a job" || fail "output: $output"
  contains "$output" "ok    last job  Succeeded" || fail "output: $output"
  contains "$output" "ok    work      1.5G" || fail "output: $output"
  contains "$output" "==> runner 2: mac-one-2" || fail "output: $output"
  contains "$output" "ok    state     stopped, not in the logged-in screen session" || fail "output: $output"
  contains "$output" "ok    last job  unknown" || fail "output: $output"
  contains "$output" "==> runner 10: not registered ($RUNNER_HOME/10)" || fail "output: $output"
  contains "$output" "ok    state     service not installed" || fail "output: $output"
  [ "$(printf '%s\n' "$output" | grep -o '^==> runner [0-9]*' | tr '\n' ' ')" = "==> runner 1 ==> runner 2 ==> runner 10 " ] ||
    fail "not in order: $output"
  [ -z "$(calls svc.sh | grep -v status || true)" ] || fail "status changed something: $(calls svc.sh)"
}

@test "adapter_remove unregisters every runner and deletes them, their simulators and the toolchain" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  in_adapter adapter_remove
  [ "$status" -eq 1 ] || fail "removed without a token: $output"
  contains "$output" "missing required environment variable: RUNNER_REMOVAL_TOKEN" || fail "output: $output"
  RUNNER_REMOVAL_TOKEN=removal-token in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME" ] || fail "RUNNER_HOME stayed: $(ls -A "$RUNNER_HOME")"
  [ -z "$(ls -A "$STATE/sims")" ] || fail "simulators stayed: $(ls -A "$STATE/sims")"
  [ "$(calls config.sh | grep -c remove)" = 2 ] || fail "config.sh: $(calls config.sh)"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    no runners in $RUNNER_HOME" || fail "output: $output"
}

@test "adapter_remove needs no token for a runner that never registered" {
  mkdir -p "$RUNNER_HOME/1"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME" ] || fail "RUNNER_HOME stayed"
  [ -z "$(calls config.sh)" ] || fail "config.sh ran: $(calls config.sh)"
}
