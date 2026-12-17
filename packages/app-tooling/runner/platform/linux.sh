# The Linux platform layer of the runner setup: everything it does on an
# Ubuntu machine that it does differently on a Mac, where platform/macos.sh
# defines the same names. host-setup.sh sources it, from `uname -s`, after
# scripts/lib/common.sh and scripts/setup/lib.sh (step, ok, warn, die,
# consent) and before the adapter; the job hooks source it too, and
# remote-setup.sh's facts source it alone for the service functions. Sourced,
# never run; it sources lib.sh beside it itself.
#
# The runners run as a dedicated service user, RUNNER_USER (default
# github-runner), with no sudo rights and no Docker in host mode, so a job
# cannot change what the machine owns; the person running the setup needs
# sudo. That user's home is /home/<user>.
#
# Variables:
#   PLATFORM                    linux
#   PLATFORM_STATE_DIR          ~/.linux-runner: the recorded mode, the busy
#                               marks and the job hooks' cache lock
#   PLATFORM_DEFAULT_LABEL      linux-runner, the runners' label unless
#                               RUNNER_LABELS names others
#   PLATFORM_SHIP_DIR           ~/linux-runner: where remote-setup.sh ships the
#                               runner files, and the modes but host keep theirs
#   PLATFORM_MIN_FIRST_FREE_GB  100, the free disk a first setup needs
#   PLATFORM_SERVICE_SESSION    where a runner's service runs: the system's
#                               service manager (systemd)
#   PLATFORM_HOST_TOOLS         what host mode installs beyond the toolchain, in
#                               words: the Android SDK
#
# Read from the environment (the tests point the paths elsewhere):
#   RUNNER_USER                 the runners' user (github-runner)
#   RUNNER_NO_ANDROID_E2E       1: a machine that runs no Android E2E, so no
#                               x86_64 or KVM check, and the label no-android-e2e
#   PLATFORM_OS_RELEASE         /etc/os-release
#   PLATFORM_RUN_DIR            /run, where systemd/system says systemd runs
#   PLATFORM_KVM_DEVICE         /dev/kvm
#   PLATFORM_SYS_DIR            /sys, where module/kvm says the kernel has KVM
#   PLATFORM_PROC_DIR           /proc, for meminfo and stat
#   PLATFORM_APT_CONF_DIR       /etc/apt/apt.conf.d
#   ACTIONS_RUNNER_SHA256_LINUX_X64, ACTIONS_RUNNER_SHA256_LINUX_ARM64
#                               the runner archives' pins, from lib/versions.sh
#   CREDENTIALS_DIRECTORY       set by systemd inside a service that loads
#                               credentials
#
# Functions (I is a runner's index, DIR its directory):
#   platform_check              Ubuntu 24.04 or 26.04, systemd, the disk, then
#                               unless RUNNER_NO_ANDROID_E2E=1 x86_64 and KVM
#                               (with it, x86_64 or aarch64 and the label), then
#                               sudo; reads host-setup.sh's free_gb and
#                               recorded_mode (empty on a first setup)
#   platform_host_check         the runners' user: a valid name, and when it
#                               exists, no sudo, and no Docker in host mode
#   platform_runner_user_ensure that user created (useradd --system) and in the
#                               KVM device's group, once agreed
#   platform_keep_awake         sleep, suspend, hibernate and hybrid sleep masked
#   platform_updates            unattended upgrades kept, never rebooting
#   platform_power_ready, platform_updates_off
#                               0 when those are already so
#   platform_cores, platform_memory_gb
#                               whole numbers; a warning and 1 when unreadable
#   platform_boot_time          seconds since the epoch; 1, silently, when unknown
#   platform_runner_archive, platform_runner_sha256
#                               the pinned runner's archive name and checksum,
#                               x64 or arm64 by `uname -m`
#   platform_login_path         a login bash's PATH, as the runners' user
#   platform_service_install DIR, platform_service_restart DIR,
#   platform_service_remove DIR the runner's systemd service (svc.sh, run as
#                               the runners' user)
#   platform_service_state DIR  running, stopped or absent (not installed, or
#                               not loaded in systemd)
#   platform_service_name DIR, platform_service_describe DIR,
#   platform_service_where      its unit, its state in words, and where it runs
#   platform_service_remove_hint DIR
#                               the command line that stops and uninstalls it by
#                               hand
#   platform_toolchain TOOLCHAIN_DIR
#                               what host mode installs beyond toolchain.sh
#   platform_device_env I       runner I's .env lines: its virtual device home,
#                               adb server port, emulator port and the SDK
#   platform_device_ensure I, platform_device_erase I, platform_device_remove I
#                               runner I's virtual device home (ANDROID_AVD_HOME)
#   platform_caches             the platform's kept caches, `name|path|cap
#                               variable|default cap|short name`
#   platform_tmp_dir            the temporary directory the job hooks prune:
#                               TMPDIR, or /tmp
#   platform_github_app_key APP_ID
#                               the GitHub App's private key, in PEM, from a
#                               systemd credential
# shellcheck shell=bash

platform_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/runner/lib.sh
. "$platform_dir/../lib.sh"
platform_sleep_targets="sleep.target suspend.target hibernate.target hybrid-sleep.target"
platform_apt_conf_file=52linux-runner
platform_credential=github-app

# shellcheck disable=SC2034 # read by host-setup.sh, the adapters and the job hooks
{
  PLATFORM=linux
  PLATFORM_STATE_DIR="$HOME/.linux-runner"
  PLATFORM_DEFAULT_LABEL=linux-runner
  PLATFORM_SHIP_DIR="$HOME/linux-runner"
  PLATFORM_MIN_FIRST_FREE_GB=100
  PLATFORM_SERVICE_SESSION="the system's service manager (systemd)"
  PLATFORM_HOST_TOOLS="the Android SDK"
}

# linux_runner_user: RUNNER_USER, or github-runner; dies when it is not a
# Linux user name of its own (root is everything, so never the runners').
linux_runner_user() {
  local user="${RUNNER_USER:-github-runner}"
  if ! [[ "$user" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || [ "$user" = root ]; then
    die "RUNNER_USER must be a Linux user name of its own: lower-case letters, digits, _ and -, starting with a letter or _, at most 32, and not root (got '$user')"
  fi
  printf '%s\n' "$user"
}

# linux_runner_home: the runners' user's home: HOME when this is that user (the
# job hooks run as it), its home from the user database when it exists, and
# HOME otherwise.
linux_runner_home() {
  local user home
  user="$(linux_runner_user)" || return 1
  if [ "$(id -un)" != "$user" ]; then
    home="$(getent passwd "$user" 2>/dev/null | cut -d: -f6)" || home=""
    [ -z "$home" ] || {
      printf '%s\n' "$home"
      return 0
    }
  fi
  printf '%s\n' "$HOME"
}

# linux_user_refused USER: dies when USER exists and could reach root: in the
# sudo, admin or wheel group, or in host mode the docker group.
linux_user_refused() {
  local user="$1" groups group
  groups="$(id -nG "$user" 2>/dev/null)" || return 0
  for group in $groups; do
    case "$group" in
      sudo | admin | wheel)
        die "$user is in the $group group, so its jobs could use sudo; the runners' user must have no sudo rights. Remove it (sudo gpasswd -d $user $group), or pick another RUNNER_USER"
        ;;
      docker)
        [ "${RUNNER_MODE:-host}" != host ] ||
          die "$user is in the docker group, which is root on this machine; a host-mode runner's jobs must not have it. Remove it (sudo gpasswd -d $user docker), or pick another RUNNER_USER"
        ;;
    esac
  done
}

# linux_arch: x64 or arm64, the runner archive's name for `uname -m`; dies on
# another architecture.
linux_arch() {
  local machine
  machine="$(uname -m)"
  case "$machine" in
    x86_64) echo x64 ;;
    aarch64) echo arm64 ;;
    *) die "no GitHub Actions runner for a $machine Linux machine; it comes for x86_64 and aarch64" ;;
  esac
}

# linux_unit_loaded UNIT: 0 when systemd has UNIT's file loaded.
linux_unit_loaded() {
  [ "$(systemctl show --property=LoadState --value "$1" 2>/dev/null || true)" = loaded ]
}

# platform_check: Ubuntu 24.04 or 26.04 (PLATFORM_OS_RELEASE), systemd running
# (PLATFORM_RUN_DIR), and at a first setup PLATFORM_MIN_FIRST_FREE_GB free on
# / (host-setup.sh's free_gb); then the Android emulator's needs, as
# remote-setup.sh checks them before shipping: an x86_64 machine, the KVM
# device (PLATFORM_KVM_DEVICE) and KVM in the kernel (PLATFORM_SYS_DIR).
# RUNNER_NO_ANDROID_E2E=1 passes an x86_64 or aarch64 machine without them and
# appends no-android-e2e to RUNNER_LABELS, once. Last, sudo: without a
# password, or with one it can ask for.
platform_check() {
  local release id version name free architecture device sys past_it
  local skip="${RUNNER_NO_ANDROID_E2E:-}"
  case "$skip" in
    '' | 0 | 1) ;;
    *) die "RUNNER_NO_ANDROID_E2E must be 1 or unset (got '$skip'); --no-android-e2e sets it" ;;
  esac
  step "Ubuntu, systemd and disk"
  release="${PLATFORM_OS_RELEASE:-/etc/os-release}"
  [ -r "$release" ] || die "could not read $release; the runners are set up on Ubuntu 24.04 or 26.04 LTS"
  id="$(sed -n 's/^ID=//p' "$release" | tr -d '"' | head -n 1)"
  version="$(sed -n 's/^VERSION_ID=//p' "$release" | tr -d '"' | head -n 1)"
  name="$(sed -n 's/^PRETTY_NAME=//p' "$release" | tr -d '"' | head -n 1)"
  [ "$id" = ubuntu ] || die "this machine runs ${name:-${id:-an unknown system}}; the runners are set up on Ubuntu 24.04 or 26.04 LTS"
  case "$version" in
    24.04 | 26.04) ;;
    *) die "this machine runs Ubuntu ${version:-of an unknown version}; the runners are set up on Ubuntu 24.04 or 26.04 LTS: upgrade it (sudo do-release-upgrade)" ;;
  esac
  [ -d "${PLATFORM_RUN_DIR:-/run}/systemd/system" ] ||
    die "systemd is not running here (no ${PLATFORM_RUN_DIR:-/run}/systemd/system): the runners run as systemd services; set them up on the machine itself, not in a container"
  free="$(free_gb /)" || die "could not read the free disk space on / from df"
  if [ -z "${recorded_mode:-}" ] && [ "$free" -lt "$PLATFORM_MIN_FIRST_FREE_GB" ]; then
    die "only $free GB free on /; a new runner needs at least $PLATFORM_MIN_FIRST_FREE_GB GB (the Android SDK, system images, builds)"
  fi
  ok "Ubuntu $version, systemd, $free GB free on /"

  architecture="$(uname -m)"
  if [ "$skip" = 1 ]; then
    step "the Android emulator: not checked (--no-android-e2e)"
    case "$architecture" in
      x86_64 | aarch64) ;;
      *) die "this machine is $architecture; the runners need x86_64 or aarch64" ;;
    esac
    case ",${RUNNER_LABELS:-}," in
      *,no-android-e2e,*) ;;
      *) RUNNER_LABELS="${RUNNER_LABELS:+$RUNNER_LABELS,}no-android-e2e" ;;
    esac
    ok "$architecture, no Android E2E: the runners get the label no-android-e2e"
  else
    step "the Android emulator: x86_64 and KVM"
    device="${PLATFORM_KVM_DEVICE:-/dev/kvm}"
    sys="${PLATFORM_SYS_DIR:-/sys}"
    past_it="or, for a machine that runs no Android E2E (checks, unit tests and builds), set it up with --no-android-e2e"
    [ "$architecture" = x86_64 ] ||
      die "an x86_64 machine is needed for Android E2E; this one is $architecture (the workflows run an x86_64 Android system image). Use an x86_64 machine, $past_it"
    [ -e "$device" ] ||
      die "no $device: hardware virtualisation is off in the firmware, or this is a cloud machine without nested virtualisation. Turn it on (VT-x or AMD-V in the firmware, or the provider's nested virtualisation), $past_it"
    [ -d "$sys/module/kvm" ] ||
      die "$device exists but KVM is not enabled in the kernel or firmware (no $sys/module/kvm), so the device opens for nobody. Use a kernel with KVM and turn on VT-x or AMD-V in the firmware, $past_it"
    ok "x86_64, KVM in the kernel, $device present; the runners' user joins its group"
  fi

  step "sudo"
  sudo -n true 2>/dev/null || sudo -v ||
    die "sudo did not let $(id -un) in: the setup needs it (a user for the runners, their systemd services, the kvm group); run it as a user with sudo rights, over ssh -t so sudo can ask for the password"
  ok "sudo works for $(id -un)"
}

# platform_host_check: the runners' user has a valid name and, when it exists
# already, no way to root (linux_user_refused). Changes nothing; the setup
# makes the user later (platform_runner_user_ensure).
platform_host_check() {
  local user
  user="$(linux_runner_user)"
  linux_user_refused "$user"
  ok "the runners run as $user, with no sudo"
}

# platform_runner_user_ensure: the runners' user, created as a system user
# with its home in /home and no sudo rights, once agreed; refused when it
# could reach root (linux_user_refused); and, unless RUNNER_NO_ANDROID_E2E=1,
# in the group that opens the KVM device, which a job's emulator needs.
platform_runner_user_ensure() {
  local user home device group summary
  user="$(linux_runner_user)"
  step "the runners' user, $user"
  if ! getent passwd "$user" >/dev/null 2>&1; then
    home="/home/$user"
    consent "Create the system user $user, home $home, with no sudo rights (sudo useradd)"
    sudo useradd --system --create-home --home-dir "$home" --shell /bin/bash --user-group "$user" ||
      die "useradd could not create the system user $user"
    ok "created the system user $user ($home)"
  fi
  linux_user_refused "$user"
  summary="no sudo"
  [ "${RUNNER_MODE:-host}" != host ] || summary="$summary, no docker"
  if [ "${RUNNER_NO_ANDROID_E2E:-}" != 1 ]; then
    device="${PLATFORM_KVM_DEVICE:-/dev/kvm}"
    [ -e "$device" ] || die "no $device, so $user cannot be given KVM for the emulator; platform_check names why"
    group="$(stat -c %G "$device" 2>/dev/null)" || group=""
    case "$group" in
      '' | root | UNKNOWN)
        die "$device belongs to the group ${group:-none}, which the runners' user must not join; on Ubuntu its group is kvm (its udev rule sets it)"
        ;;
    esac
    case " $(id -nG "$user" 2>/dev/null || true) " in
      *" $group "*) ;;
      *)
        consent "Add $user to the $group group, which opens $device for the emulator (sudo usermod)"
        sudo usermod -aG "$group" "$user" || die "usermod could not add $user to the $group group"
        ok "added $user to the $group group, which opens $device for the emulator"
        ;;
    esac
    summary="$summary, in the $group group"
  fi
  ok "$user: $summary"
}

# platform_power_ready: 0 when every sleep target is masked.
platform_power_ready() {
  local target
  for target in $platform_sleep_targets; do
    [ "$(systemctl is-enabled "$target" 2>/dev/null || true)" = masked ] || return 1
  done
}

# platform_keep_awake: the sleep targets masked, once agreed, only the ones
# that are not: a machine that suspends ends the jobs it runs.
platform_keep_awake() {
  local target unmasked=()
  step "keep the machine awake"
  for target in $platform_sleep_targets; do
    [ "$(systemctl is-enabled "$target" 2>/dev/null || true)" = masked ] || unmasked+=("$target")
  done
  if [ "${#unmasked[@]}" = 0 ]; then
    ok "sleep, suspend, hibernate and hybrid sleep are masked"
    return 0
  fi
  consent "Mask ${unmasked[*]}, so the machine never sleeps (sudo systemctl mask)"
  sudo systemctl mask "${unmasked[@]}" || die "systemctl could not mask ${unmasked[*]}"
  ok "masked ${unmasked[*]}"
}

# platform_updates_off: 0 when unattended upgrades are told never to reboot.
platform_updates_off() {
  grep -qxF 'Unattended-Upgrade::Automatic-Reboot "false";' \
    "${PLATFORM_APT_CONF_DIR:-/etc/apt/apt.conf.d}/$platform_apt_conf_file" 2>/dev/null
}

# platform_updates: unattended security upgrades stay on (turning them off on
# a server is worse), but never reboot the machine, which would end the jobs
# it runs: one line in an apt configuration file of its own, written once
# agreed and only when it is missing.
platform_updates() {
  local file="${PLATFORM_APT_CONF_DIR:-/etc/apt/apt.conf.d}/$platform_apt_conf_file"
  step "automatic updates: security upgrades on, automatic reboots off"
  if platform_updates_off; then
    ok "unattended upgrades stay on and never reboot the machine ($file)"
    return 0
  fi
  consent "Stop unattended upgrades from rebooting the machine ($file, sudo tee)"
  printf '%s\n' 'Unattended-Upgrade::Automatic-Reboot "false";' | sudo tee "$file" >/dev/null ||
    die "could not write $file"
  ok "unattended upgrades never reboot the machine now ($file)"
}

# platform_cores: the number of cores; a warning naming nproc, and status 1,
# when it cannot be read.
platform_cores() {
  local cores
  cores="$(nproc 2>/dev/null)" || cores=""
  case "$cores" in
    '' | *[!0-9]*)
      warn "could not read the number of cores (nproc)"
      return 1
      ;;
  esac
  printf '%s\n' "$cores"
}

# platform_memory_gb: the memory in whole gigabytes, from MemTotal (in
# kilobytes); a warning naming the file, and status 1, when it cannot be read.
platform_memory_gb() {
  local meminfo="${PLATFORM_PROC_DIR:-/proc}/meminfo" kilobytes
  kilobytes="$(awk '$1 == "MemTotal:" { print $2; exit }' "$meminfo" 2>/dev/null)" || kilobytes=""
  case "$kilobytes" in
    '' | *[!0-9]*)
      warn "could not read the memory size (MemTotal in $meminfo)"
      return 1
      ;;
  esac
  printf '%s\n' "$((kilobytes / 1048576))"
}

# platform_boot_time: the last boot, in seconds since the epoch, the btime of
# /proc/stat; status 1, and nothing printed, when there is none.
platform_boot_time() {
  local booted
  booted="$(awk '$1 == "btime" { print $2; exit }' "${PLATFORM_PROC_DIR:-/proc}/stat" 2>/dev/null)" || booted=""
  case "$booted" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s\n' "$booted"
}

# platform_runner_archive: the pinned GitHub Actions runner's archive for this
# machine's architecture.
platform_runner_archive() {
  local arch
  arch="$(linux_arch)"
  printf 'actions-runner-linux-%s-%s.tar.gz\n' "$arch" "$ACTIONS_RUNNER_VERSION"
}

# platform_runner_sha256: that archive's pinned SHA-256, from lib/versions.sh;
# dies when the runner files carry no pin for it.
platform_runner_sha256() {
  local arch variable
  arch="$(linux_arch)"
  variable="ACTIONS_RUNNER_SHA256_LINUX_$(printf '%s' "$arch" | tr '[:lower:]' '[:upper:]')"
  [ -n "${!variable:-}" ] ||
    die "no pinned SHA-256 for actions-runner-linux-$arch-$ACTIONS_RUNNER_VERSION.tar.gz: $variable is not in lib/versions.sh; ship runner files that pin it"
  printf '%s\n' "${!variable}"
}

# platform_login_path: the PATH a login bash of the runners' user has, which a
# runner's .path gives its jobs (through sudo when that is another user; this
# user's own before the runners' user exists); dies when there is none.
platform_login_path() {
  local user login_path as_user=()
  user="$(linux_runner_user)"
  if [ "$(id -un)" != "$user" ] && getent passwd "$user" >/dev/null 2>&1; then
    as_user=(sudo -u "$user" -H)
  fi
  # shellcheck disable=SC2016 # expanded by the login bash
  login_path="$(cd / && "${as_user[@]+"${as_user[@]}"}" bash -lc 'printf %s "$PATH"')" ||
    die "a login bash of $user could not print its PATH"
  [ -n "$login_path" ] || die "a login bash of $user printed an empty PATH"
  printf '%s\n' "$login_path"
}

# platform_service_name DIR: the systemd unit of DIR's service, which svc.sh
# install records in DIR/.service; empty when there is none.
platform_service_name() {
  local unit
  unit="$(cat "$1/.service" 2>/dev/null)" || unit=""
  printf '%s\n' "${unit##*/}"
}

# platform_service_install DIR: DIR's service installed (sudo svc.sh install,
# a systemd unit run as the runners' user), unless systemd has it; dies when
# svc.sh fails or records none.
platform_service_install() {
  local dir="$1" unit user
  unit="$(platform_service_name "$dir")"
  if [ -n "$unit" ] && linux_unit_loaded "$unit"; then
    ok "the service $unit is installed"
    return 0
  fi
  user="$(linux_runner_user)"
  (cd "$dir" && sudo ./svc.sh install "$user") || die "svc.sh install failed in $dir"
  unit="$(platform_service_name "$dir")"
  [ -n "$unit" ] || die "svc.sh install in $dir recorded no service in .service"
  ok "installed the service $unit, run as $user"
}

# platform_service_state DIR: running (active), stopped (anything else) or
# absent (none recorded, or systemd has no such unit).
platform_service_state() {
  local unit active
  unit="$(platform_service_name "$1")"
  if [ -z "$unit" ] || ! linux_unit_loaded "$unit"; then
    echo absent
    return 0
  fi
  active="$(systemctl is-active "$unit" 2>/dev/null || true)"
  case "$active" in active | reloading) echo running ;; *) echo stopped ;; esac
}

# platform_service_describe DIR: the service's state in words.
platform_service_describe() {
  local unit
  unit="$(platform_service_name "$1")"
  if [ -z "$unit" ]; then
    echo "not installed"
    return 0
  fi
  case "$(platform_service_state "$1")" in
    running) echo running ;;
    stopped) echo "loaded, not running" ;;
    *) echo "not loaded in $PLATFORM_SERVICE_SESSION" ;;
  esac
}

# platform_service_where: where the services run, and as whom.
platform_service_where() {
  local user
  user="$(linux_runner_user)"
  printf '%s, as %s\n' "$PLATFORM_SERVICE_SESSION" "$user"
}

# platform_service_restart DIR: DIR's service (re)started, to read new
# settings; a warning, and status 1, when it cannot be.
platform_service_restart() {
  local dir="$1" unit
  unit="$(platform_service_name "$dir")"
  if [ -z "$unit" ]; then
    warn "no service recorded in $dir/.service to restart; run the setup again"
    return 1
  fi
  if ! sudo systemctl restart "$unit"; then
    warn "could not restart $unit; see why with: journalctl -u $unit"
    return 1
  fi
  ok "restarted the service to read the new settings"
}

# platform_service_remove DIR: DIR's service stopped and uninstalled; nothing
# when it has none.
platform_service_remove() {
  local unit
  unit="$(platform_service_name "$1")"
  [ -n "$unit" ] || return 0
  (cd "$1" && sudo ./svc.sh stop) >/dev/null 2>&1 || true
  (cd "$1" && sudo ./svc.sh uninstall) >/dev/null 2>&1 || true
  ok "stopped and uninstalled its service $unit"
}

platform_service_remove_hint() { printf 'cd %s && sudo ./svc.sh stop && sudo ./svc.sh uninstall\n' "$1"; }

# platform_toolchain TOOLCHAIN_DIR: what host mode installs beyond
# toolchain.sh, which the host adapter has run already. Nothing yet: the
# Android SDK step is added by the toolchain task.
platform_toolchain() { :; }

# platform_device_env I: runner I's own virtual device home, adb server port
# and emulator console port (adb takes the next one), ten apart, and the
# machine's one Android SDK, in the toolchain directory.
platform_device_env() {
  local index="$1"
  printf 'ANDROID_AVD_HOME=%s/%s/avd\n' "$RUNNER_HOME" "$index"
  printf 'ANDROID_ADB_SERVER_PORT=%s\n' "$((5037 + 10 * (index - 1)))"
  printf 'WORKFLOWS_EMULATOR_PORT=%s\n' "$((5554 + 10 * (index - 1)))"
  printf 'ANDROID_HOME=%s/toolchain/android-sdk\n' "$RUNNER_HOME"
}

# platform_device_ensure I: runner I's virtual device home made, unless it is.
platform_device_ensure() {
  local avd="$RUNNER_HOME/$1/avd"
  if [ -d "$avd" ]; then
    ok "virtual device home $avd"
    return 0
  fi
  mkdir -p "$avd" 2>/dev/null || die "could not create the virtual device home $avd"
  ok "created the virtual device home $avd"
}

# platform_device_erase I: this runner's virtual devices deleted, its home
# kept: ANDROID_AVD_HOME, which the runner's .env sets for the job hooks, or
# RUNNER_HOME/I/avd. Each failure is a problem (the job hooks' problem).
platform_device_erase() {
  local avd real
  avd="${ANDROID_AVD_HOME:-}"
  [ -n "$avd" ] || [ -z "${RUNNER_HOME:-}" ] || avd="$RUNNER_HOME/$1/avd"
  if [ -z "$avd" ]; then
    problem "ANDROID_AVD_HOME is not set, so this runner's virtual devices are not emptied; the runner setup sets it in .env"
    return 0
  fi
  if [ ! -d "$avd" ]; then
    problem "no virtual device home $avd to empty; the runner setup creates it"
    return 0
  fi
  real="$(cd "$avd" && pwd -P)" || {
    problem "could not enter $avd"
    return 0
  }
  case "$real" in
    / | "$(cd "$HOME" && pwd -P)")
      problem "not emptying $avd as a virtual device home: it is the home directory or /"
      return 0
      ;;
  esac
  find "${real:?}" -mindepth 1 -maxdepth 1 -exec rm -rf {} + || problem "could not empty $avd"
  log "emptied this runner's virtual device home, $avd"
}

# platform_device_remove I: runner I's virtual device home deleted.
platform_device_remove() {
  local avd="$RUNNER_HOME/$1/avd"
  if [ -d "$avd" ]; then
    rm -rf "${avd:?}"
    ok "deleted the virtual device home $avd"
  else
    ok "no virtual device home $avd to delete"
  fi
}

# platform_caches: Gradle's caches and the Android SDK manager's downloads, in
# the runners' user's home (linux_runner_home), with their cap variables,
# default caps and the short names the status lists them by. The job hooks
# add the pnpm store themselves.
platform_caches() {
  local home
  home="$(linux_runner_home)"
  printf '%s|%s|%s|%s|%s\n' \
    "Gradle caches" "$home/.gradle/caches" RUNNER_GRADLE_CAP_GB 20 Gradle \
    "Android downloads" "$home/.android/cache" RUNNER_ANDROID_CACHE_CAP_GB 10 Android
}

platform_tmp_dir() { printf '%s\n' "${TMPDIR:-/tmp}"; }

# platform_github_app_key APP_ID: the GitHub App's private key, in PEM, from
# the systemd credential github-app: inside a service that loads it, the file
# systemd put in CREDENTIALS_DIRECTORY; elsewhere RUNNER_HOME/github-app.cred,
# decrypted with systemd-creds as root (its key is the machine's). Dies naming
# the command that stores it when there is none.
platform_github_app_key() {
  local app_id="$1" credential pem
  if [ -n "${CREDENTIALS_DIRECTORY:-}" ]; then
    credential="$CREDENTIALS_DIRECTORY/$platform_credential"
    pem="$(cat "$credential" 2>/dev/null)" || pem=""
    [ -n "$pem" ] ||
      die "no GitHub App key for App $app_id in the service's credentials ($credential); its unit loads it with LoadCredentialEncrypted=$platform_credential:<RUNNER_HOME>/$platform_credential.cred"
    printf '%s\n' "$pem"
    return 0
  fi
  [ -n "${RUNNER_HOME:-}" ] || die "RUNNER_HOME is not set, so the GitHub App key's credential cannot be found"
  credential="$RUNNER_HOME/$platform_credential.cred"
  [ -f "$credential" ] ||
    die "no GitHub App key for App $app_id at $credential; store it with: sudo systemd-creds encrypt --name=$platform_credential <key.pem> $credential"
  pem="$(sudo systemd-creds decrypt --name="$platform_credential" "$credential" -)" ||
    die "systemd-creds could not decrypt $credential; store the key again with: sudo systemd-creds encrypt --name=$platform_credential <key.pem> $credential"
  [ -n "$pem" ] || die "the GitHub App key in $credential is empty; store it again with: sudo systemd-creds encrypt --name=$platform_credential <key.pem> $credential"
  printf '%s\n' "$pem"
}
