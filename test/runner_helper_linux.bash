# A fake Ubuntu machine for the runner scripts' tests, on top of the fake Mac
# of runner_helper.bash (its HOME, CALLS, TEMPLATE, toolchain.sh, curl, tar,
# config.sh and df), with every macOS command it fakes replaced by the Linux
# one the platform layer, scripts/runner/platform/linux.sh, calls:
#
#   uname       Linux; -m is FAKE_ARCH (x86_64)
#   systemctl   is-enabled / mask on $STATE/masked-<target> and
#               $STATE/enabled-<unit>; daemon-reload loads every unit file in
#               PLATFORM_SYSTEMD_DIR into $STATE/unit-<unit> and unloads the
#               ones whose file went; show LoadState, is-active, restart,
#               enable --now and disable --now on $STATE/unit-<unit>,
#               $STATE/enabled-<unit> and $STATE/active-<unit>
#               (FAKE_RELOAD_FAIL, FAKE_ENABLE_FAIL, FAKE_RESTART_FAIL)
#   sudo        drops its own options and runs the rest; `sudo -n` fails with
#               FAKE_SUDO_N_FAIL (a password is needed), `sudo -v` with
#               FAKE_SUDO_V_FAIL, and any sudo without -n with
#               FAKE_SUDO_NO_TERMINAL, as over ssh without -t, saying so on
#               stderr; a login bash it is asked for prints FAKE_LOGIN_PATH
#               (FAKE_LOGIN_FAIL); `sudo -l -U USER` says USER may run every
#               command when $STATE/sudoers lists it, else that it is not
#               allowed to run sudo, in English only under LC_ALL=C; it fails,
#               asking for a terminal, with FAKE_SUDO_L_FAIL
#   nproc       FAKE_CORES (16); empty with FAKE_CORES=""
#   id          -un is FAKE_ID_USER (admin); -nG USER the user and the groups
#               $STATE/memberships gives it; anything else the real id
#   getent      passwd USER from $STATE/passwd
#   useradd     appends to $STATE/passwd (FAKE_USERADD_FAIL)
#   usermod     -aG GROUP USER appends to $STATE/memberships (FAKE_USERMOD_FAIL)
#   stat        -c %G is FAKE_KVM_GROUP (kvm); -c %U the owner `install -d -o`
#               recorded in $STATE/owners, else admin; anything else the real stat
#   install     -d -o USER ... DIR makes DIR and records USER as its owner
#               (FAKE_INSTALL_FAIL)
#   dpkg-query  -W -f=${Status} PACKAGE: installed when FAKE_PACKAGES_INSTALLED=1
#               or PACKAGE is in $STATE/packages
#   apt-get     update (FAKE_APT_UPDATE_FAIL); install ... PACKAGE... appends
#               them to $STATE/packages (FAKE_APT_FAIL)
#   mise        current yq prints $STATE/yq; use --global yq@V writes V there
#               (FAKE_MISE_FAIL)
#   sha256sum, shasum
#               FAKE_SHA, or the x64 pin
#   systemd-creds decrypt prints the file it is given (FAKE_CREDS_FAIL)
#   hostname    linux-from-hostname
#   pgrep       -u USER -f -- PATTERN: the process IDs in $STATE/emulators (one
#               `PID ARGUMENTS` line each) still running whose ARGUMENTS
#               match PATTERN; status 1 with none, 3 with FAKE_PGREP_FAIL;
#               FAKE_PGREP_STUCK, a process ID, is always among them
#
# and the files the layer reads through its overrides: an os-release
# (PLATFORM_OS_RELEASE, Ubuntu 24.04), a proc directory (PLATFORM_PROC_DIR,
# 64 GB and a boot time), a sys directory with KVM in the kernel
# (PLATFORM_SYS_DIR), a KVM device (PLATFORM_KVM_DEVICE), a run directory
# where systemd runs (PLATFORM_RUN_DIR) and an empty apt configuration
# directory (PLATFORM_APT_CONF_DIR), and an empty directory for the unit files
# the setup writes (PLATFORM_SYSTEMD_DIR). The setup scripts' directory
# (HOST_SETUP_SCRIPTS) gains a lib.sh and an android.sh that logs how it was
# run, with its ANDROID_HOME, and exits FAKE_ANDROID_STATUS. The runner template
# carries the Linux archive's svc.sh, which logs its calls (install USER records
# a unit in .service and $STATE/unit-<unit>, start, stop and uninstall act on
# it), and its bin/actions.runner.service.template: the setup must never run
# or read either, since a job can rewrite both.
# shellcheck shell=bash

load runner_helper

# linux_fakes: the fake Ubuntu machine; on top of the fake Mac a suite's setup
# already made, or a new one.
linux_fakes() {
  [ -n "${TEMPLATE:-}" ] && [ -e "$TEMPLATE/config.sh" ] || runner_fakes
  unset RUNNER_USER RUNNER_NO_ANDROID_E2E CREDENTIALS_DIRECTORY RUNNER_GRADLE_CAP_GB RUNNER_ANDROID_CACHE_CAP_GB \
    ANDROID_AVD_HOME WORKFLOWS_EMULATOR_PORT ANDROID_SERIAL ANDROID_ADB_SERVER_PORT ANDROID_HOME
  export RUNNER_NAME=linux-one
  export PLATFORM_OS_RELEASE="$BASE/os-release" PLATFORM_PROC_DIR="$BASE/proc" PLATFORM_SYS_DIR="$BASE/sys" \
    PLATFORM_KVM_DEVICE="$BASE/dev/kvm" PLATFORM_APT_CONF_DIR="$BASE/apt.conf.d" PLATFORM_RUN_DIR="$BASE/run" \
    PLATFORM_SYSTEMD_DIR="$BASE/etc-systemd-system"
  mkdir -p "$PLATFORM_RUN_DIR/systemd/system" "$PLATFORM_PROC_DIR" "$PLATFORM_SYS_DIR/module/kvm" "${PLATFORM_KVM_DEVICE%/*}" "$PLATFORM_APT_CONF_DIR" \
    "$PLATFORM_SYSTEMD_DIR"
  : >"$PLATFORM_KVM_DEVICE"
  : >"$STATE/passwd"
  : >"$STATE/memberships"
  : >"$STATE/sudoers"
  : >"$STATE/emulators"
  printf 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n' >"$PLATFORM_OS_RELEASE"
  printf 'MemTotal:       67108864 kB\nMemFree:        1024 kB\n' >"$PLATFORM_PROC_DIR/meminfo"
  printf 'cpu  1 2 3 4\nbtime 1700000000\nprocesses 42\n' >"$PLATFORM_PROC_DIR/stat"
  : >"$STATE/owners"
  : >"$STATE/packages"
  printf '# the setup scripts lib.sh, for the copy\n' >"$HOST_SETUP_SCRIPTS/lib.sh"
  printf 'printf "android.sh %%s in %%s with ANDROID_HOME=%%s\\n" "$*" "$PWD" "${ANDROID_HOME:-}" >>"$CALLS"\nexit "${FAKE_ANDROID_STATUS:-0}"\n' \
    >"$HOST_SETUP_SCRIPTS/android.sh"

  stub_cmd uname 'if [ "$1" = -m ]; then echo "${FAKE_ARCH:-x86_64}"; else echo Linux; fi'
  stub_cmd systemctl - <<'EOF'
case "$1" in
  is-enabled)
    if [ -f "$STATE/masked-$2" ]; then echo masked; exit 1; fi
    if [ -f "$STATE/enabled-$2" ]; then echo enabled; exit 0; fi
    echo static ;;
  mask)
    [ -z "${FAKE_MASK_FAIL:-}" ] || exit 1
    shift
    for target in "$@"; do touch "$STATE/masked-$target"; done ;;
  daemon-reload)
    [ -z "${FAKE_RELOAD_FAIL:-}" ] || exit 1
    for file in "$PLATFORM_SYSTEMD_DIR"/*; do
      [ ! -f "$file" ] || cp "$file" "$STATE/unit-${file##*/}"
    done
    for loaded in "$STATE"/unit-*; do
      [ -f "$loaded" ] || continue
      name="${loaded##*/unit-}"
      [ -f "$PLATFORM_SYSTEMD_DIR/$name" ] || /bin/rm -f "$loaded"
    done ;;
  show)
    [ "$2 $3" = "--property=LoadState --value" ] || exit 1
    if [ -f "$STATE/unit-$4" ]; then echo loaded; else echo not-found; fi ;;
  is-active)
    state="$(cat "$STATE/active-$2" 2>/dev/null || echo inactive)"
    echo "$state"
    [ "$state" = active ] || exit 3 ;;
  restart)
    [ -z "${FAKE_RESTART_FAIL:-}" ] && [ -f "$STATE/unit-$2" ] || exit 1
    echo active >"$STATE/active-$2" ;;
  enable)
    [ "$2" = --now ] && [ -z "${FAKE_ENABLE_FAIL:-}" ] && [ -f "$STATE/unit-$3" ] || exit 1
    touch "$STATE/enabled-$3"
    echo active >"$STATE/active-$3" ;;
  disable)
    [ "$2" = --now ] && [ -f "$STATE/unit-$3" ] || exit 1
    /bin/rm -f "$STATE/enabled-$3" "$STATE/active-$3" ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd sudo - <<'EOF'
while [ $# -gt 0 ]; do
  case "$1" in
    -n) noninteractive=1; shift ;;
    -v) [ -z "${FAKE_SUDO_V_FAIL:-}" ] || exit 1; exit 0 ;;
    -l) list=1; shift ;;
    -U) listed="$2"; shift 2 ;;
    -u) shift 2 ;;
    -H) shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done
[ -z "${noninteractive:-}" ] || [ -z "${FAKE_SUDO_N_FAIL:-}" ] || exit 1
if [ -z "${noninteractive:-}" ] && [ -n "${FAKE_SUDO_NO_TERMINAL:-}" ]; then
  echo "sudo: a terminal is required to read the password; either use the -S option to read from standard input or configure an askpass helper" >&2
  exit 1
fi
if [ -n "${list:-}" ]; then
  if [ -n "${FAKE_SUDO_L_FAIL:-}" ]; then
    echo "sudo: a terminal is required to read the password" >&2
    exit 1
  fi
  if grep -qx "$listed" "$STATE/sudoers"; then
    printf 'User %s may run the following commands on linux-host:\n    (ALL : ALL) NOPASSWD: ALL\n' "$listed"
  elif [ "${LC_ALL:-}" = C ]; then
    printf 'User %s is not allowed to run sudo on linux-host.\n' "$listed"
  else
    printf 'Benutzer %s darf sudo auf linux-host nicht ausführen.\n' "$listed"
  fi
  exit 0
fi
if [ "$1 ${2:-}" = "bash -lc" ]; then
  [ -z "${FAKE_LOGIN_FAIL:-}" ] || exit 1
  printf %s "${FAKE_LOGIN_PATH-/usr/local/bin:/usr/bin:/bin}"
  exit 0
fi
exec "$@"
EOF
  stub_cmd nproc '[ -n "${FAKE_CORES-16}" ] || exit 1; printf "%s\n" "${FAKE_CORES-16}"'
  stub_cmd id - <<'EOF'
case "$1" in
  -un) printf '%s\n' "${FAKE_ID_USER:-admin}" ;;
  -nG)
    grep -q "^$2:" "$STATE/passwd" || { echo "id: '$2': no such user" >&2; exit 1; }
    printf '%s' "$2"
    sed -n "s/^\([^:]*\):$2\$/ \1/p" "$STATE/memberships" | tr -d '\n'
    printf '\n' ;;
  *) exec /usr/bin/id "$@" ;;
esac
EOF
  stub_cmd getent '[ "$1" = passwd ] && grep "^$2:" "$STATE/passwd" || exit 2'
  stub_cmd useradd - <<'EOF'
[ -z "${FAKE_USERADD_FAIL:-}" ] || exit 9
while [ $# -gt 1 ]; do case "$1" in --home-dir) home="$2"; shift 2 ;; *) shift ;; esac; done
printf '%s:x:998:998::%s:/bin/bash\n' "$1" "$home" >>"$STATE/passwd"
EOF
  stub_cmd usermod '[ -z "${FAKE_USERMOD_FAIL:-}" ] || exit 6
[ "$1" = -aG ] && printf "%s:%s\n" "$2" "$3" >>"$STATE/memberships"'
  stub_cmd stat - <<'EOF'
case "$1 $2" in
  "-c %G") printf "%s\n" "${FAKE_KVM_GROUP-kvm}" ;;
  "-c %U")
    [ -e "$3" ] || exit 1
    owner="$(awk -v path="$3" '$1 == path { owner = $2 } END { print owner }' "$STATE/owners")"
    printf '%s\n' "${owner:-admin}" ;;
  *) exec /usr/bin/stat "$@" ;;
esac
EOF
  stub_cmd install - <<'EOF'
[ -z "${FAKE_INSTALL_FAIL:-}" ] || exit 1
[ "$1 $2" = "-d -o" ] || exit 2
owner="$3"
dir="${!#}"
mkdir -p "$dir" && printf '%s %s\n' "$dir" "$owner" >>"$STATE/owners"
EOF
  stub_cmd dpkg-query - <<'EOF'
package="${!#}"
if [ -n "${FAKE_PACKAGES_INSTALLED:-}" ] || grep -qx "$package" "$STATE/packages"; then
  printf 'install ok installed'
else
  exit 1
fi
EOF
  stub_cmd apt-get - <<'EOF'
case "$1" in
  update) [ -z "${FAKE_APT_UPDATE_FAIL:-}" ] || exit 100 ;;
  install)
    [ -z "${FAKE_APT_FAIL:-}" ] || exit 100
    for argument in "$@"; do
      case "$argument" in install | -*) ;; *) printf '%s\n' "$argument" >>"$STATE/packages" ;; esac
    done ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd mise - <<'EOF'
[ -z "${FAKE_MISE_FAIL:-}" ] || exit 1
case "$1 ${2:-}" in
  "current yq") cat "$STATE/yq" 2>/dev/null || true ;;
  "use --global") printf '%s\n' "${4#yq@}" >"$STATE/yq" ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd sha256sum 'echo "${FAKE_SHA:-$ACTIONS_RUNNER_SHA256_LINUX_X64}  $1"'
  stub_cmd shasum 'echo "${FAKE_SHA:-$ACTIONS_RUNNER_SHA256_LINUX_X64}  ${3:-}"'
  stub_cmd systemd-creds '[ -z "${FAKE_CREDS_FAIL:-}" ] || exit 1
[ "$1" = decrypt ] && cat "$3"'
  stub_cmd hostname 'echo linux-from-hostname'
  stub_cmd pgrep - <<'EOF'
[ -z "${FAKE_PGREP_FAIL:-}" ] || exit 3
pattern="${!#}"
found=1
[ -z "${FAKE_PGREP_STUCK:-}" ] || { echo "$FAKE_PGREP_STUCK"; found=0; }
while read -r pid arguments; do
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || continue
  case "$(ps -o stat= -p "$pid" 2>/dev/null)" in Z*) continue ;; esac
  if printf '%s\n' "$arguments" | grep -Eq -- "$pattern"; then
    echo "$pid"
    found=0
  fi
done <"$STATE/emulators"
exit "$found"
EOF

  /bin/rm -f "$TEMPLATE/svc.sh" "$TEMPLATE/.svc.sh.fake"
  cat >"$TEMPLATE/svc.sh" <<'EOF'
runner="${PWD##*/}"
unit="actions.runner.example.$runner.service"
printf 'svc.sh %s in %s\n' "$*" "$runner" >>"$CALLS"
case "$1" in
  install)
    [ -z "${FAKE_SVC_INSTALL_FAIL:-}" ] || exit 1
    printf '%s\n' "${2:-}" >"$STATE/unit-$unit"
    [ -n "${FAKE_SVC_NO_SERVICE:-}" ] || echo "$unit" >.service ;;
  start) echo active >"$STATE/active-$unit" ;;
  stop) /bin/rm -f "$STATE/active-$unit" ;;
  uninstall) /bin/rm -f "$STATE/unit-$unit" .service ;;
  *) exit 1 ;;
esac
EOF
  as_fakes "$TEMPLATE/svc.sh"
  # The archive's unit template, which svc.sh install fills in.
  printf '[Unit]\nDescription={{Description}}\n\n[Service]\nExecStart={{RunnerRoot}}/runsvc.sh\nUser={{User}}\n' \
    >"$TEMPLATE/bin/actions.runner.service.template"
}

# linux_user NAME [GROUP...]: NAME exists, home /home/NAME, in each GROUP.
linux_user() {
  local name="$1" group
  shift
  printf '%s:x:998:998::/home/%s:/bin/bash\n' "$name" "$name" >>"$STATE/passwd"
  for group in "$@"; do printf '%s:%s\n' "$group" "$name" >>"$STATE/memberships"; done
}
