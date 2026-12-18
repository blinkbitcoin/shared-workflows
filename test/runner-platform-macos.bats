#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/runner/platform/macos.sh - the macOS platform layer host-setup.sh
# sources before the adapter: each case sources it in a fresh bash after
# scripts/lib/common.sh and scripts/setup/lib.sh, as host-setup.sh does, with
# host-setup.sh's free_gb and recorded_mode beside it, against the fake Mac of
# runner_helper.bash.
#
# Covers the variables; platform_check (Apple Silicon or not, df unreadable,
# too little disk at a first setup and enough once set up, automatic login
# unset or another user's, never changed, and no GUI session);
# platform_host_check (the pinned Xcode passing; no Xcode, the Command Line
# Tools, or an Xcode not named for the pinned version refused);
# platform_runner_user_ensure (nothing, on a Mac);
# platform_keep_awake and platform_updates (changed once agreed, only ok lines
# when ready); platform_cores, platform_memory_gb and platform_boot_time (read,
# or unreadable); platform_runner_archive and platform_runner_sha256;
# platform_login_path (printed, a login zsh failing or printing nothing); the
# service: platform_service_name, platform_service_install (installed, already
# installed, svc.sh failing or recording nothing), platform_service_state and
# platform_service_describe (absent, not loaded, running, stopped),
# platform_service_where, platform_service_restart (a loaded one restarted, a
# failed restart, one not loaded loaded, a failed load warned) and
# platform_service_remove and platform_service_remove_hint; platform_toolchain (ios.sh with and without --yes,
# and failing); the simulator: platform_device_env, platform_device_ensure (made,
# kept, replaced when on another runtime unless its runner is busy, and every
# simctl failure), platform_device_erase (by name, every one, each failure a
# problem, no xcrun) and platform_device_remove (deleted, gone already, none
# named); platform_caches; platform_tmp_dir (TMPDIR, or nothing); the words
# and helpers the shared code takes from the platform (the host-mode home, the
# machine, the sshd hint, the kept tools, the job scratch and the disk hint;
# platform_as_runner and platform_as_runner_unattended, platform_user_home, platform_runner_home_ensure and
# _remove, platform_setup_scripts_dir, platform_job_scratch,
# platform_pnpm_store with pnpm, failing and absent, and
# platform_runner_sha256_variable); and
# platform_github_app_key (the PEM, a missing or
# empty item, one that is not base64); the machine's services, which a Mac
# has none of; and platform_packages, nothing on a Mac.
load test_helper
load runner_helper

setup() {
  MACOS="$REPO_ROOT/scripts/runner/platform/macos.sh"
  runner_fakes
  export RUNNER_HOME="$HOME/actions-runners" FAKE_RECORDED_MODE="" SETUP_YES=1
}

# in_platform BODY: BODY in a fresh strict bash that has sourced the platform
# layer the way host-setup.sh does, with its free_gb and recorded_mode, and a
# problem that warns and counts, as the job hooks' does.
in_platform() {
  run bash -c ": ; set -euo pipefail; . \"\$REPO_ROOT/scripts/lib/common.sh\"; . \"\$REPO_ROOT/scripts/setup/lib.sh\"
free_gb() { [ -z \"\${FAKE_DF_FAIL:-}\" ] || return 1; printf '%s\n' \$((\${FAKE_FREE_KB:-209715200} / 1048576)); }
recorded_mode=\"\$FAKE_RECORDED_MODE\"
problems=0
problem() { warn \"\$*\"; problems=\$((problems + 1)); }
source '$MACOS'; $1" </dev/null
}

# service_dir I: runner I's directory with the fake runner scripts in it.
service_dir() {
  local dir="$RUNNER_HOME/$1"
  mkdir -p "$dir"
  cp -R "$TEMPLATE/." "$dir/"
  printf '%s\n' "$dir"
}

@test "the variables name macOS's state, label, ship directory, first-setup disk and service session" {
  in_platform 'printf "%s\n" "$PLATFORM" "$PLATFORM_STATE_DIR" "$PLATFORM_DEFAULT_LABEL" "$PLATFORM_SHIP_DIR" "$PLATFORM_MIN_FIRST_FREE_GB" "$PLATFORM_SERVICE_SESSION"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "macos
$HOME/.macos-runner
macos-runner
$HOME/macos-runner
150
the logged-in screen session" ] || fail "output: $output"
}

@test "platform_check passes an Apple Silicon Mac with disk, automatic login and a GUI session" {
  in_platform platform_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> Apple Silicon and disk" || fail "output: $output"
  contains "$output" "ok    arm64, 200 GB free on /" || fail "output: $output"
  contains "$output" "ok    $(id -un) logs in automatically and has a GUI session" || fail "output: $output"
}

@test "platform_check refuses an Intel Mac, an unreadable df, and too little disk only at a first setup" {
  FAKE_ARCH=x86_64 in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this Mac is x86_64; the runner needs Apple Silicon (arm64)" || fail "output: $output"
  FAKE_DF_FAIL=1 in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the free disk space on / from df" || fail "output: $output"
  FAKE_FREE_KB=$((100 * 1048576)) in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "only 100 GB free on /; a new runner needs at least 150 GB (Xcode, simulator runtimes, builds)" || fail "output: $output"
  FAKE_RECORDED_MODE=host FAKE_FREE_KB=$((100 * 1048576)) in_platform platform_check
  [ "$status" -eq 0 ] || fail "a set-up Mac was refused: $output"
  contains "$output" "ok    arm64, 100 GB free on /" || fail "output: $output"
}

@test "platform_check refuses automatic login unset or another user's, never changing it, and no GUI session" {
  FAKE_AUTOLOGIN_USER="" in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "System Settings > Users and Groups > Automatically log in as: $(id -un)" || fail "output: $output"
  contains "$output" "automatic login is not set to $(id -un)" || fail "output: $output"
  FAKE_AUTOLOGIN_USER=someone-else in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "automatic login is not set to $(id -un) (it is someone-else)" || fail "output: $output"
  [ -z "$(stub_calls defaults | grep -v '^read' || true)$(stub_calls sudo)" ] || fail "changed something: $(stub_calls defaults)"
  FAKE_NO_GUI=1 in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "$(id -un) has no GUI session" || fail "output: $output"
  contains "$output" "the runner service is a LaunchAgent" || fail "output: $output"
}

@test "PLATFORM_HOST_TOOLS names what host mode checks beyond the toolchain" {
  in_platform 'printf "%s\n" "$PLATFORM_HOST_TOOLS"'
  [ "$status" -eq 0 ] && [ "$output" = Xcode ] || fail "$status: $output"
}

@test "platform_host_check passes the pinned Xcode, selected, at the name the iOS jobs select" {
  in_platform platform_host_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    Xcode selected: /Applications/Xcode.app/Contents/Developer" || fail "output: $output"
  contains "$output" "ok    Xcode $IOS_XCODE_VERSION is at $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app" || fail "output: $output"
}

@test "platform_host_check refuses no Xcode, the Command Line Tools, and an Xcode not named for the pinned version" {
  FAKE_DEVELOPER_DIR="" in_platform platform_host_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode is not installed. Install it from the App Store (Xcode $IOS_XCODE_VERSION, as $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app), then: sudo xcode-select -s $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app/Contents/Developer" ||
    fail "output: $output"
  FAKE_DEVELOPER_DIR=/Library/Developer/CommandLineTools in_platform platform_host_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the Command Line Tools are selected (/Library/Developer/CommandLineTools), not Xcode. Run: sudo xcode-select -s" || fail "output: $output"
  /bin/rm -rf "$WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app"
  in_platform platform_host_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "Xcode $IOS_XCODE_VERSION is not at $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app. The iOS jobs select Xcode by that name and nothing else" || fail "output: $output"
  contains "$output" "sudo mv $WORKFLOWS_APPLICATIONS_DIR/Xcode.app $WORKFLOWS_APPLICATIONS_DIR/Xcode_$IOS_XCODE_VERSION.app" || fail "output: $output"
}

@test "platform_runner_user_ensure changes nothing on a Mac, whose runners run as the logged-in user" {
  in_platform 'platform_runner_user_ensure; echo "status $?"'
  [ "$status" -eq 0 ] && [ "$output" = "status 0" ] || fail "$status: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "platform_keep_awake turns sleep off once agreed, and only says so when it is off" {
  SETUP_YES=0 in_platform platform_keep_awake
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Turn off sleep, disk sleep and display sleep (sudo pmset)" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
  in_platform platform_keep_awake
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls pmset | grep -- -a)" = "-a sleep 0 disksleep 0 displaysleep 0" ] || fail "pmset: $(stub_calls pmset)"
  contains "$output" "ok    sleep, disk sleep and display sleep turned off" || fail "output: $output"
  : >"$(stub_log pmset)"
  in_platform platform_keep_awake
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> keep the Mac awake" || fail "output: $output"
  contains "$output" "ok    sleep, disk sleep and display sleep are off" || fail "output: $output"
  [ -z "$(stub_calls pmset | grep -- -a || true)" ] || fail "changed again: $(stub_calls pmset)"
}

@test "platform_updates turns automatic macOS updates off, and only says so when they are" {
  in_platform platform_updates
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls softwareupdate)" = "--schedule off" ] || fail "softwareupdate: $(stub_calls softwareupdate)"
  [ "$(stub_calls defaults | grep -c '^write /Library/Preferences/com.apple.SoftwareUpdate .* -bool false$')" = 3 ] ||
    fail "defaults: $(stub_calls defaults)"
  contains "$output" "ok    automatic macOS updates turned off" || fail "output: $output"
  : >"$(stub_log softwareupdate)"
  in_platform platform_updates
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> automatic macOS updates" || fail "output: $output"
  contains "$output" "ok    automatic macOS updates are off" || fail "output: $output"
  [ -z "$(stub_calls softwareupdate)" ] || fail "changed again: $(stub_calls softwareupdate)"
}

@test "platform_cores and platform_memory_gb print whole numbers, and warn and fail when unreadable" {
  FAKE_CORES=12 FAKE_MEMORY=$((32 * 1073741824 + 5)) in_platform 'platform_cores; platform_memory_gb'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "12
32" ] || fail "output: $output"
  FAKE_CORES="" in_platform 'platform_cores || echo "status $?"'
  contains "$output" "warn  could not read the number of cores (sysctl -n hw.ncpu)" || fail "output: $output"
  contains "$output" "status 1" || fail "output: $output"
  FAKE_MEMORY=unknown in_platform 'platform_memory_gb || echo "status $?"'
  contains "$output" "warn  could not read the memory size (sysctl -n hw.memsize)" || fail "output: $output"
  contains "$output" "status 1" || fail "output: $output"
}

@test "platform_boot_time prints the last boot, and fails silently without one" {
  FAKE_BOOT_TIME=1700000000 in_platform platform_boot_time
  [ "$status" -eq 0 ] && [ "$output" = 1700000000 ] || fail "$status: $output"
  in_platform 'platform_boot_time || echo "status $?"'
  [ "$output" = "status 1" ] || fail "output: $output"
}

@test "platform_runner_archive and platform_runner_sha256 name the pinned macOS arm64 runner" {
  in_platform 'platform_runner_archive; platform_runner_sha256'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz
$ACTIONS_RUNNER_SHA256" ] || fail "output: $output"
}

@test "platform_login_path prints a login zsh's PATH, and dies when it fails or prints nothing" {
  FAKE_LOGIN_PATH=/opt/homebrew/bin:/usr/bin in_platform 'printf "[%s]\n" "$(platform_login_path)"'
  [ "$status" -eq 0 ] && [ "$output" = "[/opt/homebrew/bin:/usr/bin]" ] || fail "$status: $output"
  FAKE_ZSH_FAIL=1 in_platform platform_login_path
  [ "$status" -eq 1 ] && contains "$output" "a login zsh could not print its PATH" || fail "$status: $output"
  FAKE_LOGIN_PATH="" in_platform platform_login_path
  [ "$status" -eq 1 ] && contains "$output" "a login zsh printed an empty PATH" || fail "$status: $output"
}

@test "platform_service_install installs the service once, and dies when svc.sh fails or records none" {
  local dir
  dir="$(service_dir 1)"
  in_platform "platform_service_install '$dir'; platform_service_name '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    installed the service actions.runner.example.1" || fail "output: $output"
  [ "${lines[${#lines[@]} - 1]}" = actions.runner.example.1 ] || fail "name: $output"
  in_platform "platform_service_install '$dir'"
  contains "$output" "ok    the service actions.runner.example.1 is installed" || fail "output: $output"
  [ "$(calls svc.sh)" = "svc.sh install in 1" ] || fail "svc.sh: $(calls svc.sh)"
  dir="$(service_dir 2)"
  FAKE_SVC_INSTALL_FAIL=1 in_platform "platform_service_install '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "svc.sh install failed in $dir" || fail "$status: $output"
  FAKE_SVC_NO_SERVICE=1 in_platform "platform_service_install '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "svc.sh install in $dir recorded no service in .service" || fail "$status: $output"
}

@test "platform_service_state and platform_service_describe tell absent, not loaded, running and stopped apart" {
  local dir label
  dir="$(service_dir 1)"
  label=actions.runner.example.1
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'; printf '[%s]\n' \"\$(platform_service_name '$dir')\""
  [ "$output" = "absent
not installed
[]" ] || fail "not installed: $output"
  in_platform "platform_service_install '$dir' >/dev/null; platform_service_state '$dir'; platform_service_describe '$dir'"
  [ "$output" = "absent
not loaded in the logged-in screen session" ] || fail "not loaded: $output"
  touch "$STATE/loaded-$label"
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'"
  [ "$output" = "running
running" ] || fail "running: $output"
  touch "$STATE/stopped-$label"
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'; platform_service_where"
  [ "$output" = "stopped
loaded, not running
the logged-in screen session (gui/$(id -u))" ] || fail "stopped: $output"
}

@test "platform_service_restart restarts a loaded service, loads one that is not, and says when it cannot" {
  local dir label gui
  dir="$(service_dir 1)"
  label=actions.runner.example.1
  gui="gui/$(id -u)"
  in_platform "platform_service_install '$dir' >/dev/null; platform_service_restart '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    loaded the service in the logged-in screen session ($gui)" || fail "output: $output"
  [ -f "$STATE/loaded-$label" ] || fail "not loaded"
  in_platform "platform_service_restart '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    restarted the service to read the new settings" || fail "output: $output"
  contains "$(stub_calls launchctl)" "kickstart -k $gui/$label" || fail "launchctl: $(stub_calls launchctl)"
  FAKE_KICKSTART_FAIL=1 in_platform "platform_service_restart '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "could not restart $label in $gui to read the new settings" || fail "$status: $output"
  rm -f "$STATE/loaded-$label"
  FAKE_BOOTSTRAP_FAIL=1 in_platform "platform_service_restart '$dir' || echo \"status \$?\""
  contains "$output" "warn  could not load $label into the logged-in screen session ($gui). Is $(id -un) logged in at the Mac's screen?" ||
    fail "output: $output"
  contains "$output" "status 1" || fail "output: $output"
}

@test "platform_service_remove unloads and uninstalls a service, and leaves a runner without one alone" {
  local dir label
  dir="$(service_dir 1)"
  label=actions.runner.example.1
  in_platform "platform_service_install '$dir' >/dev/null; platform_service_restart '$dir' >/dev/null; platform_service_remove '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    unloaded and uninstalled its service $label" || fail "output: $output"
  [ ! -f "$STATE/loaded-$label" ] && [ ! -f "$dir/.service" ] || fail "the service stayed"
  in_platform "platform_service_remove '$dir'"
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "$status: $output"
}

@test "platform_service_remove_hint names svc.sh stop and uninstall in the runner's directory" {
  in_platform "platform_service_remove_hint '$RUNNER_HOME/2'"
  [ "$status" -eq 0 ] && [ "$output" = "cd $RUNNER_HOME/2 && ./svc.sh stop && ./svc.sh uninstall" ] || fail "$status: $output"
}

@test "platform_toolchain runs ios.sh in the toolchain directory, passing --yes on, and dies when it fails" {
  mkdir -p "$BASE/toolchain"
  SETUP_YES=1 in_platform "platform_toolchain '$BASE/toolchain'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls ios.sh)" = "ios.sh --yes in $BASE/toolchain" ] || fail "ios.sh: $(calls ios.sh)"
  : >"$CALLS"
  SETUP_YES=0 in_platform "platform_toolchain '$BASE/toolchain'"
  [ "$(calls ios.sh)" = "ios.sh  in $BASE/toolchain" ] || fail "ios.sh: $(calls ios.sh)"
  FAKE_IOS_STATUS=3 in_platform "platform_toolchain '$BASE/toolchain'"
  [ "$status" -eq 1 ] && contains "$output" "ios.sh failed; fix what it named and re-run" || fail "$status: $output"
}

@test "platform_device_env names runner i's simulator" {
  in_platform 'platform_device_env 3'
  [ "$status" -eq 0 ] && [ "$output" = WORKFLOWS_SIM_NAME=mac-one-3 ] || fail "$status: $output"
}

@test "platform_device_ensure makes the simulator on the pinned runtime, and keeps one already there" {
  in_platform 'platform_device_ensure 2'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    created the simulator mac-one-2 (UDID-mac-one-2: com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro on com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-})" ||
    fail "output: $output"
  grep -q 'simctl delete unavailable' "$CALLS" || fail "the unavailable simulators were not deleted"
  in_platform 'platform_device_ensure 2'
  [ "$status" -eq 0 ] && contains "$output" "ok    simulator mac-one-2" || fail "$status: $output"
}

@test "platform_device_ensure replaces a simulator on another runtime, unless its runner is busy" {
  printf 'com.apple.CoreSimulator.SimRuntime.iOS-17-5' >"$STATE/sims/mac-one-1"
  mkdir -p "$HOME/.macos-runner/busy"
  echo "1 0" >"$HOME/.macos-runner/busy/1"
  in_platform 'platform_device_ensure 1'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "warn  simulator mac-one-1 is not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime, but runner 1 is running a job" || fail "output: $output"
  [ "$(cat "$STATE/sims/mac-one-1")" = com.apple.CoreSimulator.SimRuntime.iOS-17-5 ] || fail "a busy runner's simulator was replaced"
  rm "$HOME/.macos-runner/busy/1"
  FAKE_SIMCTL_DELETE_FAIL=1 in_platform 'platform_device_ensure 1'
  [ "$status" -eq 1 ] && contains "$output" "xcrun simctl could not delete the simulator mac-one-1, which is not on iOS $IOS_SDK_VERSION" || fail "$status: $output"
  in_platform 'platform_device_ensure 1'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    deleted the simulator mac-one-1, which was not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime" || fail "output: $output"
  [ "$(cat "$STATE/sims/mac-one-1")" = "com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}" ] || fail "not on the pinned runtime"
}

@test "platform_device_ensure dies naming each simctl failure, and a missing runtime or device type" {
  local setting
  for setting in FAKE_SIMCTL_LIST_FAIL:"could not list the simulators" FAKE_SIMCTL_RUNTIMES_FAIL:"could not list the runtimes" \
    FAKE_SIMCTL_TYPES_FAIL:"could not list the device types" FAKE_SIMCTL_CREATE_FAIL:"could not create the simulator mac-one-1" \
    FAKE_NO_PINNED_RUNTIME:"no iOS $IOS_SDK_VERSION simulator runtime" FAKE_IPHONES=none:"no iPhone device type"; do
    local name="${setting%%:*}" want="${setting#*:}"
    case "$name" in *=*) ;; *) name="$name=1" ;; esac
    env "$name" bash -c ": ; set -euo pipefail; . \"\$REPO_ROOT/scripts/lib/common.sh\"; . \"\$REPO_ROOT/scripts/setup/lib.sh\"; source '$MACOS'; platform_device_ensure 1" \
      </dev/null >"$BASE/out" 2>&1 && fail "$name: passed: $(cat "$BASE/out")"
    grep -qF "$want" "$BASE/out" || fail "$name: $(cat "$BASE/out")"
  done
}

@test "platform_device_ensure warns when the unavailable simulators cannot be deleted" {
  stub_cmd xcrun 'case "$*" in "simctl delete unavailable") exit 1 ;; "simctl list devices available") printf "    mac-one-1 (UDID) (Shutdown)\n" ;; esac'
  in_platform 'platform_device_ensure 1'
  contains "$output" "warn  xcrun simctl could not delete the unavailable simulators" || fail "output: $output"
}

@test "platform_device_erase shuts down and erases the named simulator, or every one, each failure a problem" {
  stub_cmd xcrun '[ -z "${FAKE_XCRUN_FAIL:-}" ] || exit 1
case "$2 ${3:-}" in
  "list devices") printf "== Devices ==\n-- iOS 18.2 --\n    mac-one-20 (UDID-20) (Shutdown)\n    mac-one-2 (UDID-2) (Booted)\n" ;;
  "shutdown "*) [ -z "${FAKE_SHUTDOWN_FAIL:-}" ] ;;
  "erase "*) [ -z "${FAKE_ERASE_FAIL:-}" ] ;;
esac'
  WORKFLOWS_SIM_NAME=mac-one-2 FAKE_SHUTDOWN_FAIL=1 in_platform 'platform_device_erase 2; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "shut down and erased this runner's simulator, mac-one-2 (UDID-2)" || fail "output: $output"
  contains "$output" "problems 0" || fail "a failed shutdown is a problem: $output"
  contains "$(stub_calls xcrun)" "simctl erase UDID-2" || fail "xcrun: $(stub_calls xcrun)"
  WORKFLOWS_SIM_NAME=mac-one-2 FAKE_ERASE_FAIL=1 in_platform 'platform_device_erase 2; echo "problems $problems"'
  contains "$output" "xcrun simctl erase UDID-2 (mac-one-2) failed" && contains "$output" "problems 1" || fail "output: $output"
  WORKFLOWS_SIM_NAME=mac-one-3 in_platform 'platform_device_erase 3; echo "problems $problems"'
  contains "$output" "no available simulator named mac-one-3 to erase; the runner setup creates it" && contains "$output" "problems 1" ||
    fail "output: $output"
  in_platform 'platform_device_erase 1; echo "problems $problems"'
  contains "$output" "shut down and erased every simulator" && contains "$output" "problems 0" || fail "output: $output"
  FAKE_XCRUN_FAIL=1 in_platform 'platform_device_erase 1; echo "problems $problems"'
  contains "$output" "xcrun simctl shutdown all failed" && contains "$output" "xcrun simctl erase all failed" &&
    contains "$output" "problems 2" || fail "output: $output"
  in_platform 'PATH=/nowhere; platform_device_erase 1; echo "problems $problems"'
  [ "$output" = "problems 0" ] || fail "without xcrun: $output"
}

@test "platform_device_remove deletes runner i's simulator, by the name in its .env" {
  mkdir -p "$RUNNER_HOME/1" "$RUNNER_HOME/2" "$RUNNER_HOME/3"
  printf 'WORKFLOWS_SIM_NAME=mac-one-1\n' >"$RUNNER_HOME/1/.env"
  printf 'WORKFLOWS_SIM_NAME=mac-one-2\n' >"$RUNNER_HOME/2/.env"
  touch "$STATE/sims/mac-one-1"
  in_platform 'platform_device_remove 1; platform_device_remove 2; platform_device_remove 3'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "  ok    deleted the simulator mac-one-1
  ok    no simulator mac-one-2 to delete" ] || fail "output: $output"
  [ ! -e "$STATE/sims/mac-one-1" ] || fail "the simulator stayed"
}

@test "platform_caches names CocoaPods' cache and Xcode's DerivedData, in the status listing's order, with their cap variables, default caps and short names" {
  in_platform platform_caches
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "CocoaPods cache|$HOME/Library/Caches/CocoaPods|RUNNER_COCOAPODS_CAP_GB|10|CocoaPods
Xcode DerivedData|$HOME/Library/Developer/Xcode/DerivedData|RUNNER_DERIVED_DATA_CAP_GB|30|DerivedData" ] || fail "output: $output"
}

@test "platform_tmp_dir prints TMPDIR, and nothing when it is unset, so a Mac's hook prunes no temporary directory then" {
  TMPDIR="$BASE/tmp" in_platform platform_tmp_dir
  [ "$status" -eq 0 ] && [ "$output" = "$BASE/tmp" ] || fail "set: $status $output"
  in_platform 'unset TMPDIR; platform_tmp_dir'
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "unset: $status $output"
}

@test "platform_github_app_key prints the PEM the login keychain keeps in base64" {
  printf -- '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' >"$BASE/key.pem"
  export KEY_B64
  KEY_B64="$(openssl base64 -A -in "$BASE/key.pem")"
  stub_cmd security 'printf "%s" "$KEY_B64"'
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$(cat "$BASE/key.pem")" ] || fail "output: $output"
  [ "$(stub_calls security)" = "find-generic-password -s macos-runner-github-app -a 4242 -w" ] || fail "security: $(stub_calls security)"
}

@test "platform_github_app_key dies naming the command for a missing or empty item, and one not in base64" {
  stub_cmd security 'exit 44'
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "security add-generic-password -U -s macos-runner-github-app -a \"4242\"" || fail "missing: $output"
  stub_cmd security 'exit 0'
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "no GitHub App key in the keychain item macos-runner-github-app for App 4242" || fail "empty: $output"
  stub_cmd security 'printf "%s" "bm90IGEga2V5"'
  stub_cmd openssl 'case "$1" in base64) exit 1 ;; esac'
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "signing the App JWT failed: the keychain item macos-runner-github-app is not base64" || fail "not base64: $output"
}

@test "the words the shared code takes from the platform keep the Mac's own" {
  in_platform 'printf "%s\n" "$PLATFORM_HOST_HOME" "$PLATFORM_MACHINE_WORD" "$PLATFORM_KEPT_WORDS" "$PLATFORM_SSHD_ACCEPT_ENV" "$PLATFORM_JOB_SCRATCH_WORDS" "$PLATFORM_DISK_HINT"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$HOME/actions-runners
Mac
Xcode
AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf
the CoreSimulator caches and Maestro's test output
Remove Xcode versions no job uses (/Applications/Xcode_*.app), unused simulator runtimes (xcrun simctl runtime list, then xcrun simctl runtime delete), and large files in $HOME" ] ||
    fail "output: $output"
}

@test "the runners' user is this one: commands run as they are, in this home, with the shipped setup scripts" {
  in_platform 'printf "x\n" | platform_as_runner cat; printf "y\n" | platform_as_runner_unattended cat; platform_user_home; platform_setup_scripts_dir /anywhere; platform_runner_sha256_variable'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "x
y
$HOME
$HOST_SETUP_SCRIPTS
ACTIONS_RUNNER_SHA256" ] || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
  in_platform 'platform_runner_home_ensure'
  [ "$status" -eq 0 ] && [ -z "$output" ] && [ ! -e "$RUNNER_HOME" ] || fail "made RUNNER_HOME: $status $output"
  mkdir -p "$RUNNER_HOME"
  in_platform 'platform_runner_home_remove; platform_runner_home_remove'
  [ "$status" -eq 0 ] && [ ! -e "$RUNNER_HOME" ] || fail "remove: $status $output"
  mkdir -p "$RUNNER_HOME/1"
  in_platform 'platform_runner_home_remove'
  [ "$status" -eq 0 ] && [ -d "$RUNNER_HOME/1" ] || fail "removed a RUNNER_HOME with a runner in it: $status $output"
}

@test "platform_job_scratch lists the CoreSimulator caches and Maestro's output, and platform_pnpm_store asks pnpm or takes its default" {
  in_platform 'platform_job_scratch; platform_pnpm_store'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$HOME/Library/Developer/CoreSimulator/Caches
$HOME/.maestro/tests
$HOME/Library/pnpm/store/v10" ] || fail "output: $output"
  stub_cmd pnpm 'exit 1'
  in_platform platform_pnpm_store
  [ "$output" = "$HOME/Library/pnpm/store" ] || fail "pnpm failing: $output"
  /bin/rm -f "$BATS_TEST_TMPDIR/stub-bin/pnpm"
  PATH="$BATS_TEST_TMPDIR/stub-bin:/usr/bin:/bin" in_platform platform_pnpm_store
  [ "$output" = "$HOME/Library/pnpm/store" ] || fail "no pnpm: $output"
}

@test "platform_machine_services_ensure, _status and _remove do nothing on a Mac, whose runners share no service" {
  in_platform 'platform_machine_services_ensure; platform_machine_services_status; platform_machine_services_remove'
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "$status: $output"
  [ -z "$(stub_calls sudo)$(stub_calls launchctl)" ] || fail "changed something: $(stub_calls sudo) $(stub_calls launchctl)"
}

@test "platform_packages does nothing on a Mac, whose toolchain.sh needs no packages first" {
  in_platform platform_packages
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "$status: $output"
  [ -z "$(stub_calls sudo)$(cat "$CALLS")" ] || fail "changed something: $(stub_calls sudo) $(cat "$CALLS")"
}
