#!/usr/bin/env bash
# The host adapter of scripts/runner/host-setup.sh: RUNNER_COUNT GitHub
# Actions runners directly on the machine, under the one user host-setup.sh
# runs as, running jobs at the same time without colliding. Sourced by
# host-setup.sh, never run, after the platform layer (platform/<platform>.sh),
# through whose functions it does everything the platforms do differently: the
# service, the device, the login PATH, the runner archive and the busy marks.
# It defines adapter_check, adapter_setup, adapter_status and adapter_remove,
# and reads the inputs host-setup.sh has already validated (RUNNER_URL,
# RUNNER_COUNT, RUNNER_NAME, RUNNER_LABELS, RUNNER_GROUP, RUNNER_HOME,
# RUNNER_MIN_FREE_GB, the three cache caps, and the tokens).
#
# Runner i (1, 2, ...) is named <RUNNER_NAME>-<i> and lives in RUNNER_HOME/<i>
# (default the platform's PLATFORM_HOST_HOME: ~/actions-runners on a Mac,
# /opt/actions-runners on Linux), with its own service, its own work
# directory (so its checkouts are its own; the platform's kept caches are
# shared), its own job hooks in RUNNER_HOME/<i>/hooks (job-cleanup.sh with
# lib.sh and the platform layer beside it), and its own .env, which the runner
# hands to every job:
#   RUNNER_INDEX             i, which names its busy mark (job-cleanup.sh)
#   its device's lines       platform_device_env i: on a Mac WORKFLOWS_SIM_NAME,
#                            <RUNNER_NAME>-<i>, its own iPhone simulator, created
#                            here on the pinned iOS SDK's runtime; ios-simulator.sh
#                            pick uses it and no other, job-cleanup.sh erases it
#   WORKFLOWS_PORT_OFFSET    100 * (i - 1): 0, 100, 200, ..., which
#                            scripts/lib/e2e-ports.sh adds to Metro's 8081 and
#                            the mock API's port (8082 unless the workflow's
#                            mock-api-port input moves it): 8081, 8181, 8281, ...
#                            and 8082, 8182, 8282, ...
#                            on Linux its emulator port, its emulator's adb
#                            serial and the SDK (the runners share one adb
#                            server, platform_machine_services_ensure)
#   the two hook variables, RUNNER_MIN_FREE_GB, the pnpm store's cap and each
#   of the platform's kept caches' caps (platform_caches)
# Runner 1 keeps the ports a single runner always had. Maestro needs nothing
# per runner: from 2.x, `maestro test` lets the system pick a free port for its
# iOS driver unless --driver-host-port names one. The toolchain (mise's node,
# pnpm and ruby, and what platform_toolchain adds) is installed once, from
# RUNNER_HOME/toolchain.
#
# Lowering RUNNER_COUNT removes the runners past it: their services are
# uninstalled, they are unregistered (RUNNER_REMOVAL_TOKEN), and their
# devices and directories deleted. A runner whose busy mark says it is
# running a job (runner_busy) is never removed or restarted: it is skipped
# with a warning, and the next run does it.
#
# The runners run as the platform's runners' user: on a Mac the one running
# the setup; on Linux a service user of their own (RUNNER_USER, made by
# platform_runner_user_ensure), who owns RUNNER_HOME. Everything written there
# is written as that user (platform_as_runner), and the job hooks run as it.
#
# Each service runs where the platform says (platform_service_where: on a Mac
# the logged-in screen session, where the simulator works). The setup runs
# over ssh, so it only ever installs, reads, restarts and removes a service
# through the platform_service_* functions, which reach that place from there.
# shellcheck shell=bash

# The platforms this mode runs on, which host-setup.sh reads from this line
# before it sources the adapter.
# shellcheck disable=SC2034 # read by host-setup.sh
ADAPTER_PLATFORMS="macos linux"

host_runner_scripts="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=scripts/runner/lib.sh
. "$host_runner_scripts/lib.sh"
# The directory holding toolchain.sh; HOST_SETUP_SCRIPTS is for the tests.
host_setup_scripts="${HOST_SETUP_SCRIPTS:-$host_runner_scripts/../setup}"
host_changed=0
# The runners skipped because they were running a job, for the summary.
host_skipped=()
# Added to a missing token's hint: remote-setup.sh sends each token over ssh
# as an LC_RUNNER_* variable (SendEnv), which an sshd drops without a word
# unless it accepts LC_*.
host_token_hint="; when remote-setup.sh minted it, it was sent over ssh and dropped: this $PLATFORM_MACHINE_WORD's sshd must accept LC_* variables ($PLATFORM_SSHD_ACCEPT_ENV)"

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
# written only when it differs (runner_write_if_changed), as the runners'
# user; a write marks the runner changed.
host_write_if_changed() {
  local file="$1" mode="$2" status=0
  if [ "$#" -ge 3 ]; then
    printf '%s' "$3" | platform_as_runner runner_write_if_changed "$file" "$mode" || status=$?
  else
    platform_as_runner runner_write_if_changed "$file" "$mode" || status=$?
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
  platform_as_runner runner_env_set "$1/.env" "$2" "$3" || status=$?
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
  platform_as_runner runner_env_unset "$1/.env" "$2" || status=$?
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
    host_version="$(platform_as_runner "$1/bin/Runner.Listener" --version 2>/dev/null || true)"
  fi
}

adapter_check() {
  local index dir hint registered_missing=0 surplus_registered=0
  platform_host_check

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
    hint="$(platform_service_remove_hint "$dir")"
    printf '  a configured runner is never replaced here. To move it to %s:\n\n' "$ACTIONS_RUNNER_VERSION"
    printf '    %s\n' "$hint"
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

# host_toolchain: what toolchain.sh needs from the system first
# (platform_packages: on Linux the Ubuntu packages, curl and make among them),
# then mise's node, pnpm and ruby at the pins, and what the platform adds
# (platform_toolchain), from one toolchain directory, as the runners' user.
host_toolchain() {
  local toolchain="$RUNNER_HOME/toolchain" scripts yes_flag=()
  step "toolchain and $PLATFORM_HOST_TOOLS"
  host_write_if_changed "$toolchain/.mise.toml" 644 \
    "$(printf '# Written by scripts/runner/adapters/host.sh from the pins of lib/versions.sh.\n[tools]\nnode = "%s"\npnpm = "%s"\nruby = "%s"' \
      "$RUNNER_NODE_VERSION" "$RUNNER_PNPM_VERSION" "$RUNNER_RUBY_VERSION")"$'\n'
  # shellcheck disable=SC2016  # a comment in the Makefile, not an expansion
  host_write_if_changed "$toolchain/Makefile" 644 \
    "$(printf '# Written by scripts/runner/adapters/host.sh: toolchain.sh runs `make install`\n# when there is one, and the runner has no dependencies of its own.\ninstall:\n\t@true')"$'\n'
  [ "$SETUP_YES" != 1 ] || yes_flag=(--yes)
  # Where the runners' user can read toolchain.sh (on Linux a copy in the
  # toolchain directory; on a Mac the shipped one).
  scripts="$(platform_setup_scripts_dir "$toolchain")" || exit 1
  group "Install the toolchain and check $PLATFORM_HOST_TOOLS"
  platform_packages
  (cd "$toolchain" && platform_as_runner bash "$scripts/toolchain.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
    die "toolchain.sh failed; fix what it named and re-run"
  platform_toolchain "$toolchain"
  endgroup
}

# host_install_runners: the pinned runner in every runner directory that is
# not registered and does not have it, from one verified download.
host_install_runners() {
  local index dir needed=() download archive sha256 sha_variable url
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
  archive="$(platform_runner_archive)"
  sha256="$(platform_runner_sha256)"
  sha_variable="$(platform_runner_sha256_variable)"
  url="https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/$archive"
  retry 3 curl -fsSL -o "$download/$archive" "$url" || die "could not download $url"
  sha_ok 256 "$sha256" "$download/$archive" ||
    die "refusing an unverified runner download: $archive does not match $sha_variable"
  # Unpacked as the runners' user, from stdin: the download directory is this
  # user's alone.
  for dir in "${needed[@]}"; do
    platform_as_runner mkdir -p "$dir" || die "could not create $dir"
    platform_as_runner tar -xzf - -C "$dir" <"$download/$archive" || die "could not unpack $archive into $dir"
  done
  endgroup
  for dir in "${needed[@]}"; do ok "runner $ACTIONS_RUNNER_VERSION in $dir"; done
}

# host_service DIRECTORY I: its service installed and running where the
# platform runs it, restarted when its .env or .path changed (the runner reads
# them only at start), unless runner I is running a job: then the restart
# waits, recorded in .restart-pending, for the next run.
host_service() {
  local dir="$1" index="$2" state where
  platform_service_install "$dir"
  [ "$host_changed" = 0 ] || platform_as_runner touch "$dir/.restart-pending"
  state="$(platform_service_state "$dir")"
  if [ "$state" != absent ] && [ ! -f "$dir/.restart-pending" ]; then
    where="$(platform_service_where)"
    ok "the service runs in $where"
  elif [ "$state" != absent ] && platform_as_runner runner_busy "$index"; then
    warn "runner $index is running a job: its restart to read the new settings waits; run the setup again once it is idle"
    host_skipped+=("$RUNNER_NAME-$index (restart)")
  elif platform_service_restart "$dir"; then
    # A loaded service restarted, or one that was not loaded loaded: either
    # reads the new settings. A load that failed has warned, and the restart
    # stays pending.
    platform_as_runner rm -f "$dir/.restart-pending"
  fi
}

# host_config DIRECTORY TOKEN ARGUMENT...: the runner's config.sh in
# DIRECTORY, as the runners' user, with ARGUMENT... and TOKEN. The token goes
# on stdin to the bash that runs config.sh, which hands it on in
# ACTIONS_RUNNER_INPUT_TOKEN, the variable the runner reads its --token from:
# so it is in no command line, neither sudo's (which sudo logs) nor
# config.sh's (which /proc/<pid>/cmdline shows every local user on Linux).
host_config() {
  local dir="$1" token="$2"
  shift 2
  # shellcheck disable=SC2016 # expanded by the bash that runs config.sh
  printf '%s\n' "$token" | (cd "$dir" && platform_as_runner bash -c 'IFS= read -r ACTIONS_RUNNER_INPUT_TOKEN
export ACTIONS_RUNNER_INPUT_TOKEN
exec ./config.sh "$@"' bash "$@")
}

# host_setup_runner I LOGIN_PATH: runner I's hooks, device, .env,
# registration, PATH and service.
host_setup_runner() {
  local index="$1" login_path="$2" dir name hooks phase device_env line caches cap_variable cap_default group_flag=()
  dir="$(host_dir "$index")"
  name="$RUNNER_NAME-$index"
  host_changed=0
  step "runner $index: $name"
  hooks="$dir/hooks"
  # job-cleanup.sh with what it sources, laid out as in this repository: lib.sh
  # and this platform's layer beside it, common.sh one level up.
  host_write_if_changed "$hooks/runner/lib.sh" 644 <"$host_runner_scripts/lib.sh"
  host_write_if_changed "$hooks/runner/platform/$PLATFORM.sh" 644 <"$host_runner_scripts/platform/$PLATFORM.sh"
  host_write_if_changed "$hooks/lib/common.sh" 644 <"$host_runner_scripts/../lib/common.sh"
  # Each wrapper names the platform, whose layer job-cleanup.sh sources.
  for phase in started completed; do
    # shellcheck disable=SC2016  # expanded by the wrapper when the runner runs it
    host_write_if_changed "$hooks/job-$phase.sh" 755 \
      "$(printf '#!/usr/bin/env bash\nexport RUNNER_PLATFORM=%s\nexec bash "$(dirname "$0")/runner/job-cleanup.sh" %s' "$PLATFORM" "$phase")"$'\n'
  done
  # job-cleanup.sh last, once what it sources and the wrappers are in place: a
  # job that starts during an upgrade runs the old cleanup, never a new one
  # beside an old lib.sh or platform layer.
  host_write_if_changed "$hooks/runner/job-cleanup.sh" 755 <"$host_runner_scripts/job-cleanup.sh"
  # The runner reads a hook afresh for every job: a changed hook needs no
  # restart. Only .env and .path, which it reads at start, do.
  host_changed=0
  platform_device_ensure "$index"
  host_set_env_line "$dir" ACTIONS_RUNNER_HOOK_JOB_STARTED "$hooks/job-started.sh"
  host_set_env_line "$dir" ACTIONS_RUNNER_HOOK_JOB_COMPLETED "$hooks/job-completed.sh"
  host_set_env_line "$dir" RUNNER_INDEX "$index"
  # Listed on a line of its own, then looped over: a failure inside a loop's
  # input would go unnoticed.
  device_env="$(platform_device_env "$index")"
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    host_set_env_line "$dir" "${line%%=*}" "${line#*=}"
  done <<<"$device_env"
  host_set_env_line "$dir" WORKFLOWS_PORT_OFFSET "$((100 * (index - 1)))"
  # Ports themselves are no longer written: a job-level WORKFLOWS_MOCK_API_PORT
  # overrode them, and one left from an earlier setup would have the offset
  # added on top of it.
  host_unset_env_line "$dir" WORKFLOWS_METRO_PORT
  host_unset_env_line "$dir" WORKFLOWS_MOCK_API_PORT
  # An adb server port of the runner's own, which an earlier Linux setup
  # wrote: Maestro never read it, and the runners share one server now.
  host_unset_env_line "$dir" ANDROID_ADB_SERVER_PORT
  host_set_env_line "$dir" RUNNER_MIN_FREE_GB "$RUNNER_MIN_FREE_GB"
  host_set_env_line "$dir" RUNNER_PNPM_STORE_CAP_GB "$RUNNER_PNPM_STORE_CAP_GB"
  # Each of the platform's kept caches' caps, host-setup.sh's value or the
  # platform's default; listed on a line of their own, then looped over.
  caches="$(platform_caches)"
  while IFS='|' read -r _ _ cap_variable cap_default _; do
    [ -n "$cap_variable" ] || continue
    host_set_env_line "$dir" "$cap_variable" "${!cap_variable:-$cap_default}"
  done <<<"$caches"

  if [ -f "$dir/.runner" ]; then
    ok "registered ($dir/.runner); RUNNER_NAME, RUNNER_LABELS and RUNNER_GROUP apply only at registration"
  else
    [ -z "$RUNNER_GROUP" ] || group_flag=(--runnergroup "$RUNNER_GROUP")
    host_config "$dir" "$RUNNER_REGISTRATION_TOKEN" --unattended --url "$RUNNER_URL" \
      --name "$name" --labels "$RUNNER_LABELS" "${group_flag[@]+"${group_flag[@]}"}" --work _work --replace ||
      die "config.sh could not register $name with $RUNNER_URL (an expired token is the usual cause: tokens last an hour)"
    ok "registered $name with $RUNNER_URL"
  fi
  host_write_if_changed "$dir/.path" 644 "$login_path"
  host_service "$dir" "$index"
}

# host_remove_runner I: runner I's service unloaded and uninstalled, the
# runner unregistered, its device and directory deleted. Returns 1, having
# changed nothing, while runner I is running a job.
host_remove_runner() {
  local index="$1" dir
  dir="$(host_dir "$index")"
  step "remove runner $index ($dir)"
  if platform_as_runner runner_busy "$index"; then
    warn "runner $index is running a job, so it is not removed now; run this again once it is idle"
    host_skipped+=("$RUNNER_NAME-$index (removal)")
    return 1
  fi
  platform_service_remove "$dir"
  if [ -f "$dir/.runner" ]; then
    require_env RUNNER_REMOVAL_TOKEN:"gh api -X POST orgs/<organisation>/actions/runners/remove-token --jq .token$host_token_hint"
    host_config "$dir" "$RUNNER_REMOVAL_TOKEN" remove ||
      die "config.sh could not unregister the runner in $dir (an expired token is the usual cause: tokens last an hour)"
    ok "unregistered it"
  fi
  platform_device_remove "$index"
  platform_as_runner rm -rf "${dir:?}" || die "could not delete $dir"
  platform_as_runner runner_busy_clear "$index"
  ok "deleted $dir"
}

adapter_setup() {
  local index dir login_path shims free running summary=()
  # The runners' user and RUNNER_HOME, owned by it (on a Mac, nothing to do).
  platform_runner_user_ensure
  platform_runner_home_ensure
  host_toolchain
  host_install_runners
  # What the runners share, before any of their services starts (on Linux the
  # adb server; on a Mac nothing).
  platform_machine_services_ensure

  # platform_login_path dies, naming why, when there is none.
  login_path="$(platform_login_path)" || exit 1
  shims="$(platform_user_home)" || exit 1
  shims="${MISE_DATA_DIR:-$shims/.local/share/mise}/shims"
  case ":$login_path:" in
    *":$shims:"*) ;;
    *) login_path="$shims:$login_path" ;;
  esac

  for ((index = 1; index <= RUNNER_COUNT; index++)); do
    host_setup_runner "$index" "$login_path"
    dir="$(host_dir "$index")"
    running="$(platform_service_describe "$dir")"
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

# adapter_status: what --status prints. It runs over ssh without a terminal,
# so everything it reads as the runners' user goes through sudo -n
# (platform_as_runner_unattended); where sudo needs a password, whether a
# runner is running a job and the sizes are unknown, said so, never shown as
# idle or empty.
adapter_status() {
  local index dir name state result log newest busy work readable=1 unknown="unknown (sudo needs a password)"
  platform_as_runner_unattended true 2>/dev/null || readable=0
  [ "$readable" = 1 ] ||
    warn "sudo needs a password to act as the runners' user and --status has no terminal to ask on, so whether each runner is running a job and the sizes are $unknown; on the $PLATFORM_MACHINE_WORD, run sudo -v and then host-setup.sh --status"
  host_list
  if [ "${#host_found[@]}" = 0 ]; then
    step "no runners in $RUNNER_HOME"
  fi
  for index in "${host_found[@]+"${host_found[@]}"}"; do
    dir="$(host_dir "$index")"
    name="$(sed -n 's/.*"agentName"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$dir/.runner" 2>/dev/null | head -n 1)" || name=""
    step "runner $index: ${name:-not registered} ($dir)"
    state="$(platform_service_describe "$dir")"
    case "$state" in
      "not installed") state="service not installed" ;;
      running | "loaded, not running") state="$state, in $PLATFORM_SERVICE_SESSION" ;;
    esac
    busy=""
    if [ "$readable" = 0 ]; then
      busy=", whether running a job $unknown"
    elif platform_as_runner_unattended runner_busy "$index"; then
      busy=", running a job"
    fi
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
    work="$unknown"
    if [ "$readable" = 1 ]; then
      work="$(platform_as_runner_unattended du -sh "$dir/_work" 2>/dev/null | cut -f1)" || work=""
      work="${work:-empty}"
    fi
    ok "work      $work"
  done
  platform_machine_services_status
  step "disk and the shared caches"
  ok "$(free_gb / || printf 'unknown') GB free on /"
  local store caches pairs pair path size cache_name cache_path short
  store="$(platform_pnpm_store)" || store=""
  # The pnpm store, then the platform's kept caches by their short names,
  # listed on a line of their own before the loop reads them.
  caches="$(platform_caches)"
  pairs="pnpm store|$store"
  while IFS='|' read -r cache_name cache_path _ _ short; do
    [ -n "$cache_name" ] || continue
    pairs="$pairs"$'\n'"$short|$cache_path"
  done <<<"$caches"
  while IFS= read -r pair; do
    path="${pair#*|}"
    size=""
    # As the runners' user, whose home holds them.
    if [ "$readable" = 0 ]; then
      size="$unknown"
    elif platform_as_runner_unattended test -e "$path"; then
      size="$(platform_as_runner_unattended du -sh "$path" 2>/dev/null | cut -f1)" || size=""
    fi
    ok "$(printf '%-12s %s' "${pair%%|*}" "${size:-0}")"
  done <<<"$pairs"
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
  # The last runner gone, what they shared goes, before the toolchain it runs from.
  platform_machine_services_remove
  local home="$RUNNER_HOME"
  platform_as_runner rm -rf "${home:?}/toolchain" || die "could not delete $home/toolchain"
  platform_runner_home_remove
  platform_as_runner runner_busy_clear
  ok "the toolchain mise installed, $PLATFORM_KEPT_WORDS and the shared caches stay on the $PLATFORM_MACHINE_WORD"
}
