#!/usr/bin/env bash
# The host adapter of scripts/runner/host-setup.sh: RUNNER_COUNT GitHub
# Actions runners directly on the Mac, under the one macOS user host-setup.sh
# runs as, running jobs at the same time without colliding. Sourced by
# host-setup.sh, never run; it defines adapter_check, adapter_setup,
# adapter_status and adapter_remove, and reads the inputs host-setup.sh has
# already validated (RUNNER_URL, RUNNER_COUNT, RUNNER_NAME, RUNNER_LABELS,
# RUNNER_GROUP, RUNNER_HOME, RUNNER_MIN_FREE_GB, the three cache caps, and the
# tokens).
#
# Runner i (1, 2, ...) is named <RUNNER_NAME>-<i> and lives in RUNNER_HOME/<i>
# (default ~/actions-runners/<i>), with its own launchd service (svc.sh), its
# own work directory (so its checkouts are its own; DerivedData is shared), its
# own job hooks in RUNNER_HOME/<i>/hooks, and its own .env, which the runner
# hands to every job:
#   RUNNER_INDEX             i, which names its busy mark (job-cleanup.sh)
#   WORKFLOWS_SIM_NAME       <RUNNER_NAME>-<i>, its own iPhone simulator, created
#                            here on the pinned iOS SDK's runtime; ios-simulator.sh
#                            pick uses it and no other, job-cleanup.sh erases it
#   WORKFLOWS_PORT_OFFSET    100 * (i - 1): 0, 100, 200, ..., which
#                            scripts/lib/e2e-ports.sh adds to Metro's 8081 and
#                            the mock API's port (8082 unless the workflow's
#                            mock-api-port input moves it): 8081, 8181, 8281, ...
#                            and 8082, 8182, 8282, ...
#   the two hook variables, RUNNER_MIN_FREE_GB and the three cache caps
# Runner 1 keeps the ports a single runner always had. Maestro needs nothing
# per runner: from 2.x, `maestro test` lets the system pick a free port for its
# iOS driver unless --driver-host-port names one. The toolchain (mise's node,
# pnpm and ruby, CocoaPods) is installed once, from RUNNER_HOME/toolchain.
#
# Lowering RUNNER_COUNT removes the runners past it: their services are
# uninstalled, they are unregistered (RUNNER_REMOVAL_TOKEN), and their
# simulators and directories deleted. A runner whose busy mark says it is
# running a job is never removed or restarted: it is skipped with a warning,
# and the next run does it.
#
# Each service is a LaunchAgent in the logged-in screen session's launchd
# domain, gui/<uid>, where the simulator works. The setup runs over ssh, whose
# own domain is not that one, so it never uses svc.sh start, stop or status
# (launchctl load, unload and list act on the caller's domain): it reads the
# state with launchctl print gui/<uid>/<label>, restarts with launchctl
# kickstart -k and loads with launchctl bootstrap gui/<uid>, the label read
# from the runner's .service.
# shellcheck shell=bash

# The platforms this mode runs on, which host-setup.sh reads from this line
# before it sources the adapter.
# shellcheck disable=SC2034 # read by host-setup.sh
ADAPTER_PLATFORMS="macos linux"

host_runner_scripts="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=scripts/runner/lib.sh
. "$host_runner_scripts/lib.sh"
# The directory holding toolchain.sh and ios.sh; HOST_SETUP_SCRIPTS is for the
# tests.
host_setup_scripts="${HOST_SETUP_SCRIPTS:-$host_runner_scripts/../setup}"
host_changed=0
# The runners skipped because they were running a job, for the summary.
host_skipped=()
# Added to a missing token's hint: remote-setup.sh sends each token over ssh
# as an LC_RUNNER_* variable (SendEnv), which an sshd drops without a word
# unless it accepts LC_*.
host_token_hint="; when remote-setup.sh minted it, it was sent over ssh and dropped: this Mac's sshd must accept LC_* variables (AcceptEnv LANG LC_*, which macOS sets by default in /etc/ssh/sshd_config.d/100-macos.conf)"

# host_dir I: runner I's directory.
host_dir() { printf '%s\n' "$RUNNER_HOME/$1"; }

# host_list: the index of every runner directory in RUNNER_HOME, ascending,
# in host_found. A runner directory has a numeric name and holds the runner's
# config.sh: anything else there is not this adapter's, and never deleted.
host_list() {
  local entry name
  host_found=()
  for entry in "$RUNNER_HOME"/*; do
    [ -d "$entry" ] && [ -f "$entry/config.sh" ] || continue
    name="${entry##*/}"
    case "$name" in '' | *[!0-9]* | 0*) continue ;; esac
    host_found+=("$name")
  done
  if [ "${#host_found[@]}" -gt 1 ]; then
    # Read on a line of its own, then split: a sort failing inside a loop's
    # input would go unnoticed.
    local sorted
    sorted="$(printf '%s\n' "${host_found[@]}" | sort -n)" || die "could not sort the runner directories of $RUNNER_HOME"
    # shellcheck disable=SC2206 # numbers only, split on the newlines
    host_found=($sorted)
  fi
}

# host_write_if_changed FILE MODE [CONTENT]: FILE holds CONTENT (or stdin),
# written only when it differs (runner_write_if_changed); a write marks the
# runner changed.
host_write_if_changed() {
  local file="$1" mode="$2" status=0
  if [ "$#" -ge 3 ]; then
    printf '%s' "$3" | runner_write_if_changed "$file" "$mode" || status=$?
  else
    runner_write_if_changed "$file" "$mode" || status=$?
  fi
  case "$status" in
    0)
      host_changed=1
      ok "wrote $file"
      ;;
    1) ok "$file" ;;
    *) host_write_failed "$file" "$status" ;;
  esac
}

# host_write_failed FILE STATUS: die naming why runner_write_if_changed could
# not write FILE.
host_write_failed() {
  case "$2" in
    2) die "could not create the directory of $1" ;;
    3) die "could not create a temporary file for $1" ;;
    *) die "could not write $1" ;;
  esac
}

# host_set_env_line DIRECTORY KEY VALUE: KEY=VALUE in DIRECTORY/.env, keeping
# its other lines; a change marks the runner changed.
host_set_env_line() {
  local status=0
  runner_env_set "$1/.env" "$2" "$3" || status=$?
  case "$status" in
    0)
      host_changed=1
      ok "set $2 in .env"
      ;;
    1) ok "$2 in .env" ;;
    *) host_write_failed "$1/.env" "$status" ;;
  esac
}

# host_unset_env_line DIRECTORY KEY: drop KEY from DIRECTORY/.env, if it is
# there; a removal marks the runner changed.
host_unset_env_line() {
  local status=0
  runner_env_unset "$1/.env" "$2" || status=$?
  case "$status" in
    0)
      host_changed=1
      ok "removed $2 from .env"
      ;;
    1) ;;
    *) host_write_failed "$1/.env" "$status" ;;
  esac
}

host_version_newer() {
  local IFS=. index
  local -a a b
  read -r -a a <<<"$1"
  read -r -a b <<<"$2"
  for index in 0 1 2; do
    [ "${a[index]:-0}" -eq "${b[index]:-0}" ] 2>/dev/null && continue
    [ "${a[index]:-0}" -gt "${b[index]:-0}" ] 2>/dev/null
    return
  done
  return 1
}

# host_installed DIRECTORY: the runner version installed there, in
# host_version (empty when none).
host_installed() {
  host_version=""
  if [ -x "$1/bin/Runner.Listener" ]; then
    host_version="$("$1/bin/Runner.Listener" --version 2>/dev/null || true)"
  fi
}

# host_env_value DIRECTORY KEY: KEY's value in DIRECTORY/.env, in host_value.
host_env_value() {
  host_value="$(runner_env_get "$1/.env" "$2")"
}

adapter_check() {
  local developer_dir index dir registered_missing=0 surplus_registered=0 applications pinned_dir
  # The iOS jobs select Xcode by the GitHub image's name for it and nothing
  # else (scripts/native/select-xcode.sh), so that is the one this checks for.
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

  for ((index = 1; index <= RUNNER_COUNT; index++)); do
    dir="$(host_dir "$index")"
    if [ ! -f "$dir/.runner" ]; then
      registered_missing=1
      continue
    fi
    host_installed "$dir"
    if [ "$host_version" = "$ACTIONS_RUNNER_VERSION" ] || { [ -n "$host_version" ] && host_version_newer "$host_version" "$ACTIONS_RUNNER_VERSION"; }; then
      continue
    fi
    printf '  a configured runner is never replaced here. To move it to %s:\n\n' "$ACTIONS_RUNNER_VERSION"
    printf '    cd %s && ./svc.sh stop && ./svc.sh uninstall\n' "$dir"
    printf '    ./config.sh remove --token <a removal token from the Runners page>\n\n'
    printf '  then re-run this script with a new RUNNER_REGISTRATION_TOKEN.\n'
    die "the configured runner in $dir is ${host_version:-of an unknown version}, not the pinned $ACTIONS_RUNNER_VERSION"
  done
  [ "$registered_missing" = 0 ] ||
    require_env RUNNER_REGISTRATION_TOKEN:"from the Runners page of the organisation's or repository's Settings > Actions, or gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token$host_token_hint"

  host_list
  for index in "${host_found[@]+"${host_found[@]}"}"; do
    [ "$index" -gt "$RUNNER_COUNT" ] || continue
    [ ! -f "$(host_dir "$index")/.runner" ] || surplus_registered=1
  done
  [ "$surplus_registered" = 0 ] ||
    require_env RUNNER_REMOVAL_TOKEN:"RUNNER_COUNT dropped, so the runners past it are unregistered: gh api -X POST orgs/<organisation>/actions/runners/remove-token --jq .token$host_token_hint"

  ok "$RUNNER_COUNT runner$([ "$RUNNER_COUNT" = 1 ] || printf s) in $RUNNER_HOME"
}

# host_toolchain: mise's node, pnpm and ruby at the pins, CocoaPods, and a
# check of Xcode and the iOS runtime, from one toolchain directory.
host_toolchain() {
  local toolchain="$RUNNER_HOME/toolchain" yes_flag=()
  step "toolchain and Xcode"
  host_write_if_changed "$toolchain/.mise.toml" 644 \
    "$(printf '# Written by scripts/runner/adapters/host.sh from the pins of lib/versions.sh.\n[tools]\nnode = "%s"\npnpm = "%s"\nruby = "%s"' \
      "$RUNNER_NODE_VERSION" "$RUNNER_PNPM_VERSION" "$RUNNER_RUBY_VERSION")"$'\n'
  # shellcheck disable=SC2016  # a comment in the Makefile, not an expansion
  host_write_if_changed "$toolchain/Makefile" 644 \
    "$(printf '# Written by scripts/runner/adapters/host.sh: toolchain.sh runs `make install`\n# when there is one, and the runner has no dependencies of its own.\ninstall:\n\t@true')"$'\n'
  [ "$SETUP_YES" != 1 ] || yes_flag=(--yes)
  group "Install the toolchain and check Xcode"
  (cd "$toolchain" && bash "$host_setup_scripts/toolchain.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
    die "toolchain.sh failed; fix what it named and re-run"
  (cd "$toolchain" && bash "$host_setup_scripts/ios.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
    die "ios.sh failed; fix what it named and re-run"
  endgroup
}

# host_install_runners: the pinned runner in every runner directory that is
# not registered and does not have it, from one verified download.
host_install_runners() {
  local index dir needed=() download archive url
  step "GitHub Actions runner $ACTIONS_RUNNER_VERSION"
  for ((index = 1; index <= RUNNER_COUNT; index++)); do
    dir="$(host_dir "$index")"
    host_installed "$dir"
    if [ "$host_version" = "$ACTIONS_RUNNER_VERSION" ]; then
      ok "runner $host_version in $dir"
    elif [ -f "$dir/.runner" ]; then
      # adapter_check let only a newer one through: it updated itself.
      ok "runner $host_version in $dir (updated itself past the pinned $ACTIONS_RUNNER_VERSION)"
    else
      needed+=("$dir")
    fi
  done
  [ "${#needed[@]}" -gt 0 ] || return 0
  consent "Download the GitHub Actions runner $ACTIONS_RUNNER_VERSION into ${needed[*]}"
  group "Install the GitHub Actions runner $ACTIONS_RUNNER_VERSION"
  download="$(mktemp -d)" || die "could not create a temporary directory for the runner download"
  # shellcheck disable=SC2064 # the directory is known now, and only now
  trap "rm -rf '$download'" EXIT
  archive="actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz"
  url="https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/$archive"
  retry 3 curl -fsSL -o "$download/$archive" "$url" || die "could not download $url"
  sha_ok 256 "$ACTIONS_RUNNER_SHA256" "$download/$archive" ||
    die "refusing an unverified runner download: $archive does not match ACTIONS_RUNNER_SHA256"
  for dir in "${needed[@]}"; do
    mkdir -p "$dir"
    tar -xzf "$download/$archive" -C "$dir" || die "could not unpack $archive into $dir"
  done
  endgroup
  for dir in "${needed[@]}"; do ok "runner $ACTIONS_RUNNER_VERSION in $dir"; done
}

# host_simulator NAME INDEX: an available iPhone simulator called NAME, on the
# pinned iOS SDK's runtime (IOS_SDK_VERSION: iOS-27-2, or a patch of it such as
# iOS-27-2-1, as ios-simulator.sh pick reads it) with the newest iPhone device
# type, created when there is none. One on another runtime is deleted and
# created again, unless runner INDEX is busy: its job is using it.
host_simulator() {
  local name="$1" index="$2" devices runtimes runtime prefix types device_type udid on_pinned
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
      if host_busy "$index"; then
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

# host_label DIRECTORY: its service's launchd label, from the plist path that
# svc.sh install records in .service; empty when there is none.
host_label() {
  local plist
  plist="$(cat "$1/.service" 2>/dev/null)" || plist=""
  plist="${plist##*/}"
  printf '%s\n' "${plist%.plist}"
}

# host_service_state DIRECTORY: its service as the logged-in screen session's
# launchd domain sees it, by its exact label: "not installed", "running",
# "loaded, not running" or "not loaded in the logged-in screen session".
host_service_state() {
  local label printed
  label="$(host_label "$1")"
  if [ -z "$label" ]; then
    echo "not installed"
  elif printed="$(launchctl print "gui/$(id -u)/$label" 2>/dev/null)"; then
    case "$printed" in *"state = running"*) echo running ;; *) echo "loaded, not running" ;; esac
  else
    echo "not loaded in the logged-in screen session"
  fi
}

# host_busy I: 0 while runner I's busy mark, which its job-started hook writes
# and its job-completed hook removes, is under a day old and newer than the
# last boot, which ended any job that wrote it (as job-cleanup.sh judges it).
host_busy() {
  local mark="$HOME/.macos-runner/busy/$1" booted made
  [ -f "$mark" ] && [ -n "$(find "$mark" -mmin -1440 2>/dev/null)" ] || return 1
  booted="$(sysctl -n kern.boottime 2>/dev/null | sed -n 's/.*{ sec = \([0-9]*\).*/\1/p')" || booted=""
  made="$(stat -c %Y "$mark" 2>/dev/null || stat -f %m "$mark" 2>/dev/null)" || made=""
  [ -z "$booted" ] || [ -z "$made" ] || [ "$made" -ge "$booted" ]
}

# host_service DIRECTORY I: its service installed and loaded in gui/<uid>,
# restarted when its .env or .path changed (the runner reads them only at
# start), unless runner I is running a job: then the restart waits, recorded
# in .restart-pending, for the next run.
host_service() {
  local dir="$1" index="$2" label plist uid domain
  uid="$(id -u)"
  domain="gui/$uid"
  label="$(host_label "$dir")"
  plist="$(cat "$dir/.service" 2>/dev/null)" || plist=""
  if [ -z "$label" ] || [ ! -f "$plist" ]; then
    (cd "$dir" && ./svc.sh install) || die "svc.sh install failed in $dir"
    label="$(host_label "$dir")"
    plist="$(cat "$dir/.service" 2>/dev/null)" || plist=""
    [ -n "$label" ] || die "svc.sh install in $dir recorded no service in .service"
    ok "installed the service $label"
  else
    ok "the service $label is installed"
  fi
  [ "$host_changed" = 0 ] || touch "$dir/.restart-pending"
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    if [ ! -f "$dir/.restart-pending" ]; then
      ok "the service runs in the logged-in screen session ($domain)"
    elif host_busy "$index"; then
      warn "runner $index is running a job: its restart to read the new settings waits; run the setup again once it is idle"
      host_skipped+=("$RUNNER_NAME-$index (restart)")
    else
      launchctl kickstart -k "$domain/$label" || die "could not restart $label in $domain to read the new settings"
      rm -f "$dir/.restart-pending"
      ok "restarted the service to read the new settings"
    fi
  elif launchctl bootstrap "$domain" "$plist"; then
    rm -f "$dir/.restart-pending"
    ok "loaded the service in the logged-in screen session ($domain)"
  else
    warn "could not load $label into the logged-in screen session ($domain). Is $(id -un) logged in at the Mac's screen? Reboot it (automatic login loads the service there), or log in at the screen and run the setup again"
  fi
}

# host_setup_runner I LOGIN_PATH: runner I's hooks, simulator, .env,
# registration, PATH and service.
host_setup_runner() {
  local index="$1" login_path="$2" dir name hooks phase group_flag=()
  dir="$(host_dir "$index")"
  name="$RUNNER_NAME-$index"
  host_changed=0
  step "runner $index: $name"
  hooks="$dir/hooks"
  host_write_if_changed "$hooks/runner/job-cleanup.sh" 755 <"$host_runner_scripts/job-cleanup.sh"
  host_write_if_changed "$hooks/runner/lib.sh" 644 <"$host_runner_scripts/lib.sh"
  host_write_if_changed "$hooks/lib/common.sh" 644 <"$host_runner_scripts/../lib/common.sh"
  for phase in started completed; do
    # shellcheck disable=SC2016  # expanded by the wrapper when the runner runs it
    host_write_if_changed "$hooks/job-$phase.sh" 755 \
      "$(printf '#!/usr/bin/env bash\nexec bash "$(dirname "$0")/runner/job-cleanup.sh" %s' "$phase")"$'\n'
  done
  # The runner reads a hook afresh for every job: a changed hook needs no
  # restart. Only .env and .path, which it reads at start, do.
  host_changed=0
  host_simulator "$name" "$index"
  host_set_env_line "$dir" ACTIONS_RUNNER_HOOK_JOB_STARTED "$hooks/job-started.sh"
  host_set_env_line "$dir" ACTIONS_RUNNER_HOOK_JOB_COMPLETED "$hooks/job-completed.sh"
  host_set_env_line "$dir" RUNNER_INDEX "$index"
  host_set_env_line "$dir" WORKFLOWS_SIM_NAME "$name"
  host_set_env_line "$dir" WORKFLOWS_PORT_OFFSET "$((100 * (index - 1)))"
  # Ports themselves are no longer written: a job-level WORKFLOWS_MOCK_API_PORT
  # overrode them, and one left from an earlier setup would have the offset
  # added on top of it.
  host_unset_env_line "$dir" WORKFLOWS_METRO_PORT
  host_unset_env_line "$dir" WORKFLOWS_MOCK_API_PORT
  host_set_env_line "$dir" RUNNER_MIN_FREE_GB "$RUNNER_MIN_FREE_GB"
  host_set_env_line "$dir" RUNNER_PNPM_STORE_CAP_GB "$RUNNER_PNPM_STORE_CAP_GB"
  host_set_env_line "$dir" RUNNER_COCOAPODS_CAP_GB "$RUNNER_COCOAPODS_CAP_GB"
  host_set_env_line "$dir" RUNNER_DERIVED_DATA_CAP_GB "$RUNNER_DERIVED_DATA_CAP_GB"

  if [ -f "$dir/.runner" ]; then
    ok "registered ($dir/.runner); RUNNER_NAME, RUNNER_LABELS and RUNNER_GROUP apply only at registration"
  else
    [ -z "$RUNNER_GROUP" ] || group_flag=(--runnergroup "$RUNNER_GROUP")
    (cd "$dir" && ./config.sh --unattended --url "$RUNNER_URL" --token "$RUNNER_REGISTRATION_TOKEN" \
      --name "$name" --labels "$RUNNER_LABELS" "${group_flag[@]+"${group_flag[@]}"}" --work _work --replace) ||
      die "config.sh could not register $name with $RUNNER_URL (an expired token is the usual cause: tokens last an hour)"
    ok "registered $name with $RUNNER_URL"
  fi
  host_write_if_changed "$dir/.path" 644 "$login_path"
  host_service "$dir" "$index"
}

# host_remove_runner I: runner I's service unloaded and uninstalled, the
# runner unregistered, its simulator and directory deleted. Returns 1, having
# changed nothing, while runner I is running a job.
host_remove_runner() {
  local index="$1" dir label
  dir="$(host_dir "$index")"
  step "remove runner $index ($dir)"
  if host_busy "$index"; then
    warn "runner $index is running a job, so it is not removed now; run this again once it is idle"
    host_skipped+=("$RUNNER_NAME-$index (removal)")
    return 1
  fi
  label="$(host_label "$dir")"
  if [ -n "$label" ]; then
    launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
    (cd "$dir" && ./svc.sh uninstall) >/dev/null 2>&1 || true
    ok "unloaded and uninstalled its service $label"
  fi
  if [ -f "$dir/.runner" ]; then
    require_env RUNNER_REMOVAL_TOKEN:"gh api -X POST orgs/<organisation>/actions/runners/remove-token --jq .token$host_token_hint"
    (cd "$dir" && ./config.sh remove --token "$RUNNER_REMOVAL_TOKEN") ||
      die "config.sh could not unregister the runner in $dir (an expired token is the usual cause: tokens last an hour)"
    ok "unregistered it"
  fi
  host_env_value "$dir" WORKFLOWS_SIM_NAME
  if [ -n "$host_value" ]; then
    if xcrun simctl delete "$host_value" >/dev/null 2>&1; then
      ok "deleted the simulator $host_value"
    else
      ok "no simulator $host_value to delete"
    fi
  fi
  rm -rf "${dir:?}"
  rm -f "$HOME/.macos-runner/busy/$index"
  ok "deleted $dir"
}

adapter_setup() {
  local index login_path shims free running summary=()
  host_toolchain
  host_install_runners

  login_path="$(zsh -lc 'printf %s "$PATH"')" || die "a login zsh could not print its PATH"
  [ -n "$login_path" ] || die "a login zsh printed an empty PATH"
  shims="${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"
  case ":$login_path:" in
    *":$shims:"*) ;;
    *) login_path="$shims:$login_path" ;;
  esac

  for ((index = 1; index <= RUNNER_COUNT; index++)); do
    host_setup_runner "$index" "$login_path"
    running="$(host_service_state "$(host_dir "$index")")"
    summary+=("$RUNNER_NAME-$index $running, Metro $((8081 + 100 * (index - 1))), mock API $((8082 + 100 * (index - 1)))")
  done

  host_list
  for index in "${host_found[@]+"${host_found[@]}"}"; do
    [ "$index" -le "$RUNNER_COUNT" ] || host_remove_runner "$index" || true
  done

  free="$(free_gb /)" || die "could not read the free disk space on / from df"
  step "The runners are ready"
  for running in "${summary[@]}"; do ok "$running"; done
  ok "labels $RUNNER_LABELS"
  ok "$free GB free on /"
  [ "${#host_skipped[@]}" -eq 0 ] || warn "left for a later run, as they were running a job: ${host_skipped[*]}"
}

adapter_status() {
  local index dir name state result log newest busy work
  host_list
  if [ "${#host_found[@]}" = 0 ]; then
    step "no runners in $RUNNER_HOME"
  fi
  for index in "${host_found[@]+"${host_found[@]}"}"; do
    dir="$(host_dir "$index")"
    name="$(sed -n 's/.*"agentName"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$dir/.runner" 2>/dev/null | head -n 1)" || name=""
    step "runner $index: ${name:-not registered} ($dir)"
    state="$(host_service_state "$dir")"
    case "$state" in
      "not installed") state="service not installed" ;;
      running | "loaded, not running") state="$state, in the logged-in screen session" ;;
    esac
    busy=""
    ! host_busy "$index" || busy=", running a job"
    [ ! -f "$dir/.restart-pending" ] || busy="$busy, a restart pending"
    ok "state     $state$busy"
    newest=""
    for log in "$dir/_diag"/Worker_*.log; do
      [ -f "$log" ] || continue
      if [ -z "$newest" ] || [ "$log" -nt "$newest" ]; then newest="$log"; fi
    done
    result=""
    if [ -n "$newest" ]; then
      result="$(sed -n 's/.*completed with result: \([A-Za-z]*\).*/\1/p' "$newest" | tail -n 1)" || result=""
    fi
    ok "last job  ${result:-unknown}"
    work="$(du -sh "$dir/_work" 2>/dev/null | cut -f1)" || work=""
    ok "work      ${work:-empty}"
  done
  step "disk and the shared caches"
  ok "$(free_gb / || printf 'unknown') GB free on /"
  local store="$HOME/Library/pnpm/store" pair path size
  if command -v pnpm >/dev/null 2>&1; then store="$(cd "$HOME" && pnpm store path 2>/dev/null)" || store="$HOME/Library/pnpm/store"; fi
  for pair in "pnpm store|$store" "CocoaPods|$HOME/Library/Caches/CocoaPods" "DerivedData|$HOME/Library/Developer/Xcode/DerivedData"; do
    path="${pair#*|}"
    size=""
    if [ -e "$path" ]; then size="$(du -sh "$path" 2>/dev/null | cut -f1)" || size=""; fi
    ok "$(printf '%-12s %s' "${pair%%|*}" "${size:-0}")"
  done
}

adapter_remove() {
  local index
  host_list
  if [ "${#host_found[@]}" = 0 ]; then
    ok "no runners in $RUNNER_HOME"
  fi
  for index in "${host_found[@]+"${host_found[@]}"}"; do
    host_remove_runner "$index" || true
  done
  # The toolchain stays while a runner that is left still uses it.
  [ "${#host_skipped[@]}" -eq 0 ] ||
    die "${host_skipped[*]} running a job, so left in place with the toolchain; run --remove again once idle"
  local home="$RUNNER_HOME"
  rm -rf "${home:?}/toolchain"
  rmdir "$home" 2>/dev/null || true
  rm -rf "$HOME/.macos-runner/busy"
  ok "the toolchain mise installed, Xcode and the shared caches stay on the Mac"
}
