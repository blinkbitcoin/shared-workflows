# A fake Ubuntu machine for the runner scripts' tests, on top of the fake Mac
# of runner_helper.bash (its HOME, CALLS, TEMPLATE, toolchain.sh, curl, tar,
# config.sh and df), with every macOS command it fakes replaced by the Linux
# one the platform layer, scripts/runner/platform/linux.sh, calls:
#
#   uname       Linux; -m is FAKE_ARCH (x86_64)
#   systemctl   is-enabled / mask on $STATE/masked-<target>; show LoadState,
#               is-active and restart on $STATE/unit-<unit> and
#               $STATE/active-<unit>
#   sudo        drops its own options and runs the rest; `sudo -n true` fails
#               with FAKE_SUDO_N_FAIL, `sudo -v` with FAKE_SUDO_V_FAIL; a login
#               bash it is asked for prints FAKE_LOGIN_PATH (FAKE_LOGIN_FAIL)
#   nproc       FAKE_CORES (16); empty with FAKE_CORES=""
#   id          -un is FAKE_ID_USER (admin); -nG USER the user and the groups
#               $STATE/memberships gives it; anything else the real id
#   getent      passwd USER from $STATE/passwd
#   useradd     appends to $STATE/passwd (FAKE_USERADD_FAIL)
#   usermod     -aG GROUP USER appends to $STATE/memberships (FAKE_USERMOD_FAIL)
#   stat        -c %G is FAKE_KVM_GROUP (kvm); anything else the real stat
#   sha256sum   FAKE_SHA, or the x64 pin
#   systemd-creds decrypt prints the file it is given (FAKE_CREDS_FAIL)
#   hostname    linux-from-hostname
#
# and the files the layer reads through its overrides: an os-release
# (PLATFORM_OS_RELEASE, Ubuntu 24.04), a proc directory (PLATFORM_PROC_DIR,
# 64 GB and a boot time), a sys directory with KVM in the kernel
# (PLATFORM_SYS_DIR), a KVM device (PLATFORM_KVM_DEVICE), a run directory
# where systemd runs (PLATFORM_RUN_DIR) and an empty apt configuration
# directory (PLATFORM_APT_CONF_DIR). The runner template's
# svc.sh is the Linux one: install USER records the unit in .service and
# $STATE/unit-<unit>, start, stop and uninstall act on it.
# shellcheck shell=bash

load runner_helper

# linux_fakes: the fake Ubuntu machine; on top of the fake Mac a suite's setup
# already made, or a new one.
linux_fakes() {
  [ -n "${TEMPLATE:-}" ] && [ -e "$TEMPLATE/config.sh" ] || runner_fakes
  unset RUNNER_USER RUNNER_NO_ANDROID_E2E CREDENTIALS_DIRECTORY RUNNER_GRADLE_CAP_GB RUNNER_ANDROID_CACHE_CAP_GB \
    ANDROID_AVD_HOME
  export RUNNER_NAME=linux-one
  export PLATFORM_OS_RELEASE="$BASE/os-release" PLATFORM_PROC_DIR="$BASE/proc" PLATFORM_SYS_DIR="$BASE/sys" \
    PLATFORM_KVM_DEVICE="$BASE/dev/kvm" PLATFORM_APT_CONF_DIR="$BASE/apt.conf.d" PLATFORM_RUN_DIR="$BASE/run"
  mkdir -p "$PLATFORM_RUN_DIR/systemd/system" "$PLATFORM_PROC_DIR" "$PLATFORM_SYS_DIR/module/kvm" "${PLATFORM_KVM_DEVICE%/*}" "$PLATFORM_APT_CONF_DIR"
  : >"$PLATFORM_KVM_DEVICE"
  : >"$STATE/passwd"
  : >"$STATE/memberships"
  printf 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n' >"$PLATFORM_OS_RELEASE"
  printf 'MemTotal:       67108864 kB\nMemFree:        1024 kB\n' >"$PLATFORM_PROC_DIR/meminfo"
  printf 'cpu  1 2 3 4\nbtime 1700000000\nprocesses 42\n' >"$PLATFORM_PROC_DIR/stat"
  # The Linux runner archives' pins until lib/versions.sh carries them.
  export ACTIONS_RUNNER_SHA256_LINUX_X64="${ACTIONS_RUNNER_SHA256_LINUX_X64:-1111111111111111111111111111111111111111111111111111111111111111}"
  export ACTIONS_RUNNER_SHA256_LINUX_ARM64="${ACTIONS_RUNNER_SHA256_LINUX_ARM64:-2222222222222222222222222222222222222222222222222222222222222222}"

  stub_cmd uname 'if [ "$1" = -m ]; then echo "${FAKE_ARCH:-x86_64}"; else echo Linux; fi'
  stub_cmd systemctl - <<'EOF'
case "$1" in
  is-enabled)
    if [ -f "$STATE/masked-$2" ]; then echo masked; exit 1; fi
    echo static ;;
  mask)
    [ -z "${FAKE_MASK_FAIL:-}" ] || exit 1
    shift
    for target in "$@"; do touch "$STATE/masked-$target"; done ;;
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
  *) exit 1 ;;
esac
EOF
  stub_cmd sudo - <<'EOF'
while [ $# -gt 0 ]; do
  case "$1" in
    -n) noninteractive=1; shift ;;
    -v) [ -z "${FAKE_SUDO_V_FAIL:-}" ] || exit 1; exit 0 ;;
    -u) shift 2 ;;
    -H) shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done
[ -z "${noninteractive:-}" ] || [ -z "${FAKE_SUDO_N_FAIL:-}" ] || exit 1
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
  stub_cmd stat 'if [ "$1 $2" = "-c %G" ]; then printf "%s\n" "${FAKE_KVM_GROUP-kvm}"; else exec /usr/bin/stat "$@"; fi'
  stub_cmd sha256sum 'echo "${FAKE_SHA:-$ACTIONS_RUNNER_SHA256_LINUX_X64}  $1"'
  stub_cmd systemd-creds '[ -z "${FAKE_CREDS_FAIL:-}" ] || exit 1
[ "$1" = decrypt ] && cat "$3"'
  stub_cmd hostname 'echo linux-from-hostname'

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
}

# linux_user NAME [GROUP...]: NAME exists, home /home/NAME, in each GROUP.
linux_user() {
  local name="$1" group
  shift
  printf '%s:x:998:998::/home/%s:/bin/bash\n' "$name" "$name" >>"$STATE/passwd"
  for group in "$@"; do printf '%s:%s\n' "$group" "$name" >>"$STATE/memberships"; done
}
