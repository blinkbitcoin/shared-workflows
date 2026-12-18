# shellcheck shell=bash
# The Mac that test/runner-host-setup.bats and test/runner-adapters-host.bats
# set runners up on: fakes of uname, df, du, defaults, launchctl, pmset, sudo,
# softwareupdate, sysctl, hostname, curl, shasum, tar, zsh, pnpm, xcode-select
# and xcrun, of the setup scripts the host adapter calls (HOST_SETUP_SCRIPTS),
# and of the runner's own config.sh, svc.sh and bin/Runner.Listener, which the
# fake tar unpacks into a runner directory. HOME and TMPDIR are under
# $BATS_TEST_TMPDIR (the job hooks prune TMPDIR's day-old entries with the
# real find and rm, so the machine's own must never be it); the fakes keep the machine's state (power, update settings, each runner's
# service, the simulators) in $STATE, so a second run sees what the first one
# changed. Load it after test_helper and call runner_fakes from setup().

runner_fakes() {
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export HOME="$BASE/home" STATE="$BASE/state" CALLS="$BASE/calls" TMPDIR="$BASE/tmp"
  export HOST_SETUP_SCRIPTS="$BASE/setup-scripts" TEMPLATE="$BASE/runner-template"
  mkdir -p "$HOME" "$STATE/sims" "$HOST_SETUP_SCRIPTS" "$TMPDIR"
  : >"$CALLS"
  unset RUNNER_HOME RUNNER_NAME RUNNER_LABELS RUNNER_GROUP RUNNER_MIN_FREE_GB RUNNER_REGISTRATION_TOKEN \
    RUNNER_REMOVAL_TOKEN RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB \
    RUNNER_MODE RUNNER_COUNT SETUP_YES GITHUB_STEP_SUMMARY MISE_DATA_DIR
  export RUNNER_URL=https://github.com/example-organisation RUNNER_NAME=mac-one SETUP_RETRY_DELAY=0
  export FAKE_AUTOLOGIN_USER
  FAKE_AUTOLOGIN_USER="$(id -un)"
  # The Xcode the host adapter looks for, by the name the iOS jobs select
  # (Xcode_<pinned version>.app), in an /Applications of this test's own: the
  # machine's real one must never decide a test.
  local pinned_xcode
  pinned_xcode="$(. "$REPO_ROOT/scripts/lib/versions.sh" && printf '%s' "$IOS_XCODE_VERSION")"
  export WORKFLOWS_APPLICATIONS_DIR="$BASE/Applications"
  mkdir -p "$WORKFLOWS_APPLICATIONS_DIR/Xcode_$pinned_xcode.app/Contents/Developer"

  stub_cmd uname 'if [ "$1" = -m ]; then echo "${FAKE_ARCH:-arm64}"; else echo Darwin; fi'
  stub_cmd df '[ -z "${FAKE_DF_FAIL:-}" ] || exit 1
printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/disk3s1 1 1 %s 1%% /\n" "${FAKE_FREE_KB:-209715200}"'
  stub_cmd du 'printf "1.5G\t%s\n" "$2"'
  stub_cmd defaults - <<'EOF'
case "$1 $2" in
  "read /Library/Preferences/com.apple.loginwindow") [ -n "$FAKE_AUTOLOGIN_USER" ] && echo "$FAKE_AUTOLOGIN_USER" ;;
  "read /Library/Preferences/com.apple.SoftwareUpdate") cat "$STATE/update-$3" 2>/dev/null ;;
  "write /Library/Preferences/com.apple.SoftwareUpdate") echo 0 >"$STATE/update-$3" ;;
  *) exit 1 ;;
esac
EOF
  # launchctl print gui/<uid>[/SERVICE]: a GUI session unless FAKE_NO_GUI; a
  # service is loaded there once its svc.sh started it.
  # launchctl, aware of the domain: only the logged-in screen session's,
  # gui/<this uid>, holds the services ($STATE/loaded-<label>); any other
  # domain fails, so a call into the ssh session's own is caught.
  stub_cmd launchctl - <<'EOF'
[ -z "${FAKE_NO_GUI:-}" ] || exit 1
gui="gui/$(id -u)"
case "$1" in
  print)
    case "$2" in
      "$gui") exit 0 ;;
      "$gui"/*)
        [ -f "$STATE/loaded-${2##*/}" ] || exit 113
        if [ -f "$STATE/stopped-${2##*/}" ]; then echo "state = not running"; else echo "state = running"; fi ;;
      *) exit 1 ;;
    esac ;;
  kickstart)
    [ "$2" = -k ] && [ "${3%/*}" = "$gui" ] && [ -f "$STATE/loaded-${3##*/}" ] || exit 1
    [ -z "${FAKE_KICKSTART_FAIL:-}" ] || exit 1 ;;
  bootstrap)
    [ "$2" = "$gui" ] || exit 1
    [ -z "${FAKE_BOOTSTRAP_FAIL:-}" ] || exit 5
    label="${3##*/}"
    touch "$STATE/loaded-${label%.plist}" ;;
  bootout)
    [ "${2%/*}" = "$gui" ] || exit 1
    [ -f "$STATE/loaded-${2##*/}" ] || exit 3
    /bin/rm -f "$STATE/loaded-${2##*/}" ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd pmset - <<'EOF'
if [ "$1" = -g ]; then
  if [ -f "$STATE/awake" ]; then printf ' sleep 0\n disksleep 0\n displaysleep 0\n'; else printf ' sleep 1\n disksleep 10\n displaysleep 10\n'; fi
else
  touch "$STATE/awake"
fi
EOF
  stub_cmd sudo 'exec "$@"'
  stub_cmd softwareupdate
  stub_cmd hostname 'echo mac-from-hostname'
  # kern.boottime: FAKE_BOOT_TIME seconds since the epoch, or nothing unset.
  stub_cmd sysctl 'case "$2" in hw.ncpu) printf "%s\n" "${FAKE_CORES-16}" ;; hw.memsize) printf "%s\n" "${FAKE_MEMORY-68719476736}" ;;
  kern.boottime) [ -z "${FAKE_BOOT_TIME:-}" ] || printf "{ sec = %s, usec = 0 } Thu Jan  1 00:00:00 1970\n" "$FAKE_BOOT_TIME" ;; esac'
  stub_cmd xcode-select 'printf "%s\n" "${FAKE_DEVELOPER_DIR-/Applications/Xcode.app/Contents/Developer}"'
  # curl -o FILE URL: a stand-in archive at FILE, or a failure.
  stub_cmd curl - <<'EOF'
[ -z "${FAKE_CURL_FAIL:-}" ] || exit 22
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; *) shift ;; esac; done
echo archive >"$out"
EOF
  stub_cmd shasum 'echo "${FAKE_SHA:-$ACTIONS_RUNNER_SHA256}  $3"'
  # tar -xzf ARCHIVE -C DIRECTORY: the runner template into DIRECTORY.
  stub_cmd tar - <<'EOF'
[ -z "${FAKE_TAR_FAIL:-}" ] || exit 1
[ "$3" = -C ] && [ -d "$4" ] || exit 2
cp -R "$TEMPLATE/." "$4/"
EOF
  stub_cmd zsh 'if [ -n "${FAKE_ZSH_FAIL:-}" ]; then exit 1; fi; printf %s "${FAKE_LOGIN_PATH-/opt/homebrew/bin:/usr/bin:/bin}"'
  stub_cmd pnpm 'echo "$HOME/Library/pnpm/store/v10"'
  # xcrun simctl: the simulators are the files in $STATE/sims, named after
  # each device; two iOS runtimes and three device types to choose from.
  stub_cmd xcrun - <<'EOF'
[ "$1" = simctl ] || exit 0
shift
case "$1 ${2:-} ${3:-}" in
  "list devices available")
    [ -z "${FAKE_SIMCTL_LIST_FAIL:-}" ] || exit 1
    printf '== Devices ==\n'
    # A simulator file holds the runtime it was created on (empty: the pinned one).
    for sim in "$STATE"/sims/*; do
      [ -f "$sim" ] || continue
      id="$(cat "$sim")"; id="${id:-com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}}"
      version="${id##*iOS-}"
      printf -- '-- iOS %s --\n    %s (UDID-%s) (Shutdown)\n' "${version//-/.}" "${sim##*/}" "${sim##*/}"
    done
    exit 0 ;;
  "list runtimes available")
    [ -z "${FAKE_SIMCTL_RUNTIMES_FAIL:-}" ] || exit 1
    [ -z "${FAKE_NO_RUNTIME:-}" ] || { printf '== Runtimes ==\nwatchOS 11.2 (11.2 - 22S99) - com.apple.CoreSimulator.SimRuntime.watchOS-11-2\n'; exit 0; }
    printf '== Runtimes ==\niOS 17.5 (17.5 - 21F79) - com.apple.CoreSimulator.SimRuntime.iOS-17-5\n'
    [ -n "${FAKE_NO_PINNED_RUNTIME:-}" ] || printf 'iOS %s (%s - 22C150) - com.apple.CoreSimulator.SimRuntime.iOS-%s\n' "$IOS_SDK_VERSION" "$IOS_SDK_VERSION" "${IOS_SDK_VERSION//./-}"
    [ -z "${FAKE_NEWER_RUNTIME:-}" ] || printf 'iOS 99.0 (99.0 - 99A1) - com.apple.CoreSimulator.SimRuntime.iOS-99-0\n'
    printf 'watchOS 11.2 (11.2 - 22S99) - com.apple.CoreSimulator.SimRuntime.watchOS-11-2\n' ;;
  "list devicetypes "*)
    [ -z "${FAKE_SIMCTL_TYPES_FAIL:-}" ] || exit 1
    printf '== Device Types ==\n'
    # FAKE_IPHONES: none, old (iPhone 15 only) or both (the default).
    [ "${FAKE_IPHONES:-both}" = none ] || printf 'iPhone 15 (com.apple.CoreSimulator.SimDeviceType.iPhone-15)\n'
    [ "${FAKE_IPHONES:-both}" != both ] || printf 'iPhone 16 Pro (com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro)\n'
    printf 'iPad Air 11-inch (M2) (com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M2)\n' ;;
  create*)
    [ -z "${FAKE_SIMCTL_CREATE_FAIL:-}" ] || exit 1
    printf "%s" "$4" >"$STATE/sims/$2"
    printf 'UDID-%s\n' "$2" ;;
  "delete unavailable "*) printf 'simctl delete unavailable\n' >>"$CALLS" ;;
  delete*) [ -z "${FAKE_SIMCTL_DELETE_FAIL:-}" ] && [ -f "$STATE/sims/$2" ] && /bin/rm -f "$STATE/sims/$2" ;;
esac
EOF

  local name
  for name in toolchain ios; do
    printf 'printf "%%s %%s in %%s\\n" %s.sh "$*" "$PWD" >>"$CALLS"\nexit "${FAKE_%s_STATUS:-0}"\n' \
      "$name" "$(printf '%s' "$name" | tr '[:lower:]' '[:upper:]')" >"$HOST_SETUP_SCRIPTS/$name.sh"
  done

  # The runner's own scripts. Each runner directory keeps its service's state
  # under its own name in $STATE, so one runner's service is not another's.
  mkdir -p "$TEMPLATE/bin"
  cat >"$TEMPLATE/config.sh" <<'EOF'
#!/bin/bash
printf 'config.sh %s in %s\n' "$*" "${PWD##*/}" >>"$CALLS"
printf 'config.sh-environment ACTIONS_RUNNER_INPUT_TOKEN=%s in %s\n' "${ACTIONS_RUNNER_INPUT_TOKEN-unset}" "${PWD##*/}" >>"$CALLS"
[ -z "${FAKE_CONFIG_FAIL:-}" ] || exit 1
if [ "$1" = remove ]; then /bin/rm -f .runner; exit 0; fi
while [ $# -gt 0 ]; do case "$1" in --name) name="$2"; shift 2 ;; *) shift ;; esac; done
printf '{"agentName":"%s"}\n' "$name" >.runner
EOF
  # svc.sh: install writes the plist and .service, as the real one does;
  # start, stop and status act on the caller's own launchd domain, which over
  # ssh is not the screen session's, so the setup must never call them: they
  # fail here, recorded.
  cat >"$TEMPLATE/svc.sh" <<'EOF'
#!/bin/bash
runner="${PWD##*/}"
printf 'svc.sh %s in %s\n' "$*" "$runner" >>"$CALLS"
plist="$HOME/Library/LaunchAgents/actions.runner.example.$runner.plist"
case "$1" in
  install)
    [ -z "${FAKE_SVC_INSTALL_FAIL:-}" ] || exit 1
    mkdir -p "${plist%/*}" && echo plist >"$plist"
    [ -n "${FAKE_SVC_NO_SERVICE:-}" ] || echo "$plist" >.service ;;
  uninstall) /bin/rm -f "$plist" .service ;;
  *) echo "svc.sh $1 acts on the caller's launchd domain" >&2; exit 1 ;;
esac
EOF
  cat >"$TEMPLATE/bin/Runner.Listener" <<'EOF'
#!/bin/bash
echo "${FAKE_INSTALLED_VERSION:-$ACTIONS_RUNNER_VERSION}"
EOF
  as_fakes "$TEMPLATE/config.sh" "$TEMPLATE/svc.sh" "$TEMPLATE/bin/Runner.Listener"
  # shellcheck source=scripts/lib/versions.sh
  . "$REPO_ROOT/scripts/lib/versions.sh"
}

# calls PROGRAM: the lines the fake runner scripts and setup scripts logged
# for PROGRAM (config.sh, svc.sh, toolchain.sh, ios.sh). config.sh logs its
# arguments, and as config.sh-environment the token the runner reads from its
# environment, ACTIONS_RUNNER_INPUT_TOKEN ("unset" when it is not set).
calls() { grep "^$1 " "$CALLS" || true; }

# plant_runner I: runner I already unpacked and registered in
# ~/actions-runners/I, its simulator made and its service installed and
# running, and the Mac recorded as set up in host mode.
plant_runner() {
  local dir="$HOME/actions-runners/$1"
  mkdir -p "$dir" "$HOME/.macos-runner"
  cp -R "$TEMPLATE/." "$dir/"
  printf '{"agentName":"mac-one-%s"}\n' "$1" >"$dir/.runner"
  printf 'WORKFLOWS_SIM_NAME=mac-one-%s\n' "$1" >"$dir/.env"
  mkdir -p "$HOME/Library/LaunchAgents"
  echo plist >"$HOME/Library/LaunchAgents/actions.runner.example.$1.plist"
  echo "$HOME/Library/LaunchAgents/actions.runner.example.$1.plist" >"$dir/.service"
  touch "$STATE/loaded-actions.runner.example.$1" "$STATE/sims/mac-one-$1"
  printf 'host\n' >"$HOME/.macos-runner/mode"
}
