#!/usr/bin/env bats
# scripts/runner/host-setup.sh - the seam of the macOS runner setup: it checks
# the Mac, keeps it awake, turns off automatic updates, and hands the runners
# to the adapter RUNNER_MODE names (scripts/runner/adapters/<mode>.sh). Run
# against the fake Mac of runner_helper.bash, with the real host adapter, and
# from a copy of the shipped payload with a recording adapter beside it, which
# shows what the seam hands an adapter. What the host adapter does with it is
# test/runner-adapters-host.bats's question.
#
# Covers every die: an unknown argument, --status with --remove; no RUNNER_URL;
# a malformed RUNNER_MIN_FREE_GB, cache cap or RUNNER_COUNT, and a count of 0;
# tart mode past two; an unknown mode, naming the known ones; another mode
# while one is recorded; not Apple Silicon; no reading from df; too little
# disk at first setup (and not once set up); automatic login not set (never
# changed, even with --yes); no GUI session; a change refused without --yes;
# and the adapter's check failing before any change. And: the count warnings
# (cores, memory, and either unreadable); the first run end to end, which
# records the mode; the second run, which only prints ok; the adapter
# functions called in order with the inputs exported and each mode's default
# RUNNER_HOME; --status, before and after a setup, changing nothing; --remove,
# which uses the recorded mode and then forgets it; a run from the shipped
# payload with no .mise.toml; RUNNER_HOME relative, / or the home refused; a
# host re-run without a count keeping the runners there are; the tokens, from
# either name, kept out of every child's environment; and tart mode end to end with the real tart
# adapter: no token, a re-run keeping runner.env's count, --status, --remove.
# The platform: uname -s naming neither macOS nor Linux, or failing; a
# platform with no layer among the runner files; tart asked for on Linux
# (against a stand-in Linux layer) and an unknown mode there, each naming the
# platform's modes; and an adapter that declares no platforms. And on the
# fake Ubuntu machine of runner_helper_linux.bash, through the real
# platform/linux.sh: an aarch64 machine refused in host mode unless
# RUNNER_NO_ANDROID_E2E=1, which gets past the checks to the adapter's; and a
# setup that labels the runners no-android-e2e, masks the sleep targets, keeps
# unattended upgrades from rebooting and records the mode in ~/.linux-runner;
# host mode there in /opt/actions-runners with the Linux cache caps (a
# malformed one refused) and refused past 16 runners with Android E2E.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper
load runner_helper
load runner_helper_linux

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/host-setup.sh"
  runner_fakes
  RUNNER_HOME="$HOME/actions-runners"
}

host_setup() { run bash "$SCRIPT" "$@" </dev/null; }

# first_run: the whole setup once, with a token, as an operator would run it.
first_run() { RUNNER_REGISTRATION_TOKEN=token-for-the-first-run host_setup --yes; }

# recording_payload MODE: the shipped payload (runner/, lib/, setup/) in
# $BASE/payload, with an adapter for MODE that records each call and the
# inputs it was given in $CALLS.
recording_payload() {
  local payload="$BASE/payload"
  mkdir -p "$payload"
  cp -R "$REPO_ROOT/scripts/runner" "$REPO_ROOT/scripts/lib" "$REPO_ROOT/scripts/setup" "$payload/"
  cat >"$payload/runner/adapters/$1.sh" <<'EOF'
# shellcheck shell=bash
ADAPTER_PLATFORMS="macos"
record() { printf '%s %s %s %s %s %s\n' "$1" "$RUNNER_HOME" "$RUNNER_COUNT" "$RUNNER_NAME" "$RUNNER_LABELS" "$(env | grep -c '^RUNNER_MIN_FREE_GB=')" >>"$CALLS"; }
adapter_check() { record adapter_check; [ -z "${FAKE_CHECK_FAIL:-}" ] || die "the adapter's check failed"; }
adapter_setup() { record adapter_setup; }
adapter_status() { record adapter_status; }
adapter_remove() { record adapter_remove; }
EOF
  PAYLOAD_SCRIPT="$payload/runner/host-setup.sh"
}

@test "an unknown argument, or --status with --remove, is refused" {
  host_setup --boot
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "unknown argument: --boot (known: --yes, --status, --remove)" || fail "output: $output"
  host_setup --status --remove
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "--status and --remove do not go together" || fail "output: $output"
}

@test "no RUNNER_URL is named with where it comes from" {
  unset RUNNER_URL
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_URL (the organisation or repository URL" || fail "output: $output"
}

@test "a malformed RUNNER_MIN_FREE_GB, cache cap or RUNNER_COUNT is refused, and so is a count of 0" {
  local name
  for name in RUNNER_MIN_FREE_GB RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB RUNNER_COUNT; do
    env "$name=big" bash "$SCRIPT" --yes </dev/null >"$BASE/out" 2>&1 && fail "$name=big was accepted"
    { grep -qF "$name" "$BASE/out" && grep -qF "must be a non-negative integer (got 'big')" "$BASE/out"; } || fail "$name: $(cat "$BASE/out")"
  done
  RUNNER_COUNT=0 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "RUNNER_COUNT must be at least 1 (got 0); to remove every runner, run --remove" || fail "output: $output"
}

@test "more host runners than a quarter of the cores or one per 8 GB is warned about, not refused" {
  FAKE_CORES=8 FAKE_MEMORY=$((16 * 1073741824)) RUNNER_COUNT=3 first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "warn  3 runners on 8 cores: more than one per 4 cores (2)" || fail "output: $output"
  contains "$output" "warn  3 runners in 16 GB of memory: more than one per 8 GB (2)" || fail "output: $output"
  FAKE_CORES="" FAKE_MEMORY=unknown RUNNER_COUNT=3 first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "warn  could not read the number of cores (sysctl -n hw.ncpu)" || fail "output: $output"
  contains "$output" "warn  could not read the memory size (sysctl -n hw.memsize)" || fail "output: $output"
  RUNNER_COUNT=3 first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "warn  " || fail "warned on 16 cores and 64 GB: $output"
}

@test "tart mode is refused past two runners, naming the licence" {
  RUNNER_MODE=tart RUNNER_COUNT=3 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "tart mode runs at most 2 virtual machines (got RUNNER_COUNT=3): Apple's macOS licence allows two" || fail "output: $output"
}

@test "an unknown mode is refused, naming the known ones" {
  RUNNER_MODE=cloud host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "unknown runner mode 'cloud' (known: " || fail "output: $output"
  contains "$output" "host" || fail "host is not among the known modes: $output"
}

@test "another mode while one is set up is refused until --remove" {
  mkdir -p "$HOME/.macos-runner"
  printf 'host\n' >"$HOME/.macos-runner/mode"
  RUNNER_MODE=tart host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this Mac's runners are set up in host mode; run --remove first (it unregisters them), then set up tart" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
}

@test "an Intel Mac, or no reading from df, is refused" {
  FAKE_ARCH=x86_64 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this Mac is x86_64; the runner needs Apple Silicon (arm64)" || fail "output: $output"
  FAKE_DF_FAIL=1 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the free disk space on / from df" || fail "output: $output"
}

@test "a first setup needs 150 GB free; a Mac already set up does not" {
  FAKE_FREE_KB=$((100 * 1048576)) host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "only 100 GB free on /; a new runner needs at least 150 GB" || fail "output: $output"
  plant_runner 1
  FAKE_FREE_KB=$((100 * 1048576)) host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    arm64, 100 GB free on /" || fail "output: $output"
}

@test "automatic login not set is explained and refused, and never changed, even with --yes" {
  FAKE_AUTOLOGIN_USER="" host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "System Settings > Users and Groups > Automatically log in as: $(id -un)" || fail "output: $output"
  contains "$output" "automatic login is not set to $(id -un)" || fail "output: $output"
  FAKE_AUTOLOGIN_USER=someone-else host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "(it is someone-else)" || fail "output: $output"
  [ -z "$(stub_calls defaults | grep -v '^read' || true)" ] || fail "defaults changed something: $(stub_calls defaults)"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "no GUI session is refused" {
  FAKE_NO_GUI=1 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "$(id -un) has no GUI session" || fail "output: $output"
}

@test "without --yes and no terminal to ask on, a change is refused" {
  RUNNER_REGISTRATION_TOKEN=token host_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Turn off sleep, disk sleep and display sleep (sudo pmset)" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "the host adapter's check runs before anything changes" {
  FAKE_DEVELOPER_DIR="" first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode is not installed" || fail "output: $output"
  [ -z "$(stub_calls sudo)$(stub_calls pmset | grep -v -- -g || true)" ] || fail "changed the machine: $(stub_calls sudo)"
  [ ! -e "$HOME/.macos-runner/mode" ] || fail "recorded a mode that was never set up"
}

@test "the first run sets the Mac up, records host mode and sets up the runner" {
  unset RUNNER_NAME
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls pmset | grep -- -a)" = "-a sleep 0 disksleep 0 displaysleep 0" ] || fail "pmset: $(stub_calls pmset)"
  [ "$(stub_calls softwareupdate)" = "--schedule off" ] || fail "softwareupdate: $(stub_calls softwareupdate)"
  [ "$(stub_calls defaults | grep -c '^write /Library/Preferences/com.apple.SoftwareUpdate .* -bool false$')" = 3 ] ||
    fail "defaults: $(stub_calls defaults)"
  [ "$(cat "$HOME/.macos-runner/mode")" = host ] || fail "mode: $(cat "$HOME/.macos-runner/mode")"
  contains "$output" "ok    recorded host mode in $HOME/.macos-runner/mode" || fail "output: $output"
  contains "$(calls config.sh)" "--name mac-from-hostname-1 --labels macos-runner --work _work --replace in 1" || fail "config.sh: $(calls config.sh)"
  [ -f "$RUNNER_HOME/1/.runner" ] || fail "no runner in $RUNNER_HOME/1"
  contains "$output" "ok    mac-from-hostname-1 running, Metro 8081, mock API 8082" || fail "output: $output"
}

@test "a second run changes nothing and prints only ok lines" {
  first_run
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  : >"$CALLS"
  : >"$(stub_log sudo)"
  : >"$(stub_log curl)"
  host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local line
  while IFS= read -r line; do
    case "$line" in
      "  ok    wrote"* | "  ok    set"* | "  ok    recorded"* | *"turned off" | *"installed the service" | *"started the service" | *restarted* | *created*) fail "changed: $line" ;;
      "  ok    "* | "==> "* | "::group::"* | "::endgroup::" | "trace: "* | "") ;;
      *) fail "not an ok line: $line" ;;
    esac
  done <<<"$output"
  [ -z "$(stub_calls sudo)$(stub_calls curl)" ] || fail "changed the machine: $(stub_calls sudo) $(stub_calls curl)"
  [ -z "$(calls config.sh)" ] || fail "registered again: $(calls config.sh)"
}

@test "the adapter is called in order, with the inputs exported and each mode's default RUNNER_HOME" {
  recording_payload recorder
  RUNNER_MODE=recorder RUNNER_COUNT=4 run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$CALLS")" = "adapter_check $HOME/macos-runner/recorder 4 mac-one macos-runner 1
adapter_setup $HOME/macos-runner/recorder 4 mac-one macos-runner 1" ] || fail "calls: $(cat "$CALLS")"
  [ "$(cat "$HOME/.macos-runner/mode")" = recorder ] || fail "mode: $(cat "$HOME/.macos-runner/mode")"
  /bin/rm -rf "$HOME/.macos-runner"
  : >"$CALLS"
  recording_payload tart
  RUNNER_MODE=tart RUNNER_COUNT=2 RUNNER_HOME="$BASE/elsewhere" run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(cat "$CALLS")" "adapter_setup $BASE/elsewhere 2 " || fail "calls: $(cat "$CALLS")"
  /bin/rm -rf "$HOME/.macos-runner"
  : >"$CALLS"
  RUNNER_MODE=tart run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(cat "$CALLS")" "adapter_setup $HOME/macos-runner/tart 1 " || fail "calls: $(cat "$CALLS")"
}

@test "RUNNER_HOME must be absolute, and neither / nor the home itself" {
  local home
  for home in actions-runners ./runners / "$HOME" "$HOME/"; do
    RUNNER_HOME="$home" host_setup --yes
    [ "$status" -eq 1 ] || fail "RUNNER_HOME=$home was accepted: $output"
    contains "$output" "RUNNER_HOME must be" || fail "RUNNER_HOME=$home: $output"
  done
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
}

@test "a host re-run without a count keeps the runners there are, counting only directories holding config.sh" {
  recording_payload host
  mkdir -p "$RUNNER_HOME/1" "$RUNNER_HOME/3" "$RUNNER_HOME/7" "$RUNNER_HOME/toolchain"
  touch "$RUNNER_HOME/1/config.sh" "$RUNNER_HOME/3/config.sh" "$RUNNER_HOME/toolchain/config.sh"
  unset RUNNER_COUNT
  run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(cat "$CALLS")" "adapter_setup $RUNNER_HOME 3 " || fail "calls: $(cat "$CALLS")"
  : >"$CALLS"
  RUNNER_COUNT=1 run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  contains "$(cat "$CALLS")" "adapter_setup $RUNNER_HOME 1 " || fail "a given count was overridden: $(cat "$CALLS")"
  /bin/rm -rf "$RUNNER_HOME"
  : >"$CALLS"
  run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  contains "$(cat "$CALLS")" "adapter_setup $RUNNER_HOME 1 " || fail "no runners did not default to 1: $(cat "$CALLS")"
}

@test "a token, sent as RUNNER_* or as the LC_RUNNER_* ssh sends, reaches the adapter and no program it starts" {
  # remote-setup.sh sends each token under its previous name too,
  # LC_MACOS_RUNNER_*, for a Mac still on the previous runner files; this
  # script does not read it, and no program it starts inherits it either.
  recording_payload recorder
  cat >>"$BASE/payload/runner/adapters/recorder.sh" <<'EOF'
adapter_setup() {
  printf 'shell %s %s\n' "${RUNNER_REGISTRATION_TOKEN:-none}" "${RUNNER_REMOVAL_TOKEN:-none}" >>"$CALLS"
  printf 'child %s\n' "$(env | grep -c 'sent-registration\|plain-removal' || true)" >>"$CALLS"
}
EOF
  LC_RUNNER_REGISTRATION_TOKEN=sent-registration LC_MACOS_RUNNER_REGISTRATION_TOKEN=sent-registration \
    RUNNER_REMOVAL_TOKEN=plain-removal LC_MACOS_RUNNER_REMOVAL_TOKEN=plain-removal RUNNER_MODE=recorder \
    run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx "shell sent-registration plain-removal" "$CALLS" || fail "calls: $(cat "$CALLS")"
  grep -qx "child 0" "$CALLS" || fail "a token was exported to a child: $(cat "$CALLS")"
}

@test "an adapter's failing check stops the setup before the Mac is changed" {
  recording_payload recorder
  RUNNER_MODE=recorder FAKE_CHECK_FAIL=1 run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the adapter's check failed" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
  ! grep -q adapter_setup "$CALLS" || fail "set up after a failed check"
}

@test "--status shows the mode and the adapter's status, and changes nothing" {
  recording_payload recorder
  RUNNER_MODE=recorder run bash "$PAYLOAD_SCRIPT" --status </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "mode:     recorder (nothing set up yet)" || fail "output: $output"
  [ "$(cut -d' ' -f1 "$CALLS")" = adapter_status ] || fail "calls: $(cat "$CALLS")"
  [ ! -e "$HOME/.macos-runner/mode" ] || fail "status recorded a mode"
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  : >"$CALLS"
  unset RUNNER_URL
  host_setup --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "mode:     host" || fail "output: $output"
  not_contains "$output" "nothing set up yet" || fail "output: $output"
  contains "$output" "==> runner 1: mac-one-1" || fail "output: $output"
  [ -z "$(calls svc.sh | grep -v status || true)$(calls config.sh)" ] || fail "status changed something: $(cat "$CALLS")"
}

@test "--remove uses the recorded mode, removes its runners and forgets the mode" {
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  unset RUNNER_URL
  host_setup --remove
  [ "$status" -eq 1 ] || fail "removed without a token: $output"
  contains "$output" "missing required environment variable: RUNNER_REMOVAL_TOKEN" || fail "output: $output"
  [ -f "$HOME/.macos-runner/mode" ] || fail "the mode was forgotten while its runners stayed"
  RUNNER_REMOVAL_TOKEN=removal-token host_setup --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(calls config.sh)" "config.sh remove in 1" || fail "config.sh: $(calls config.sh)"
  contains "$(calls config.sh-environment)" "config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=removal-token in 1" ||
    fail "config.sh's environment: $(calls config.sh-environment)"
  [ ! -e "$RUNNER_HOME" ] || fail "the runners stayed"
  [ ! -e "$HOME/.macos-runner/mode" ] || fail "the mode stayed"
  contains "$output" "ok    removed the host runners" || fail "output: $output"
}

@test "it runs from the shipped payload alone, its pins from lib/versions.sh with no .mise.toml" {
  local payload="$BASE/payload"
  mkdir -p "$payload"
  cp -R "$REPO_ROOT/scripts/runner" "$REPO_ROOT/scripts/lib" "$REPO_ROOT/scripts/setup" "$payload/"
  RUNNER_REGISTRATION_TOKEN=token-for-the-first-run run bash "$payload/runner/host-setup.sh" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(sed -nE 's/^(node|pnpm|ruby) = //p' "$RUNNER_HOME/toolchain/.mise.toml" | tr '\n' ' ')" = \
    "\"$RUNNER_NODE_VERSION\" \"$RUNNER_PNPM_VERSION\" \"$RUNNER_RUBY_VERSION\" " ] ||
    fail "toolchain pins: $(cat "$RUNNER_HOME/toolchain/.mise.toml")"
  cmp -s "$RUNNER_HOME/1/hooks/runner/job-cleanup.sh" "$payload/runner/job-cleanup.sh" || fail "the hook is not the payload's"
}

# linux_payload: the shipped payload in $BASE/payload on a machine whose
# uname -s says Linux, with a stand-in platform/linux.sh that sets the
# platform's variables only, and a container adapter that declares Linux.
linux_payload() {
  local payload="$BASE/payload"
  mkdir -p "$payload"
  cp -R "$REPO_ROOT/scripts/runner" "$REPO_ROOT/scripts/lib" "$REPO_ROOT/scripts/setup" "$payload/"
  cat >"$payload/runner/platform/linux.sh" <<'EOF'
# shellcheck shell=bash
PLATFORM_STATE_DIR="$HOME/.linux-runner"
PLATFORM_DEFAULT_LABEL=linux-runner
PLATFORM_SHIP_DIR="$HOME/linux-runner"
PLATFORM_MIN_FIRST_FREE_GB=60
EOF
  printf '# shellcheck shell=bash\nADAPTER_PLATFORMS="linux"\n' >"$payload/runner/adapters/container.sh"
  stub_cmd uname 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi'
  PAYLOAD_SCRIPT="$payload/runner/host-setup.sh"
}

@test "tart on a Linux machine is refused before any change, naming host and container" {
  linux_payload
  RUNNER_MODE=tart run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "tart mode runs on macos, not on linux; the modes on linux are: container, host" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
  [ ! -e "$HOME/.linux-runner" ] && [ ! -e "$HOME/.macos-runner" ] || fail "recorded a mode"
  RUNNER_MODE=cloud run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "unknown runner mode 'cloud' (known: container, host)" || fail "an unknown mode on Linux: $output"
}

@test "a machine that is neither macOS nor Linux, or whose uname fails, is refused" {
  stub_cmd uname 'if [ "$1" = -m ]; then echo amd64; else echo FreeBSD; fi'
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this machine runs FreeBSD; the runners are set up on macOS (Darwin) and Linux only" || fail "output: $output"
  stub_cmd uname 'exit 1'
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the operating system (uname -s)" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
}

@test "a platform with no layer among the runner files is refused, naming it" {
  linux_payload
  rm "$BASE/payload/runner/platform/linux.sh"
  run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no platform layer for linux ($BASE/payload/runner/platform/linux.sh)" || fail "output: $output"
}

@test "Linux: host mode's checks run through platform/linux.sh and refuse an aarch64 machine without --no-android-e2e" {
  linux_fakes
  FAKE_ARCH=aarch64 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "==> Ubuntu, systemd and disk" || fail "the Linux layer's checks did not run: $output"
  contains "$output" "ok    Ubuntu 24.04, systemd, 200 GB free on /" || fail "output: $output"
  contains "$output" "an x86_64 machine is needed for Android E2E; this one is aarch64" || fail "output: $output"
  contains "$output" "set it up with --no-android-e2e" || fail "the way past is not named: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed the machine: $(stub_calls sudo)"
  [ ! -e "$HOME/.linux-runner" ] || fail "recorded a mode"

  # --no-android-e2e, which remote-setup.sh passes as RUNNER_NO_ANDROID_E2E=1:
  # past the platform's checks, to the host adapter's, which wants a token.
  RUNNER_NO_ANDROID_E2E=1 FAKE_ARCH=aarch64 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "ok    aarch64, no Android E2E: the runners get the label no-android-e2e" || fail "output: $output"
  contains "$output" "ok    sudo works for admin" || fail "output: $output"
  contains "$output" "==> host mode" || fail "output: $output"
  contains "$output" "ok    the runners run as github-runner, with no sudo" || fail "output: $output"
  contains "$output" "missing required environment variable: RUNNER_REGISTRATION_TOKEN" || fail "output: $output"
  [ ! -e "$HOME/.linux-runner" ] || fail "recorded a mode"
}

@test "Linux: the seam labels the runners no-android-e2e, keeps the machine awake and from rebooting, and records the mode" {
  linux_fakes
  recording_payload recorder
  sed -i.bak 's/^ADAPTER_PLATFORMS="macos"$/ADAPTER_PLATFORMS="linux"/' "$BASE/payload/runner/adapters/recorder.sh"
  RUNNER_MODE=recorder RUNNER_NO_ANDROID_E2E=1 run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(grep '^adapter_' "$CALLS")" = "adapter_check $HOME/linux-runner/recorder 1 linux-one linux-runner,no-android-e2e 1
adapter_setup $HOME/linux-runner/recorder 1 linux-one linux-runner,no-android-e2e 1" ] || fail "calls: $(cat "$CALLS")"
  local target
  for target in sleep suspend hibernate hybrid-sleep; do
    [ -f "$STATE/masked-$target.target" ] || fail "$target.target is not masked"
  done
  grep -qxF 'Unattended-Upgrade::Automatic-Reboot "false";' "$PLATFORM_APT_CONF_DIR/52linux-runner" || fail "unattended upgrades may reboot"
  [ "$(cat "$HOME/.linux-runner/mode")" = recorder ] || fail "mode: $(cat "$HOME/.linux-runner/mode" 2>&1)"
  [ ! -e "$HOME/.macos-runner" ] || fail "wrote the Mac's state directory"
}

@test "an adapter that declares its platforms on thousands of lines is read to the end, and its first line is used" {
  recording_payload recorder
  awk 'BEGIN { for (i = 0; i < 20000; i++) print "ADAPTER_PLATFORMS=\"macos\"" }' >>"$BASE/payload/runner/adapters/recorder.sh"
  RUNNER_MODE=recorder run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(cat "$CALLS")" "adapter_setup " || fail "calls: $(cat "$CALLS")"
}

@test "an adapter that declares no platforms is refused before it is sourced" {
  recording_payload recorder
  printf 'touch "$BASE/sourced"\n' >"$BASE/payload/runner/adapters/silent.sh"
  RUNNER_MODE=silent run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the silent adapter ($BASE/payload/runner/adapters/silent.sh) declares no ADAPTER_PLATFORMS line" || fail "output: $output"
  [ ! -e "$BASE/sourced" ] || fail "the adapter was sourced"
}

# tart_fakes: what the real tart adapter needs beyond the fake Mac: tart (an
# image built, every other call recorded), mise, the keychain, ssh-keygen, the
# App client, and every fixed path it writes moved under $BASE.
tart_fakes() {
  export VMS_JSON="$BASE/vms.json" TART_SCRIPTS_DIR="$BASE/tart-scripts" FAKE_TART_VERSION="$TART_VERSION"
  export RUNNER_SHARED_SCRIPTS_DIR="$BASE/shared-scripts"
  export RUNNER_APPLICATIONS_DIR="$BASE/applications" RUNNER_BIN_DIR="$BATS_TEST_TMPDIR/stub-bin" \
    RUNNER_LAUNCH_AGENTS_DIR="$BASE/agents" RUNNER_NEWSYSLOG_DIR="$BASE/newsyslog"
  mkdir -p "$TART_SCRIPTS_DIR" "$RUNNER_SHARED_SCRIPTS_DIR" "$RUNNER_NEWSYSLOG_DIR"
  printf '[{"Name":"macos-runner-26.1-built","Running":false}]' >"$VMS_JSON"
  stub_cmd tart 'case "$1" in --version) echo "$FAKE_TART_VERSION" ;; list) cat "$VMS_JSON" ;; *) echo "tart $*" >>"$CALLS" ;; esac'
  # mise exec -C DIR -- COMMAND runs COMMAND, as with node on PATH.
  stub_cmd mise 'echo "mise $*" >>"$CALLS"; if [ "$1 ${2:-}" = "exec -C" ]; then cd "$3" && shift 4 && exec "$@"; fi'
  stub_cmd security
  stub_cmd ssh-keygen 'while [ $# -gt 1 ]; do shift; done; echo key >"$1"; echo "ssh-ed25519 AAAA" >"$1.pub"'
  printf 'echo "github-app $*" >>"$CALLS"\n' >"$RUNNER_SHARED_SCRIPTS_DIR/github-app.sh"
}

@test "tart mode end to end through the seam: no token, set up, the count kept, status, remove" {
  tart_fakes
  local tart_home="$HOME/macos-runner/tart" agent
  RUNNER_MODE=tart RUNNER_COUNT=2 RUNNER_APP_ID=12 RUNNER_APP_INSTALLATION_ID=34 RUNNER_IMAGE=macos-runner-26.1-built \
    host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(grep -c '==> tart mode' <<<"$output")" = 1 ] || fail "the mode's step header is not printed once: $output"
  contains "$output" "ok    GitHub App 12 (installation 34), its key is in the keychain" || fail "output: $output"
  [ "$(cat "$HOME/.macos-runner/mode")" = tart ] || fail "mode: $(cat "$HOME/.macos-runner/mode")"
  for line in RUNNER_URL=https://github.com/example-organisation RUNNER_NAME=mac-one RUNNER_COUNT=2 \
    RUNNER_IMAGE=macos-runner-26.1-built RUNNER_APP_ID=12 RUNNER_APP_INSTALLATION_ID=34 \
    RUNNER_VM_CPU=7 RUNNER_VM_MEMORY_GB=28; do
    grep -qx "$line" "$tart_home/runner.env" || fail "no $line in runner.env: $(cat "$tart_home/runner.env")"
  done
  for agent in slot1 slot2 disk-clean; do
    [ -f "$RUNNER_LAUNCH_AGENTS_DIR/macos-runner.tart.$agent.plist" ] || fail "no $agent agent: $(ls "$RUNNER_LAUNCH_AGENTS_DIR")"
  done
  [ ! -e "$HOME/actions-runners" ] || fail "the host adapter ran"
  [ -z "$(calls config.sh)" ] || fail "registered a runner with a token: $(calls config.sh)"

  # A re-run with nothing but the URL keeps both slots and the App from runner.env.
  host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx RUNNER_COUNT=2 "$tart_home/runner.env" || fail "the count was not kept: $(cat "$tart_home/runner.env")"
  [ -f "$RUNNER_LAUNCH_AGENTS_DIR/macos-runner.tart.slot2.plist" ] || fail "slot 2 was unloaded"

  RUNNER_COUNT=3 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Apple's macOS licence allows two" || fail "output: $output"

  unset RUNNER_URL
  host_setup --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  { contains "$output" "mode:     tart" && contains "$output" "slot 1  7 CPUs, 28 GB; loaded, idle; last job: none yet" &&
    contains "$output" "slot 2" && contains "$output" "image   macos-runner-26.1-built"; } || fail "status: $output"

  host_setup --remove --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(calls github-app)" "github-app --config $tart_home/runner.env remove mac-one-slot" || fail "calls: $(cat "$CALLS")"
  contains "$(calls tart)" "tart delete macos-runner-26.1-built" || fail "the image stayed: $(cat "$CALLS")"
  [ ! -e "$tart_home" ] && [ ! -e "$HOME/.macos-runner/mode" ] || fail "left $tart_home or the mode behind"
  [ -z "$(ls "$RUNNER_LAUNCH_AGENTS_DIR")" ] || fail "agents left: $(ls "$RUNNER_LAUNCH_AGENTS_DIR")"
  contains "$output" "ok    removed the tart runners" || fail "output: $output"
}

@test "Linux: host mode keeps its runners in /opt/actions-runners with Gradle's and Android's cache caps, and at most 16 with Android E2E" {
  linux_fakes
  recording_payload host
  sed -i.bak 's/^ADAPTER_PLATFORMS="macos"$/ADAPTER_PLATFORMS="linux"/' "$BASE/payload/runner/adapters/host.sh"
  printf '%s\n' 'adapter_check() { record adapter_check; env | grep -E "^RUNNER_[A-Z_]*_CAP_GB=" | sort >>"$CALLS"; }' \
    >>"$BASE/payload/runner/adapters/host.sh"
  run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(sed -n 1,4p "$CALLS")" = "adapter_check /opt/actions-runners 1 linux-one linux-runner 1
RUNNER_ANDROID_CACHE_CAP_GB=10
RUNNER_GRADLE_CAP_GB=20
RUNNER_PNPM_STORE_CAP_GB=20" ] || fail "calls: $(cat "$CALLS")"
  RUNNER_GRADLE_CAP_GB=big run bash "$PAYLOAD_SCRIPT" --yes </dev/null
  [ "$status" -eq 1 ] && contains "$output" "RUNNER_GRADLE_CAP_GB" && contains "$output" "must be a non-negative integer (got 'big')" ||
    fail "a malformed Gradle cap: $status $output"
  # The real host adapter: past 16 runners, only without Android E2E.
  : >"$(stub_log sudo)"
  RUNNER_COUNT=17 host_setup --yes
  [ "$status" -eq 1 ] && contains "$output" "17 runners is more than the 16 that can run Android E2E on one machine" ||
    fail "17 runners: $status $output"
  [ -z "$(stub_calls sudo | grep -v '^-n true$')" ] || fail "changed the machine: $(stub_calls sudo)"
}
