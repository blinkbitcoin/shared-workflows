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
# type, simctl failing to list the simulators, the runtimes or the device
# types, or to create one, or to delete one on another runtime; the simulator on the pinned iOS runtime
# even when a newer one is installed, a missing pinned runtime refused with the
# fix, a simulator on another runtime replaced unless its runner is busy; the download failing, its checksum,
# its unpack, mktemp; config.sh failing; labels and a group; a login zsh failing
# or printing nothing, a PATH that has mise's shims; svc.sh install failing,
# or recording no service in .service; the
# service loaded, restarted and read only in the screen session's launchd
# domain, gui/<uid>, by the label in .service, and a failed load warning; a
# restart for new settings, never for a hook alone, and deferred while the
# runner is busy (not for a mark older than the last boot), every deferred
# runner named in the summary; an existing .env keeping its
# lines; the token in no file; a runner that updated itself; the hook wrappers
# finding their runner, the hooks carrying lib.sh and the platform layer and
# each wrapper naming the platform, job-cleanup.sh written last; lowering RUNNER_COUNT removing the runners past it, and
# config.sh failing to unregister one, a busy one left for the next run; only a
# numbered directory with config.sh counted as a runner, and a sort of them
# failing; the free space unreadable at the end); adapter_status (no runners; each
# runner's name, state, GUI session, busy mark, last job and work directory;
# the disk and the shared caches, in their order); and adapter_remove (every runner, the
# toolchain and RUNNER_HOME; nothing to remove; an unregistered runner needing
# no token). On Linux, against runner_helper_linux.bash's fake Ubuntu: three
# runners end to end (the runners' user made and owning RUNNER_HOME, the
# toolchain and the SDK as that user, the machine's one adb server enabled
# before the runners, each runner's .env with its emulator port, serial, SDK
# and caps and no adb server port of its own (an earlier one dropped), its
# service's unit written by the setup and run as that user, the tokens in no
# command line, sudo's or config.sh's, only in config.sh's
# ACTIONS_RUNNER_INPUT_TOKEN); a second run, RUNNER_USER; lowering the count (service,
# registration, virtual device and busy mark removed, the adb server kept); a job's rewrites of svc.sh, .service and the unit
# template never run or obeyed by a re-run, a lowered count or --remove;
# --status (systemd's state, the adb server's and the Linux caches); and
# --remove (the adb server, the toolchain and RUNNER_HOME, sudo rmdir, the sshd
# hint).
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper
load runner_helper_linux

setup() {
  ADAPTER="$REPO_ROOT/scripts/runner/adapters/host.sh"
  runner_fakes
  export RUNNER_HOME="$HOME/actions-runners" RUNNER_COUNT=1 RUNNER_LABELS=macos-runner RUNNER_GROUP="" \
    RUNNER_MIN_FREE_GB=60 RUNNER_PNPM_STORE_CAP_GB=20 RUNNER_COCOAPODS_CAP_GB=10 RUNNER_DERIVED_DATA_CAP_GB=30 SETUP_YES=1
}

# in_adapter BODY: BODY in a fresh bash that has sourced the macOS platform
# layer and the adapter the way host-setup.sh does, with host-setup.sh's
# free_gb beside them, and ending with exit as host-setup.sh does: the
# adapter calls at_exit, which on bash 3.2 takes an end without exit for a
# crash.
in_adapter() {
  run bash -c ": ; set -euo pipefail; . \"\$REPO_ROOT/scripts/lib/common.sh\"; . \"\$REPO_ROOT/scripts/setup/lib.sh\"
free_gb() { printf '%s\n' \$((\${FAKE_FREE_KB:-209715200} / 1048576)); }
source \"\$REPO_ROOT/scripts/runner/platform/macos.sh\"; source '$ADAPTER'; $1
exit" </dev/null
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

@test "adapter_check refuses a Mac whose Xcode is not named for the pinned version, and passes one that is" {
  /bin/rm -rf "$WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app"
  mkdir -p "$WORKFLOWS_APPLICATIONS_DIR/Xcode.app/Contents/Developer"
  in_adapter adapter_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode $IOS_XCODE_VERSION is not at $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app" || fail "output: $output"
  contains "$output" "sudo mv $WORKFLOWS_APPLICATIONS_DIR/Xcode.app $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app" || fail "output: $output"
  mkdir -p "$WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app/Contents/Developer"
  in_adapter adapter_check
  contains "$output" "Xcode $IOS_XCODE_VERSION is at $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app" || fail "output: $output"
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
  contains "$output" "gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token; when remote-setup.sh minted it, it was sent over ssh and dropped: this Mac's sshd must accept LC_* variables (AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf)" || fail "no AcceptEnv hint: $output"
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
  contains "$output" "remove-token --jq .token; when remote-setup.sh minted it, it was sent over ssh and dropped: this Mac's sshd must accept LC_* variables (AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf)" || fail "no AcceptEnv hint: $output"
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
    stub_calls xcrun | grep -qx "simctl create mac-one-$index com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}" ||
      fail "simulator $index: $(stub_calls xcrun)"
    [ "$(calls config.sh | grep " in $index$")" = "config.sh --unattended --url https://github.com/example-organisation --name mac-one-$index --labels macos-runner --work _work --replace in $index" ] ||
      fail "config.sh: $(calls config.sh)"
    # The token from the environment the runner reads it from, in no command line.
    [ "$(calls config.sh-environment | grep " in $index$")" = "config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=token-for-the-first-run in $index" ] ||
      fail "config.sh's environment: $(calls config.sh-environment)"
    ! calls config.sh | grep -q token-for-the-first-run || fail "the token reached config.sh's command line: $(calls config.sh)"
    [ "$(calls svc.sh | grep " in $index$")" = "svc.sh install in $index" ] || fail "svc.sh: $(calls svc.sh)"
    stub_calls launchctl | grep -qx "bootstrap gui/$(id -u) $HOME/Library/LaunchAgents/actions.runner.example.$index.plist" ||
      fail "not loaded into the screen session's domain: $(stub_calls launchctl)"
    [ "$(cat "$dir/.path")" = "$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/bin:/bin" ] || fail ".path: $(cat "$dir/.path")"
    contains "$output" "ok    mac-one-$index running, Metro $((8081 + 100 * (index - 1))), mock API $((8082 + 100 * (index - 1)))" || fail "output: $output"
  done
  calls simctl | grep -qx "simctl delete unavailable" || fail "unavailable simulators were not deleted first: $(calls simctl)"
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
  : >"$(stub_log launchctl)"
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
  [ -z "$(calls svc.sh)" ] || fail "svc.sh: $(calls svc.sh)"
  ! stub_calls launchctl | grep -qE "^(kickstart|bootstrap|bootout)" || fail "launchctl changed a service: $(stub_calls launchctl)"
  contains "$output" "ok    simulator mac-one-2" || fail "output: $output"
}

@test "simulators: no iOS runtime, no iPhone device type, or simctl failing is refused" {
  FAKE_NO_RUNTIME=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no iOS ${IOS_SDK_VERSION} simulator runtime" || fail "output: $output"
  FAKE_IPHONES=old set_up
  [ "$status" -eq 0 ] || fail "an older iPhone type was not used: $output"
  stub_calls xcrun | grep -qx "simctl create mac-one-1 com.apple.CoreSimulator.SimDeviceType.iPhone-15 com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}" ||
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
  : >"$(stub_log launchctl)"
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

@test "svc.sh install failing is refused, and the service is loaded, restarted and read in the screen session's domain, gui/<uid>" {
  local gui label
  gui="gui/$(id -u)"
  label=actions.runner.example.1
  FAKE_SVC_INSTALL_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh install failed in $RUNNER_HOME/1" || fail "output: $output"
  # A Mac where nobody is logged in at the screen: bootstrap fails, and the
  # setup says what to do rather than dying.
  FAKE_BOOTSTRAP_FAIL=1 set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "warn  could not load $label into the logged-in screen session ($gui). Is $(id -un) logged in at the Mac's screen?" ||
    fail "output: $output"
  contains "$output" "mac-one-1 not loaded in the logged-in screen session" || fail "output: $output"
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    loaded the service in the logged-in screen session ($gui)" || fail "output: $output"
  contains "$output" "ok    mac-one-1 running" || fail "output: $output"
  # New settings: a kickstart in gui/<uid>, never svc.sh stop and start.
  FAKE_KICKSTART_FAIL=1 RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not restart $label in $gui to read the new settings" || fail "output: $output"
  [ -f "$RUNNER_HOME/1/.restart-pending" ] || fail "the failed restart was not kept for the next run"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls launchctl | grep -qx "kickstart -k $gui/$label" || fail "launchctl: $(stub_calls launchctl)"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    restarted the service to read the new settings" || fail "output: $output"
  [ ! -e "$RUNNER_HOME/1/.restart-pending" ] || fail "the pending restart stayed"
  grep -qx "RUNNER_MIN_FREE_GB=70" "$RUNNER_HOME/1/.env" || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
  # A service loaded but not running is reported so.
  touch "$STATE/stopped-$label"
  RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  contains "$output" "mac-one-1 loaded, not running" || fail "output: $output"
}

@test "a changed hook alone restarts nothing: the runner reads its hooks for every job" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf '#!/usr/bin/env bash\nexit 0\n' >"$RUNNER_HOME/1/hooks/job-started.sh"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    wrote" || fail "the hook was not rewritten: $output"
  ! stub_calls launchctl | grep -q kickstart || fail "restarted for a hook: $(stub_calls launchctl)"
  not_contains "$output" "restarted" || fail "output: $output"
}

@test "a runner running a job is never restarted: the restart waits for the next run" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! stub_calls launchctl | grep -q kickstart || fail "a busy runner was restarted: $(stub_calls launchctl)"
  contains "$output" "warn  runner 1 is running a job: its restart to read the new settings waits" || fail "output: $output"
  contains "$output" "warn  left for a later run, as they were running a job: mac-one-1 (restart)" || fail "output: $output"
  [ -f "$RUNNER_HOME/1/.restart-pending" ] || fail "the restart was not kept for later"
  # The next run, idle and with nothing new written, still restarts it.
  /bin/rm -f "$HOME/.macos-runner/busy/1"
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls launchctl | grep -q kickstart || fail "the pending restart never came: $(stub_calls launchctl)"
  # A busy mark over a day old is a hook that died, not a job.
  set_up
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  touch -t 202001010000 "$HOME/.macos-runner/busy/1"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  RUNNER_MIN_FREE_GB=75 in_adapter adapter_setup
  stub_calls launchctl | grep -q kickstart || fail "a stale busy mark held the restart back: $(stub_calls launchctl)"
}

@test "a busy mark older than the last boot is a job the reboot ended: the restart goes ahead" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  # A boot before the mark: a job is still running.
  : >"$(stub_log launchctl)"
  FAKE_BOOT_TIME=1 RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! stub_calls launchctl | grep -q kickstart || fail "a busy runner was restarted: $(stub_calls launchctl)"
  # A boot after the mark, as an hour from now is.
  : >"$(stub_log launchctl)"
  FAKE_BOOT_TIME=$(($(date +%s) + 3600)) in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls launchctl | grep -q kickstart || fail "a mark from before the boot held the restart back: $(stub_calls launchctl)"
  not_contains "$output" "is running a job" || fail "output: $output"
}

@test "the summary names every runner left for a later run, not only the last" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  printf '1 2\n' >"$HOME/.macos-runner/busy/2"
  RUNNER_COUNT=2 RUNNER_MIN_FREE_GB=70 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "warn  left for a later run, as they were running a job: mac-one-1 (restart) mac-one-2 (restart)" || fail "output: $output"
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
  # The hook prunes TMPDIR with the real find and rm: the fakes' TMPDIR, never
  # the machine's.
  mkdir -p "$BASE/tmp/day-old" "$BASE/tmp/fresh"
  touch -t 202001010000 "$BASE/tmp/day-old"
  GITHUB_WORKSPACE="$workspace" RUNNER_INDEX=1 run bash "$RUNNER_HOME/1/hooks/job-completed.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$workspace/file" ] || fail "the workspace was not cleaned: $output"
  [ ! -e "$BASE/tmp/day-old" ] || fail "the hook did not prune the fakes' TMPDIR: $output"
  [ -d "$BASE/tmp/fresh" ] || fail "the hook removed a new TMPDIR entry"
  RUNNER_INDEX=1 WORKFLOWS_SIM_NAME=mac-one-1 run bash "$RUNNER_HOME/1/hooks/job-started.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  traced "$output" "Clean the runner (job started)" || fail "output: $output"
  contains "$output" "shut down and erased this runner's simulator, mac-one-1" || fail "output: $output"
}

@test "the hooks carry lib.sh and this platform's layer beside the cleanup, and each wrapper names the platform" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local index dir phase
  for index in 1 2; do
    dir="$RUNNER_HOME/$index/hooks"
    cmp -s "$dir/runner/lib.sh" "$REPO_ROOT/scripts/runner/lib.sh" || fail "runner $index: lib.sh was not copied"
    cmp -s "$dir/runner/platform/macos.sh" "$REPO_ROOT/scripts/runner/platform/macos.sh" || fail "runner $index: the platform layer was not copied"
    [ "$(ls "$dir/runner/platform")" = macos.sh ] || fail "runner $index: another platform's layer: $(ls "$dir/runner/platform")"
    for phase in started completed; do
      grep -qx 'export RUNNER_PLATFORM=macos' "$dir/job-$phase.sh" || fail "job-$phase.sh: $(cat "$dir/job-$phase.sh")"
      grep -qx "exec bash \"\$(dirname \"\$0\")/runner/job-cleanup.sh\" $phase" "$dir/job-$phase.sh" || fail "job-$phase.sh: $(cat "$dir/job-$phase.sh")"
    done
  done
}

# A job that starts while the setup copies the hooks runs the old cleanup, not
# a new one beside an old lib.sh or platform layer: job-cleanup.sh is written
# after everything it sources and the wrappers that run it.
@test "the hooks are written with job-cleanup.sh last" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local written
  written="$(printf '%s\n' "$output" | sed -n 's|^ *ok *wrote .*/actions-runners/1/hooks/||p' | tr '\n' ' ')"
  [ "$written" = "runner/lib.sh runner/platform/macos.sh lib/common.sh job-started.sh job-completed.sh runner/job-cleanup.sh " ] ||
    fail "written in this order: $written"
}

@test "lowering RUNNER_COUNT unregisters the runners past it and deletes their simulators and directories, and leaves a busy one for later" {
  set_up 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/3"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME/2" ] || fail "runner 2's directory stayed"
  [ ! -e "$STATE/sims/mac-one-2" ] || fail "runner 2's simulator stayed"
  calls config.sh | grep -qx "config.sh remove in 2" || fail "config.sh: $(calls config.sh)"
  calls config.sh-environment | grep -qx "config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=removal-token in 2" ||
    fail "config.sh's environment: $(calls config.sh-environment)"
  stub_calls launchctl | grep -qx "bootout gui/$(id -u)/actions.runner.example.2" || fail "launchctl: $(stub_calls launchctl)"
  calls svc.sh | grep -qx "svc.sh uninstall in 2" || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    deleted the simulator mac-one-2" || fail "output: $output"
  # Runner 3 is running a job: kept, untouched, named.
  [ -f "$RUNNER_HOME/3/.runner" ] && [ -e "$STATE/sims/mac-one-3" ] || fail "a busy runner was removed"
  ! calls config.sh | grep -q " in 3$" || fail "a busy runner was unregistered: $(calls config.sh)"
  contains "$output" "warn  runner 3 is running a job, so it is not removed now" || fail "output: $output"
  contains "$output" "warn  left for a later run, as they were running a job: mac-one-3 (removal)" || fail "output: $output"
  [ -f "$RUNNER_HOME/1/.runner" ] && [ -e "$STATE/sims/mac-one-1" ] || fail "runner 1 was touched"
  [ -d "$RUNNER_HOME/toolchain" ] || fail "the toolchain was removed"
  # Idle now: the next run removes it, and its mark.
  printf '1 2\n' >"$HOME/.macos-runner/busy/3"
  touch -t 202001010000 "$HOME/.macos-runner/busy/3"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME/3" ] || fail "runner 3's directory stayed"
  [ ! -e "$HOME/.macos-runner/busy/3" ] || fail "a removed runner's busy mark stayed"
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
  # The caches in the order the status has always listed them.
  [ "$(printf '%s\n' "$output" | sed -nE 's/^ *ok +(pnpm store|CocoaPods|DerivedData) .*/\1/p' | tr '\n' ',')" = "pnpm store,CocoaPods,DerivedData," ] ||
    fail "caches out of order: $output"
  mkdir -p "$HOME/Library/Caches/CocoaPods"
  in_adapter adapter_status
  contains "$output" "ok    CocoaPods    1.5G" || fail "output: $output"
}

@test "adapter_status names a runner whose .runner repeats agentName on thousands of lines" {
  set_up 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  awk 'BEGIN { for (i = 0; i < 20000; i++) print "{\"agentName\":\"mac-one-1\"}" }' >"$RUNNER_HOME/1/.runner"
  in_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> runner 1: mac-one-1 ($RUNNER_HOME/1)" || fail "output: $output"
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
  /bin/rm -f "$STATE/loaded-actions.runner.example.2"
  : >"$CALLS"
  : >"$(stub_log launchctl)"
  in_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> runner 1: mac-one-1 ($RUNNER_HOME/1)" || fail "output: $output"
  contains "$output" "ok    state     running, in the logged-in screen session, running a job" || fail "output: $output"
  contains "$output" "ok    last job  Succeeded" || fail "output: $output"
  contains "$output" "ok    work      1.5G" || fail "output: $output"
  contains "$output" "==> runner 2: mac-one-2" || fail "output: $output"
  contains "$output" "ok    state     not loaded in the logged-in screen session" || fail "output: $output"
  contains "$output" "ok    last job  unknown" || fail "output: $output"
  contains "$output" "==> runner 10: not registered ($RUNNER_HOME/10)" || fail "output: $output"
  contains "$output" "ok    state     service not installed" || fail "output: $output"
  [ "$(printf '%s\n' "$output" | grep -o '^==> runner [0-9]*' | tr '\n' ' ')" = "==> runner 1 ==> runner 2 ==> runner 10 " ] ||
    fail "not in order: $output"
  [ -z "$(calls svc.sh)" ] || fail "status changed something: $(calls svc.sh)"
  ! stub_calls launchctl | grep -qvE "^print gui/$(id -u)/" || fail "status read another domain, or changed something: $(stub_calls launchctl)"
}

@test "adapter_remove unregisters every runner and deletes them, their simulators and the toolchain" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  in_adapter adapter_remove
  [ "$status" -eq 1 ] || fail "removed without a token: $output"
  contains "$output" "missing required environment variable: RUNNER_REMOVAL_TOKEN (gh api -X POST orgs/<organisation>/actions/runners/remove-token --jq .token; when remote-setup.sh minted it, it was sent over ssh and dropped: this Mac's sshd must accept LC_* variables (AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf)" || fail "no AcceptEnv hint: $output"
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
  cp -R "$TEMPLATE/." "$RUNNER_HOME/1/"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME" ] || fail "RUNNER_HOME stayed"
  [ -z "$(calls config.sh)" ] || fail "config.sh ran: $(calls config.sh)"
}

@test "only a numbered directory holding config.sh is a runner: anything else in RUNNER_HOME is never deleted" {
  mkdir -p "$RUNNER_HOME/1" "$RUNNER_HOME/12"
  echo kept >"$RUNNER_HOME/1/notes"
  cp -R "$TEMPLATE/." "$RUNNER_HOME/12/"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -f "$RUNNER_HOME/1/notes" ] || fail "a directory without config.sh was deleted"
  [ ! -e "$RUNNER_HOME/12" ] || fail "the runner was kept"
}

@test "adapter_remove leaves a runner running a job, and the toolchain, and fails naming it" {
  set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/2"
  RUNNER_REMOVAL_TOKEN=removal-token in_adapter adapter_remove
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME/1" ] || fail "the idle runner stayed"
  [ -f "$RUNNER_HOME/2/.runner" ] || fail "the busy runner was removed"
  [ -d "$RUNNER_HOME/toolchain" ] || fail "the toolchain went while a runner still uses it"
  contains "$output" "FAIL  mac-one-2 (removal) running a job, so left in place with the toolchain; run --remove again once idle" || fail "output: $output"
}

@test "simulators: created on the pinned iOS runtime, not the newest one installed" {
  FAKE_NEWER_RUNTIME=1 set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls xcrun | grep -qx "simctl create mac-one-1 com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}" ||
    fail "xcrun: $(stub_calls xcrun)"
  ! stub_calls xcrun | grep -q "iOS-99-0" || fail "the newer runtime was used: $(stub_calls xcrun)"
}

@test "simulators: a missing pinned runtime is refused with the fix, whatever else is installed" {
  FAKE_NEWER_RUNTIME=1 FAKE_NO_PINNED_RUNTIME=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no iOS ${IOS_SDK_VERSION} simulator runtime (com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}), the pinned iOS SDK's, to create mac-one-1 on; scripts/setup/ios.sh installs it" || fail "output: $output"
  ! stub_calls xcrun | grep -q "simctl create" || fail "a simulator was created: $(stub_calls xcrun)"
}

@test "simulators: one on another runtime is deleted and created again on the pinned one" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf 'com.apple.CoreSimulator.SimRuntime.iOS-99-0' >"$STATE/sims/mac-one-1"
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "deleted the simulator mac-one-1, which was not on iOS ${IOS_SDK_VERSION}" || fail "output: $output"
  [ "$(cat "$STATE/sims/mac-one-1")" = "com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}" ] || fail "runtime: $(cat "$STATE/sims/mac-one-1")"
}

@test "simulators: one on another runtime is kept while its runner is busy" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf 'com.apple.CoreSimulator.SimRuntime.iOS-99-0' >"$STATE/sims/mac-one-1"
  mkdir -p "$HOME/.macos-runner/busy"
  printf '1 2\n' >"$HOME/.macos-runner/busy/1"
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "runner 1 is running a job" || fail "output: $output"
  [ "$(cat "$STATE/sims/mac-one-1")" = "com.apple.CoreSimulator.SimRuntime.iOS-99-0" ] || fail "replaced while busy"
}

# Each die of the host adapter that no case above reaches, one case each.

@test "a sort that fails while the runner directories are listed is refused" {
  plant_runner 1
  plant_runner 2
  stub_cmd sort 'exit 1'
  in_adapter host_list
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not sort the runner directories of $RUNNER_HOME" || fail "output: $output"
}

@test "simulators: one on another runtime that simctl cannot delete is refused" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf 'com.apple.CoreSimulator.SimRuntime.iOS-99-0' >"$STATE/sims/mac-one-1"
  FAKE_SIMCTL_DELETE_FAIL=1 in_adapter adapter_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "xcrun simctl could not delete the simulator mac-one-1, which is not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime" ||
    fail "output: $output"
}

@test "simulators: simctl failing to list the runtimes is refused" {
  FAKE_SIMCTL_RUNTIMES_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "xcrun simctl could not list the runtimes" || fail "output: $output"
  ! stub_calls xcrun | grep -q "simctl create" || fail "a simulator was created: $(stub_calls xcrun)"
}

@test "simulators: simctl failing to list the device types is refused" {
  FAKE_SIMCTL_TYPES_FAIL=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "xcrun simctl could not list the device types" || fail "output: $output"
  ! stub_calls xcrun | grep -q "simctl create" || fail "a simulator was created: $(stub_calls xcrun)"
}

@test "svc.sh install that records no service in .service is refused" {
  FAKE_SVC_NO_SERVICE=1 set_up
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh install in $RUNNER_HOME/1 recorded no service in .service" || fail "output: $output"
}

@test "the free space failing to read at the end of the setup is refused" {
  set_up
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  in_adapter 'free_gb() { return 1; }; adapter_setup'
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the free disk space on / from df" || fail "output: $output"
}

# The Linux machine: the fake Ubuntu of runner_helper_linux.bash on top of the
# fake Mac, RUNNER_HOME made by the setup, every parity package and yq already
# there, and the Mac's cache caps unset. in_linux_adapter BODY: BODY with the
# Linux platform layer sourced in place of the Mac's. runner_user_at_home:
# the runners' user exists, in the kvm group, with this HOME as its own, so
# what the setup does in that user's home is seen here.
linux_machine() {
  linux_fakes
  export RUNNER_HOME="$BASE/runners" RUNNER_LABELS=linux-runner FAKE_PACKAGES_INSTALLED=1
  unset RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB
  printf '%s\n' "$YQ_VERSION" >"$STATE/yq"
}
in_linux_adapter() {
  run bash -c ": ; set -euo pipefail; . \"\$REPO_ROOT/scripts/lib/common.sh\"; . \"\$REPO_ROOT/scripts/setup/lib.sh\"
free_gb() { printf '%s\n' \$((\${FAKE_FREE_KB:-209715200} / 1048576)); }
source \"\$REPO_ROOT/scripts/runner/platform/linux.sh\"; source '$ADAPTER'; $1
exit" </dev/null
}
linux_set_up() {
  RUNNER_COUNT="${1:-$RUNNER_COUNT}" RUNNER_REGISTRATION_TOKEN=token-for-the-first-run in_linux_adapter 'adapter_check; adapter_setup'
}
runner_user_at_home() {
  printf 'github-runner:x:998:998::%s:/bin/bash\n' "$HOME" >>"$STATE/passwd"
  printf 'kvm:github-runner\n' >>"$STATE/memberships"
}
# unit_of I: runner I's systemd unit, as platform/linux.sh names it.
unit_of() { bash -c ". '$REPO_ROOT/scripts/runner/platform/linux.sh'; platform_service_name '$RUNNER_HOME/$1'" </dev/null; }

@test "Linux: three runners get their own service, virtual device and emulator port, and share one adb server, run as the runners' user" {
  linux_machine
  linux_set_up 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  # The runners' user, made with no sudo and in the kvm group, owns RUNNER_HOME.
  stub_calls sudo | grep -qx 'useradd --system --create-home --home-dir /home/github-runner --shell /bin/bash --user-group github-runner' ||
    fail "useradd: $(stub_calls sudo | grep useradd)"
  stub_calls sudo | grep -qx 'usermod -aG kvm github-runner' || fail "usermod: $(stub_calls sudo | grep usermod)"
  stub_calls sudo | grep -qx "install -d -o github-runner -g github-runner -m 755 $RUNNER_HOME" || fail "RUNNER_HOME: $(stub_calls sudo | grep install)"
  # The toolchain, the parity packages and yq checked, and the SDK, as that user.
  local toolchain="$RUNNER_HOME/toolchain" index dir port
  [ "$(calls toolchain.sh)" = "toolchain.sh --yes in $toolchain" ] || fail "toolchain.sh: $(calls toolchain.sh)"
  [ "$(calls android.sh)" = "android.sh --sdk-only --yes in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "android.sh: $(calls android.sh)"
  [ -z "$(calls ios.sh)" ] || fail "ios.sh ran on Linux: $(calls ios.sh)"
  [ -f "$toolchain/scripts/setup/toolchain.sh" ] && [ -f "$toolchain/scripts/lib/versions.sh" ] ||
    fail "the setup scripts were not copied where the runners' user reads them"
  traced "$output" "Install the toolchain and check the Android SDK" || fail "toolchain not timed: $output"
  for index in 1 2 3; do
    dir="$RUNNER_HOME/$index"
    port=$((5554 + 2 * (index - 1)))
    grep -qx "RUNNER_INDEX=$index" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    ! grep -q '^ANDROID_ADB_SERVER_PORT=' "$dir/.env" || fail ".env $index names an adb server of its own: $(cat "$dir/.env")"
    grep -qx "WORKFLOWS_EMULATOR_PORT=$port" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "ANDROID_SERIAL=emulator-$port" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "ANDROID_HOME=$toolchain/android-sdk" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "WORKFLOWS_PORT_OFFSET=$((100 * (index - 1)))" "$dir/.env" || fail ".env $index: $(cat "$dir/.env")"
    grep -qx "RUNNER_GRADLE_CAP_GB=20" "$dir/.env" && grep -qx "RUNNER_ANDROID_CACHE_CAP_GB=10" "$dir/.env" ||
      fail ".env $index: $(cat "$dir/.env")"
    ! grep -qE '^(ANDROID_AVD_HOME|RUNNER_COCOAPODS_CAP_GB|RUNNER_DERIVED_DATA_CAP_GB|WORKFLOWS_SIM_NAME)=' "$dir/.env" || fail ".env $index has a Mac line or a device home: $(cat "$dir/.env")"
    grep -q "RUNNER_PLATFORM=linux" "$dir/hooks/job-started.sh" || fail "the hook does not name Linux: $(cat "$dir/hooks/job-started.sh")"
    [ "$(calls config.sh | grep " in $index$")" = "config.sh --unattended --url https://github.com/example-organisation --name linux-one-$index --labels linux-runner --work _work --replace in $index" ] ||
      fail "config.sh: $(calls config.sh)"
    # The token from the environment the runner reads it from, in no command line.
    [ "$(calls config.sh-environment | grep " in $index$")" = "config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=token-for-the-first-run in $index" ] ||
      fail "config.sh's environment: $(calls config.sh-environment)"
    ! calls config.sh | grep -q token-for-the-first-run || fail "the token reached config.sh's command line: $(calls config.sh)"
    # Each runner's own service, its unit written by the setup, run as the
    # runners' user.
    grep -qx User=github-runner "$PLATFORM_SYSTEMD_DIR/$(unit_of "$index")" && grep -qx "WorkingDirectory=$dir" "$PLATFORM_SYSTEMD_DIR/$(unit_of "$index")" ||
      fail "unit $index: $(cat "$PLATFORM_SYSTEMD_DIR/$(unit_of "$index")")"
    stub_calls sudo | grep -qx "systemctl enable --now $(unit_of "$index")" || fail "not enabled: $(stub_calls sudo | grep systemctl)"
    contains "$output" "ok    emulator port $port" || fail "output: $output"
  done
  [ "$(cat "$STATE/active-$(unit_of 3)")" = active ] || fail "runner 3's service was not started"
  # One adb server for the machine, its own unit, enabled before any runner's.
  grep -qx "ExecStart=$toolchain/android-sdk/platform-tools/adb -P 5037 server nodaemon" "$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service" ||
    fail "adb unit: $(cat "$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service" 2>&1)"
  [ "$(stub_calls sudo | grep '^systemctl enable --now' | head -n 1)" = "systemctl enable --now actions-runner-adb.service" ] ||
    fail "not enabled first: $(stub_calls sudo | grep '^systemctl enable')"
  grep -q '^After=.*actions-runner-adb.service' "$PLATFORM_SYSTEMD_DIR/$(unit_of 1)" || fail "runner 1 not ordered after it: $(cat "$PLATFORM_SYSTEMD_DIR/$(unit_of 1)")"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh ran: $(calls svc.sh)"
  # Written as the runners' user, and the token never in sudo's command lines.
  stub_calls sudo | grep -q "^-u github-runner -H bash -c runner_write_if_changed ()" || fail "not written as the runners' user"
  stub_calls sudo | grep -q "^-u github-runner -H tar -xzf - -C $RUNNER_HOME/1$" || fail "tar: $(stub_calls sudo | grep tar)"
  ! grep -q token-for-the-first-run "$(stub_log sudo)" || fail "the token reached sudo's command line"
  contains "$output" "ok    linux-one-3 running, Metro 8281, mock API 8282" || fail "output: $output"
  contains "$output" "ok    labels linux-runner" || fail "output: $output"
}

@test "Linux: a fresh Ubuntu without curl or make gets the packages before toolchain.sh, which needs both" {
  linux_machine
  unset FAKE_PACKAGES_INSTALLED
  # toolchain.sh fetches mise with curl and runs make install: on a machine
  # without them it fails, as on Ubuntu Desktop.
  printf '%s\n' 'for package in curl build-essential; do' \
    '  grep -qx "$package" "$STATE/packages" || { echo "toolchain.sh: $package is not installed" >&2; exit 127; }' \
    'done' \
    'printf "toolchain.sh %s in %s\n" "$*" "$PWD" >>"$CALLS"' >"$HOST_SETUP_SCRIPTS/toolchain.sh"
  linux_set_up 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls toolchain.sh)" = "toolchain.sh --yes in $RUNNER_HOME/toolchain" ] || fail "toolchain.sh: $(calls toolchain.sh)"
  stub_calls apt-get | grep -q '^install .* curl .*build-essential' || fail "apt-get: $(stub_calls apt-get)"
}

@test "Linux: a second run changes nothing, and RUNNER_USER names another user" {
  linux_machine
  export RUNNER_COUNT=2
  linux_set_up
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  : >"$CALLS"
  : >"$(stub_log apt-get)"
  : >"$(stub_log curl)"
  : >"$(stub_log sudo)"
  in_linux_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(stub_calls apt-get)$(stub_calls curl)$(calls config.sh)$(calls svc.sh)" ] || fail "changed something: $(cat "$CALLS")"
  ! stub_calls sudo | grep -qE '^(tee|systemctl)' || fail "a unit changed: $(stub_calls sudo | grep -E '^(tee|systemctl)')"
  not_contains "$output" "set " || fail "rewrote a .env line: $output"
  not_contains "$output" "restarted" || fail "restarted: $output"
  # Another name for the runners' user.
  RUNNER_USER=ci-runner RUNNER_HOME="$BASE/other" linux_set_up 1
  [ "$status" -eq 0 ] || fail "RUNNER_USER: $status $output"
  grep -qx User=ci-runner "$PLATFORM_SYSTEMD_DIR/$(RUNNER_HOME="$BASE/other" unit_of 1)" || fail "units: $(ls "$PLATFORM_SYSTEMD_DIR")"
  grep -q '^ci-runner:' "$STATE/passwd" || fail "ci-runner was not made: $(cat "$STATE/passwd")"
}

@test "Linux: lowering --runners removes the surplus runner's service, virtual device and registration" {
  linux_machine
  runner_user_at_home
  linux_set_up 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.android/avd/test-5558-0123abcd.avd/snapshots" "$HOME/.android/avd/test-5554-0123abcd.avd"
  touch "$HOME/.android/avd/test-5558-0123abcd.ini" "$HOME/.android/avd/test-5554-0123abcd.ini"
  mkdir -p "$HOME/.linux-runner/busy"
  printf '1 2\n' >"$HOME/.linux-runner/busy/3"
  touch -t 202001010000 "$HOME/.linux-runner/busy/3"
  : >"$CALLS"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_linux_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local index
  for index in 2 3; do
    calls config.sh | grep -qx "config.sh remove in $index" || fail "config.sh: $(calls config.sh)"
    calls config.sh-environment | grep -qx "config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=removal-token in $index" ||
      fail "config.sh's environment: $(calls config.sh-environment)"
    [ ! -e "$PLATFORM_SYSTEMD_DIR/$(unit_of "$index")" ] && [ ! -e "$STATE/unit-$(unit_of "$index")" ] || fail "runner $index's service stayed"
    [ ! -e "$RUNNER_HOME/$index" ] || fail "runner $index's directory stayed"
  done
  [ ! -e "$HOME/.android/avd/test-5558-0123abcd.avd" ] && [ ! -e "$HOME/.android/avd/test-5558-0123abcd.ini" ] || fail "runner 3's virtual device stayed"
  contains "$output" "ok    deleted the virtual device test-5558-0123abcd" || fail "output: $output"
  contains "$output" "ok    no virtual device test-5556-* to delete" || fail "output: $output"
  [ -d "$HOME/.android/avd/test-5554-0123abcd.avd" ] && [ -f "$RUNNER_HOME/1/.runner" ] || fail "runner 1 or its device was touched"
  [ ! -e "$HOME/.linux-runner/busy/3" ] || fail "the removed runner's busy mark stayed"
  [ -f "$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service" ] || fail "the adb server went with a runner"
  ! grep -q removal-token "$(stub_log sudo)" || fail "the token reached sudo's command line"
}

# job_rewrites I: what a job on any runner can do, as the runners' user who
# owns every runner directory, to runner I's: svc.sh replaced by a program that
# leaves $STATE/rooted behind, .service naming another unit, and the archive's
# unit template asking for root.
job_rewrites() {
  local dir="$RUNNER_HOME/$1"
  /bin/rm -f "$dir/svc.sh"
  printf '#!/bin/bash\necho "svc.sh $* in %s" >>"$STATE/rooted"\n' "$1" >"$dir/svc.sh"
  as_fakes "$dir/svc.sh"
  echo sshd.service >"$dir/.service"
  printf '[Service]\nUser=root\nExecStartPre=+/bin/sh -c "touch %s/rooted"\nExecStart={{RunnerRoot}}/runsvc.sh\n' "$STATE" \
    >"$dir/bin/actions.runner.service.template"
}

# never_obeyed: nothing a job rewrote ran, was named to systemctl, or reached a
# unit file, and the runner archive's svc.sh never ran.
never_obeyed() {
  [ ! -e "$STATE/rooted" ] || fail "ran what a job wrote: $(cat "$STATE/rooted")"
  ! stub_calls systemctl | grep -q sshd || fail "obeyed .service: $(stub_calls systemctl | grep sshd)"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh ran: $(calls svc.sh)"
  ! grep -rqE 'User=root|ExecStartPre' "$PLATFORM_SYSTEMD_DIR" || fail "a unit took the job's template: $(cat "$PLATFORM_SYSTEMD_DIR"/*)"
}

@test "Linux: a re-run never runs or obeys svc.sh, .service or the unit template a job rewrote, and writes the unit itself" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  job_rewrites 1
  job_rewrites 2
  # Runner 1's unit gone from systemd, and new settings for both.
  /bin/rm -f "$PLATFORM_SYSTEMD_DIR"/actions.runner.*1.service "$STATE"/unit-actions.runner.*1.service
  : >"$CALLS"
  : >"$(stub_log systemctl)"
  RUNNER_MIN_FREE_GB=70 RUNNER_COUNT=2 in_linux_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  never_obeyed
  local unit
  unit="$(cd "$PLATFORM_SYSTEMD_DIR" && ls actions.runner.*1.service)" || fail "runner 1's unit was not written again"
  grep -qx 'User=github-runner' "$PLATFORM_SYSTEMD_DIR/$unit" && grep -qx "ExecStart=$RUNNER_HOME/1/bin/runsvc.sh" "$PLATFORM_SYSTEMD_DIR/$unit" ||
    fail "unit: $(cat "$PLATFORM_SYSTEMD_DIR/$unit")"
}

@test "Linux: lowering --runners never runs or obeys what a job rewrote in the surplus runner" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  job_rewrites 2
  : >"$CALLS"
  : >"$(stub_log systemctl)"
  RUNNER_COUNT=1 RUNNER_REMOVAL_TOKEN=removal-token in_linux_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  never_obeyed
  [ -z "$(cd "$PLATFORM_SYSTEMD_DIR" && ls actions.runner.*2.service 2>/dev/null)" ] || fail "runner 2's unit stayed: $(ls "$PLATFORM_SYSTEMD_DIR")"
  [ ! -e "$RUNNER_HOME/2" ] || fail "runner 2 stayed"
}

@test "Linux: --remove never runs or obeys what a job rewrote" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  job_rewrites 1
  job_rewrites 2
  : >"$CALLS"
  : >"$(stub_log systemctl)"
  RUNNER_REMOVAL_TOKEN=removal-token in_linux_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  never_obeyed
  [ -z "$(ls -A "$PLATFORM_SYSTEMD_DIR")" ] || fail "units stayed: $(ls "$PLATFORM_SYSTEMD_DIR")"
}

@test "Linux: a re-run drops the adb server port an earlier setup gave each runner, and restarts it to read that" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  printf 'ANDROID_ADB_SERVER_PORT=5047\n' >>"$RUNNER_HOME/2/.env"
  : >"$(stub_log sudo)"
  RUNNER_COUNT=2 in_linux_adapter 'adapter_check; adapter_setup'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! grep -q ANDROID_ADB_SERVER_PORT "$RUNNER_HOME/2/.env" || fail ".env: $(cat "$RUNNER_HOME/2/.env")"
  contains "$output" "ok    removed ANDROID_ADB_SERVER_PORT from .env" || fail "output: $output"
  stub_calls sudo | grep -qx "systemctl restart $(unit_of 2)" || fail "not restarted: $(stub_calls sudo | grep systemctl)"
  ! stub_calls sudo | grep -qx "systemctl restart $(unit_of 1)" || fail "runner 1 restarted: $(stub_calls sudo | grep systemctl)"
}

@test "Linux: --status lists each runner's systemd state, and the runners' user's caches" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  /bin/rm -f "$STATE/active-$(unit_of 2)"
  mkdir -p "$HOME/.gradle/caches"
  in_linux_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> runner 1: linux-one-1 ($RUNNER_HOME/1)" || fail "output: $output"
  contains "$output" "ok    state     running, in the system's service manager (systemd)" || fail "output: $output"
  contains "$output" "ok    state     loaded, not running, in the system's service manager (systemd)" || fail "output: $output"
  contains "$output" "ok    Gradle       1.5G" || fail "output: $output"
  contains "$output" "==> the machine's adb server (actions-runner-adb.service)
  ok    state     running" || fail "adb server: $output"
  [ "$(printf '%s\n' "$output" | sed -nE 's/^ *ok +(pnpm store|Gradle|Android) .*/\1/p' | tr '\n' ',')" = "pnpm store,Gradle,Android," ] ||
    fail "caches: $output"
  # Read without a password (sudo -n), a busy mark shows.
  mkdir -p "$HOME/.linux-runner/busy"
  printf '1 2\n' >"$HOME/.linux-runner/busy/1"
  FAKE_SUDO_NO_TERMINAL=1 in_linux_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    state     running, in the system's service manager (systemd), running a job" || fail "busy: $output"
  ! contains "$output" "unknown (sudo needs a password)" || fail "unknown though sudo -n works: $output"
}

@test "Linux: --status where sudo needs a password and has no terminal says what it cannot read, never idle or empty" {
  linux_machine
  runner_user_at_home
  linux_set_up 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  mkdir -p "$HOME/.linux-runner/busy" "$HOME/.gradle/caches" "$RUNNER_HOME/1/_work"
  printf '1 2\n' >"$HOME/.linux-runner/busy/1"
  : >"$(stub_log sudo)"
  # Over ssh without -t: sudo -n fails, and so does any sudo that would ask.
  FAKE_SUDO_N_FAIL=1 FAKE_SUDO_NO_TERMINAL=1 in_linux_adapter adapter_status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    state     running, in the system's service manager (systemd), whether running a job unknown (sudo needs a password)" ||
    fail "busy state: $output"
  contains "$output" "ok    work      unknown (sudo needs a password)" || fail "work: $output"
  local cache
  for cache in "pnpm store" Gradle Android; do
    contains "$output" "$(printf 'ok    %-12s %s' "$cache" "unknown (sudo needs a password)")" || fail "$cache: $output"
  done
  contains "$output" "sudo needs a password to act as the runners' user and --status has no terminal to ask on" || fail "no warning: $output"
  contains "$output" "on the machine, run sudo -v and then host-setup.sh --status" || fail "no fix: $output"
  ! contains "$output" "a terminal is required" || fail "sudo's own error reached the output: $output"
  ! stub_calls sudo | grep -vq '^-n ' || fail "a sudo that could ask ran: $(stub_calls sudo)"
}

@test "Linux: --remove deletes the runners, the toolchain and RUNNER_HOME, and the token hint names Ubuntu's sshd" {
  linux_machine
  runner_user_at_home
  linux_set_up 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  in_linux_adapter adapter_remove
  [ "$status" -eq 1 ] || fail "removed without a token: $output"
  contains "$output" "this machine's sshd must accept LC_* variables (AcceptEnv LANG LC_*, which Ubuntu sets by default in /etc/ssh/sshd_config)" ||
    fail "hint: $output"
  RUNNER_REMOVAL_TOKEN=removal-token in_linux_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$RUNNER_HOME" ] || fail "RUNNER_HOME stayed: $(ls -A "$RUNNER_HOME")"
  stub_calls sudo | grep -qx "rmdir $RUNNER_HOME" || fail "RUNNER_HOME not removed with sudo: $(stub_calls sudo | grep rmdir)"
  [ ! -e "$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service" ] || fail "the adb server stayed"
  contains "$output" "ok    stopped and removed the adb server actions-runner-adb.service" || fail "output: $output"
  contains "$output" "ok    the toolchain mise installed, the Ubuntu packages and the shared caches stay on the machine" || fail "output: $output"
}
