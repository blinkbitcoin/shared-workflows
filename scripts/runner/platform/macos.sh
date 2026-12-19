# The macOS platform layer of the runner setup: everything it does on a Mac
# that it does differently on Linux, where platform/linux.sh defines the same
# names. host-setup.sh sources it, from `uname -s`, after scripts/lib/common.sh
# and scripts/setup/lib.sh (step, ok, warn, die, consent) and before the
# adapter; the job hooks may source it too. Sourced, never run; it sources
# lib.sh beside it itself.
#
# Variables:
#   PLATFORM                    macos
#   PLATFORM_STATE_DIR          ~/.macos-runner: the recorded mode, the busy
#                               marks and the job hooks' cache lock
#   PLATFORM_DEFAULT_LABEL      macos-runner, the runners' label unless
#                               RUNNER_LABELS names others
#   PLATFORM_SHIP_DIR           ~/macos-runner: where remote-setup.sh ships the
#                               runner files, and the modes but host keep theirs
#   PLATFORM_MIN_FIRST_FREE_GB  150, the free disk a first setup needs
#   PLATFORM_SERVICE_SESSION    where a runner's service runs: the logged-in
#                               screen session, where the simulator works
#   PLATFORM_HOST_TOOLS         what host mode checks beyond the toolchain, in
#                               words: Xcode
#   PLATFORM_HOST_HOME          ~/actions-runners, host mode's RUNNER_HOME unless
#                               one is given
#   PLATFORM_MACHINE_WORD       Mac: "this Mac", "the Mac"
#   PLATFORM_SSHD_ACCEPT_ENV    where the Mac's sshd accepts the LC_* variables
#                               the tokens travel in
#   PLATFORM_KEPT_WORDS         what --remove leaves besides the toolchain mise
#                               installed and the caches, in words
#   PLATFORM_JOB_SCRATCH_WORDS  what platform_job_scratch lists, in words
#   PLATFORM_DISK_HINT          what to remove when a job finds the disk short
#
# Functions (I is a runner's index, DIR its directory):
#   platform_check              Apple Silicon, the disk, automatic login, a GUI
#                               session; reads host-setup.sh's free_gb and
#                               recorded_mode (empty on a first setup)
#   platform_host_check         what host mode needs on the machine: Xcode,
#                               selected and at the pinned version's name
#   platform_runner_user_ensure nothing: the runners run as the logged-in user
#   platform_keep_awake        sleep, disk sleep and display sleep off (pmset)
#   platform_updates            automatic macOS updates off
#   platform_cores, platform_memory_gb
#                               whole numbers; a warning and 1 when unreadable
#   platform_boot_time          seconds since the epoch; 1, silently, when unknown
#   platform_runner_archive, platform_runner_sha256
#                               the pinned runner's archive name and checksum
#   platform_login_path         a login shell's PATH (zsh -lc)
#   platform_service_install DIR, platform_service_restart DIR,
#   platform_service_remove DIR the runner's launchd service (svc.sh, launchctl
#                               in the GUI domain, gui/<uid>)
#   platform_service_state DIR  running, stopped or absent (not installed, or
#                               not loaded in that session)
#   platform_service_name DIR, platform_service_describe DIR,
#   platform_service_where      its label, its state in words, and where it runs
#   platform_service_remove_hint DIR
#                               the command line that stops and uninstalls it by
#                               hand
#   platform_as_runner COMMAND|FUNCTION [ARGUMENT...],
#   platform_as_runner_unattended COMMAND|FUNCTION [ARGUMENT...]
#                               run as the runners' user: this one, so simply run
#   platform_user_home          the runners' user's home: HOME
#   platform_runner_home_ensure, platform_runner_home_remove
#                               nothing to make (the adapter's mkdir -p does);
#                               RUNNER_HOME deleted once empty
#   platform_setup_scripts_dir TOOLCHAIN_DIR
#                               the setup scripts' directory, as shipped
#   platform_packages           nothing: the Mac's tools come with toolchain.sh
#   platform_toolchain TOOLCHAIN_DIR
#                               what host mode installs beyond toolchain.sh: ios.sh
#   platform_device_env I       runner I's .env lines: WORKFLOWS_SIM_NAME
#   platform_machine_services_ensure, platform_machine_services_status,
#   platform_machine_services_remove
#                               nothing: a Mac's runners share no service
#   platform_device_ensure I, platform_device_erase I, platform_device_remove I
#                               runner I's iPhone simulator (simctl)
#   platform_caches             the platform's kept caches, `name|path|cap
#                               variable|default cap|short name`
#   platform_tmp_dir            the temporary directory the job hooks prune:
#                               TMPDIR, or nothing when it is unset
#   platform_job_scratch        what the job hooks empty every job
#   platform_pnpm_store         the pnpm store
#   platform_runner_sha256_variable
#                               the name of the runner archive's pin
#   platform_github_app_key APP_ID
#                               the GitHub App's private key, in PEM, from the
#                               login keychain
# shellcheck shell=bash

platform_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/runner/lib.sh
. "$platform_dir/../lib.sh"
# The directory holding ios.sh; HOST_SETUP_SCRIPTS is for the tests.
platform_setup_scripts="${HOST_SETUP_SCRIPTS:-$platform_dir/../../setup}"
platform_keychain_item=macos-runner-github-app

# shellcheck disable=SC2034 # read by host-setup.sh, the adapters and the job hooks
{
  PLATFORM=macos
  PLATFORM_STATE_DIR="$HOME/.macos-runner"
  PLATFORM_DEFAULT_LABEL=macos-runner
  PLATFORM_SHIP_DIR="$HOME/macos-runner"
  PLATFORM_MIN_FIRST_FREE_GB=150
  PLATFORM_SERVICE_SESSION="the logged-in screen session"
  PLATFORM_HOST_TOOLS=Xcode
  PLATFORM_HOST_HOME="$HOME/actions-runners"
  PLATFORM_MACHINE_WORD=Mac
  PLATFORM_SSHD_ACCEPT_ENV="AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf"
  PLATFORM_KEPT_WORDS="Xcode"
  PLATFORM_JOB_SCRATCH_WORDS="the CoreSimulator caches and Maestro's test output"
  PLATFORM_DISK_HINT="Remove Xcode versions no job uses (/Applications/Xcode_*.app), unused simulator runtimes (xcrun simctl runtime list, then xcrun simctl runtime delete), and large files in $HOME"
}

# platform_check: Apple Silicon; at a first setup (host-setup.sh's
# recorded_mode empty) PLATFORM_MIN_FIRST_FREE_GB free on / (host-setup.sh's
# free_gb); automatic login as this user, only ever checked, since setting it
# needs the user's password; and a GUI session, where the simulator works and
# the runner's LaunchAgent runs.
platform_check() {
  local architecture free user login_user
  step "Apple Silicon and disk"
  architecture="$(uname -m)"
  [ "$architecture" = arm64 ] || die "this Mac is $architecture; the runner needs Apple Silicon (arm64)"
  free="$(free_gb /)" || die "could not read the free disk space on / from df"
  if [ -z "$recorded_mode" ] && [ "$free" -lt "$PLATFORM_MIN_FIRST_FREE_GB" ]; then
    die "only $free GB free on /; a new runner needs at least $PLATFORM_MIN_FIRST_FREE_GB GB (Xcode, simulator runtimes, builds)"
  fi
  ok "arm64, $free GB free on /"

  step "automatic login and a GUI session"
  user="$(id -un)"
  login_user="$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null || true)"
  if [ "$login_user" != "$user" ]; then
    printf '  the simulator needs a logged-in GUI session after every restart. Set it in\n'
    printf '  System Settings > Users and Groups > Automatically log in as: %s\n' "$user"
    printf '  (with FileVault off, or the Mac waits at the login window), then re-run.\n'
    die "automatic login is not set to $user${login_user:+ (it is $login_user)}"
  fi
  if ! launchctl print "gui/$(id -u)" >/dev/null 2>&1; then
    printf '  the runner service is a LaunchAgent, which needs %s logged in at the\n' "$user"
    printf '  Mac'\''s screen. Log in there (System Settings > Users and Groups >\n'
    printf '  Automatically log in as does it after a restart), then re-run.\n'
    die "$user has no GUI session"
  fi
  ok "$user logs in automatically and has a GUI session"
}

# platform_host_check: Xcode selected, not the Command Line Tools, and the
# pinned version at Xcode_<IOS_XCODE_VERSION>.app in /Applications
# (WORKFLOWS_APPLICATIONS_DIR for the tests). The iOS jobs select Xcode by the
# GitHub image's name for it and nothing else (scripts/native/select-xcode.sh),
# so that is the one this checks for.
platform_host_check() {
  local applications pinned_dir developer_dir
  applications="${WORKFLOWS_APPLICATIONS_DIR:-/Applications}"
  pinned_dir="$applications/Xcode_$IOS_XCODE_VERSION.app/Contents/Developer"
  developer_dir="$(xcode-select -p 2>/dev/null || true)"
  case "$developer_dir" in
    *.app/Contents/Developer) ok "Xcode selected: $developer_dir" ;;
    "") die "Xcode is not installed. Install it from the App Store (Xcode $IOS_XCODE_VERSION, as $applications/Xcode_$IOS_XCODE_VERSION.app), then: sudo xcode-select -s $pinned_dir" ;;
    *) die "the Command Line Tools are selected ($developer_dir), not Xcode. Run: sudo xcode-select -s $pinned_dir" ;;
  esac
  [ -d "$pinned_dir" ] ||
    die "Xcode $IOS_XCODE_VERSION is not at $applications/Xcode_$IOS_XCODE_VERSION.app. The iOS jobs select Xcode by that name and nothing else: install Xcode $IOS_XCODE_VERSION there, or rename an App Store Xcode with: sudo mv $applications/Xcode.app $applications/Xcode_$IOS_XCODE_VERSION.app"
  ok "Xcode $IOS_XCODE_VERSION is at $applications/Xcode_$IOS_XCODE_VERSION.app"
}

# platform_runner_user_ensure: nothing on a Mac. Its runners run as the user
# logged in at the screen, where the simulator works; Linux makes a dedicated
# service user here.
platform_runner_user_ensure() { :; }

# platform_as_runner COMMAND|FUNCTION [ARGUMENT...]: run as the runners' user,
# who on a Mac is the one running the setup.
platform_as_runner() { "$@"; }

# platform_as_runner_unattended COMMAND|FUNCTION [ARGUMENT...]: the same; no
# sudo, so nothing that could ask for a password.
platform_as_runner_unattended() { "$@"; }

# platform_user_home: the runners' user's home, this one's.
platform_user_home() { printf '%s\n' "$HOME"; }

# platform_runner_home_ensure: nothing; the adapter makes what it writes in.
platform_runner_home_ensure() { :; }

# platform_runner_home_remove: RUNNER_HOME deleted once it is empty.
platform_runner_home_remove() { rmdir "$RUNNER_HOME" 2>/dev/null || true; }

# platform_setup_scripts_dir TOOLCHAIN_DIR: the shipped setup scripts, which
# the runners' user, this one, reads where they are.
platform_setup_scripts_dir() { printf '%s\n' "$platform_setup_scripts"; }

# platform_power_ready: 0 when sleep, disk sleep and display sleep are off.
platform_power_ready() {
  local settings pair key want
  settings="$(pmset -g)" || return 1
  for pair in sleep:0 disksleep:0 displaysleep:0; do
    key="${pair%%:*}"
    want="${pair##*:}"
    [ "$(printf '%s\n' "$settings" | awk -v k="$key" '$1 == k { print $2; exit }')" = "$want" ] || return 1
  done
}

# platform_keep_awake: sleep, disk sleep and display sleep off, once agreed.
platform_keep_awake() {
  step "keep the Mac awake"
  if platform_power_ready; then
    ok "sleep, disk sleep and display sleep are off"
  else
    consent "Turn off sleep, disk sleep and display sleep (sudo pmset)"
    sudo pmset -a sleep 0 disksleep 0 displaysleep 0
    ok "sleep, disk sleep and display sleep turned off"
  fi
}

platform_software_update=/Library/Preferences/com.apple.SoftwareUpdate
platform_update_keys="AutomaticCheckEnabled AutomaticDownload AutomaticallyInstallMacOSUpdates"

# platform_updates_off: 0 when every automatic update setting is off.
platform_updates_off() {
  local key
  for key in $platform_update_keys; do
    [ "$(defaults read "$platform_software_update" "$key" 2>/dev/null || true)" = 0 ] || return 1
  done
}

# platform_updates: automatic macOS updates off, once agreed: an update
# restarting the Mac would end the jobs it runs.
platform_updates() {
  local key
  step "automatic macOS updates"
  if platform_updates_off; then
    ok "automatic macOS updates are off"
  else
    consent "Turn off automatic macOS updates (sudo softwareupdate, sudo defaults write)"
    sudo softwareupdate --schedule off >/dev/null
    for key in $platform_update_keys; do
      sudo defaults write "$platform_software_update" "$key" -bool false
    done
    ok "automatic macOS updates turned off"
  fi
}

# platform_cores: the number of cores; a warning naming sysctl, and status 1,
# when it cannot be read.
platform_cores() {
  local cores
  cores="$(sysctl -n hw.ncpu 2>/dev/null)" || cores=""
  case "$cores" in
    '' | *[!0-9]*)
      warn "could not read the number of cores (sysctl -n hw.ncpu)"
      return 1
      ;;
  esac
  printf '%s\n' "$cores"
}

# platform_memory_gb: the memory in whole gigabytes; a warning naming sysctl,
# and status 1, when it cannot be read.
platform_memory_gb() {
  local bytes
  bytes="$(sysctl -n hw.memsize 2>/dev/null)" || bytes=""
  case "$bytes" in
    '' | *[!0-9]*)
      warn "could not read the memory size (sysctl -n hw.memsize)"
      return 1
      ;;
  esac
  printf '%s\n' "$((bytes / 1073741824))"
}

# platform_boot_time: the last boot, in seconds since the epoch; status 1, and
# nothing printed, when sysctl has no kern.boottime.
platform_boot_time() {
  local booted
  booted="$(sysctl -n kern.boottime 2>/dev/null | sed -n 's/.*{ sec = \([0-9]*\).*/\1/p')" || booted=""
  [ -n "$booted" ] || return 1
  printf '%s\n' "$booted"
}

# platform_runner_archive: the pinned GitHub Actions runner's archive for an
# Apple Silicon Mac.
platform_runner_archive() { printf 'actions-runner-osx-arm64-%s.tar.gz\n' "$ACTIONS_RUNNER_VERSION"; }

# platform_runner_sha256: that archive's pinned SHA-256.
platform_runner_sha256() { printf '%s\n' "$ACTIONS_RUNNER_SHA256"; }

# platform_login_path: the PATH a login zsh has, which a runner's .path
# gives its jobs; dies when there is none.
platform_login_path() {
  local login_path
  # shellcheck disable=SC2016 # expanded by the login zsh
  login_path="$(zsh -lc 'printf %s "$PATH"')" || die "a login zsh could not print its PATH"
  [ -n "$login_path" ] || die "a login zsh printed an empty PATH"
  printf '%s\n' "$login_path"
}

# platform_service_name DIR: the launchd label of DIR's service, from the plist
# path svc.sh install records in DIR/.service; empty when there is none.
platform_service_name() {
  local plist
  plist="$(cat "$1/.service" 2>/dev/null)" || plist=""
  plist="${plist##*/}"
  printf '%s\n' "${plist%.plist}"
}

# platform_service_install DIR: DIR's service installed (svc.sh install, a
# LaunchAgent), unless it is; dies when svc.sh fails or records none. The
# setup runs over ssh, whose launchd domain is not the screen session's, so
# svc.sh start, stop and status, which act on the caller's, are never used.
platform_service_install() {
  local dir="$1" label plist
  label="$(platform_service_name "$dir")"
  plist="$(cat "$dir/.service" 2>/dev/null)" || plist=""
  if [ -z "$label" ] || [ ! -f "$plist" ]; then
    (cd "$dir" && ./svc.sh install) || die "svc.sh install failed in $dir"
    label="$(platform_service_name "$dir")"
    [ -n "$label" ] || die "svc.sh install in $dir recorded no service in .service"
    ok "installed the service $label"
  else
    ok "the service $label is installed"
  fi
}

# platform_service_state DIR: running, stopped (loaded in the screen session,
# not running) or absent (not installed, or not loaded there), as the screen
# session's launchd domain, gui/<uid>, sees it by its exact label.
platform_service_state() {
  local label uid printed
  label="$(platform_service_name "$1")"
  uid="$(id -u)"
  if [ -z "$label" ] || ! printed="$(launchctl print "gui/$uid/$label" 2>/dev/null)"; then
    echo absent
    return 0
  fi
  case "$printed" in *"state = running"*) echo running ;; *) echo stopped ;; esac
}

# platform_service_describe DIR: that state in words: "not installed",
# "running", "loaded, not running" or "not loaded in the logged-in screen
# session".
platform_service_describe() {
  local label
  label="$(platform_service_name "$1")"
  if [ -z "$label" ]; then
    echo "not installed"
    return 0
  fi
  case "$(platform_service_state "$1")" in
    running) echo running ;;
    stopped) echo "loaded, not running" ;;
    *) echo "not loaded in $PLATFORM_SERVICE_SESSION" ;;
  esac
}

# platform_service_where: where a service runs, with its launchd domain.
platform_service_where() { printf '%s (gui/%s)\n' "$PLATFORM_SERVICE_SESSION" "$(id -u)"; }

# platform_service_restart DIR: DIR's installed service made to read its
# settings: restarted (launchctl kickstart -k) when it is loaded in the screen
# session, loaded there (launchctl bootstrap) when it is not. Dies when a
# restart fails; a load that fails is a warning and status 1, since the next login
# at the screen loads it.
platform_service_restart() {
  local dir="$1" label plist uid domain
  uid="$(id -u)"
  domain="gui/$uid"
  label="$(platform_service_name "$dir")"
  plist="$(cat "$dir/.service" 2>/dev/null)" || plist=""
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl kickstart -k "$domain/$label" || die "could not restart $label in $domain to read the new settings"
    ok "restarted the service to read the new settings"
  elif launchctl bootstrap "$domain" "$plist"; then
    ok "loaded the service in $PLATFORM_SERVICE_SESSION ($domain)"
  else
    warn "could not load $label into $PLATFORM_SERVICE_SESSION ($domain). Is $(id -un) logged in at the Mac's screen? Reboot it (automatic login loads the service there), or log in at the screen and run the setup again"
    return 1
  fi
}

# platform_service_remove DIR: DIR's service unloaded and uninstalled, when
# it has one.
platform_service_remove() {
  local label uid
  label="$(platform_service_name "$1")"
  [ -n "$label" ] || return 0
  uid="$(id -u)"
  launchctl bootout "gui/$uid/$label" >/dev/null 2>&1 || true
  (cd "$1" && ./svc.sh uninstall) >/dev/null 2>&1 || true
  ok "unloaded and uninstalled its service $label"
}

# platform_service_remove_hint DIR: the command line that stops and
# uninstalls DIR's service by hand, for a message.
platform_service_remove_hint() { printf 'cd %s && ./svc.sh stop && ./svc.sh uninstall\n' "$1"; }

# platform_machine_services_ensure, platform_machine_services_status,
# platform_machine_services_remove: nothing on a Mac, whose runners share no
# service of the machine's.
platform_machine_services_ensure() { :; }
platform_machine_services_status() { :; }
platform_machine_services_remove() { :; }

# platform_packages: nothing before toolchain.sh on a Mac, which has curl and
# make with the Command Line Tools.
platform_packages() { :; }

# platform_toolchain TOOLCHAIN_DIR: ios.sh from TOOLCHAIN_DIR, after
# toolchain.sh: CocoaPods, and a check of Xcode and the iOS runtime. With
# SETUP_YES=1 it asks nothing.
platform_toolchain() {
  local yes_flag=()
  [ "${SETUP_YES:-0}" != 1 ] || yes_flag=(--yes)
  (cd "$1" && bash "$platform_setup_scripts/ios.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
    die "ios.sh failed; fix what it named and re-run"
}

# platform_device_env I: runner I's .env lines for its device: its own iPhone
# simulator, <RUNNER_NAME>-<I>, which ios-simulator.sh pick uses and no other.
platform_device_env() { printf 'WORKFLOWS_SIM_NAME=%s-%s\n' "$RUNNER_NAME" "$1"; }

# platform_device_ensure I: an available iPhone simulator <RUNNER_NAME>-<I>, on
# the pinned iOS SDK's runtime (IOS_SDK_VERSION: iOS-27-2, or a patch of it
# such as iOS-27-2-1, as ios-simulator.sh pick reads it) with the newest
# iPhone device type, created when there is none. One on another runtime is
# deleted and created again, unless runner I is busy (runner_busy): its job is
# using it.
platform_device_ensure() {
  local index="$1" name devices runtimes runtime prefix types device_type udid on_pinned
  name="$RUNNER_NAME-$index"
  prefix="com.apple.CoreSimulator.SimRuntime.iOS-${IOS_SDK_VERSION//./-}"
  # A device whose runtime went (an Xcode upgrade, simctl runtime delete) is
  # unavailable: deleted here, so a new one of the same name never stands
  # beside it.
  xcrun simctl delete unavailable >/dev/null 2>&1 || warn "xcrun simctl could not delete the unavailable simulators"
  devices="$(xcrun simctl list devices available)" || die "xcrun simctl could not list the simulators"
  # simctl heads each runtime's devices with "-- iOS 27.2 --".
  on_pinned="$(printf '%s\n' "$devices" | awk -v name="$name" -v sdk="$IOS_SDK_VERSION" '
    /^-- / { version = $3; next }
    index($0, "    " name " (") == 1 { found = 1; if (version == sdk || index(version, sdk ".") == 1) pinned = 1 }
    END { print found ? (pinned ? "yes" : "wrong") : "none" }')"
  case "$on_pinned" in
    yes)
      ok "simulator $name"
      return 0
      ;;
    wrong)
      if runner_busy "$index"; then
        warn "simulator $name is not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime, but runner $index is running a job; run this again once it is idle"
        return 0
      fi
      xcrun simctl delete "$name" >/dev/null 2>&1 || die "xcrun simctl could not delete the simulator $name, which is not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime"
      ok "deleted the simulator $name, which was not on iOS $IOS_SDK_VERSION, the pinned iOS SDK's runtime"
      ;;
  esac
  # simctl lists the runtimes oldest first, and the device types in the
  # order Apple released them.
  runtimes="$(xcrun simctl list runtimes available)" || die "xcrun simctl could not list the runtimes"
  runtime="$(printf '%s\n' "$runtimes" | awk -v exact="$prefix" '
    /^iOS / { if ($NF == exact || index($NF, exact "-") == 1) id = $NF } END { print id }')"
  [ -n "$runtime" ] || die "no iOS $IOS_SDK_VERSION simulator runtime ($prefix), the pinned iOS SDK's, to create $name on; scripts/setup/ios.sh installs it (bash node_modules/@blinkbitcoin/app-tooling/setup/ios.sh)"
  types="$(xcrun simctl list devicetypes)" || die "xcrun simctl could not list the device types"
  device_type="$(printf '%s\n' "$types" | awk -v prefix="$IOS_SIMULATOR_DEVICE_TYPE_PREFIX" '
    { id = $NF; gsub(/[()]/, "", id) } index(id, prefix) == 1 { last = id } END { print last }')"
  [ -n "$device_type" ] || die "no iPhone device type ($IOS_SIMULATOR_DEVICE_TYPE_PREFIX...) to create $name with"
  udid="$(xcrun simctl create "$name" "$device_type" "$runtime")" || die "xcrun simctl could not create the simulator $name"
  ok "created the simulator $name ($udid: $device_type on $runtime)"
}

# platform_device_erase I: runner I's simulator shut down and erased, the
# apps and their data wiped, the runtimes and device definitions kept. The
# runner's .env names it to the job hooks, WORKFLOWS_SIM_NAME; unnamed, every
# simulator, the single runner's way. Each failure goes to the caller's
# problem function (job-cleanup.sh's); without xcrun there is nothing to do.
platform_device_erase() {
  local name="${WORKFLOWS_SIM_NAME:-}" devices udid
  command -v xcrun >/dev/null 2>&1 || return 0
  if [ -n "$name" ]; then
    # By its identifier: an unavailable device of the same name (its runtime
    # gone) may stand beside it, and a name could mean either.
    devices="$(xcrun simctl list devices available 2>/dev/null)" || devices=""
    udid="$(printf '%s\n' "$devices" | awk -v prefix="    $name (" '
      index($0, prefix) == 1 { rest = substr($0, length(prefix) + 1); print substr(rest, 1, index(rest, ")") - 1); exit }')"
    if [ -z "$udid" ]; then
      problem "no available simulator named $name to erase; the runner setup creates it"
      return 0
    fi
    # Shutting down a device that is already down fails; erase says whether
    # it is down now.
    xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
    xcrun simctl erase "$udid" >/dev/null 2>&1 || problem "xcrun simctl erase $udid ($name) failed"
    log "shut down and erased this runner's simulator, $name ($udid)"
  else
    xcrun simctl shutdown all >/dev/null 2>&1 || problem "xcrun simctl shutdown all failed"
    xcrun simctl erase all >/dev/null 2>&1 || problem "xcrun simctl erase all failed"
    log "shut down and erased every simulator"
  fi
}

# platform_device_remove I: runner I's simulator deleted, by the name in
# RUNNER_HOME/I/.env; nothing when it names none.
platform_device_remove() {
  local name
  name="$(runner_env_get "$RUNNER_HOME/$1/.env" WORKFLOWS_SIM_NAME)"
  [ -n "$name" ] || return 0
  if xcrun simctl delete "$name" >/dev/null 2>&1; then
    ok "deleted the simulator $name"
  else
    ok "no simulator $name to delete"
  fi
}

# platform_caches: the caches a Mac keeps between jobs besides the pnpm store
# every platform keeps, one `name|path|cap variable|default cap|short name`
# line each: the cap variable names its size cap in whole gigabytes, the
# default is the cap the job hooks keep when it is unset (host-setup.sh's
# default too), and the short name is the status listing's. Listed in that
# listing's order, after the pnpm store: CocoaPods, then DerivedData, the one
# directory every runner builds into.
platform_caches() {
  printf '%s|%s|%s|%s|%s\n' \
    "CocoaPods cache" "$HOME/Library/Caches/CocoaPods" RUNNER_COCOAPODS_CAP_GB 10 CocoaPods \
    "Xcode DerivedData" "$HOME/Library/Developer/Xcode/DerivedData" RUNNER_DERIVED_DATA_CAP_GB 30 DerivedData
}

# platform_tmp_dir: the per-user temporary directory whose day-old entries the
# job hooks prune: TMPDIR, which macOS sets for every login. Unset, nothing:
# a hook started without it prunes no temporary directory, never the shared
# /private/tmp.
platform_tmp_dir() { printf '%s\n' "${TMPDIR:-}"; }

# platform_job_scratch: what the job hooks empty every job, under the lock
# (PLATFORM_JOB_SCRATCH_WORDS in words): the CoreSimulator caches, then
# Maestro's test output.
platform_job_scratch() { printf '%s\n' "$HOME/Library/Developer/CoreSimulator/Caches" "$HOME/.maestro/tests"; }

# platform_pnpm_store: pnpm's own answer, from the home, or its macOS default.
platform_pnpm_store() {
  local store="$HOME/Library/pnpm/store"
  if command -v pnpm >/dev/null 2>&1; then store="$(cd "$HOME" && pnpm store path 2>/dev/null)" || store="$HOME/Library/pnpm/store"; fi
  printf '%s\n' "$store"
}

# platform_runner_sha256_variable: the name of the runner archive's pin.
platform_runner_sha256_variable() { echo ACTIONS_RUNNER_SHA256; }

# platform_github_app_key APP_ID: the GitHub App's private key, in PEM, on
# stdout. The login keychain keeps it, as the base64 of the PEM, under the
# item macos-runner-github-app and the App identifier; never in a file.
platform_github_app_key() {
  local stored pem
  stored="$(security find-generic-password -s "$platform_keychain_item" -a "$1" -w 2>/dev/null)" || stored=""
  [ -n "$stored" ] || die "no GitHub App key in the keychain item $platform_keychain_item for App $1; store it with: security add-generic-password -U -s $platform_keychain_item -a \"$1\" -w \"\$(base64 -i <key.pem>)\""
  pem="$(printf '%s' "$stored" | openssl base64 -d -A 2>/dev/null)" ||
    die "signing the App JWT failed: the keychain item $platform_keychain_item is not base64"
  printf '%s\n' "$pem"
}
