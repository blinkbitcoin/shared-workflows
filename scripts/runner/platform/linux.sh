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
# sudo. That user's home is /home/<user>; the runners live in
# /opt/actions-runners (PLATFORM_HOST_HOME), outside both users' homes, which
# Ubuntu makes private (750): owned by the runners' user and readable by the
# person running the setup, who reads their state (--status, remote-setup.sh's
# facts) without sudo. What the setup writes there, it writes as the runners'
# user (platform_as_runner, sudo -u).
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
#   PLATFORM_HOST_HOME          /opt/actions-runners, host mode's RUNNER_HOME
#                               unless one is given
#   PLATFORM_MACHINE_WORD       machine: "this machine", "the machine"
#   PLATFORM_SSHD_ACCEPT_ENV    where the machine's sshd accepts the LC_*
#                               variables the tokens travel in
#   PLATFORM_KEPT_WORDS         what --remove leaves besides the toolchain mise
#                               installed and the caches, in words
#   PLATFORM_JOB_SCRATCH_WORDS  what platform_job_scratch lists, in words
#   PLATFORM_DISK_HINT          what to remove when a job finds the disk short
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
#   PLATFORM_SYSTEMD_DIR        /etc/systemd/system, where the setup writes the
#                               runners' units
#   PLATFORM_EMULATOR_STOP_SECONDS
#                               15: how long the job hooks wait for this
#                               runner's emulator to stop after each of adb's
#                               emu kill, TERM and KILL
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
#                               exists, no sudo, and no Docker in host mode;
#                               with Android E2E, at most 16 runners (the
#                               emulator ports android-emulator-runner takes)
#   platform_runner_user_ensure that user created (useradd --system) and in the
#                               KVM device's group, once agreed, and checked to
#                               open that device; an existing user's new group
#                               marks every runner for a restart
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
#   platform_service_remove DIR the runner's systemd service, run as the
#                               runners' user: its unit written as root from
#                               linux-runner.service beside this file, never
#                               from svc.sh or anything else in DIR, which
#                               every job can rewrite
#   platform_service_state DIR  running, stopped or absent (not installed, or
#                               not loaded in systemd)
#   platform_service_name DIR, platform_service_describe DIR,
#   platform_service_where      its unit, named from DIR's path, its state in
#                               words, and where it runs
#   platform_service_remove_hint DIR
#                               the command line that stops and removes it by
#                               hand
#   platform_as_runner COMMAND|FUNCTION [ARGUMENT...]
#                               a command, or a function of lib.sh, run as the
#                               runners' user (sudo -u), stdin passed on
#   platform_as_runner_unattended COMMAND|FUNCTION [ARGUMENT...]
#                               the same through sudo -n, never asking for a
#                               password: for --status, which has no terminal
#   platform_user_home          the runners' user's home
#   platform_runner_home_ensure, platform_runner_home_remove
#                               RUNNER_HOME made, owned by the runners' user and
#                               checked to be reached and written by it, and
#                               deleted once empty (sudo)
#   platform_setup_scripts_dir TOOLCHAIN_DIR
#                               the setup scripts (toolchain.sh, android.sh)
#                               copied where the runners' user can run them
#   platform_packages           the hosted runners' Ubuntu packages, which
#                               toolchain.sh needs (curl, make), before it runs
#   platform_toolchain TOOLCHAIN_DIR
#                               what host mode installs beyond toolchain.sh: yq,
#                               and the Android SDK in TOOLCHAIN_DIR/android-sdk
#   platform_device_env I       runner I's .env lines: its emulator port, adb
#                               serial and the SDK
#   platform_machine_services_ensure, platform_machine_services_status,
#   platform_machine_services_remove
#                               the one adb server the runners share, a systemd
#                               unit run as the runners' user (written as root
#                               from linux-adb.service beside this file): made
#                               before the runners' services unless
#                               RUNNER_NO_ANDROID_E2E=1, its state, and removed
#                               with the last runner
#   platform_device_ensure I, platform_device_erase I, platform_device_remove I
#                               runner I's emulator: its ports named; one that
#                               outlived its job stopped and the locks no
#                               process holds removed, the device and its
#                               snapshot kept warm; the device deleted
#   platform_pnpm_store         the runners' user's pnpm store
#   platform_runner_sha256_variable
#                               the name of the runner archive's pin
#   platform_job_scratch        what the job hooks empty every job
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
# The setup scripts and lib/versions.sh beside runner/, copied for the runners'
# user by platform_setup_scripts_dir; HOST_SETUP_SCRIPTS is for the tests.
platform_setup_scripts="${HOST_SETUP_SCRIPTS:-$platform_dir/../../setup}"
platform_versions="$platform_dir/../../lib/versions.sh"
# What GitHub's Ubuntu image has that the Linux jobs call and no workflow step
# installs (docs/runners.md, "Self-hosted Linux runner"): the tools, Java 17
# (bundletool, and sdkmanager at setup), the libraries Playwright's Chromium
# and the Android emulator load, and util-linux for the flock that
# android-sdk-install.sh holds on the shared SDK (Ubuntu always has it; named so
# a machine without it gets it). yq is not here: Ubuntu's yq is another
# program, so platform_toolchain installs the pinned one with mise.
platform_parity_packages="ca-certificates curl git jq unzip zip rsync python3 perl build-essential zstd xz-utils
openjdk-17-jdk-headless gh
libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64 libdbus-1-3 libdrm2
libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6
libxfixes3 libxkbcommon0 libxrandr2 xvfb fonts-liberation fonts-noto-color-emoji
libpulse0 libgl1 libxcursor1 libxi6 libxtst6 libx11-xcb1
util-linux"
# The most runners with Android E2E: android-emulator-runner takes console
# ports 5554 to 5584, two apart.
platform_emulator_runners=16
# The unit of the one adb server the runners share, on adb's default port,
# which Maestro and dadb use whatever ANDROID_ADB_SERVER_PORT says.
platform_adb_unit=actions-runner-adb.service

# shellcheck disable=SC2034 # read by host-setup.sh, the adapters and the job hooks
{
  PLATFORM=linux
  PLATFORM_STATE_DIR="$HOME/.linux-runner"
  PLATFORM_DEFAULT_LABEL=linux-runner
  PLATFORM_SHIP_DIR="$HOME/linux-runner"
  PLATFORM_MIN_FIRST_FREE_GB=100
  PLATFORM_SERVICE_SESSION="the system's service manager (systemd)"
  PLATFORM_HOST_TOOLS="the Android SDK"
  PLATFORM_HOST_HOME=/opt/actions-runners
  PLATFORM_MACHINE_WORD=machine
  PLATFORM_SSHD_ACCEPT_ENV="AcceptEnv LANG LC_*, which Ubuntu sets by default in /etc/ssh/sshd_config"
  PLATFORM_KEPT_WORDS="the Ubuntu packages"
  PLATFORM_JOB_SCRATCH_WORDS="Maestro's test output"
  PLATFORM_DISK_HINT="Remove Android SDK packages no job uses (sdkmanager --list_installed, then sdkmanager --uninstall, in ANDROID_HOME), old virtual devices in ~/.android/avd, and large files in $HOME"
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
# sudo, admin or wheel group; in lxd (a privileged container mounts the
# machine's disk) or disk (raw access to it), each root on the machine; in
# host mode the docker group; or, whatever its groups, with any grant in
# /etc/sudoers or /etc/sudoers.d: anything `sudo -l -U USER`, asked in
# English, says but that USER is not allowed to run sudo (the setup has sudo,
# which listing another user needs).
linux_user_refused() {
  local user="$1" groups group listing
  groups="$(id -nG "$user" 2>/dev/null)" || return 0
  for group in $groups; do
    case "$group" in
      sudo | admin | wheel)
        die "$user is in the $group group, so its jobs could use sudo; the runners' user must have no sudo rights. Remove it (sudo gpasswd -d $user $group), or pick another RUNNER_USER"
        ;;
      lxd | disk)
        die "$user is in the $group group, which is root on this machine; the runners' user must have no way to root. Remove it (sudo gpasswd -d $user $group), or pick another RUNNER_USER"
        ;;
      docker)
        [ "${RUNNER_MODE:-host}" != host ] ||
          die "$user is in the docker group, which is root on this machine; a host-mode runner's jobs must not have it. Remove it (sudo gpasswd -d $user docker), or pick another RUNNER_USER"
        ;;
    esac
  done
  listing="$(env LC_ALL=C sudo -l -U "$user" 2>&1)" || true
  case "$listing" in
    *"is not allowed to run sudo"*) ;;
    *)
      listing="$(printf '%s' "${listing:-nothing}" | tr -s '\n\t ' '   ')"
      die "$user may have sudo rights: sudo -l -U $user did not say it is not allowed to run sudo; it said: ${listing% }. The runners' user must have no sudo rights. Remove the grant (sudo visudo, or sudo visudo -f /etc/sudoers.d/<file>), or pick another RUNNER_USER"
      ;;
  esac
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
  local user count="${RUNNER_COUNT:-1}"
  user="$(linux_runner_user)"
  linux_user_refused "$user"
  if [ "${RUNNER_NO_ANDROID_E2E:-}" != 1 ] && [ "$count" -gt "$platform_emulator_runners" ]; then
    die "$count runners is more than the $platform_emulator_runners that can run Android E2E on one machine: android-emulator-runner takes emulator console ports 5554 to 5584 only, two apart. Set up at most $platform_emulator_runners, or none of them for Android E2E (--no-android-e2e)"
  fi
  ok "the runners run as $user, with no sudo"
}

# platform_as_runner COMMAND|FUNCTION [ARGUMENT...]: COMMAND run as the
# runners' user, through sudo -u, stdin passed on; a function of lib.sh
# (runner_write_if_changed, runner_env_set, runner_busy, ...) is sent along
# with the ones it calls, and finds that user's PLATFORM_STATE_DIR. As this
# user when it is the runners' user, or that user does not exist yet. Run from
# / unless the working directory is under RUNNER_HOME, where that user can be.
platform_as_runner() { linux_as_runner "" "$@"; }

# platform_as_runner_unattended COMMAND|FUNCTION [ARGUMENT...]:
# platform_as_runner through sudo -n, which never asks for a password: for
# --status, which has no terminal over ssh. Fails, as sudo does, where sudo
# needs one.
platform_as_runner_unattended() { linux_as_runner -n "$@"; }

# linux_as_runner [-n] COMMAND|FUNCTION [ARGUMENT...]: platform_as_runner,
# with sudo -n when the first word is -n (an empty one is none).
linux_as_runner() {
  local user prelude sudo_flags=()
  [ -z "$1" ] || sudo_flags=("$1")
  shift
  user="$(linux_runner_user)"
  sudo_flags+=(-u "$user" -H)
  if [ "$(id -un)" = "$user" ] || ! getent passwd "$user" >/dev/null 2>&1; then
    "$@"
    return
  fi
  (
    case "$PWD/" in "${RUNNER_HOME:-/nonexistent}"/*) ;; *) cd / ;; esac
    if declare -F "$1" >/dev/null; then
      # The lib.sh functions, which call one another, and platform_boot_time
      # (runner_busy's); FUNCTION among them.
      local sent="runner_write_if_changed runner_env_set runner_env_unset runner_modified runner_busy runner_busy_clear platform_boot_time"
      # shellcheck disable=SC2086 # the names, one word each
      prelude="$(declare -f $sent)"
      case " $sent " in
        *" $1 "*) ;;
        *) prelude="$prelude
$(declare -f "$1")" ;;
      esac
      # shellcheck disable=SC2016 # expanded by the runners' user's bash
      sudo "${sudo_flags[@]}" bash -c "$prelude"'
PLATFORM_STATE_DIR="$HOME/.linux-runner"
"$@"' bash "$@"
    else
      sudo "${sudo_flags[@]}" "$@"
    fi
  )
}

# platform_user_home: the runners' user's home, where its caches are.
platform_user_home() { linux_runner_home; }

# platform_runner_home_ensure: RUNNER_HOME a directory the runners' user owns,
# readable by everyone (no secret is kept there unreadable to the runner's
# own files' modes), made with sudo once agreed; then, on every run, reached
# and written in by that user (linux_runner_home_reachable).
platform_runner_home_ensure() {
  local user owner
  user="$(linux_runner_user)"
  owner="$(stat -c %U "$RUNNER_HOME" 2>/dev/null)" || owner=""
  if [ -d "$RUNNER_HOME" ] && [ "$owner" = "$user" ]; then
    ok "$RUNNER_HOME, owned by $user"
  else
    consent "Make $RUNNER_HOME, owned by $user, for the runners (sudo install -d)"
    sudo install -d -o "$user" -g "$user" -m 755 "$RUNNER_HOME" ||
      die "could not make $RUNNER_HOME owned by $user"
    ok "made $RUNNER_HOME, owned by $user"
  fi
  linux_runner_home_reachable "$user"
}

# linux_runner_home_reachable USER: dies naming the first directory, from /
# down, that USER cannot pass through to RUNNER_HOME (an administrator's 750
# home above it), or RUNNER_HOME itself when USER cannot write in it. Checked
# as USER (platform_as_runner), as every later step there runs: `install -d -o`
# gives it RUNNER_HOME alone, never the directories above.
linux_runner_home_reachable() {
  local user="$1" path="${RUNNER_HOME%/}" parent parents=()
  parent="$path"
  while [[ "$parent" == */* ]]; do
    parent="${parent%/*}"
    parents=("${parent:-/}" "${parents[@]+"${parents[@]}"}")
  done
  for parent in "${parents[@]+"${parents[@]}"}"; do
    platform_as_runner test -x "$parent" ||
      die "$user cannot pass through $parent to reach $RUNNER_HOME, so no runner could start there: let it through (sudo chmod o+x $parent), or set RUNNER_HOME outside it (the default is $PLATFORM_HOST_HOME)"
  done
  platform_as_runner test -w "$path" -a -x "$path" ||
    die "$user cannot write in $RUNNER_HOME, though it owns it (a read-only mount, an access control list or an immutable flag), so no runner could be set up there: fix that, or set RUNNER_HOME elsewhere (the default is $PLATFORM_HOST_HOME)"
}

# platform_runner_home_remove: RUNNER_HOME deleted once it is empty; it is
# in a directory only root writes to.
platform_runner_home_remove() { sudo rmdir "$RUNNER_HOME" 2>/dev/null || true; }

# platform_setup_scripts_dir TOOLCHAIN_DIR: toolchain.sh, android.sh and their
# setup/lib.sh, with lib/versions.sh, copied into TOOLCHAIN_DIR/scripts as the
# runners' user, who cannot read the shipped ones in the setup user's home;
# prints the setup directory there. Dies when a copy fails.
platform_setup_scripts_dir() {
  local scripts="$1/scripts" name status
  for name in lib.sh toolchain.sh android.sh; do
    [ -r "$platform_setup_scripts/$name" ] || die "no $name in $platform_setup_scripts to copy; ship the whole scripts directory"
    status=0
    platform_as_runner runner_write_if_changed "$scripts/setup/$name" 644 <"$platform_setup_scripts/$name" || status=$?
    [ "$status" -le 1 ] || die "could not copy $name into $scripts/setup for the runners' user"
  done
  [ -r "$platform_versions" ] || die "no $platform_versions to copy; ship the whole scripts directory"
  status=0
  platform_as_runner runner_write_if_changed "$scripts/lib/versions.sh" 644 <"$platform_versions" || status=$?
  [ "$status" -le 1 ] || die "could not copy versions.sh into $scripts/lib for the runners' user"
  printf '%s\n' "$scripts/setup"
}

# platform_runner_user_ensure: the runners' user, created as a system user
# with its home in /home and no sudo rights, once agreed; refused when it
# could reach root (linux_user_refused); and, unless RUNNER_NO_ANDROID_E2E=1,
# in the group that opens the KVM device, which a job's emulator needs,
# checked on every run by opening it as that user in a fresh login (sudo -u,
# which reads its groups anew). A user that existed already and joins the
# group sets linux_groups_changed, so platform_service_install marks every
# runner changed: a running service keeps the groups it started with.
platform_runner_user_ensure() {
  local user home device group summary existed=1
  user="$(linux_runner_user)"
  step "the runners' user, $user"
  if ! getent passwd "$user" >/dev/null 2>&1; then
    existed=0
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
        [ "$existed" = 0 ] || linux_groups_changed=1
        ok "added $user to the $group group, which opens $device for the emulator"
        ;;
    esac
    sudo -u "$user" test -r "$device" -a -w "$device" ||
      die "$user cannot open $device for reading and writing, though it is in the $group group, so no emulator would start: ls -l $device should show crw-rw---- root $group. Apply its udev rule again (sudo udevadm trigger --name-match=kvm), or reboot, then set it up again"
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

# linux_unit_file UNIT: the file of the setup's systemd unit UNIT, in
# PLATFORM_SYSTEMD_DIR (/etc/systemd/system).
linux_unit_file() { printf '%s/%s\n' "${PLATFORM_SYSTEMD_DIR:-/etc/systemd/system}" "$1"; }

# linux_unit_text TEMPLATE NAME VALUE...: the unit file TEMPLATE, beside this
# file (the setup's own, which no job can write), with each @NAME@ replaced by
# its VALUE; dies when it cannot be read.
linux_unit_text() {
  local template="$platform_dir/$1" text
  shift
  text="$(cat "$template" 2>/dev/null)" || text=""
  [ -n "$text" ] || die "could not read the unit template $template; ship the whole runner directory"
  while [ "$#" -ge 2 ]; do
    text="${text//@$1@/$2}"
    shift 2
  done
  printf '%s\n' "$text"
}

# linux_unit_write UNIT TEXT: TEXT in UNIT's file, written as root (sudo tee)
# only when it differs; 0 when written, 1 when it already held TEXT. Dies when
# it cannot be written.
linux_unit_write() {
  local file
  file="$(linux_unit_file "$1")"
  if printf '%s\n' "$2" | cmp -s - "$file"; then return 1; fi
  printf '%s\n' "$2" | sudo tee "$file" >/dev/null || die "could not write the unit $file"
}

# linux_unit_ensure UNIT TEXT: UNIT's file holding TEXT, loaded, enabled and
# running (sudo systemctl daemon-reload, enable --now), each step only when
# needed; 0 when something changed, 1 when it was all so already. A file
# rewritten under a unit that was loaded sets linux_unit_reload to 1, for a
# restart that reads it. Dies when systemd refuses the unit.
linux_unit_ensure() {
  local unit="$1" text="$2" written=0 loaded=0
  linux_unit_reload=0
  ! linux_unit_loaded "$unit" || loaded=1
  ! linux_unit_write "$unit" "$text" || written=1
  if [ "$written" = 0 ] && [ "$loaded" = 1 ] &&
    [ "$(systemctl is-enabled "$unit" 2>/dev/null || true)" = enabled ]; then
    return 1
  fi
  if [ "$written" = 1 ]; then
    sudo systemctl daemon-reload || die "systemctl daemon-reload failed after writing $(linux_unit_file "$unit")"
    linux_unit_reload="$loaded"
  fi
  sudo systemctl enable --now "$unit" || die "systemctl could not enable and start $unit; see why with: journalctl -u $unit"
}

# linux_unit_remove UNIT: UNIT stopped and disabled, its file deleted and
# systemd reloaded (sudo); status 1, and nothing done, when it has neither a
# file nor a load.
linux_unit_remove() {
  local unit="$1" file
  file="$(linux_unit_file "$unit")"
  [ -e "$file" ] || linux_unit_loaded "$unit" || return 1
  sudo systemctl disable --now "$unit" >/dev/null 2>&1 || true
  sudo rm -f "$file" || die "could not delete the unit $file"
  sudo systemctl daemon-reload || warn "systemctl daemon-reload failed after deleting $file"
}

# linux_unit_path WHAT PATH: dies, naming WHAT, unless PATH is a plain
# absolute path, which a unit file takes as it is (no space, %, quote or
# newline to read otherwise).
linux_unit_path() {
  [[ "$2" =~ ^/[A-Za-z0-9/._-]+$ ]] ||
    die "$1 must be a plain absolute path, of letters, digits, /, ., _ and -, to go in a systemd unit (got '$2'); set RUNNER_HOME to one"
}

# linux_unit_state UNIT: running (active), stopped (anything else) or absent
# (systemd has no such unit).
linux_unit_state() {
  local active
  if ! linux_unit_loaded "$1"; then
    echo absent
    return 0
  fi
  active="$(systemctl is-active "$1" 2>/dev/null || true)"
  case "$active" in active | reloading) echo running ;; *) echo stopped ;; esac
}

# linux_unit_describe UNIT: its state in words.
linux_unit_describe() {
  case "$(linux_unit_state "$1")" in
    running) echo running ;;
    stopped) echo "loaded, not running" ;;
    *)
      if [ -e "$(linux_unit_file "$1")" ]; then
        echo "not loaded in $PLATFORM_SERVICE_SESSION"
      else
        echo "not installed"
      fi
      ;;
  esac
}

# platform_service_name DIR: the systemd unit of DIR's runner,
# actions.runner.<DIR>.service, DIR's path with every character but letters,
# digits, _ and . as one -, for /opt/actions-runners/2
# actions.runner.opt-actions-runners-2.service. Named from the directory, the
# same on every run whatever RUNNER_NAME is, and never read from DIR (svc.sh's
# .service there is the jobs' to rewrite).
platform_service_name() {
  local path="${1#/}"
  path="${path%/}"
  path="${path//[^A-Za-z0-9_.]/-}"
  while [[ "$path" == *--* ]]; do path="${path//--/-}"; done
  printf 'actions.runner.%s.service\n' "$path"
}

# platform_service_install DIR: DIR's service installed: its unit, run as the
# runners' user, written as root from linux-runner.service, loaded, enabled and
# started, each only when it is not so already. A unit rewritten while loaded
# marks the runner changed (host_changed), so the host adapter restarts it to
# read it once the runner is idle. svc.sh is never run. Dies when DIR is not a
# plain absolute path (a unit file would read it otherwise), or systemd
# refuses the unit.
platform_service_install() {
  local dir="$1" unit user text
  linux_unit_path "a runner directory" "$dir"
  unit="$(platform_service_name "$dir")"
  user="$(linux_runner_user)"
  text="$(linux_unit_text linux-runner.service DIR "$dir" USER "$user")" || exit 1
  # The runners' user joined a group this run (platform_runner_user_ensure):
  # a running service keeps the groups it started with, so every runner is
  # marked changed, for the restart that gives it the new one.
  # shellcheck disable=SC2034 # the host adapter's, read by host_service
  [ "${linux_groups_changed:-0}" = 0 ] || host_changed=1
  if ! linux_unit_ensure "$unit" "$text"; then
    ok "the service $unit is installed"
    return 0
  fi
  # shellcheck disable=SC2034 # the host adapter's, read by host_service
  [ "$linux_unit_reload" = 0 ] || host_changed=1
  ok "installed the service $unit, run as $user"
}

# platform_service_state DIR: running (active), stopped (anything else) or
# absent (systemd has no such unit).
platform_service_state() { linux_unit_state "$(platform_service_name "$1")"; }

# platform_service_describe DIR: the service's state in words.
platform_service_describe() { linux_unit_describe "$(platform_service_name "$1")"; }

# platform_service_where: where the services run, and as whom.
platform_service_where() {
  local user
  user="$(linux_runner_user)"
  printf '%s, as %s\n' "$PLATFORM_SERVICE_SESSION" "$user"
}

# platform_service_restart DIR: DIR's service (re)started, to read new
# settings; a warning, and status 1, when it cannot be.
platform_service_restart() {
  local unit
  unit="$(platform_service_name "$1")"
  if ! sudo systemctl restart "$unit"; then
    warn "could not restart $unit; see why with: journalctl -u $unit"
    return 1
  fi
  ok "restarted the service to read the new settings"
}

# platform_service_remove DIR: DIR's service stopped, disabled and its unit
# deleted; nothing when it has none. svc.sh is never run.
platform_service_remove() {
  local unit
  unit="$(platform_service_name "$1")"
  linux_unit_remove "$unit" || return 0
  ok "stopped and removed its service $unit"
}

# platform_service_remove_hint DIR: the command line that stops and removes
# DIR's service by hand, for a message.
platform_service_remove_hint() {
  local unit
  unit="$(platform_service_name "$1")"
  printf 'sudo systemctl disable --now %s && sudo rm %s && sudo systemctl daemon-reload\n' "$unit" "$(linux_unit_file "$unit")"
}

# platform_packages: the Ubuntu packages GitHub's image has that the jobs
# call (platform_parity_packages), the missing ones in one apt-get install once
# agreed. The host adapter runs it before toolchain.sh, which fetches mise with
# curl and runs make, neither of which a fresh Ubuntu Desktop has.
platform_packages() {
  local package installed missing=()
  for package in $platform_parity_packages; do
    # shellcheck disable=SC2016 # dpkg-query's format, not an expansion
    installed="$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null)" || installed=""
    [ "$installed" = "install ok installed" ] || missing+=("$package")
  done
  if [ "${#missing[@]}" = 0 ]; then
    ok "the Ubuntu packages GitHub's runners have and the jobs call are installed"
  else
    consent "Install ${#missing[@]} Ubuntu packages GitHub's runners have and the jobs call: ${missing[*]} (sudo apt-get install)"
    sudo apt-get update -qq || die "apt-get update failed; fix the package sources and re-run"
    sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${missing[@]}" ||
      die "apt-get could not install ${missing[*]}"
    ok "installed ${missing[*]}"
  fi
}

# platform_toolchain TOOLCHAIN_DIR: what host mode installs beyond
# toolchain.sh, which the host adapter has run already (after
# platform_packages), each only when it is missing: yq at the pin, for the
# runners' user, with mise; and the Android SDK the jobs build on, in
# TOOLCHAIN_DIR/android-sdk (every runner's ANDROID_HOME), by android.sh
# --sdk-only as the runners' user, with --no-emulator when
# RUNNER_NO_ANDROID_E2E=1: no job there boots one, and Google ships no Linux
# emulator for aarch64.
platform_toolchain() {
  local toolchain="$1" user home current scripts sdk_flags=(--sdk-only)
  user="$(linux_runner_user)"
  home="$(linux_runner_home)"
  current="$(platform_as_runner env PATH="$home/.local/bin:$PATH" mise current yq 2>/dev/null)" || current=""
  if [ "$current" = "$YQ_VERSION" ]; then
    ok "yq $YQ_VERSION for $user"
  else
    platform_as_runner env PATH="$home/.local/bin:$PATH" mise use --global --yes "yq@$YQ_VERSION" >/dev/null ||
      die "mise could not install yq $YQ_VERSION for $user"
    ok "installed yq $YQ_VERSION for $user (mise use --global)"
  fi

  scripts="$(platform_setup_scripts_dir "$toolchain")" || exit 1
  [ "${RUNNER_NO_ANDROID_E2E:-}" != 1 ] || sdk_flags+=(--no-emulator)
  [ "${SETUP_YES:-0}" != 1 ] || sdk_flags+=(--yes)
  (cd "$toolchain" && platform_as_runner env ANDROID_HOME="$toolchain/android-sdk" \
    bash "$scripts/android.sh" "${sdk_flags[@]}") ||
    die "android.sh --sdk-only failed; fix what it named and re-run"
}

# platform_machine_services_ensure: the one adb server the runners share,
# unless RUNNER_NO_ANDROID_E2E=1 (no emulator to serve, and no adb built for
# an aarch64 machine): a systemd unit written as root from linux-adb.service,
# running the shared SDK's adb (RUNNER_HOME/toolchain/android-sdk) on port
# 5037 as the runners' user, enabled and started before the runners' services,
# which start after it. Started by systemd, it is no job's, so no job's orphan
# cleanup kills it under another runner's Maestro. Dies when systemd refuses
# it.
platform_machine_services_ensure() {
  local sdk="$RUNNER_HOME/toolchain/android-sdk" user text
  [ "${RUNNER_NO_ANDROID_E2E:-}" != 1 ] || return 0
  step "one adb server for the runners"
  linux_unit_path "the Android SDK" "$sdk"
  user="$(linux_runner_user)"
  text="$(linux_unit_text linux-adb.service HOME "$RUNNER_HOME" SDK "$sdk" USER "$user")" || exit 1
  if ! linux_unit_ensure "$platform_adb_unit" "$text"; then
    ok "the adb server $platform_adb_unit is installed"
    return 0
  fi
  # A unit rewritten under a running server waits for its next start: a
  # restart now would cut every running Android job off its emulator.
  if [ "$linux_unit_reload" = 1 ]; then
    warn "rewrote $platform_adb_unit, which the adb server reads when it next starts: restart it while no Android job runs (sudo systemctl restart $platform_adb_unit)"
    return 0
  fi
  ok "installed the adb server $platform_adb_unit, on port 5037, run as $user"
}

# platform_machine_services_status: the adb server's state, for --status.
platform_machine_services_status() {
  step "the machine's adb server ($platform_adb_unit)"
  ok "state     $(linux_unit_describe "$platform_adb_unit")"
}

# platform_machine_services_remove: the adb server stopped, disabled and its
# unit deleted, with the last runner; nothing when there is none.
platform_machine_services_remove() {
  linux_unit_remove "$platform_adb_unit" || return 0
  ok "stopped and removed the adb server $platform_adb_unit"
}

# linux_emulator_port I: runner I's emulator console port, two apart from
# 5554 (adb takes the one after it).
linux_emulator_port() { printf '%s\n' "$((5554 + 2 * ($1 - 1)))"; }

# linux_avd_family_at PORT: what the names of the emulator's virtual devices
# at console port PORT start with, test-<port>: scripts/e2e/emulator-port.sh
# names a self-hosted runner's devices test-<port>-<first 8 hex digits of the
# SHA-256 of the AVD cache key>, one per app key, and avd-warm.sh keeps the
# two most recently used. linux_avd_family I: runner I's.
linux_avd_family_at() { printf 'test-%s\n' "$1"; }
linux_avd_family() { linux_avd_family_at "$(linux_emulator_port "$1")"; }

# platform_device_env I: runner I's own emulator console port (two apart),
# the adb serial of its emulator, so adb and Maestro pick it among every
# runner's emulator the machine's one adb server sees
# (platform_machine_services_ensure), and the machine's one Android SDK, in
# the toolchain directory. Its virtual device lives in the runners' user's
# ~/.android/avd, where android-emulator-runner keeps it, named by
# emulator-port.sh from the port and the AVD cache key.
platform_device_env() {
  local index="$1" port
  port="$(linux_emulator_port "$index")"
  printf 'WORKFLOWS_EMULATOR_PORT=%s\n' "$port"
  printf 'ANDROID_SERIAL=emulator-%s\n' "$port"
  printf 'ANDROID_HOME=%s/toolchain/android-sdk\n' "$RUNNER_HOME"
}

# platform_device_ensure I: nothing to make: runner I's virtual devices are
# made by its Android E2E jobs, one per AVD cache key, and kept warm after
# them; names them.
platform_device_ensure() {
  ok "emulator port $(linux_emulator_port "$1"), virtual devices $(linux_avd_family "$1")-<AVD key hash> (the first Android E2E job of each AVD cache key makes its own)"
}

# linux_emulator_pids NAME: the process IDs of this user's processes running
# the virtual device NAME (`-avd NAME` on their command line, NAME whole, so
# test is never test-5556), one a line; status 1 when pgrep fails.
linux_emulator_pids() {
  local user status=0
  user="$(id -un)" || return 1
  pgrep -u "$user" -f -- "-avd $1( |\$)" || status=$?
  [ "$status" -le 1 ]
}

# linux_emulator_gone NAME: 0 once no process runs NAME, polled every half
# second for PLATFORM_EMULATOR_STOP_SECONDS; 1 when one still does, or pgrep
# cannot tell.
linux_emulator_gone() {
  local tries=$((PLATFORM_EMULATOR_STOP_SECONDS * 2)) pids
  while :; do
    pids="$(linux_emulator_pids "$1")" || pids=unknown
    [ -n "$pids" ] || return 0
    [ "$tries" -gt 0 ] || return 1
    tries=$((tries - 1))
    sleep 0.5
  done
}

# linux_emulator_stop PORT NAME AVD: this runner's emulator, at console PORT
# running the virtual device NAME, stopped when one outlived its job (a
# service restart, whose KillMode=process leaves a job's processes running,
# or an orphan cleanup that failed): asked to quit over adb by its serial,
# emulator-PORT (the SDK's adb, in the ANDROID_HOME the runner's .env sets),
# then sent TERM, then KILL, each followed by a wait (linux_emulator_gone).
# Only processes running NAME are looked for, so another runner's emulator is
# never touched. Status 1, a problem raised naming AVD, when one still runs or
# pgrep fails: its locks are then kept.
linux_emulator_stop() {
  local port="$1" name="$2" avd="$3" pids adb="${ANDROID_HOME:-}/platform-tools/adb" signal
  pids="$(linux_emulator_pids "$name")" || {
    problem "could not look for this runner's emulator (pgrep -f -avd $name); kept the locks in $avd"
    return 1
  }
  [ -n "$pids" ] || return 0
  if [ -n "${ANDROID_HOME:-}" ] && [ -x "$adb" ]; then
    "$adb" -s "emulator-$port" emu kill >/dev/null 2>&1 || true
    if linux_emulator_gone "$name"; then
      log "stopped this runner's emulator (virtual device $name), which outlived its job"
      return 0
    fi
  fi
  for signal in TERM KILL; do
    # shellcheck disable=SC2086 # the process IDs, one word each
    kill -s "$signal" $pids 2>/dev/null || true
    if linux_emulator_gone "$name"; then
      log "stopped this runner's emulator (virtual device $name), which outlived its job"
      return 0
    fi
    pids="$(linux_emulator_pids "$name")" || true
  done
  pids="$(printf '%s' "$pids" | tr '\n' ' ')"
  problem "could not stop this runner's emulator (virtual device $name, process ${pids% }); kept the locks in $avd"
  return 1
}

# linux_lock_held LOCK: 0 when a running process holds LOCK: the process
# whose ID the emulator wrote in LOCK/pid (its lock directories), or one with
# LOCK, or a file in it, open (a link under PLATFORM_PROC_DIR's <pid>/fd).
# The runners' user reads only its own processes' descriptors there, the
# emulator's among them: find's complaints about the others are expected, and
# not a failure.
linux_lock_held() {
  local lock="$1" proc="${PLATFORM_PROC_DIR:-/proc}" pid open
  if [ -f "$lock/pid" ]; then
    pid="$(tr -cd '0-9' <"$lock/pid" 2>/dev/null)" || pid=""
    [ -z "$pid" ] || [ ! -d "$proc/$pid" ] || return 0
  fi
  open="$(find "$proc" -mindepth 3 -maxdepth 3 -path "$proc/[0-9]*/fd/*" \( -lname "$lock" -o -lname "$lock/*" \) -print 2>/dev/null)" || true
  [ -n "$open" ]
}

# platform_device_erase I: what a killed emulator leaves in runner I's
# virtual devices, their *.lock files (hardware-qemu.ini.lock,
# multiinstance.lock and the snapshots'), removed, so the next job's emulator
# starts; the devices and their snapshots are kept, warm. This runner's own
# emulator is stopped first, when one outlived its job (linux_emulator_stop),
# and then only the locks no process holds (linux_lock_held) are removed. Run
# by the job hooks, as the runners' user; the devices are named from
# WORKFLOWS_EMULATOR_PORT, which the runner's .env sets, else from I. Each
# failure is a problem (the job hooks' problem).
platform_device_erase() {
  local port family avd found=""
  port="${WORKFLOWS_EMULATOR_PORT:-$(linux_emulator_port "$1")}"
  family="$(linux_avd_family_at "$port")"
  PLATFORM_EMULATOR_STOP_SECONDS="${PLATFORM_EMULATOR_STOP_SECONDS:-15}"
  require_uint PLATFORM_EMULATOR_STOP_SECONDS
  for avd in "$HOME/.android/avd/$family"-*.avd; do
    [ -d "$avd" ] || continue
    found=1
    linux_device_erase "$port" "$avd"
  done
  [ -n "$found" ] ||
    log "no virtual device $family-* yet (in $HOME/.android/avd); this runner's first Android E2E job makes it"
}

# linux_device_erase PORT AVD: platform_device_erase for the one virtual
# device directory AVD, whose emulator would run at console PORT.
linux_device_erase() {
  local port="$1" avd="$2" name locks lock held=""
  name="${avd##*/}"
  name="${name%.avd}"
  linux_emulator_stop "$port" "$name" "$avd" || return 0
  locks="$(find "$avd" -name '*.lock' -prune -print 2>/dev/null)" || {
    problem "could not look for the locks of $avd"
    return 0
  }
  if [ -z "$locks" ]; then
    log "kept this runner's virtual device $name and its snapshot ($avd)"
    return 0
  fi
  while IFS= read -r lock; do
    if linux_lock_held "$lock"; then
      held="${held:+$held, }${lock#"$avd"/}"
      continue
    fi
    rm -rf "$lock" || {
      problem "could not remove the locks a stopped emulator left in $avd"
      return 0
    }
  done <<<"$locks"
  if [ -n "$held" ]; then
    problem "kept the locks a running process holds in $avd: $held"
    return 0
  fi
  log "removed the locks a stopped emulator left in $avd; kept the virtual device $name and its snapshot"
}

# platform_device_remove I: runner I's virtual devices deleted: each one's
# .avd directory, its .ini and the key avd-warm.sh keeps beside it, in the
# runners' user's ~/.android/avd, listed as that user.
platform_device_remove() {
  local family avd devices="" device name
  family="$(linux_avd_family "$1")"
  avd="$(linux_runner_home)/.android/avd"
  if platform_as_runner test -d "$avd"; then
    devices="$(platform_as_runner find "$avd" -mindepth 1 -maxdepth 1 -name "$family-*.avd")" ||
      die "could not look for the virtual devices $family-* in $avd"
  fi
  if [ -z "$devices" ]; then
    ok "no virtual device $family-* to delete"
    return 0
  fi
  devices="$(printf '%s\n' "$devices" | env LC_ALL=C sort)"
  while IFS= read -r device; do
    name="${device##*/}"
    name="${name%.avd}"
    platform_as_runner rm -rf "${avd:?}/$name.avd" "$avd/$name.ini" "$avd/$name.workflows-key" ||
      die "could not delete the virtual device $name in $avd"
    ok "deleted the virtual device $name"
  done <<<"$devices"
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

# platform_job_scratch: what the job hooks empty every job, under the lock
# (PLATFORM_JOB_SCRATCH_WORDS in words): Maestro's test output.
platform_job_scratch() { printf '%s\n' "$HOME/.maestro/tests"; }

# platform_pnpm_store: the runners' user's pnpm store: pnpm's own answer, as
# that user, or its default, ~/.local/share/pnpm/store. For --status, so
# through sudo -n, which never asks for a password.
platform_pnpm_store() {
  local home store
  home="$(linux_runner_home)"
  store="$(platform_as_runner_unattended env PATH="$home/.local/share/mise/shims:$PATH" pnpm store path 2>/dev/null)" || store=""
  printf '%s\n' "${store:-$home/.local/share/pnpm/store}"
}

# platform_runner_sha256_variable: the name of the runner archive's pin.
platform_runner_sha256_variable() { printf 'ACTIONS_RUNNER_SHA256_LINUX_%s\n' "$(linux_arch | tr '[:lower:]' '[:upper:]')"; }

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
