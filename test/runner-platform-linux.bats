#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/runner/platform/linux.sh - the Linux platform layer host-setup.sh
# sources before the adapter on an Ubuntu machine: each case sources it in a
# fresh bash after scripts/lib/common.sh and scripts/setup/lib.sh, as
# host-setup.sh does, with host-setup.sh's free_gb and recorded_mode beside
# it, against the fake Ubuntu machine of runner_helper_linux.bash.
#
# Covers the variables; platform_check (Ubuntu 24.04 and 26.04 passing; no
# os-release, another distribution and another Ubuntu refused; no systemd;
# df unreadable; too little disk at a first setup and enough once set up; the
# emulator: an aarch64 machine, no KVM device and no KVM in the kernel
# refused, each naming --no-android-e2e; with RUNNER_NO_ANDROID_E2E=1 x86_64
# and aarch64 passing with the label appended once and another architecture
# refused, and a malformed RUNNER_NO_ANDROID_E2E; sudo that cannot be used);
# platform_host_check (the user named, a malformed one, root, or one with sudo
# or Docker refused, or in lxd or disk, or with a sudoers grant or a listing
# sudo would not give, asked in English); platform_runner_user_ensure (created and put in the
# KVM device's group once agreed, kept when there, not asked about the group
# with RUNNER_NO_ANDROID_E2E=1, refused when its name is malformed or it has
# sudo or Docker, and useradd, usermod and a device that is root's or missing
# failing; the device opened as that user on every run, and a device it cannot
# open refused; an existing user's new group marking every runner changed, a
# new user's not); platform_keep_awake and platform_updates (changed once agreed,
# only the missing ones, only ok lines when ready); platform_cores,
# platform_memory_gb and platform_boot_time (read, or unreadable);
# platform_runner_archive and platform_runner_sha256 (x64, arm64, another
# architecture, a missing pin); platform_login_path (as the runner's user
# through sudo, as this user when that is the runner's user or it does not
# exist yet, a login bash failing or printing nothing); the service:
# platform_service_name (from the directory's path alone),
# platform_service_install (its unit written as root from
# linux-runner.service, run as the runners' user, loaded, enabled and started;
# already installed; re-enabled; rewritten under a loaded unit, marking the
# runner changed; a directory that is no plain path, a missing template, an
# unwritable unit, daemon-reload and enable failing; never reading or running
# svc.sh, .service or the archive's unit template), platform_service_state and
# platform_service_describe (absent, not loaded, running, stopped),
# platform_service_where, platform_service_restart (restarted, failing),
# platform_service_remove (disabled, deleted, reloaded; nothing without a
# unit; a reload failing; a unit that cannot be deleted) and
# platform_service_remove_hint; the machine's one adb server:
# platform_machine_services_ensure (its unit written as root from
# linux-adb.service, run as the runners' user from the shared SDK, enabled once;
# nothing with RUNNER_NO_ANDROID_E2E=1), platform_machine_services_status and
# platform_machine_services_remove; platform_as_runner (as this user, through
# sudo -u for a command and for a lib.sh function, which finds that user's
# state directory) and platform_as_runner_unattended (the same through sudo -n,
# failing where sudo needs a password, and the pnpm store read that way);
# platform_user_home; platform_runner_home_ensure (made
# once agreed, owned by the runners' user, kept, refused, failing; every
# directory down to it passed through and it written in as that user, the
# highest blocking one named, an unwritable one named) and
# platform_runner_home_remove; platform_setup_scripts_dir (copied once, a copy
# failing); platform_packages (the missing Ubuntu packages in one apt-get
# install once agreed, nothing changed on a second run, apt-get failing);
# platform_toolchain (yq through mise and the SDK by android.sh --sdk-only, no
# apt-get, nothing changed on a second run; mise and android.sh failing);
# the emulator: platform_device_env (ports, serial, SDK),
# platform_device_ensure, platform_device_erase (a killed emulator's locks
# removed and the device and its snapshot kept; by the .env's port or the
# index; no device yet; locks that cannot be removed; this runner's emulator
# that outlived its job stopped over adb, by TERM or by KILL, never another
# runner's, and its locks kept when it will not stop or pgrep fails; only the
# locks no process holds removed) and
# platform_device_remove; platform_host_check's 16-runner limit; the
# job-hook words (platform_job_scratch, platform_pnpm_store,
# platform_runner_sha256_variable); platform_caches (this user's home, or the runner's
# user's); platform_tmp_dir (TMPDIR, or /tmp); and platform_github_app_key
# (from the service's credentials directory, decrypted with systemd-creds,
# and each missing or failing source).
load test_helper
load runner_helper_linux

setup() {
  LINUX="$REPO_ROOT/scripts/runner/platform/linux.sh"
  linux_fakes
  export RUNNER_HOME="$BASE/runners" FAKE_RECORDED_MODE="" SETUP_YES=1 RUNNER_LABELS=linux-runner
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
source '$LINUX'; $1" </dev/null
}

# The fake emulators a test started (fake_emulator), stopped whatever the
# test left.
teardown() {
  local pid _
  [ -f "${STATE:-}/emulators" ] || return 0
  while read -r pid _; do kill -9 "$pid" 2>/dev/null || true; done <"$STATE/emulators"
}

# service_dir I: runner I's directory with the fake runner scripts in it.
service_dir() {
  local dir="$RUNNER_HOME/$1"
  mkdir -p "$dir"
  cp -R "$TEMPLATE/." "$dir/"
  printf '%s\n' "$dir"
}

@test "the variables name Linux's state, label, ship directory, first-setup disk, service manager and host tools" {
  in_platform 'printf "%s\n" "$PLATFORM" "$PLATFORM_STATE_DIR" "$PLATFORM_DEFAULT_LABEL" "$PLATFORM_SHIP_DIR" "$PLATFORM_MIN_FIRST_FREE_GB" "$PLATFORM_SERVICE_SESSION" "$PLATFORM_HOST_TOOLS" "$PLATFORM_HOST_HOME" "$PLATFORM_MACHINE_WORD" "$PLATFORM_KEPT_WORDS" "$PLATFORM_SSHD_ACCEPT_ENV" "$PLATFORM_JOB_SCRATCH_WORDS" "$PLATFORM_DISK_HINT"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "linux
$HOME/.linux-runner
linux-runner
$HOME/linux-runner
100
the system's service manager (systemd)
the Android SDK
/opt/actions-runners
machine
the Ubuntu packages
AcceptEnv LANG LC_*, which Ubuntu sets by default in /etc/ssh/sshd_config
Maestro's test output
Remove Android SDK packages no job uses (sdkmanager --list_installed, then sdkmanager --uninstall, in ANDROID_HOME), old virtual devices in ~/.android/avd, and large files in $HOME" ] || fail "output: $output"
}

@test "the state directory and label are the ones remote-setup.sh names for Linux before anything is shipped" {
  grep -q 'default_ship=linux-runner state_dir=.linux-runner default_label=linux-runner' "$REPO_ROOT/scripts/runner/remote-setup.sh" ||
    fail "remote-setup.sh's Linux names moved"
}

@test "it sources under set -euo pipefail with nothing but itself, as remote-setup.sh's facts do" {
  run bash -c "set -euo pipefail; . '$LINUX'; platform_service_state /opt/actions-runners/9; platform_service_name /opt/actions-runners/9" </dev/null
  [ "$status" -eq 0 ] && [ "$output" = "absent
actions.runner.opt-actions-runners-9.service" ] || fail "$status: $output"
}

@test "platform_check passes Ubuntu 24.04 and 26.04 with systemd, disk, x86_64, KVM and sudo" {
  in_platform platform_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> Ubuntu, systemd and disk" || fail "output: $output"
  contains "$output" "ok    Ubuntu 24.04, systemd, 200 GB free on /" || fail "output: $output"
  contains "$output" "==> the Android emulator: x86_64 and KVM" || fail "output: $output"
  contains "$output" "ok    x86_64, KVM in the kernel, $PLATFORM_KVM_DEVICE present" || fail "output: $output"
  contains "$output" "ok    sudo works for admin" || fail "output: $output"
  [ "$(stub_calls sudo)" = "-n true" ] || fail "sudo: $(stub_calls sudo)"
  sed -i.bak 's/^VERSION_ID=.*/VERSION_ID="26.04"/' "$PLATFORM_OS_RELEASE"
  RUNNER_NO_ANDROID_E2E=0 in_platform platform_check
  [ "$status" -eq 0 ] && contains "$output" "ok    Ubuntu 26.04, systemd" || fail "26.04: $status $output"
  contains "$output" "ok    x86_64, KVM in the kernel" || fail "RUNNER_NO_ANDROID_E2E=0 skipped the emulator check: $output"
}

@test "platform_check reads an os-release that repeats each key on thousands of lines, and takes the first" {
  awk 'BEGIN { print "PRETTY_NAME=\"Ubuntu 24.04 LTS\""; print "ID=ubuntu"; print "VERSION_ID=\"24.04\""; for (i = 0; i < 20000; i++) { print "PRETTY_NAME=\"Ubuntu again\""; print "ID=ubuntu"; print "VERSION_ID=\"24.04\"" } }' >"$PLATFORM_OS_RELEASE"
  in_platform platform_check
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    Ubuntu 24.04, systemd, 200 GB free on /" || fail "output: $output"
}

@test "platform_check refuses no os-release, another distribution and another Ubuntu, naming the supported ones" {
  rm "$PLATFORM_OS_RELEASE"
  in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "could not read $PLATFORM_OS_RELEASE; the runners are set up on Ubuntu 24.04 or 26.04 LTS" ||
    fail "no os-release: $status $output"
  printf 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nID=debian\nVERSION_ID="12"\n' >"$PLATFORM_OS_RELEASE"
  in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "this machine runs Debian GNU/Linux 12 (bookworm); the runners are set up on Ubuntu 24.04 or 26.04 LTS" ||
    fail "debian: $status $output"
  printf 'ID=ubuntu\nVERSION_ID="22.04"\n' >"$PLATFORM_OS_RELEASE"
  in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "this machine runs Ubuntu 22.04; the runners are set up on Ubuntu 24.04 or 26.04 LTS: upgrade it (sudo do-release-upgrade)" ||
    fail "22.04: $status $output"
}

@test "platform_check refuses a machine without systemd, an unreadable df, and too little disk only at a first setup" {
  rmdir "$PLATFORM_RUN_DIR/systemd/system"
  in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "systemd is not running here (no $PLATFORM_RUN_DIR/systemd/system): the runners run as systemd services; set them up on the machine itself, not in a container" ||
    fail "no systemd: $output"
  mkdir "$PLATFORM_RUN_DIR/systemd/system"
  FAKE_DF_FAIL=1 in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "could not read the free disk space on / from df" || fail "df: $status $output"
  FAKE_FREE_KB=$((80 * 1048576)) in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "only 80 GB free on /; a new runner needs at least 100 GB (the Android SDK, system images, builds)" || fail "output: $output"
  FAKE_RECORDED_MODE=host FAKE_FREE_KB=$((80 * 1048576)) in_platform platform_check
  [ "$status" -eq 0 ] && contains "$output" "ok    Ubuntu 24.04, systemd, 80 GB free on /" || fail "a set-up machine was refused: $status $output"
}

@test "platform_check refuses an aarch64 machine, a missing KVM device and no KVM in the kernel, each naming --no-android-e2e" {
  FAKE_ARCH=aarch64 in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "an x86_64 machine is needed for Android E2E; this one is aarch64 (the workflows run an x86_64 Android system image). Use an x86_64 machine, or, for a machine that runs no Android E2E (checks, unit tests and builds), set it up with --no-android-e2e" ||
    fail "aarch64: $output"
  rm "$PLATFORM_KVM_DEVICE"
  in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no $PLATFORM_KVM_DEVICE: hardware virtualisation is off in the firmware, or this is a cloud machine without nested virtualisation. Turn it on (VT-x or AMD-V in the firmware, or the provider's nested virtualisation), or, for a machine that runs no Android E2E" ||
    fail "no device: $output"
  : >"$PLATFORM_KVM_DEVICE"
  rmdir "$PLATFORM_SYS_DIR/module/kvm"
  in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "$PLATFORM_KVM_DEVICE exists but KVM is not enabled in the kernel or firmware (no $PLATFORM_SYS_DIR/module/kvm), so the device opens for nobody. Use a kernel with KVM and turn on VT-x or AMD-V in the firmware, or, for a machine that runs no Android E2E" ||
    fail "no module: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran before the emulator check passed: $(stub_calls sudo)"
}

@test "platform_check with RUNNER_NO_ANDROID_E2E=1 takes x86_64 or aarch64 without KVM, and appends the label once" {
  rm "$PLATFORM_KVM_DEVICE"
  RUNNER_NO_ANDROID_E2E=1 FAKE_ARCH=aarch64 in_platform 'platform_check; printf "labels %s\n" "$RUNNER_LABELS"; platform_check >/dev/null; printf "labels %s\n" "$RUNNER_LABELS"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> the Android emulator: not checked (--no-android-e2e)" || fail "output: $output"
  contains "$output" "ok    aarch64, no Android E2E: the runners get the label no-android-e2e" || fail "output: $output"
  [ "$(grep -c '^labels linux-runner,no-android-e2e$' <<<"$output")" = 2 ] || fail "labels: $output"
  RUNNER_NO_ANDROID_E2E=1 RUNNER_LABELS="" in_platform 'platform_check >/dev/null; printf "labels %s\n" "$RUNNER_LABELS"'
  [ "$status" -eq 0 ] && [ "${lines[${#lines[@]} - 1]}" = "labels no-android-e2e" ] || fail "no labels: $status $output"
  RUNNER_NO_ANDROID_E2E=1 FAKE_ARCH=riscv64 in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "this machine is riscv64; the runners need x86_64 or aarch64" || fail "riscv64: $status $output"
  RUNNER_NO_ANDROID_E2E=yes in_platform platform_check
  [ "$status" -eq 1 ] && contains "$output" "RUNNER_NO_ANDROID_E2E must be 1 or unset (got 'yes'); --no-android-e2e sets it" || fail "yes: $status $output"
}

@test "platform_check refuses sudo that needs a password it cannot ask for" {
  FAKE_SUDO_N_FAIL=1 in_platform platform_check
  [ "$status" -eq 0 ] && contains "$output" "ok    sudo works for admin" || fail "sudo -v: $status $output"
  [ "$(stub_calls sudo)" = "-n true
-v" ] || fail "sudo: $(stub_calls sudo)"
  FAKE_SUDO_N_FAIL=1 FAKE_SUDO_V_FAIL=1 in_platform platform_check
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "sudo did not let admin in: the setup needs it (a user for the runners, their systemd services, the kvm group); run it as a user with sudo rights, over ssh -t so sudo can ask for the password" ||
    fail "output: $output"
}

@test "platform_host_check names the runners' user, and refuses a malformed name, root, or a user with sudo or Docker" {
  in_platform platform_host_check
  [ "$status" -eq 0 ] && contains "$output" "ok    the runners run as github-runner, with no sudo" || fail "$status: $output"
  linux_user ci-runs kvm
  RUNNER_USER=ci-runs in_platform platform_host_check
  [ "$status" -eq 0 ] && contains "$output" "ok    the runners run as ci-runs, with no sudo" || fail "$status: $output"
  local name
  for name in Runner 9lives root "with space" a-name-that-is-far-too-long-for-a-linux-user; do
    RUNNER_USER="$name" in_platform platform_host_check
    [ "$status" -eq 1 ] && contains "$output" "RUNNER_USER must be a Linux user name of its own" && contains "$output" "(got '$name')" ||
      fail "$name: $status $output"
  done
  linux_user operator sudo
  RUNNER_USER=operator in_platform platform_host_check
  [ "$status" -eq 1 ] && contains "$output" "operator is in the sudo group, so its jobs could use sudo; the runners' user must have no sudo rights. Remove it (sudo gpasswd -d operator sudo), or pick another RUNNER_USER" ||
    fail "sudo: $status $output"
  linux_user builder docker
  RUNNER_USER=builder in_platform platform_host_check
  [ "$status" -eq 1 ] && contains "$output" "builder is in the docker group, which is root on this machine; a host-mode runner's jobs must not have it. Remove it (sudo gpasswd -d builder docker), or pick another RUNNER_USER" ||
    fail "docker: $status $output"
  RUNNER_MODE=container RUNNER_USER=builder in_platform platform_host_check
  [ "$status" -eq 0 ] || fail "docker in container mode: $status $output"
  [ -z "$(stub_calls sudo | grep -v '^-l -U ')" ] || fail "changed something: $(stub_calls sudo)"
}

@test "platform_host_check refuses a user in lxd or disk, or one sudoers lets run commands, and asks sudo in English" {
  local group
  for group in lxd disk; do
    linux_user "in-$group" "$group"
    RUNNER_USER="in-$group" in_platform platform_host_check
    [ "$status" -eq 1 ] || fail "$group: exited $status: $output"
    contains "$output" "in-$group is in the $group group, which is root on this machine" &&
      contains "$output" "Remove it (sudo gpasswd -d in-$group $group), or pick another RUNNER_USER" || fail "$group: $output"
  done
  # A grant in /etc/sudoers.d, no group at all.
  linux_user granted
  echo granted >>"$STATE/sudoers"
  RUNNER_USER=granted in_platform platform_host_check
  [ "$status" -eq 1 ] || fail "a sudoers grant: exited $status: $output"
  contains "$output" "granted may have sudo rights: sudo -l -U granted did not say it is not allowed to run sudo; it said: User granted may run the following commands on linux-host: (ALL : ALL) NOPASSWD: ALL" ||
    fail "the grant is not named: $output"
  contains "$output" "Remove the grant (sudo visudo, or sudo visudo -f /etc/sudoers.d/<file>), or pick another RUNNER_USER" ||
    fail "the fix is not named: $output"
  # A listing sudo would not give is no proof either.
  linux_user plain
  FAKE_SUDO_L_FAIL=1 RUNNER_USER=plain in_platform platform_host_check
  [ "$status" -eq 1 ] && contains "$output" "plain may have sudo rights: sudo -l -U plain did not say it is not allowed to run sudo; it said: sudo: a terminal is required to read the password" ||
    fail "sudo -l failing: $status $output"
  # Asked in English whatever the machine's language, and passed.
  : >"$(stub_log sudo)"
  LC_ALL=de_DE.UTF-8 RUNNER_USER=plain in_platform platform_host_check
  [ "$status" -eq 0 ] && contains "$output" "ok    the runners run as plain, with no sudo" || fail "plain: $status $output"
  [ "$(stub_calls sudo)" = "-l -U plain" ] || fail "sudo: $(stub_calls sudo)"
  # A user that does not exist yet has nothing to list.
  : >"$(stub_log sudo)"
  RUNNER_USER=not-yet in_platform platform_host_check
  [ "$status" -eq 0 ] && [ -z "$(stub_calls sudo)" ] || fail "not yet: $status $(stub_calls sudo)"
}

@test "platform_runner_user_ensure creates the user, puts it in the KVM device's group once agreed, and only says so once it is" {
  SETUP_YES=0 in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Create the system user github-runner, home /home/github-runner, with no sudo rights (sudo useradd)" || fail "output: $output"
  [ -z "$(stub_calls useradd)" ] || fail "useradd ran: $(stub_calls useradd)"
  FAKE_KVM_GROUP=kvm-access in_platform platform_runner_user_ensure
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> the runners' user, github-runner" || fail "output: $output"
  [ "$(stub_calls useradd)" = "--system --create-home --home-dir /home/github-runner --shell /bin/bash --user-group github-runner" ] ||
    fail "useradd: $(stub_calls useradd)"
  contains "$output" "ok    created the system user github-runner (/home/github-runner)" || fail "output: $output"
  [ "$(stub_calls usermod)" = "-aG kvm-access github-runner" ] || fail "usermod: $(stub_calls usermod)"
  contains "$output" "ok    added github-runner to the kvm-access group, which opens $PLATFORM_KVM_DEVICE for the emulator" || fail "output: $output"
  contains "$output" "ok    github-runner: no sudo, no docker, in the kvm-access group" || fail "output: $output"
  : >"$(stub_log useradd)"
  : >"$(stub_log usermod)"
  FAKE_KVM_GROUP=kvm-access in_platform platform_runner_user_ensure
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(stub_calls useradd)$(stub_calls usermod)" ] || fail "changed again: $(stub_calls useradd) $(stub_calls usermod)"
  [ "$(grep -c '^  ok' <<<"$output")" = 1 ] || fail "more than the ok line: $output"
}

@test "platform_runner_user_ensure checks, as the runners' user in a fresh login, that it opens the KVM device, and dies naming the fix when not" {
  in_platform platform_runner_user_ensure
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls sudo | grep -qxF -- "-u github-runner test -r $PLATFORM_KVM_DEVICE -a -w $PLATFORM_KVM_DEVICE" ||
    fail "not checked as the runners' user: $(stub_calls sudo)"
  # Checked on every run, with the user in the group already too.
  : >"$(stub_log sudo)"
  in_platform platform_runner_user_ensure
  [ "$status" -eq 0 ] || fail "second run: exited $status: $output"
  stub_calls sudo | grep -qxF -- "-u github-runner test -r $PLATFORM_KVM_DEVICE -a -w $PLATFORM_KVM_DEVICE" ||
    fail "not checked on a second run: $(stub_calls sudo)"
  chmod 000 "$PLATFORM_KVM_DEVICE"
  in_platform platform_runner_user_ensure
  chmod 644 "$PLATFORM_KVM_DEVICE"
  [ "$status" -eq 1 ] || fail "a device the user cannot open: exited $status: $output"
  contains "$output" "github-runner cannot open $PLATFORM_KVM_DEVICE for reading and writing, though it is in the kvm group, so no emulator would start" ||
    fail "output: $output"
  contains "$output" "ls -l $PLATFORM_KVM_DEVICE should show crw-rw---- root kvm. Apply its udev rule again (sudo udevadm trigger --name-match=kvm), or reboot, then set it up again" ||
    fail "the fix is not named: $output"
  # Without Android E2E there is nothing to open.
  : >"$(stub_log sudo)"
  chmod 000 "$PLATFORM_KVM_DEVICE"
  RUNNER_NO_ANDROID_E2E=1 in_platform platform_runner_user_ensure
  chmod 644 "$PLATFORM_KVM_DEVICE"
  [ "$status" -eq 0 ] || fail "without Android E2E: exited $status: $output"
  ! stub_calls sudo | grep -q -- ' test -r ' || fail "checked without Android E2E: $(stub_calls sudo)"
}

@test "platform_runner_user_ensure marks every runner changed when an existing user joins the KVM group, so each service restarts into it" {
  local one two three
  one="$(service_dir 1)"
  two="$(service_dir 2)"
  three="$(service_dir 3)"
  linux_user ci-runs
  RUNNER_USER=ci-runs in_platform "platform_runner_user_ensure >/dev/null
for dir in '$one' '$two'; do host_changed=0; platform_service_install \"\$dir\" >/dev/null; echo \"changed \$host_changed\"; done"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "changed 1
changed 1" ] || fail "a runner kept its old groups: $output"
  # In the group already: nothing to restart.
  RUNNER_USER=ci-runs in_platform "platform_runner_user_ensure >/dev/null
for dir in '$one' '$two'; do host_changed=0; platform_service_install \"\$dir\" >/dev/null; echo \"changed \$host_changed\"; done"
  [ "$status" -eq 0 ] && [ "$output" = "changed 0
changed 0" ] || fail "restarted without a change: $status $output"
  # A user made this run has no service that started without the group.
  in_platform "platform_runner_user_ensure >/dev/null; host_changed=0; platform_service_install '$three' >/dev/null; echo \"changed \$host_changed\""
  [ "$status" -eq 0 ] && [ "$output" = "changed 0" ] || fail "a new user: $status $output"
}

@test "platform_runner_user_ensure asks before adding a user to the group, and leaves the group alone with RUNNER_NO_ANDROID_E2E=1" {
  linux_user ci-runs
  RUNNER_USER=ci-runs SETUP_YES=0 in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "not confirmed: Add ci-runs to the kvm group, which opens $PLATFORM_KVM_DEVICE for the emulator (sudo usermod)" ||
    fail "$status: $output"
  rm "$PLATFORM_KVM_DEVICE"
  RUNNER_USER=ci-runs RUNNER_NO_ANDROID_E2E=1 SETUP_YES=0 in_platform platform_runner_user_ensure
  [ "$status" -eq 0 ] && contains "$output" "ok    ci-runs: no sudo, no docker" || fail "$status: $output"
  [ -z "$(stub_calls usermod)$(stub_calls useradd)" ] || fail "changed: $(stub_calls usermod)"
}

@test "platform_runner_user_ensure refuses a malformed name or a user with sudo or Docker, and dies naming each failing change" {
  RUNNER_USER=Root in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "RUNNER_USER must be a Linux user name of its own" || fail "name: $status $output"
  linux_user wheely wheel
  RUNNER_USER=wheely in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "wheely is in the wheel group, so its jobs could use sudo" || fail "wheel: $status $output"
  FAKE_USERADD_FAIL=1 in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "useradd could not create the system user github-runner" || fail "useradd: $status $output"
  FAKE_USERMOD_FAIL=1 in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "usermod could not add github-runner to the kvm group" || fail "usermod: $status $output"
  FAKE_KVM_GROUP=root in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "$PLATFORM_KVM_DEVICE belongs to the group root, which the runners' user must not join; on Ubuntu its group is kvm (its udev rule sets it)" ||
    fail "root group: $status $output"
  rm "$PLATFORM_KVM_DEVICE"
  in_platform platform_runner_user_ensure
  [ "$status" -eq 1 ] && contains "$output" "no $PLATFORM_KVM_DEVICE, so github-runner cannot be given KVM for the emulator; platform_check names why" ||
    fail "no device: $status $output"
}

@test "platform_keep_awake masks the sleep targets once agreed, only those not masked, and only says so when they are" {
  touch "$STATE/masked-sleep.target"
  SETUP_YES=0 in_platform platform_keep_awake
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Mask suspend.target hibernate.target hybrid-sleep.target, so the machine never sleeps (sudo systemctl mask)" ||
    fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
  in_platform platform_keep_awake
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls sudo)" = "systemctl mask suspend.target hibernate.target hybrid-sleep.target" ] || fail "sudo: $(stub_calls sudo)"
  contains "$output" "ok    masked suspend.target hibernate.target hybrid-sleep.target" || fail "output: $output"
  : >"$(stub_log sudo)"
  in_platform 'platform_keep_awake; platform_power_ready && echo ready'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> keep the machine awake" || fail "output: $output"
  contains "$output" "ok    sleep, suspend, hibernate and hybrid sleep are masked" || fail "output: $output"
  contains "$output" "ready" || fail "not ready: $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed again: $(stub_calls sudo)"
  rm "$STATE/masked-sleep.target"
  FAKE_MASK_FAIL=1 in_platform platform_keep_awake
  [ "$status" -eq 1 ] && contains "$output" "systemctl could not mask sleep.target" || fail "mask failing: $status $output"
}

@test "platform_updates keeps unattended upgrades and stops their reboots once agreed, writing the file only when it lacks the line" {
  local file="$PLATFORM_APT_CONF_DIR/52linux-runner"
  SETUP_YES=0 in_platform platform_updates
  [ "$status" -eq 1 ] && contains "$output" "not confirmed: Stop unattended upgrades from rebooting the machine ($file, sudo tee)" || fail "$status: $output"
  [ ! -e "$file" ] || fail "written without consent"
  in_platform 'platform_updates; platform_updates_off && echo off'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$file")" = 'Unattended-Upgrade::Automatic-Reboot "false";' ] || fail "file: $(cat "$file")"
  contains "$output" "ok    unattended upgrades never reboot the machine now ($file)" || fail "output: $output"
  contains "$output" "off" || fail "not off: $output"
  [ "$(stub_calls sudo)" = "tee $file" ] || fail "sudo: $(stub_calls sudo)"
  : >"$(stub_log sudo)"
  in_platform platform_updates
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> automatic updates: security upgrades on, automatic reboots off" || fail "output: $output"
  contains "$output" "ok    unattended upgrades stay on and never reboot the machine ($file)" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "written again: $(stub_calls sudo)"
  rm -rf "$PLATFORM_APT_CONF_DIR"
  in_platform platform_updates
  [ "$status" -eq 1 ] && contains "$output" "could not write $file" || fail "unwritable: $status $output"
}

@test "platform_cores and platform_memory_gb print whole numbers, and warn and fail when unreadable" {
  FAKE_CORES=12 in_platform 'platform_cores; platform_memory_gb'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "12
64" ] || fail "output: $output"
  FAKE_CORES="" in_platform 'platform_cores || echo "status $?"'
  contains "$output" "warn  could not read the number of cores (nproc)" && contains "$output" "status 1" || fail "output: $output"
  printf 'MemFree: 1 kB\n' >"$PLATFORM_PROC_DIR/meminfo"
  in_platform 'platform_memory_gb || echo "status $?"'
  contains "$output" "warn  could not read the memory size (MemTotal in $PLATFORM_PROC_DIR/meminfo)" && contains "$output" "status 1" ||
    fail "output: $output"
}

@test "platform_boot_time prints btime from the proc directory, and fails silently without one" {
  in_platform platform_boot_time
  [ "$status" -eq 0 ] && [ "$output" = 1700000000 ] || fail "$status: $output"
  rm "$PLATFORM_PROC_DIR/stat"
  in_platform 'platform_boot_time || echo "status $?"'
  [ "$output" = "status 1" ] || fail "output: $output"
}

@test "platform_runner_archive and platform_runner_sha256 name the pinned x64 or arm64 runner by the architecture" {
  in_platform 'platform_runner_archive; platform_runner_sha256'
  [ "$status" -eq 0 ] && [ "$output" = "actions-runner-linux-x64-$ACTIONS_RUNNER_VERSION.tar.gz
$ACTIONS_RUNNER_SHA256_LINUX_X64" ] || fail "x64: $status $output"
  FAKE_ARCH=aarch64 in_platform 'platform_runner_archive; platform_runner_sha256'
  [ "$status" -eq 0 ] && [ "$output" = "actions-runner-linux-arm64-$ACTIONS_RUNNER_VERSION.tar.gz
$ACTIONS_RUNNER_SHA256_LINUX_ARM64" ] || fail "arm64: $status $output"
}

@test "platform_runner_archive and platform_runner_sha256 die on another architecture and a missing pin" {
  FAKE_ARCH=riscv64 in_platform platform_runner_archive
  [ "$status" -eq 1 ] && contains "$output" "no GitHub Actions runner for a riscv64 Linux machine; it comes for x86_64 and aarch64" || fail "$status: $output"
  FAKE_ARCH=riscv64 in_platform platform_runner_sha256
  [ "$status" -eq 1 ] && contains "$output" "no GitHub Actions runner for a riscv64 Linux machine" || fail "$status: $output"
  # Emptied after lib/versions.sh, which the setup's lib.sh sources, has set it.
  FAKE_ARCH=aarch64 in_platform 'ACTIONS_RUNNER_SHA256_LINUX_ARM64=""; platform_runner_sha256'
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no pinned SHA-256 for actions-runner-linux-arm64-$ACTIONS_RUNNER_VERSION.tar.gz: ACTIONS_RUNNER_SHA256_LINUX_ARM64 is not in lib/versions.sh; ship runner files that pin it" ||
    fail "output: $output"
}

@test "platform_login_path prints a login bash's PATH as the runners' user, or as this user, and dies when it fails or prints nothing" {
  linux_user github-runner
  FAKE_LOGIN_PATH=/home/github-runner/.local/bin:/usr/bin in_platform 'printf "[%s]\n" "$(platform_login_path)"'
  [ "$status" -eq 0 ] && [ "$output" = "[/home/github-runner/.local/bin:/usr/bin]" ] || fail "$status: $output"
  [ "$(stub_calls sudo)" = "-u github-runner -H bash -lc printf %s \"\$PATH\"" ] || fail "sudo: $(stub_calls sudo)"
  FAKE_LOGIN_FAIL=1 in_platform platform_login_path
  [ "$status" -eq 1 ] && contains "$output" "a login bash of github-runner could not print its PATH" || fail "$status: $output"
  FAKE_LOGIN_PATH="" in_platform platform_login_path
  [ "$status" -eq 1 ] && contains "$output" "a login bash of github-runner printed an empty PATH" || fail "$status: $output"
  : >"$(stub_log sudo)"
  RUNNER_USER=admin in_platform 'printf "[%s]\n" "$(platform_login_path)"'
  [ "$status" -eq 0 ] && contains "$output" "/usr/bin" || fail "as this user: $status $output"
  RUNNER_USER=not-yet in_platform 'printf "[%s]\n" "$(platform_login_path)"'
  [ "$status" -eq 0 ] && contains "$output" "/usr/bin" || fail "no such user yet: $status $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "platform_service_name names the unit from the runner directory's path alone" {
  in_platform 'platform_service_name /opt/actions-runners/2; platform_service_name /srv/ci_runners.d//12/; platform_service_name "/home/a b/r@1"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "actions.runner.opt-actions-runners-2.service
actions.runner.srv-ci_runners.d-12.service
actions.runner.home-a-b-r-1.service" ] || fail "output: $output"
  # Never what svc.sh recorded in the directory, nor the runner's name.
  local dir
  dir="$(service_dir 1)"
  echo sshd.service >"$dir/.service"
  RUNNER_NAME=another in_platform "platform_service_name '$dir'"
  contains "$output" "actions.runner." && not_contains "$output" sshd && not_contains "$output" another ||
    fail "read from the directory or the name: $output"
}

# unit_of DIR: DIR's unit, as platform_service_name names it.
unit_of() { bash -c ". '$LINUX'; platform_service_name '$1'" </dev/null; }

@test "platform_service_install writes the unit as root from its own template, runs it as the runners' user, and never touches svc.sh" {
  local dir unit file
  dir="$(service_dir 1)"
  unit="$(unit_of "$dir")"
  file="$PLATFORM_SYSTEMD_DIR/$unit"
  # What a job may have left in the runner's directory: none of it is read.
  printf '[Service]\nUser=root\n' >"$dir/bin/actions.runner.service.template"
  echo sshd.service >"$dir/.service"
  RUNNER_USER=ci-runs in_platform "platform_service_install '$dir'; echo \"changed \${host_changed:-0}\""
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    installed the service $unit, run as ci-runs" && contains "$output" "changed 0" || fail "output: $output"
  [ "$(grep -v '^#' "$file")" = "[Unit]
Description=GitHub Actions runner in $dir
After=network-online.target actions-runner-adb.service

[Service]
ExecStart=$dir/bin/runsvc.sh
User=ci-runs
WorkingDirectory=$dir
KillMode=process
KillSignal=SIGTERM
TimeoutStopSec=5min

[Install]
WantedBy=multi-user.target" ] || fail "unit: $(cat "$file")"
  [ "$(stub_calls sudo)" = "tee $file
systemctl daemon-reload
systemctl enable --now $unit" ] || fail "sudo: $(stub_calls sudo)"
  [ "$(cat "$STATE/active-$unit")" = active ] && [ -f "$STATE/enabled-$unit" ] || fail "not enabled and started"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh ran: $(calls svc.sh)"
  # Installed already: nothing changes.
  : >"$(stub_log sudo)"
  RUNNER_USER=ci-runs in_platform "platform_service_install '$dir'"
  [ "$status" -eq 0 ] && [ "$output" = "  ok    the service $unit is installed" ] || fail "kept: $status $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed again: $(stub_calls sudo)"
  # Disabled by hand: enabled again, the file left as it is.
  rm "$STATE/enabled-$unit"
  RUNNER_USER=ci-runs in_platform "platform_service_install '$dir'"
  [ "$status" -eq 0 ] && [ "$(stub_calls sudo)" = "systemctl enable --now $unit" ] || fail "re-enabled: $status $(stub_calls sudo)"
  # Another user: the loaded unit is rewritten, and the runner marked changed
  # so the adapter restarts it.
  : >"$(stub_log sudo)"
  in_platform "host_changed=0; platform_service_install '$dir'; echo \"changed \$host_changed\""
  [ "$status" -eq 0 ] && contains "$output" "changed 1" || fail "rewritten: $status $output"
  grep -qx User=github-runner "$file" || fail "unit: $(cat "$file")"
  contains "$(stub_calls sudo)" "systemctl daemon-reload" || fail "sudo: $(stub_calls sudo)"
}

@test "platform_service_install dies on a directory a unit cannot hold, an unwritable unit, and systemd refusing it" {
  local dir unit
  in_platform "platform_service_install 'relative/1'"
  [ "$status" -eq 1 ] && contains "$output" "a runner directory must be a plain absolute path, of letters, digits, /, ., _ and -, to go in a systemd unit (got 'relative/1'); set RUNNER_HOME to one" ||
    fail "relative: $status $output"
  in_platform "platform_service_install '/srv/with space/1'"
  [ "$status" -eq 1 ] && contains "$output" "(got '/srv/with space/1')" || fail "space: $status $output"
  dir="$(service_dir 1)"
  unit="$(unit_of "$dir")"
  FAKE_RELOAD_FAIL=1 in_platform "platform_service_install '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "systemctl daemon-reload failed after writing $PLATFORM_SYSTEMD_DIR/$unit" || fail "reload: $status $output"
  FAKE_ENABLE_FAIL=1 in_platform "platform_service_install '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "systemctl could not enable and start $unit; see why with: journalctl -u $unit" ||
    fail "enable: $status $output"
  rm -f "${PLATFORM_SYSTEMD_DIR:?}/${unit:?}"
  chmod 500 "$PLATFORM_SYSTEMD_DIR"
  in_platform "platform_service_install '$dir'"
  chmod 700 "$PLATFORM_SYSTEMD_DIR"
  [ "$status" -eq 1 ] && contains "$output" "could not write the unit $PLATFORM_SYSTEMD_DIR/$unit" || fail "unwritable: $status $output"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh ran: $(calls svc.sh)"
}

@test "platform_service_install dies naming a missing unit template" {
  local layer="$BASE/layer/runner" dir
  mkdir -p "$layer/platform"
  cp "$LINUX" "$layer/platform/"
  cp "$REPO_ROOT/scripts/runner/lib.sh" "$layer/"
  dir="$(service_dir 1)"
  LINUX="$layer/platform/linux.sh" in_platform "platform_service_install '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "could not read the unit template $layer/platform/linux-runner.service; ship the whole runner directory" ||
    fail "$status: $output"
}

@test "platform_service_state and platform_service_describe tell absent, not loaded, running and stopped apart" {
  local dir unit
  dir="$(service_dir 1)"
  unit="$(unit_of "$dir")"
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'"
  [ "$output" = "absent
not installed" ] || fail "not installed: $output"
  printf '[Unit]\n' >"$PLATFORM_SYSTEMD_DIR/$unit"
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'"
  [ "$output" = "absent
not loaded in the system's service manager (systemd)" ] || fail "not loaded: $output"
  in_platform "platform_service_install '$dir' >/dev/null; platform_service_state '$dir'; platform_service_describe '$dir'"
  [ "$output" = "running
running" ] || fail "running: $output"
  rm "$STATE/active-$unit"
  in_platform "platform_service_state '$dir'; platform_service_describe '$dir'; platform_service_where"
  [ "$output" = "stopped
loaded, not running
the system's service manager (systemd), as github-runner" ] || fail "stopped: $output"
  echo failed >"$STATE/active-$unit"
  in_platform "platform_service_state '$dir'"
  [ "$output" = stopped ] || fail "failed: $output"
}

@test "platform_service_restart restarts the service with systemctl, and warns when it cannot" {
  local dir unit
  dir="$(service_dir 1)"
  unit="$(unit_of "$dir")"
  in_platform "platform_service_install '$dir' >/dev/null; rm '$STATE/active-$unit'; platform_service_restart '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    restarted the service to read the new settings" || fail "output: $output"
  contains "$(stub_calls sudo)" "systemctl restart $unit" || fail "sudo: $(stub_calls sudo)"
  [ "$(cat "$STATE/active-$unit")" = active ] || fail "not running"
  FAKE_RESTART_FAIL=1 in_platform "platform_service_restart '$dir' || echo \"status \$?\""
  contains "$output" "warn  could not restart $unit; see why with: journalctl -u $unit" && contains "$output" "status 1" ||
    fail "output: $output"
}

@test "platform_service_remove stops, disables and deletes the unit, never through svc.sh, and leaves a runner without one alone" {
  local dir unit
  dir="$(service_dir 1)"
  unit="$(unit_of "$dir")"
  in_platform "platform_service_install '$dir' >/dev/null; platform_service_remove '$dir'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    stopped and removed its service $unit" || fail "output: $output"
  [ ! -e "$PLATFORM_SYSTEMD_DIR/$unit" ] && [ ! -f "$STATE/unit-$unit" ] && [ ! -f "$STATE/active-$unit" ] && [ ! -f "$STATE/enabled-$unit" ] ||
    fail "the service stayed"
  [ "$(stub_calls sudo | tail -n 3)" = "systemctl disable --now $unit
rm -f $PLATFORM_SYSTEMD_DIR/$unit
systemctl daemon-reload" ] || fail "sudo: $(stub_calls sudo)"
  [ -z "$(calls svc.sh)" ] || fail "svc.sh ran: $(calls svc.sh)"
  in_platform "platform_service_remove '$dir'"
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "$status: $output"
  # A unit file systemd never loaded is still deleted; a reload failing warns.
  printf '[Unit]\n' >"$PLATFORM_SYSTEMD_DIR/$unit"
  FAKE_RELOAD_FAIL=1 in_platform "platform_service_remove '$dir'"
  [ "$status" -eq 0 ] && [ ! -e "$PLATFORM_SYSTEMD_DIR/$unit" ] || fail "not deleted: $status $output"
  contains "$output" "warn  systemctl daemon-reload failed after deleting $PLATFORM_SYSTEMD_DIR/$unit" || fail "output: $output"
  printf '[Unit]\n' >"$PLATFORM_SYSTEMD_DIR/$unit"
  stub_cmd rm 'exit 1'
  in_platform "platform_service_remove '$dir'"
  [ "$status" -eq 1 ] && contains "$output" "could not delete the unit $PLATFORM_SYSTEMD_DIR/$unit" || fail "undeletable: $status $output"
}

@test "platform_service_remove_hint names systemctl and the unit file, never svc.sh" {
  in_platform "platform_service_remove_hint /opt/actions-runners/2"
  [ "$status" -eq 0 ] && [ "$output" = "sudo systemctl disable --now actions.runner.opt-actions-runners-2.service && sudo rm $PLATFORM_SYSTEMD_DIR/actions.runner.opt-actions-runners-2.service && sudo systemctl daemon-reload" ] ||
    fail "$status: $output"
}

@test "platform_host_check takes at most 16 runners with Android E2E, as many as wanted without" {
  RUNNER_COUNT=16 in_platform platform_host_check
  [ "$status" -eq 0 ] || fail "16: $status $output"
  RUNNER_COUNT=17 in_platform platform_host_check
  [ "$status" -eq 1 ] || fail "17: $status $output"
  contains "$output" "17 runners is more than the 16 that can run Android E2E on one machine: android-emulator-runner takes emulator console ports 5554 to 5584 only, two apart. Set up at most 16, or none of them for Android E2E (--no-android-e2e)" ||
    fail "output: $output"
  RUNNER_COUNT=17 RUNNER_NO_ANDROID_E2E=1 in_platform platform_host_check
  [ "$status" -eq 0 ] || fail "17 without Android E2E: $status $output"
}

@test "platform_as_runner runs as this user before the runners' user exists, and through sudo -u once it does" {
  in_platform 'platform_as_runner printf "%s\n" here'
  [ "$status" -eq 0 ] && [ "$output" = here ] || fail "as this user: $status $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
  FAKE_ID_USER=github-runner linux_user github-runner
  FAKE_ID_USER=github-runner in_platform 'platform_as_runner printf "%s\n" itself'
  [ "$status" -eq 0 ] && [ "$output" = itself ] && [ -z "$(stub_calls sudo)" ] || fail "as the runners' user: $status $output"
  in_platform 'platform_as_runner printf "%s\n" there'
  [ "$status" -eq 0 ] && [ "$output" = there ] || fail "through sudo: $status $output"
  [ "$(stub_calls sudo)" = '-u github-runner -H printf %s\n there' ] || fail "sudo: $(stub_calls sudo)"
}

@test "platform_as_runner_unattended goes through sudo -n, for a command and a lib.sh function, and fails where sudo needs a password" {
  in_platform 'platform_as_runner_unattended printf "%s\n" here'
  [ "$status" -eq 0 ] && [ "$output" = here ] && [ -z "$(stub_calls sudo)" ] || fail "before the user exists: $status $output $(stub_calls sudo)"
  linux_user github-runner
  in_platform 'platform_as_runner_unattended printf "%s\n" there'
  [ "$status" -eq 0 ] && [ "$output" = there ] || fail "through sudo: $status $output"
  [ "$(stub_calls sudo)" = '-n -u github-runner -H printf %s\n there' ] || fail "sudo: $(stub_calls sudo)"
  mkdir -p "$HOME/.linux-runner/busy"
  printf '1 2\n' >"$HOME/.linux-runner/busy/3"
  in_platform 'platform_as_runner_unattended runner_busy 3 && echo busy'
  [ "$status" -eq 0 ] && [ "$output" = busy ] || fail "a function: $status $output"
  grep -q '^-n -u github-runner -H bash -c runner_write_if_changed ()' "$(stub_log sudo)" || fail "sudo: $(stub_calls sudo)"
  # Where sudo needs a password it fails, and never asks, even with no terminal.
  FAKE_SUDO_N_FAIL=1 FAKE_SUDO_NO_TERMINAL=1 in_platform 'platform_as_runner_unattended true || echo "failed $?"'
  [ "$status" -eq 0 ] && [ "$output" = "failed 1" ] || fail "sudo needing a password: $status $output"
  FAKE_SUDO_N_FAIL=1 FAKE_SUDO_NO_TERMINAL=1 in_platform 'platform_as_runner_unattended runner_busy 3 || echo "failed $?"'
  [ "$output" = "failed 1" ] || fail "a function, sudo needing a password: $output"
  # The pnpm store, read for --status, the same way: its default when sudo
  # needs a password.
  : >"$(stub_log sudo)"
  stub_cmd pnpm 'echo /home/github-runner/.local/share/pnpm/store/v10'
  in_platform platform_pnpm_store
  [ "$output" = /home/github-runner/.local/share/pnpm/store/v10 ] || fail "pnpm's: $output"
  stub_calls sudo | grep -q '^-n -u github-runner -H env PATH=' || fail "not through sudo -n: $(stub_calls sudo)"
  FAKE_SUDO_N_FAIL=1 FAKE_SUDO_NO_TERMINAL=1 in_platform platform_pnpm_store
  [ "$status" -eq 0 ] && [ "$output" = /home/github-runner/.local/share/pnpm/store ] || fail "the default: $status $output"
}

@test "platform_as_runner sends a lib.sh function with the ones it calls, stdin and the runners' user's state directory" {
  linux_user github-runner
  in_platform "printf 'KEY=value\n' | platform_as_runner runner_write_if_changed '$RUNNER_HOME/1/.env' 644; echo \"wrote \$?\""
  [ "$status" -eq 0 ] && [ "$output" = "wrote 0" ] || fail "write: $status $output"
  [ "$(cat "$RUNNER_HOME/1/.env")" = KEY=value ] || fail ".env: $(cat "$RUNNER_HOME/1/.env")"
  in_platform "platform_as_runner runner_env_set '$RUNNER_HOME/1/.env' KEY value || echo \"unchanged \$?\""
  [ "$output" = "unchanged 1" ] || fail "env set: $output"
  mkdir -p "$HOME/.linux-runner/busy"
  printf '1 2\n' >"$HOME/.linux-runner/busy/3"
  in_platform 'PLATFORM_STATE_DIR=/elsewhere; platform_as_runner runner_busy 3 && echo busy; platform_as_runner runner_busy_clear 3; platform_as_runner runner_busy 3 || echo idle'
  [ "$status" -eq 0 ] && [ "$output" = "busy
idle" ] || fail "busy: $status $output"
  [ ! -e "$HOME/.linux-runner/busy/3" ] || fail "the mark stayed"
  grep -q '^-u github-runner -H bash -c runner_write_if_changed ()' "$(stub_log sudo)" || fail "sudo: $(stub_calls sudo)"
}

@test "platform_user_home is the runners' user's home" {
  linux_user github-runner
  in_platform platform_user_home
  [ "$status" -eq 0 ] && [ "$output" = /home/github-runner ] || fail "$status: $output"
}

@test "platform_runner_home_ensure makes RUNNER_HOME owned by the runners' user once agreed, and keeps it" {
  SETUP_YES=0 in_platform platform_runner_home_ensure
  [ "$status" -eq 1 ] && contains "$output" "not confirmed: Make $RUNNER_HOME, owned by github-runner, for the runners (sudo install -d)" ||
    fail "no consent: $status $output"
  [ ! -e "$RUNNER_HOME" ] || fail "made without consent"
  FAKE_INSTALL_FAIL=1 in_platform platform_runner_home_ensure
  [ "$status" -eq 1 ] && contains "$output" "could not make $RUNNER_HOME owned by github-runner" || fail "failing: $status $output"
  : >"$(stub_log sudo)"
  in_platform platform_runner_home_ensure
  [ "$status" -eq 0 ] && contains "$output" "ok    made $RUNNER_HOME, owned by github-runner" || fail "made: $status $output"
  [ "$(stub_calls sudo)" = "install -d -o github-runner -g github-runner -m 755 $RUNNER_HOME" ] || fail "sudo: $(stub_calls sudo)"
  : >"$(stub_log sudo)"
  in_platform platform_runner_home_ensure
  [ "$status" -eq 0 ] && [ "$output" = "  ok    $RUNNER_HOME, owned by github-runner" ] || fail "kept: $status $output"
  [ -z "$(stub_calls sudo)" ] || fail "made again: $(stub_calls sudo)"
  in_platform platform_runner_home_remove
  [ "$status" -eq 0 ] && [ ! -e "$RUNNER_HOME" ] || fail "not removed: $status $output"
  in_platform platform_runner_home_remove
  [ "$status" -eq 0 ] || fail "a second removal failed: $status $output"
}

# deny_tests: a test(1) that the sudo fake runs for `sudo -u USER test ...`,
# failing each `OPERATOR PATH` FAKE_TEST_DENIED lists, as the runners' user
# would be refused; the real one otherwise.
deny_tests() {
  stub_cmd test - <<'EOF'
path="${!#}"
case " ${FAKE_TEST_DENIED:-} " in *" $1 $path "*) exit 1 ;; esac
for real in /usr/bin/test /bin/test; do [ ! -x "$real" ] || exec "$real" "$@"; done
exit 2
EOF
}

@test "platform_runner_home_ensure checks, as the runners' user, every directory down to RUNNER_HOME and RUNNER_HOME itself, and dies naming the one that blocks it" {
  local parent expected=""
  linux_user github-runner
  deny_tests
  in_platform platform_runner_home_ensure
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  # From / down, each passed through, then RUNNER_HOME written in.
  parent="$RUNNER_HOME"
  while [[ "$parent" == */* ]]; do
    parent="${parent%/*}"
    expected="-x ${parent:-/}${expected:+
$expected}"
  done
  [ "$(stub_calls test)" = "$expected
-w $RUNNER_HOME -a -x $RUNNER_HOME" ] || fail "test: $(stub_calls test)"
  stub_calls sudo | grep -qxF -- "-u github-runner -H test -x /" || fail "not as the runners' user: $(stub_calls sudo)"
  # A directory above it the user cannot pass through (an administrator's 750
  # home): the highest one is named, on a run that keeps RUNNER_HOME too.
  FAKE_TEST_DENIED="-x ${BASE%/*} -x $BASE" in_platform platform_runner_home_ensure
  [ "$status" -eq 1 ] || fail "a blocked parent: exited $status: $output"
  contains "$output" "github-runner cannot pass through ${BASE%/*} to reach $RUNNER_HOME, so no runner could start there: let it through (sudo chmod o+x ${BASE%/*}), or set RUNNER_HOME outside it (the default is /opt/actions-runners)" ||
    fail "output: $output"
  # RUNNER_HOME itself not writable, though the user owns it.
  FAKE_TEST_DENIED="-w $RUNNER_HOME" in_platform platform_runner_home_ensure
  [ "$status" -eq 1 ] || fail "an unwritable home: exited $status: $output"
  contains "$output" "github-runner cannot write in $RUNNER_HOME, though it owns it (a read-only mount, an access control list or an immutable flag), so no runner could be set up there: fix that, or set RUNNER_HOME elsewhere (the default is /opt/actions-runners)" ||
    fail "output: $output"
}

@test "platform_setup_scripts_dir copies the setup scripts and versions.sh where the runners' user reads them, and dies when it cannot" {
  local toolchain="$RUNNER_HOME/toolchain"
  in_platform "platform_setup_scripts_dir '$toolchain'"
  [ "$status" -eq 0 ] && [ "$output" = "$toolchain/scripts/setup" ] || fail "$status: $output"
  local name
  for name in lib.sh toolchain.sh android.sh; do
    cmp -s "$HOST_SETUP_SCRIPTS/$name" "$toolchain/scripts/setup/$name" || fail "$name was not copied"
  done
  cmp -s "$REPO_ROOT/scripts/lib/versions.sh" "$toolchain/scripts/lib/versions.sh" || fail "versions.sh was not copied"
  rm "$HOST_SETUP_SCRIPTS/android.sh"
  mkdir -p "$BASE/blocked"
  touch "$BASE/blocked/scripts"
  in_platform "platform_setup_scripts_dir '$BASE/blocked'"
  [ "$status" -eq 1 ] && contains "$output" "could not copy lib.sh into $BASE/blocked/scripts/setup for the runners' user" ||
    fail "blocked: $status $output"
  in_platform "platform_setup_scripts_dir '$toolchain'"
  [ "$status" -eq 1 ] && contains "$output" "no android.sh in $HOST_SETUP_SCRIPTS to copy; ship the whole scripts directory" ||
    fail "a missing android.sh: $status $output"
  touch "$HOST_SETUP_SCRIPTS/android.sh"
  mkdir -p "$BASE/half/scripts/setup"
  touch "$BASE/half/scripts/lib"
  in_platform "platform_setup_scripts_dir '$BASE/half'"
  [ "$status" -eq 1 ] && contains "$output" "could not copy versions.sh into $BASE/half/scripts/lib for the runners' user" ||
    fail "versions.sh: $status $output"
}

@test "platform_packages installs the missing parity packages in one apt-get install once agreed, and a second run changes nothing" {
  printf 'git\ncurl\n' >"$STATE/packages"
  SETUP_YES=0 in_platform platform_packages
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Install" && contains "$output" "Ubuntu packages GitHub's runners have and the jobs call: ca-certificates jq unzip" ||
    fail "no consent: $output"
  [ -z "$(stub_calls apt-get)" ] || fail "installed without consent: $(stub_calls apt-get)"
  in_platform platform_packages
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls apt-get | wc -l | tr -d ' ')" = 2 ] || fail "apt-get: $(stub_calls apt-get)"
  stub_calls apt-get | sed -n 1p | grep -qx 'update -qq' || fail "no update first: $(stub_calls apt-get)"
  stub_calls apt-get | sed -n 2p | grep -q '^install -y -qq --no-install-recommends ca-certificates jq unzip zip rsync python3 perl build-essential zstd xz-utils openjdk-17-jdk-headless gh libasound2t64 ' ||
    fail "one install of the missing ones: $(stub_calls apt-get)"
  ! stub_calls apt-get | grep -qw git || fail "an installed package was installed again: $(stub_calls apt-get)"
  # flock, which android-sdk-install.sh holds on the shared SDK.
  stub_calls apt-get | sed -n 2p | grep -qw util-linux || fail "no util-linux: $(stub_calls apt-get)"
  stub_calls sudo | grep -q '^env DEBIAN_FRONTEND=noninteractive apt-get install' || fail "sudo: $(stub_calls sudo)"
  contains "$output" "ok    installed ca-certificates jq" || fail "output: $output"
  [ -z "$(calls android.sh)" ] && [ -z "$(stub_calls mise)" ] || fail "more than the packages: $(cat "$CALLS") $(stub_calls mise)"
  : >"$(stub_log apt-get)"
  in_platform platform_packages
  [ "$status" -eq 0 ] && [ "$output" = "  ok    the Ubuntu packages GitHub's runners have and the jobs call are installed" ] ||
    fail "second run: $status $output"
  [ -z "$(stub_calls apt-get)" ] || fail "installed again: $(stub_calls apt-get)"
}

@test "platform_packages dies naming apt-get when it fails" {
  FAKE_APT_UPDATE_FAIL=1 in_platform platform_packages
  [ "$status" -eq 1 ] && contains "$output" "apt-get update failed; fix the package sources and re-run" || fail "update: $status $output"
  FAKE_APT_FAIL=1 in_platform platform_packages
  [ "$status" -eq 1 ] && contains "$output" "apt-get could not install ca-certificates curl git" || fail "install: $status $output"
}

@test "platform_toolchain installs yq and the SDK once, apt-get not among them, and a second run changes nothing" {
  local toolchain="$RUNNER_HOME/toolchain"
  mkdir -p "$toolchain"
  in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(stub_calls apt-get)$(stub_calls dpkg-query)" ] || fail "the packages are platform_packages': $(stub_calls apt-get)"
  [ "$(cat "$STATE/yq")" = "$YQ_VERSION" ] || fail "yq: $(cat "$STATE/yq" 2>&1)"
  contains "$output" "ok    installed yq $YQ_VERSION for github-runner (mise use --global)" || fail "output: $output"
  [ "$(calls android.sh)" = "android.sh --sdk-only --yes in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "android.sh: $(calls android.sh)"
  [ -f "$toolchain/scripts/setup/android.sh" ] || fail "android.sh was not copied for the runners' user"
  : >"$CALLS"
  in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ "$output" = "  ok    yq $YQ_VERSION for github-runner" ] || fail "second run: $output"
  [ "$(calls android.sh)" = "android.sh --sdk-only --yes in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "android.sh, which checks and changes nothing itself: $(calls android.sh)"
}

@test "platform_toolchain dies naming mise or android.sh when it fails" {
  local toolchain="$RUNNER_HOME/toolchain"
  mkdir -p "$toolchain"
  FAKE_MISE_FAIL=1 in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 1 ] && contains "$output" "mise could not install yq $YQ_VERSION for github-runner" || fail "mise: $status $output"
  FAKE_ANDROID_STATUS=1 in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 1 ] && contains "$output" "android.sh --sdk-only failed; fix what it named and re-run" || fail "android.sh: $status $output"
  SETUP_YES=0 in_platform "platform_toolchain '$toolchain'"
  [ "$(calls android.sh | tail -n 1)" = "android.sh --sdk-only in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "without --yes, android.sh asks itself: $(calls android.sh)"
  rm "$HOST_SETUP_SCRIPTS/toolchain.sh"
  in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 1 ] && contains "$output" "no toolchain.sh in $HOST_SETUP_SCRIPTS to copy" || fail "ran without the setup scripts: $status $output"
  [ "$(calls android.sh | wc -l | tr -d ' ')" = 2 ] || fail "android.sh ran without its copy: $(calls android.sh)"
}

@test "platform_device_env gives runner i its own emulator port and its emulator's serial, the machine's SDK, and no adb server of its own" {
  in_platform 'platform_device_env 1; platform_device_env 3; platform_device_env 16'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "WORKFLOWS_EMULATOR_PORT=5554
ANDROID_SERIAL=emulator-5554
ANDROID_HOME=$RUNNER_HOME/toolchain/android-sdk
WORKFLOWS_EMULATOR_PORT=5558
ANDROID_SERIAL=emulator-5558
ANDROID_HOME=$RUNNER_HOME/toolchain/android-sdk
WORKFLOWS_EMULATOR_PORT=5584
ANDROID_SERIAL=emulator-5584
ANDROID_HOME=$RUNNER_HOME/toolchain/android-sdk" ] || fail "output: $output"
}

@test "platform_machine_services_ensure runs one adb server for the machine, as the runners' user from the shared SDK, outside every job" {
  local file="$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service"
  in_platform platform_machine_services_ensure
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "==> one adb server for the runners" || fail "output: $output"
  contains "$output" "ok    installed the adb server actions-runner-adb.service, on port 5037, run as github-runner" || fail "output: $output"
  [ "$(grep -v '^#' "$file")" = "[Unit]
Description=The adb server the GitHub Actions runners in $RUNNER_HOME share
After=network-online.target

[Service]
ExecStart=$RUNNER_HOME/toolchain/android-sdk/platform-tools/adb -P 5037 server nodaemon
User=github-runner
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target" ] || fail "unit: $(cat "$file")"
  [ "$(stub_calls sudo)" = "tee $file
systemctl daemon-reload
systemctl enable --now actions-runner-adb.service" ] || fail "sudo: $(stub_calls sudo)"
  [ "$(cat "$STATE/active-actions-runner-adb.service")" = active ] || fail "not started"
  : >"$(stub_log sudo)"
  in_platform platform_machine_services_ensure
  [ "$status" -eq 0 ] && contains "$output" "ok    the adb server actions-runner-adb.service is installed" || fail "kept: $status $output"
  [ -z "$(stub_calls sudo)" ] || fail "changed again: $(stub_calls sudo)"
  # Another user: the unit is rewritten, and the running server left for a
  # restart while no Android job runs.
  RUNNER_USER=ci-runs in_platform platform_machine_services_ensure
  [ "$status" -eq 0 ] && grep -qx User=ci-runs "$file" || fail "rewritten: $status $output"
  contains "$output" "warn  rewrote actions-runner-adb.service, which the adb server reads when it next starts: restart it while no Android job runs (sudo systemctl restart actions-runner-adb.service)" ||
    fail "output: $output"
  ! stub_calls sudo | grep -q 'systemctl restart' || fail "restarted under the jobs: $(stub_calls sudo)"
  # Without Android E2E there is no emulator to serve, and maybe no adb build
  # for the machine: nothing.
  rm "$file"
  RUNNER_NO_ANDROID_E2E=1 in_platform platform_machine_services_ensure
  [ "$status" -eq 0 ] && [ -z "$output" ] && [ ! -e "$file" ] || fail "with --no-android-e2e: $status $output"
  RUNNER_HOME="/srv/with space" in_platform platform_machine_services_ensure
  [ "$status" -eq 1 ] && contains "$output" "the Android SDK must be a plain absolute path, of letters, digits, /, ., _ and -, to go in a systemd unit (got '/srv/with space/toolchain/android-sdk')" ||
    fail "a path with a space: $status $output"
}

@test "platform_machine_services_status names the adb server's state, and platform_machine_services_remove removes it" {
  in_platform 'platform_machine_services_status'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "
==> the machine's adb server (actions-runner-adb.service)
  ok    state     not installed" ] || fail "not installed: $output"
  in_platform 'platform_machine_services_ensure >/dev/null; platform_machine_services_status'
  contains "$output" "ok    state     running" || fail "running: $output"
  : >"$(stub_log sudo)"
  in_platform platform_machine_services_remove
  [ "$status" -eq 0 ] && [ "$output" = "  ok    stopped and removed the adb server actions-runner-adb.service" ] || fail "removed: $status $output"
  [ ! -e "$PLATFORM_SYSTEMD_DIR/actions-runner-adb.service" ] || fail "the unit stayed"
  [ "$(stub_calls sudo)" = "systemctl disable --now actions-runner-adb.service
rm -f $PLATFORM_SYSTEMD_DIR/actions-runner-adb.service
systemctl daemon-reload" ] || fail "sudo: $(stub_calls sudo)"
  in_platform platform_machine_services_remove
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "none to remove: $status $output"
}

@test "platform_device_ensure names runner i's emulator port and virtual devices, and makes nothing" {
  in_platform 'platform_device_ensure 1; platform_device_ensure 2'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "  ok    emulator port 5554, virtual devices test-5554-<AVD key hash> (the first Android E2E job of each AVD cache key makes its own)
  ok    emulator port 5556, virtual devices test-5556-<AVD key hash> (the first Android E2E job of each AVD cache key makes its own)" ] || fail "output: $output"
}

@test "platform_device_erase removes the locks a killed emulator left in each of the port's devices and keeps them warm" {
  # emulator-port.sh names a self-hosted runner's devices test-<port>-<hash of
  # the AVD cache key>, one per app key that ran here; any of them may be the
  # one a killed emulator held.
  local avd="$HOME/.android/avd/test-5558-2dc5c61b.avd" other="$HOME/.android/avd/test-5558-3a190e99.avd"
  mkdir -p "$avd/snapshots/default_boot" "$avd/hardware-qemu.ini.lock" "$other/snapshots/default_boot"
  touch "$avd/multiinstance.lock" "$avd/snapshots/default_boot/snapshot.pb" "$avd/config.ini" "$HOME/.android/avd/test-5558-2dc5c61b.ini"
  touch "$avd/snapshots/default_boot/ram.img.lock" "$other/multiinstance.lock"
  in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "removed the locks a stopped emulator left in $avd; kept the virtual device test-5558-2dc5c61b and its snapshot" &&
    contains "$output" "removed the locks a stopped emulator left in $other; kept the virtual device test-5558-3a190e99 and its snapshot" &&
    contains "$output" "problems 0" || fail "output: $output"
  [ -z "$(find "$avd" "$other" -name '*.lock')" ] || fail "locks stayed: $(find "$avd" "$other" -name '*.lock')"
  [ -f "$avd/config.ini" ] && [ -f "$avd/snapshots/default_boot/snapshot.pb" ] && [ -f "$HOME/.android/avd/test-5558-2dc5c61b.ini" ] ||
    fail "the device or its snapshot went"
  in_platform 'platform_device_erase 3; echo "problems $problems"'
  contains "$output" "kept this runner's virtual device test-5558-2dc5c61b and its snapshot ($avd)" && contains "$output" "problems 0" ||
    fail "no locks: $output"
  # The .env's port names the devices, before the index; another port's are
  # left alone.
  mkdir -p "$HOME/.android/avd/test-5554-2dc5c61b.avd" "$HOME/.android/avd/test-5556-2dc5c61b.avd"
  touch "$HOME/.android/avd/test-5554-2dc5c61b.avd/multiinstance.lock" "$HOME/.android/avd/test-5556-2dc5c61b.avd/multiinstance.lock"
  WORKFLOWS_EMULATOR_PORT=5554 in_platform 'platform_device_erase 3'
  [ ! -e "$HOME/.android/avd/test-5554-2dc5c61b.avd/multiinstance.lock" ] || fail "the port's device kept its lock: $output"
  [ -e "$HOME/.android/avd/test-5556-2dc5c61b.avd/multiinstance.lock" ] || fail "another port's device lost its lock"
  in_platform 'platform_device_erase 4; echo "problems $problems"'
  contains "$output" "no virtual device test-5560-* yet (in $HOME/.android/avd); this runner's first Android E2E job makes it" &&
    contains "$output" "problems 0" || fail "no device: $output"
}

@test "platform_device_erase makes each failure a problem" {
  local avd="$HOME/.android/avd/test-5554-2dc5c61b.avd"
  mkdir -p "$avd/locked"
  touch "$avd/locked/multiinstance.lock"
  chmod 500 "$avd/locked"
  in_platform 'platform_device_erase 1; echo "problems $problems"'
  chmod 700 "$avd/locked"
  contains "$output" "could not remove the locks a stopped emulator left in $avd" && contains "$output" "problems 1" ||
    fail "unremovable: $output"
  stub_cmd find 'exit 1'
  in_platform 'platform_device_erase 1; echo "problems $problems"'
  contains "$output" "could not look for the locks of $avd" && contains "$output" "problems 1" || fail "find: $output"
}

# fake_emulator PORT NAME [ignore-term]: a process standing in for an emulator
# at console PORT running the virtual device NAME, detached so it is reaped
# once killed, listed in $STATE/emulators for the fake pgrep; prints its ID.
# With ignore-term it outlives a TERM.
fake_emulator() {
  local pid
  if [ "${3:-}" = ignore-term ]; then
    pid="$( (bash -c 'trap "" TERM; while :; do sleep 0.2; done' >/dev/null 2>&1 3>&- &
      echo $!))"
  else
    pid="$( (sleep 120 >/dev/null 2>&1 3>&- &
      echo $!))"
  fi
  printf '%s -port %s -avd %s -no-window\n' "$pid" "$1" "$2" >>"$STATE/emulators"
  printf '%s\n' "$pid"
}

# fake_adb: the SDK's adb in $BASE/sdk, logging its calls; `-s emulator-PORT
# emu kill` stops the fake emulator at PORT when FAKE_ADB_STOPS is set.
fake_adb() {
  mkdir -p "$BASE/sdk/platform-tools"
  cat >"$BASE/sdk/platform-tools/adb" <<'EOF'
printf 'adb %s\n' "$*" >>"$CALLS"
[ -n "${FAKE_ADB_STOPS:-}" ] && [ "$1 $3 $4" = "-s emu kill" ] || exit 0
while read -r pid arguments; do
  case "$arguments" in *"-port ${2#emulator-} "*) kill "$pid" 2>/dev/null || true ;; esac
done <"$STATE/emulators"
EOF
  as_fakes "$BASE/sdk/platform-tools/adb"
}

# gone PID: 0 once PID no longer runs.
gone() { ! kill -0 "$1" 2>/dev/null; }

@test "platform_device_erase stops this runner's emulator that outlived its job, over adb, then TERM, then KILL, before removing its locks, and never another runner's" {
  local avd="$HOME/.android/avd/test-5558-0123abcd.avd" first other mine
  export PLATFORM_EMULATOR_STOP_SECONDS=1
  mkdir -p "$avd"
  fake_adb
  # Runner 1's and runner 2's.
  first="$(fake_emulator 5554 test-5554-0123abcd)"
  other="$(fake_emulator 5556 test-5556-0123abcd)"
  # Asked to quit over adb, by its serial.
  touch "$avd/multiinstance.lock"
  mine="$(fake_emulator 5558 test-5558-0123abcd)"
  ANDROID_HOME="$BASE/sdk" FAKE_ADB_STOPS=1 in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "stopped this runner's emulator (virtual device test-5558-0123abcd), which outlived its job" &&
    contains "$output" "removed the locks a stopped emulator left in $avd" && contains "$output" "problems 0" || fail "adb: $output"
  [ "$(calls adb)" = "adb -s emulator-5558 emu kill" ] || fail "adb: $(calls adb)"
  [ ! -e "$avd/multiinstance.lock" ] || fail "the lock stayed"
  wait_for 5 "the emulator adb stopped to end" gone "$mine"
  stub_calls pgrep | grep -qxF -- '-u admin -f -- -avd test-5558-0123abcd( |$)' || fail "pgrep: $(stub_calls pgrep)"
  # No adb in the SDK: TERM.
  : >"$CALLS"
  touch "$avd/multiinstance.lock"
  mine="$(fake_emulator 5558 test-5558-0123abcd)"
  in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] && contains "$output" "stopped this runner's emulator (virtual device test-5558-0123abcd)" &&
    contains "$output" "problems 0" || fail "TERM: $status $output"
  [ -z "$(calls adb)" ] && [ ! -e "$avd/multiinstance.lock" ] || fail "TERM: adb $(calls adb), or the lock stayed"
  wait_for 5 "the emulator TERM stopped to end" gone "$mine"
  # adb not heard and TERM ignored: KILL.
  touch "$avd/multiinstance.lock"
  mine="$(fake_emulator 5558 test-5558-0123abcd ignore-term)"
  ANDROID_HOME="$BASE/sdk" in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] && contains "$output" "stopped this runner's emulator (virtual device test-5558-0123abcd)" &&
    contains "$output" "problems 0" || fail "KILL: $status $output"
  [ ! -e "$avd/multiinstance.lock" ] || fail "KILL: the lock stayed"
  wait_for 5 "the emulator KILL stopped to end" gone "$mine"
  # The other runners' emulators were never touched.
  ! gone "$first" && ! gone "$other" || fail "another runner's emulator was stopped"
  kill "$first" "$other"
}

@test "platform_device_erase keeps the locks, a problem, when this runner's emulator will not stop or cannot be looked for" {
  local avd="$HOME/.android/avd/test-5558-0123abcd.avd"
  export PLATFORM_EMULATOR_STOP_SECONDS=1
  mkdir -p "$avd"
  touch "$avd/multiinstance.lock"
  FAKE_PGREP_STUCK=99999999 in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "could not stop this runner's emulator (virtual device test-5558-0123abcd, process 99999999); kept the locks in $avd" &&
    contains "$output" "problems 1" || fail "stuck: $output"
  [ -e "$avd/multiinstance.lock" ] || fail "a running emulator's lock was removed"
  FAKE_PGREP_FAIL=1 in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "could not look for this runner's emulator (pgrep -f -avd test-5558-0123abcd); kept the locks in $avd" &&
    contains "$output" "problems 1" || fail "pgrep: $output"
  [ -e "$avd/multiinstance.lock" ] || fail "the lock was removed unchecked"
  PLATFORM_EMULATOR_STOP_SECONDS=soon in_platform 'platform_device_erase 3'
  [ "$status" -eq 1 ] && contains "$output" "PLATFORM_EMULATOR_STOP_SECONDS" || fail "a malformed wait: $status $output"
}

@test "platform_device_erase removes only the locks no process holds: none open, no live process in its pid file" {
  local avd="$HOME/.android/avd/test-5558-0123abcd.avd"
  mkdir -p "$avd/hardware-qemu.ini.lock" "$avd/cache.img.lock" "$avd/snapshots/default_boot/ram.img.lock" \
    "$PLATFORM_PROC_DIR/4242" "$PLATFORM_PROC_DIR/77/fd" "$PLATFORM_PROC_DIR/78/fd"
  # The emulator's own kind: a directory with the holder's process ID in it.
  echo 4242 >"$avd/hardware-qemu.ini.lock/pid"
  echo 5151 >"$avd/snapshots/default_boot/ram.img.lock/pid"
  # Held open: the lock itself, or a file inside it.
  touch "$avd/multiinstance.lock" "$avd/stale.lock"
  ln -s "$avd/multiinstance.lock" "$PLATFORM_PROC_DIR/77/fd/9"
  ln -s "$avd/cache.img.lock/owner" "$PLATFORM_PROC_DIR/78/fd/4"
  in_platform 'platform_device_erase 3; echo "problems $problems"'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "kept the locks a running process holds in $avd:" && contains "$output" "problems 1" || fail "output: $output"
  local lock
  for lock in hardware-qemu.ini.lock multiinstance.lock cache.img.lock; do
    [ -e "$avd/$lock" ] || fail "$lock was removed under its holder"
    contains "$output" "$lock" || fail "$lock not named: $output"
  done
  [ ! -e "$avd/snapshots/default_boot/ram.img.lock" ] && [ ! -e "$avd/stale.lock" ] || fail "a free lock stayed"
}

@test "platform_device_remove deletes runner i's virtual devices, their .ini and warm keys, in the runners' user's home" {
  local avd="$HOME/.android/avd"
  mkdir -p "$avd/test-5556-2dc5c61b.avd/snapshots" "$avd/test-5556-3a190e99.avd" "$avd/test-5554-2dc5c61b.avd"
  touch "$avd/test-5556-2dc5c61b.ini" "$avd/test-5556-2dc5c61b.workflows-key" "$avd/test-5556-3a190e99.ini" "$avd/test-5554-2dc5c61b.ini"
  in_platform 'platform_device_remove 2; platform_device_remove 3'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "  ok    deleted the virtual device test-5556-2dc5c61b
  ok    deleted the virtual device test-5556-3a190e99
  ok    no virtual device test-5558-* to delete" ] || fail "output: $output"
  [ -z "$(find "$avd" -name 'test-5556-*')" ] || fail "it stayed: $(find "$avd" -name 'test-5556-*')"
  [ -d "$avd/test-5554-2dc5c61b.avd" ] && [ -f "$avd/test-5554-2dc5c61b.ini" ] || fail "another runner's device went"
  stub_cmd find 'exit 1'
  in_platform 'platform_device_remove 1'
  [ "$status" -eq 1 ] && contains "$output" "could not look for the virtual devices test-5554-* in $avd" || fail "find failing: $status $output"
  rm -f "$BATS_TEST_TMPDIR/stub-bin/find"
  stub_cmd rm 'exit 1'
  in_platform 'platform_device_remove 1'
  [ "$status" -eq 1 ] && contains "$output" "could not delete the virtual device test-5554-2dc5c61b in $avd" || fail "failing: $status $output"
  HOME="$BATS_TEST_TMPDIR/no-home" in_platform 'platform_device_remove 1'
  [ "$status" -eq 0 ] && [ "$output" = "  ok    no virtual device test-5554-* to delete" ] || fail "no device home: $status $output"
}

@test "the job hooks' words: Maestro's output each job, the runners' user's pnpm store, and the pin's name by architecture" {
  in_platform 'platform_job_scratch; platform_runner_sha256_variable'
  [ "$status" -eq 0 ] && [ "$output" = "$HOME/.maestro/tests
ACTIONS_RUNNER_SHA256_LINUX_X64" ] || fail "$status: $output"
  FAKE_ARCH=aarch64 in_platform platform_runner_sha256_variable
  [ "$output" = ACTIONS_RUNNER_SHA256_LINUX_ARM64 ] || fail "arm64: $output"
  stub_cmd pnpm 'echo /home/github-runner/.local/share/pnpm/store/v10'
  in_platform platform_pnpm_store
  [ "$status" -eq 0 ] && [ "$output" = /home/github-runner/.local/share/pnpm/store/v10 ] || fail "pnpm's: $status $output"
  stub_cmd pnpm 'exit 1'
  in_platform platform_pnpm_store
  [ "$output" = "$HOME/.local/share/pnpm/store" ] || fail "the default: $output"
}

@test "platform_caches names Gradle's caches and Android's downloads, in the runners' user's home, with their cap variables, default caps and short names" {
  in_platform platform_caches
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "Gradle caches|$HOME/.gradle/caches|RUNNER_GRADLE_CAP_GB|20|Gradle
Android downloads|$HOME/.android/cache|RUNNER_ANDROID_CACHE_CAP_GB|10|Android" ] || fail "no such user, this home: $output"
  linux_user github-runner
  in_platform platform_caches
  [ "$output" = "Gradle caches|/home/github-runner/.gradle/caches|RUNNER_GRADLE_CAP_GB|20|Gradle
Android downloads|/home/github-runner/.android/cache|RUNNER_ANDROID_CACHE_CAP_GB|10|Android" ] || fail "the runners' user's home: $output"
  FAKE_ID_USER=github-runner in_platform platform_caches
  contains "$output" "Gradle caches|$HOME/.gradle/caches|" || fail "as the runners' user, its HOME: $output"
}

@test "platform_tmp_dir prints TMPDIR, and /tmp when it is unset" {
  TMPDIR="$BASE/tmp" in_platform platform_tmp_dir
  [ "$status" -eq 0 ] && [ "$output" = "$BASE/tmp" ] || fail "set: $status $output"
  in_platform 'unset TMPDIR; platform_tmp_dir'
  [ "$status" -eq 0 ] && [ "$output" = /tmp ] || fail "unset: $status $output"
}

@test "platform_github_app_key prints the PEM from the service's credentials, or decrypted from RUNNER_HOME" {
  printf -- '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' >"$BASE/key.pem"
  mkdir -p "$BASE/credentials" "$RUNNER_HOME"
  cp "$BASE/key.pem" "$BASE/credentials/github-app"
  CREDENTIALS_DIRECTORY="$BASE/credentials" in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 0 ] && [ "$output" = "$(cat "$BASE/key.pem")" ] || fail "credentials directory: $status $output"
  [ -z "$(stub_calls systemd-creds)" ] || fail "decrypted: $(stub_calls systemd-creds)"
  cp "$BASE/key.pem" "$RUNNER_HOME/github-app.cred"
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 0 ] && [ "$output" = "$(cat "$BASE/key.pem")" ] || fail "decrypted: $status $output"
  [ "$(stub_calls sudo)" = "systemd-creds decrypt --name=github-app $RUNNER_HOME/github-app.cred -" ] || fail "sudo: $(stub_calls sudo)"
}

@test "platform_github_app_key dies naming the command that makes the credential, and each failing source" {
  mkdir -p "$BASE/credentials" "$RUNNER_HOME"
  CREDENTIALS_DIRECTORY="$BASE/credentials" in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "no GitHub App key for App 4242 in the service's credentials ($BASE/credentials/github-app)" || fail "credentials: $status $output"
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no GitHub App key for App 4242 at $RUNNER_HOME/github-app.cred; store it with: sudo systemd-creds encrypt --name=github-app <key.pem> $RUNNER_HOME/github-app.cred" ||
    fail "missing: $output"
  echo encrypted >"$RUNNER_HOME/github-app.cred"
  FAKE_CREDS_FAIL=1 in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "systemd-creds could not decrypt $RUNNER_HOME/github-app.cred" || fail "decrypt: $status $output"
  : >"$RUNNER_HOME/github-app.cred"
  in_platform 'platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "the GitHub App key in $RUNNER_HOME/github-app.cred is empty" || fail "empty: $status $output"
  in_platform 'unset RUNNER_HOME; platform_github_app_key 4242'
  [ "$status" -eq 1 ] && contains "$output" "RUNNER_HOME is not set, so the GitHub App key's credential cannot be found" || fail "no home: $status $output"
}

@test "platform_toolchain leaves the emulator out on a machine without Android E2E, an aarch64 one among them, and asks for it otherwise" {
  local toolchain="$RUNNER_HOME/toolchain"
  mkdir -p "$toolchain"
  RUNNER_NO_ANDROID_E2E=1 FAKE_ARCH=aarch64 in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls android.sh)" = "android.sh --sdk-only --no-emulator --yes in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "without Android E2E: $(calls android.sh)"
  : >"$CALLS"
  FAKE_ARCH=x86_64 in_platform "platform_toolchain '$toolchain'"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls android.sh)" = "android.sh --sdk-only --yes in $toolchain with ANDROID_HOME=$toolchain/android-sdk" ] ||
    fail "with Android E2E: $(calls android.sh)"
}
