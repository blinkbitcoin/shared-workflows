#!/usr/bin/env bats
# scripts/runner/remote-setup.sh - sets up, inspects or removes the runners on
# a Mac over ssh, from a laptop. The laptop is a real git repository in
# $BATS_TEST_TMPDIR holding a copy of the script, scripts/lib/common.sh, a
# scripts/setup/ and a fake scripts/runner/host-setup.sh that records what it
# was given and lays out the runner directories the real one would; one case
# lays the same files out as the installed package, with a package.json. The
# Mac is a directory, MAC_HOME: the fake ssh runs the remote command there with
# bash, HOME set to it, so the tarball really is unpacked into a version
# directory and current repointed; the fake scp copies into it. gh, launchctl
# and pnpm are fakes.
#
# Covers every exit path (the laptop's temporary directory and the Xcode archive's size unreadable included): no HOST, a bad URL, an unknown flag, a flag without
# its value, a bad --mode, --runners, --vm-cpus or --vm-memory-gb, --status with --remove, --remove without
# a URL, too many arguments, a malformed REMOTE_SETUP_WAIT_SECONDS or
# REMOTE_RUNNER_HOME; ssh missing for --status or --remove, scp missing for a
# setup, git missing from a checkout; gh not logged in; no version to name the files by, from a
# package.json or from git; packing, scp, unpacking and ssh failing; the first
# run and an update (a new version directory, current repointed, the oldest
# versions pruned down to two, what is not a version left alone, and a failed
# prune only a warning); the version from a checkout, dirty included, and from
# the package; in host mode the registration token minted only while a runner
# is unregistered, a removal token only when --runners drops below what is
# registered, the count kept from the Mac without --runners, through the
# organisation's and the repository's API paths, and a mint failing; the
# tokens in no file and not on stdout; values with spaces and quotes; another
# mode than the Mac's refused; tart mode with no tokens, its settings passed
# on, and the Xcode archive copied once, or named on the Mac, or failing to
# copy; --vm-cpus and --vm-memory-gb passed on as RUNNER_VM_CPU and
# RUNNER_VM_MEMORY_GB in tart mode and refused in host mode, with --status and
# with --remove; tart setup, --remove and --status with no gh on PATH at all, and host
# mode refusing to start without it; the tart slots verified on the Mac: every
# slot registered, one that registers after a poll, a registration failed
# during the setup (exit 1 with its message), one failed before it that never
# recovers, a slot never loaded and no runner.env, a slot still starting its
# virtual machine when the wait ends named apart, and the wait's 300-second
# tart default and its override; the optional GitHub check
# skipped without a gh login, finding a slot runner by name or label, and
# finding none (a warning, exit 0); host-setup failing; the GUI domain check failing (a
# warning, exit 0); every runner online, online after a poll, and one never
# online (exit 1); a runner with no name; --status through host-setup, on a Mac
# with nothing set up, and its ssh failing; --remove in host mode with a removal
# token, in tart mode without, host-setup failing, and its mint failing; the
# usage under the package's command name; and the local temporary directory
# removed.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/remote-setup.sh"
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export MAC_HOME="$BASE/mac" LAPTOP="$BASE/laptop" SSH_LOG="$BASE/ssh.log"
  export TMPDIR="$BASE/tmp" FAKE_TOKEN="AAAAtoken-$RANDOM-ZZZZ"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$BASE/gitconfig"
  mkdir -p "$MAC_HOME" "$TMPDIR"
  printf '[user]\n\tname = Test\n\temail = test@example.com\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n' \
    >"$GIT_CONFIG_GLOBAL"
  # RUNNER_NAME too: GitHub's Actions runner sets it to its own name in every job.
  unset REMOTE_RUNNER_HOME REMOTE_SETUP_COMMAND RUNNER_HOME RUNNER_NAME FAKE_RUNNER_NAMES GITHUB_STEP_SUMMARY \
    RUNNER_XCODE_XIP RUNNER_IMAGE RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID RUNNER_VM_CPU RUNNER_VM_MEMORY_GB \
    REMOTE_SETUP_PLATFORM RUNNER_NO_ANDROID_E2E PLATFORM_KVM_DEVICE PLATFORM_SYS_DIR
  # One look at GitHub unless a test says otherwise, so a broken case fails fast.
  export REMOTE_SETUP_WAIT_SECONDS=0

  # gh: FAKE_RUNNER_NAMES (|-separated, default mac-one-1) are listed with
  # FAKE_RUNNER_STATUS, from poll FAKE_ONLINE_AT_POLL on.
  stub_cmd gh - <<'EOF'
case "$*" in
  "auth status") [ -z "${FAKE_GH_LOGGED_OUT:-}" ] || { echo "not logged in" >&2; exit 1; } ;;
  *registration-token* | *remove-token*)
    [ -z "${FAKE_MINT_FAIL:-}" ] || { echo "HTTP 403: Resource not accessible" >&2; exit 1; }
    echo "$FAKE_TOKEN" ;;
  *--paginate*)
    polls=$(( $(cat "$BATS_TEST_TMPDIR/polls" 2>/dev/null || echo 0) + 1 ))
    echo "$polls" >"$BATS_TEST_TMPDIR/polls"
    state="${FAKE_RUNNER_STATUS:-online}"
    [ "$polls" -ge "${FAKE_ONLINE_AT_POLL:-1}" ] || state=offline
    printf 'other-mac\tonline\tx\n'
    [ "$state" = absent ] && exit 0
    IFS='|' read -r -a names <<<"${FAKE_RUNNER_NAMES:-mac-one-1}"
    for name in "${names[@]}"; do printf '%s\t%s\tmacos-runner,self-hosted\n' "$name" "$state"; done ;;
  *) exit 1 ;;
esac
EOF
  # launchctl: a tart slot's agent counts as loaded from look
  # FAKE_SLOTS_LOADED_AT on (default the first; never with FAKE_SLOTS_UNLOADED).
  stub_cmd launchctl - <<'EOF'
case "$*" in
  *macos-runner.tart.slot*)
    [ -z "${FAKE_SLOTS_UNLOADED:-}" ] || exit 1
    looks=$(( $(cat "$BATS_TEST_TMPDIR/slot-looks" 2>/dev/null || echo 0) + 1 ))
    echo "$looks" >"$BATS_TEST_TMPDIR/slot-looks"
    [ "$looks" -ge "${FAKE_SLOTS_LOADED_AT:-1}" ] ;;
  *) [ -z "${FAKE_NO_GUI:-}" ] ;;
esac
EOF
  stub_cmd pnpm 'echo "$HOME/pnpm-store"'
  # uname: the machine is a Mac on Apple Silicon wherever the suite runs,
  # unless a test says otherwise (FAKE_UNAME_S, FAKE_UNAME_M; FAKE_UNAME_FAIL).
  stub_cmd uname '[ -z "${FAKE_UNAME_FAIL:-}" ] || exit 1
case "$1" in -m) echo "${FAKE_UNAME_M:-arm64}" ;; *) echo "${FAKE_UNAME_S:-Darwin}" ;; esac'
  stub_cmd scp '[ -z "${FAKE_SCP_FAIL:-}" ] || exit 1
case "$3" in *"${FAKE_SCP_FAIL_ON:-<none>}"*) exit 1 ;; esac
if [ -n "${FAKE_SCP_CORRUPT:-}" ]; then echo "not a tarball" >"$MAC_HOME/${3#*:}"; else cp "$2" "$MAC_HOME/${3#*:}"; fi'
  # ssh: log the call (the token masked, as it is never to land in a file,
  # and a token in an argument noted in $BASE/token-in-arguments) and its
  # stdin, then run the command on the "Mac", which, as sshd does, gets only
  # the LC_RUNNER_* (and the previous LC_MACOS_RUNNER_*) variables an -o
  # SendEnv= names.
  cat >"$BATS_TEST_TMPDIR/stub-bin/ssh" <<'EOF'
#!/bin/bash
call="$*"
printf '%s\n' "${call//$FAKE_TOKEN/<token>}" >>"$SSH_LOG"
case "$call" in *"$FAKE_TOKEN"*) echo "$call" >>"$BASE/token-in-arguments" ;; esac
[ -z "${FAKE_SSH_FAIL:-}" ] || exit 255
case "$call" in *"${FAKE_SSH_FAIL_ON:-<none>}"*) exit 255 ;; esac
for variable in LC_RUNNER_REGISTRATION_TOKEN LC_RUNNER_REMOVAL_TOKEN LC_MACOS_RUNNER_REGISTRATION_TOKEN \
  LC_MACOS_RUNNER_REMOVAL_TOKEN; do
  case " $call " in *" SendEnv=$variable "*) ;; *) unset "$variable" ;; esac
done
while [ "$#" -gt 0 ]; do
  case "$1" in -o) shift 2 ;; -*) shift ;; *) break ;; esac
done
shift
cd "$MAC_HOME" && HOME="$MAC_HOME" exec bash -c "$*"
EOF
  as_fakes "$BATS_TEST_TMPDIR/stub-bin/ssh"

  mkdir -p "$LAPTOP/scripts/runner/platform" "$LAPTOP/scripts/lib" "$LAPTOP/scripts/setup"
  echo 'echo the setup library' >"$LAPTOP/scripts/setup/lib.sh"
  cp "$SCRIPT" "$LAPTOP/scripts/runner/remote-setup.sh"
  # The platform layer the remote half asks about the services through, once shipped.
  cp "$REPO_ROOT/scripts/runner/lib.sh" "$LAPTOP/scripts/runner/lib.sh"
  cp "$REPO_ROOT/scripts/runner/platform/macos.sh" "$LAPTOP/scripts/runner/platform/macos.sh"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$LAPTOP/scripts/lib/common.sh"
  # The fake host-setup.sh: records its arguments and inputs (each token as
  # passed, wrong or unset), records the mode as the real one does, and in host
  # mode leaves RUNNER_COUNT registered runner directories and no others.
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
set -eu
# A token as the real one reads it: RUNNER_<KIND>_TOKEN or the LC_ one.
token() {
  local sent="LC_$1" value
  value="${!1-${!sent-}}"
  if [ -z "${!1+x}" ] && [ -z "${!sent+x}" ]; then echo unset; elif [ "$value" = "$FAKE_TOKEN" ]; then echo passed; else echo wrong; fi
}
printf 'args=%s\nurl=%s\nmode=%s\ncount=%s\nname=%s\nlabels=%s\ngroup=%s\nhome=%s\ntoken=%s\nremoval=%s\nxip=%s\nimage=%s\napp=%s\ninstallation=%s\nvm_cpu=%s\nvm_memory=%s\nno_android_e2e=%s\n' \
  "$*" "${RUNNER_URL-<unset>}" "${RUNNER_MODE-<unset>}" "${RUNNER_COUNT-<unset>}" "${RUNNER_NAME-<unset>}" \
  "${RUNNER_LABELS-<unset>}" "${RUNNER_GROUP-<unset>}" "${RUNNER_HOME-<unset>}" "$(token RUNNER_REGISTRATION_TOKEN)" \
  "$(token RUNNER_REMOVAL_TOKEN)" "${RUNNER_XCODE_XIP-<unset>}" "${RUNNER_IMAGE-<unset>}" "${RUNNER_APP_ID-<unset>}" \
  "${RUNNER_APP_INSTALLATION_ID-<unset>}" "${RUNNER_VM_CPU-<unset>}" "${RUNNER_VM_MEMORY_GB-<unset>}" \
  "${RUNNER_NO_ANDROID_E2E-<unset>}" >"$HOME/host-setup.record"
[ "${FAKE_HOST_SETUP_STATUS:-0}" = 0 ] || exit "$FAKE_HOST_SETUP_STATUS"
home="${RUNNER_HOME:-$HOME/actions-runners}"
case "$*" in
  --status) echo "the status host-setup printed"; exit 0 ;;
  --remove) rm -rf "$home" "$HOME/.macos-runner"; exit 0 ;;
esac
mkdir -p "$HOME/.macos-runner"
echo "$RUNNER_MODE" >"$HOME/.macos-runner/mode"
if [ "$RUNNER_MODE" = tart ]; then
  # As the real adapter and slots leave it: runner.env, and each slot's latest
  # registration, FAKE_REGISTER (default ok now; none writes none).
  tart="${RUNNER_HOME:-$HOME/macos-runner/tart}"
  count="${RUNNER_COUNT:-$(sed -n 's/^RUNNER_COUNT=//p' "$tart/runner.env" 2>/dev/null || true)}"
  mkdir -p "$tart/state"
  printf 'RUNNER_COUNT=%s\nRUNNER_NAME=%s\nRUNNER_LABELS=%s\n' "${count:-1}" "${RUNNER_NAME:-mac-one}" \
    "${RUNNER_LABELS:-macos-runner}" >"$tart/runner.env"
  [ -z "${FAKE_SLOT_WAITING:-}" ] || echo "$FAKE_SLOT_WAITING" >"$tart/state/slot1.waiting"
  for ((i = 1; i <= ${count:-1}; i++)); do
    case "${FAKE_REGISTER:-}" in
      none) rm -f "$tart/state/slot$i.last-register" ;;
      '') echo "ok $(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$tart/state/slot$i.last-register" ;;
      *) echo "$FAKE_REGISTER" >"$tart/state/slot$i.last-register" ;;
    esac
    # Its runner started (FAKE_READY: default now; none writes none), and its
    # latest outcome, FAKE_LAST, when set.
    case "${FAKE_READY:-}" in
      none) rm -f "$tart/state/slot$i.ready" ;;
      '') echo "ready $(date -u +%Y-%m-%dT%H:%M:%SZ) slot$i-1" >"$tart/state/slot$i.ready" ;;
      *) echo "$FAKE_READY" >"$tart/state/slot$i.ready" ;;
    esac
    [ -z "${FAKE_LAST:-}" ] || echo "$FAKE_LAST" >"$tart/state/slot$i.last"
  done
  exit 0
fi
[ "$RUNNER_MODE" = host ] || exit 0
count="${RUNNER_COUNT:-1}"
for ((i = 1; i <= count; i++)); do
  mkdir -p "$home/$i"
  [ -f "$home/$i/.runner" ] ||
    printf '\357\273\277{\n  "agentId": 7,\n  "agentName": "%s",\n  "poolId": 1\n}\n' "${RUNNER_NAME:-mac-one}-$i" >"$home/$i/.runner"
  printf '%s/Library/LaunchAgents/actions.runner.example.%s.plist\n' "$HOME" "${RUNNER_NAME:-mac-one}-$i" >"$home/$i/.service"
done
for dir in "$home"/*; do
  case "${dir##*/}" in *[!0-9]*) continue ;; esac
  [ "${dir##*/}" -le "$count" ] || rm -rf "$dir"
done
EOF
  git -C "$LAPTOP" init -q
  git -C "$LAPTOP" add -A
  git -C "$LAPTOP" commit -q -m "first commit"
}

laptop_setup() { run bash "$LAPTOP/scripts/runner/remote-setup.sh" "$@" </dev/null; }
# The version a run from the laptop's checkout ships: its short commit, as git
# describe names it with no tag.
laptop_version() { git -C "$LAPTOP" rev-parse --short HEAD; }
# The version directories on the Mac, sorted, each followed by a space.
versions() { find "$MAC_HOME/macos-runner" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -exec basename {} \; | sort | tr '\n' ' '; }
record() { sed -n "s/^$1=//p" "$MAC_HOME/host-setup.record"; }
# mac_runners N [MODE]: N registered runners on the Mac, set up in MODE (host).
mac_runners() {
  local index
  for ((index = 1; index <= $1; index++)); do
    mkdir -p "$MAC_HOME/actions-runners/$index"
    printf '{"agentName":"mac-one-%s"}\n' "$index" >"$MAC_HOME/actions-runners/$index/.runner"
  done
  mkdir -p "$MAC_HOME/.macos-runner"
  echo "${2:-host}" >"$MAC_HOME/.macos-runner/mode"
}
# without COMMAND - print PATH with every COMMAND taken off it: the fakes'
# directory keeps its other fakes, and a directory that also holds a real
# COMMAND is replaced by links to everything in it but that.
without() {
  local dir entry kept="" shadow="$BASE/without-$1" dirs
  mkdir -p "$shadow"
  IFS=: read -r -a dirs <<<"$PATH"
  for dir in "${dirs[@]}"; do
    if [ "$dir" = "$BATS_TEST_TMPDIR/stub-bin" ] || [ ! -e "$dir/$1" ]; then
      kept="${kept:+$kept:}$dir"
      continue
    fi
    for entry in "$dir"/*; do
      [ "${entry##*/}" = "$1" ] || [ -e "$shadow/${entry##*/}" ] || ln -s "$entry" "$shadow/${entry##*/}"
    done
    kept="${kept:+$kept:}$shadow"
  done
  printf '%s\n' "$kept"
}
# no_command COMMAND - take the fake COMMAND away and print a PATH where no
# COMMAND is found.
no_command() {
  rm -f "$BATS_TEST_TMPDIR/stub-bin/$1"
  local path
  path="$(without "$1")"
  # Asked of a fresh shell: this one has hashed where a COMMAND it ran was.
  if PATH="$path" bash -c 'command -v "$1"' _ "$1" >/dev/null; then
    echo "$1 is still on PATH: $(PATH="$path" bash -c 'command -v "$1"' _ "$1")" >&2
    return 1
  fi
  printf '%s\n' "$path"
}
no_gh() { no_command gh; }
# shipped: runner files on the Mac, as a first setup leaves them.
shipped() {
  mkdir -p "$MAC_HOME/macos-runner/1.2.3"
  cp -R "$LAPTOP/scripts/." "$MAC_HOME/macos-runner/1.2.3/"
  ln -s 1.2.3 "$MAC_HOME/macos-runner/current"
}
# linux_machine: the machine answers as an x86_64 Linux whose /dev/kvm works:
# the device is a file under $BASE (PLATFORM_KVM_DEVICE), the kernel's KVM a
# directory under a sys directory of its own (PLATFORM_SYS_DIR), and sudo -n opens it unless
# FAKE_SUDO_FAIL. The laptop's tree gets a stand-in platform/linux.sh whose
# services are FAKE_LINUX_SERVICE_STATE (default running), as the remote half
# asks it once the files are shipped; Task 9 writes the real one. RUNNER_HOME
# is the fake machine's actions-runners, absolute, in place of Linux's
# default, /opt/actions-runners, which is this machine's own.
linux_machine() {
  export REMOTE_SETUP_PLATFORM=linux FAKE_UNAME_S=Linux FAKE_UNAME_M=x86_64 RUNNER_HOME="$MAC_HOME/actions-runners"
  export PLATFORM_KVM_DEVICE="$BASE/dev/kvm" PLATFORM_SYS_DIR="$BASE/sys"
  mkdir -p "$BASE/dev" "$PLATFORM_SYS_DIR/module/kvm"
  : >"$PLATFORM_KVM_DEVICE"
  stub_cmd sudo '[ -z "${FAKE_SUDO_FAIL:-}" ] || { echo "sudo: a password is required" >&2; exit 1; }'
  cat >"$LAPTOP/scripts/runner/platform/linux.sh" <<'LAYER'
# shellcheck shell=bash
platform_service_name() { printf 'actions.runner.runners-%s.service\n' "${1##*/}"; }
platform_service_state() { echo "${FAKE_LINUX_SERVICE_STATE:-running}"; }
LAYER
}

@test "no HOST is a usage error" {
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no HOST given" || fail "output: $output"
  contains "$output" "remote-setup.sh HOST --status" || fail "no usage: $output"
}

@test "a bad URL is refused, naming the accepted forms" {
  local bad
  for bad in http://github.com/owner https://gitlab.com/owner https://github.com/owner/repository/extra "https://github.com/a b"; do
    run bash "$SCRIPT" mac "$bad"
    [ "$status" -eq 1 ] || fail "$bad: exited $status: $output"
    contains "$output" "https://github.com/<owner> (an organisation) or https://github.com/<owner>/<repository>" ||
      fail "$bad: output: $output"
  done
}

@test "an unknown flag, a flag without a value, two actions and too many arguments are refused" {
  run bash "$SCRIPT" mac https://github.com/example-owner --boot
  { [ "$status" -eq 1 ] && contains "$output" "unknown argument: --boot"; } || fail "unknown flag: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --labels
  { [ "$status" -eq 1 ] && contains "$output" "--labels needs a value"; } || fail "no value: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --status --remove
  { [ "$status" -eq 1 ] && contains "$output" "do not go together"; } || fail "two actions: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner extra
  { [ "$status" -eq 1 ] && contains "$output" "too many arguments: mac https://github.com/example-owner extra"; } ||
    fail "too many: $status $output"
}

@test "a --mode other than host or tart, and a --runners that is not a count, are refused" {
  run bash "$SCRIPT" mac https://github.com/example-owner --mode cloud
  { [ "$status" -eq 1 ] && contains "$output" "--mode must be host or tart (got 'cloud')"; } || fail "mode: $status $output"
  local bad
  for bad in 0 two 03 -1; do
    run bash "$SCRIPT" mac https://github.com/example-owner --runners "$bad"
    { [ "$status" -eq 1 ] && contains "$output" "--runners must be a whole number, at least 1 (got '$bad')"; } ||
      fail "runners $bad: $status $output"
    run bash "$SCRIPT" mac https://github.com/example-owner --mode tart --vm-cpus "$bad"
    { [ "$status" -eq 1 ] && contains "$output" "--vm-cpus must be a whole number, at least 1 (got '$bad')"; } ||
      fail "vm-cpus $bad: $status $output"
    run bash "$SCRIPT" mac https://github.com/example-owner --mode tart --vm-memory-gb "$bad"
    { [ "$status" -eq 1 ] && contains "$output" "--vm-memory-gb must be a whole number of GB, at least 1 (got '$bad')"; } ||
      fail "vm-memory-gb $bad: $status $output"
  done
}

@test "--vm-cpus and --vm-memory-gb are passed on in tart mode, and only when given" {
  export FAKE_GH_LOGGED_OUT=1
  laptop_setup mac https://github.com/example-owner --mode tart --vm-cpus 4 --vm-memory-gb 10
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record vm_cpu)" = 4 ] && [ "$(record vm_memory)" = 10 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  laptop_setup mac https://github.com/example-owner --vm-memory-gb 12
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record vm_cpu)" = "<unset>" ] && [ "$(record vm_memory)" = 12 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record vm_cpu)" = "<unset>" ] && [ "$(record vm_memory)" = "<unset>" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
}

@test "--vm-cpus and --vm-memory-gb are refused outside tart mode, and with --status or --remove" {
  laptop_setup mac https://github.com/example-owner --mode host --vm-cpus 4
  { [ "$status" -eq 1 ] && contains "$output" "--vm-cpus and --vm-memory-gb size the tart virtual machines; they go with --mode tart, not host mode"; } ||
    fail "host mode: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
  # A Mac set up in host mode, with no --mode: still host.
  mac_runners 1
  laptop_setup mac https://github.com/example-owner --vm-memory-gb 8
  { [ "$status" -eq 1 ] && contains "$output" "not host mode"; } || fail "kept host mode: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
  run bash "$SCRIPT" mac --status --vm-cpus 4
  { [ "$status" -eq 1 ] && contains "$output" "size the tart virtual machines at setup, not with --status"; } ||
    fail "status: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --remove --vm-memory-gb 8
  { [ "$status" -eq 1 ] && contains "$output" "size the tart virtual machines at setup, not with --remove"; } ||
    fail "remove: $status $output"
}

@test "--remove and setup without a URL are refused" {
  run bash "$SCRIPT" mac --remove
  { [ "$status" -eq 1 ] && contains "$output" "no URL given"; } || fail "remove: $status $output"
  run bash "$SCRIPT" mac
  { [ "$status" -eq 1 ] && contains "$output" "no URL given"; } || fail "setup: $status $output"
}

@test "the usage names the command it was run as" {
  REMOTE_SETUP_COMMAND=setup-macos-runner run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  { contains "$output" "setup-macos-runner HOST URL [--mode M] [--runners N]" && contains "$output" "setup-macos-runner HOST --status"; } ||
    fail "usage: $output"
  not_contains "$output" "remote-setup.sh" || fail "usage: $output"
}

@test "a malformed REMOTE_SETUP_WAIT_SECONDS or an absolute REMOTE_RUNNER_HOME is refused" {
  REMOTE_SETUP_WAIT_SECONDS=soon run bash "$SCRIPT" mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_SETUP_WAIT_SECONDS"; } || fail "wait: $status $output"
  REMOTE_RUNNER_HOME=/opt/runner run bash "$SCRIPT" mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_RUNNER_HOME must be a path relative to the Mac's home (got '/opt/runner')"; } ||
    fail "absolute: $status $output"
}

@test "a checkout git cannot describe, or a package.json without a version, is refused before anything is shipped" {
  local plain="$BASE/plain"
  mkdir -p "$plain"
  cp -R "$LAPTOP/scripts/." "$plain/"
  GIT_CEILING_DIRECTORIES="$BASE" run bash "$plain/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  { [ "$status" -eq 1 ] && contains "$output" "git describe could not name a version for $plain"; } || fail "git: $status $output"
  echo '{ "name": "app-tooling" }' >"$plain/package.json"
  run bash "$plain/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  { [ "$status" -eq 1 ] && contains "$output" "no version in $plain/package.json"; } || fail "package: $status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "host mode with gh not logged in, or with no gh, is refused with the fix before anything is shipped" {
  FAKE_GH_LOGGED_OUT=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "run gh auth login" || fail "output: $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
  local path
  path="$(no_gh)" || fail "could not take gh off PATH"
  PATH="$path" laptop_setup mac https://github.com/example-owner --mode host
  { [ "$status" -eq 1 ] && contains "$output" "missing command: gh"; } || fail "no gh: $status $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  mac_runners 1
  PATH="$path" run bash "$SCRIPT" mac https://github.com/example-owner --remove
  { [ "$status" -eq 1 ] && contains "$output" "missing command: gh"; } || fail "remove without gh: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "the first run unpacks the files, mints a token, runs host-setup in host mode and finds the runner online" {
  laptop_setup mac https://github.com/example-owner/
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local version
  version="$(laptop_version)"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$version" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
  local file
  for file in runner/remote-setup.sh runner/host-setup.sh lib/common.sh setup/lib.sh; do
    cmp -s "$MAC_HOME/macos-runner/$version/$file" "$LAPTOP/scripts/$file" || fail "$file was not shipped"
  done
  [ -z "$(find "$MAC_HOME/macos-runner/" -name '._*' -o -name '.unpack.*')" ] || fail "left over: $(ls -A "$MAC_HOME/macos-runner")"
  [ ! -e "$MAC_HOME/macos-runner.tar.gz" ] || fail "the tarball was left on the Mac"
  contains "$output" "Shipped $version to mac:~/macos-runner/$version" || fail "no version line: $output"
  contains "$output" "as they are on disk, uncommitted changes included" || fail "no checkout note: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/registration-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" remove-token || fail "minted a removal token: $(stub_calls gh)"
  stub_calls gh | grep -q '^api --paginate orgs/example-owner/actions/runners ' || fail "gh calls: $(stub_calls gh)"
  [ "$(record url)" = https://github.com/example-owner ] || fail "url: $(record url)"
  [ "$(record token)" = passed ] && [ "$(record removal)" = unset ] || fail "tokens: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record mode)" = host ] && [ "$(record count)" = 1 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  { [ "$(record name)" = "<unset>" ] && [ "$(record home)" = "<unset>" ] && [ "$(record args)" = "" ]; } ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q '^-o SendEnv=LC_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_MACOS_RUNNER_REGISTRATION_TOKEN -t mac cd "$HOME"/macos-runner/current && env RUNNER_URL=.* bash runner/host-setup.sh$' "$SSH_LOG" ||
    fail "ssh calls: $(cat "$SSH_LOG")"
  stub_calls launchctl | grep -qx "print gui/$(id -u)/actions.runner.example.mac-one-1" || fail "launchctl: $(stub_calls launchctl)"
  { contains "$output" "runner   mac-one-1  online  macos-runner,self-hosted" && contains "$output" "mode     host" &&
    contains "$output" "version  $version"; } || fail "summary: $output"
  not_contains "$output" "not running in the logged-in screen session" || fail "warned: $output"
  local group
  for group in "Ship the runner files" "Set up the runners on mac" "Verify the runners"; do
    traced "$output" "$group" || fail "no timed group $group: $output"
  done
}

@test "an update unpacks a new version, repoints current, keeps two versions and mints no token" {
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local first second third
  first="$(laptop_version)"
  touch -t 202601010000 "$MAC_HOME/macos-runner/$first"
  git -C "$LAPTOP" commit -q --allow-empty -m "second commit"
  second="$(laptop_version)"
  : >"$(stub_log gh)"
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$second" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$(printf '%s\n' "$first" "$second" | sort | tr '\n' ' ')" ] || fail "versions: $(versions)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  [ "$(record token)" = unset ] || fail "token: $(record token)"
  [ "$(record args)" = --yes ] || fail "args: $(record args)"
  touch -t 202601020000 "$MAC_HOME/macos-runner/$second"
  echo "echo changed" >"$LAPTOP/scripts/setup/lib.sh"
  third="$(laptop_version)-dirty"
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "third run exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$third" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(cat "$MAC_HOME/macos-runner/$third/setup/lib.sh")" = "echo changed" ] || fail "the uncommitted change was not shipped"
  [ "$(versions)" = "$(printf '%s\n' "$second" "$third" | sort | tr '\n' ' ')" ] || fail "versions: $(versions)"
  contains "$output" "removed $first" || fail "no pruning line: $output"
}

@test "the prune leaves what is not a version alone: the tart runners and the Xcode archive" {
  mkdir -p "$MAC_HOME/macos-runner/tart" "$MAC_HOME/macos-runner/xcode" "$MAC_HOME/macos-runner/old-1/runner" "$MAC_HOME/macos-runner/old-2/runner"
  touch "$MAC_HOME/macos-runner/old-1/runner/host-setup.sh" "$MAC_HOME/macos-runner/old-2/runner/host-setup.sh"
  touch -t 202001010000 "$MAC_HOME/macos-runner/tart" "$MAC_HOME/macos-runner/xcode" "$MAC_HOME/macos-runner/old-1"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -d "$MAC_HOME/macos-runner/tart" ] && [ -d "$MAC_HOME/macos-runner/xcode" ] || fail "pruned what is not a version: $(versions)"
  [ ! -e "$MAC_HOME/macos-runner/old-1" ] && [ -d "$MAC_HOME/macos-runner/old-2" ] || fail "versions: $(versions)"
}

@test "from the installed package the version is the package's, and git is not needed" {
  local package="$BASE/package"
  mkdir -p "$package"
  cp -R "$LAPTOP/scripts/." "$package/"
  printf '{\n  "name": "app-tooling",\n  "version": "9.8.7",\n  "type": "module"\n}\n' >"$package/package.json"
  stub_cmd git 'exit 1'
  run bash "$package/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = 9.8.7 ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ -f "$MAC_HOME/macos-runner/9.8.7/runner/host-setup.sh" ] || fail "nothing unpacked"
  [ ! -e "$MAC_HOME/macos-runner/9.8.7/package.json" ] || fail "package.json was shipped"
  { contains "$output" "Shipped 9.8.7 to mac:~/macos-runner/9.8.7" && contains "$output" "version  9.8.7"; } || fail "output: $output"
  not_contains "$output" "uncommitted changes included" || fail "a checkout note from the package: $output"
  [ -z "$(stub_calls git)" ] || fail "git ran: $(stub_calls git)"
}

@test "a re-run of the same version replaces its files" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local version
  version="$(laptop_version)"
  echo stale >"$MAC_HOME/macos-runner/$version/stale"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ ! -e "$MAC_HOME/macos-runner/$version/stale" ] || fail "the old files were kept"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
}

@test "a failed unpack leaves current and the versions as they were, and nothing half-written" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local version
  version="$(laptop_version)"
  git -C "$LAPTOP" commit -q --allow-empty -m "second commit"
  FAKE_SCP_CORRUPT=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not unpack the runner files into ~/macos-runner/$(laptop_version) on mac" || fail "output: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$version" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
  [ -z "$(find "$MAC_HOME/macos-runner/" -name '.unpack.*')" ] || fail "left over: $(ls -A "$MAC_HOME/macos-runner")"
  [ ! -e "$MAC_HOME/macos-runner.tar.gz" ] || fail "the tarball was left on the Mac"
}

@test "a failed prune is a warning, and the setup still succeeds" {
  FAKE_SSH_FAIL_ON=prune laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::could not delete the runner files older than the newest 2 versions in ~/macos-runner on mac" ||
    fail "no warning: $output"
  contains "$output" "mac-one-1  online" || fail "summary: $output"
}

@test "reading the runners' state failing stops the setup before host-setup runs" {
  FAKE_SSH_FAIL_ON=facts laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the runners' state on mac over ssh" || fail "output: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "a repository URL uses the repository's API paths" {
  laptop_setup mac https://github.com/example-owner/example-repository
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -q '^api -X POST repos/example-owner/example-repository/actions/runners/registration-token ' ||
    fail "gh calls: $(stub_calls gh)"
  stub_calls gh | grep -q '^api --paginate repos/example-owner/example-repository/actions/runners ' ||
    fail "gh calls: $(stub_calls gh)"
  [ "$(record url)" = https://github.com/example-owner/example-repository ] || fail "url: $(record url)"
}

@test "a failed token mint names the permission it needs" {
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "it needs an owner of the organisation example-owner, and a gh login with the admin:org scope (gh auth refresh -h github.com -s admin:org)"; } ||
    fail "organisation: $status $output"
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner/example-repository
  { [ "$status" -eq 1 ] && contains "$output" "it needs admin rights on the repository example-owner/example-repository" &&
    not_contains "$output" "admin:org"; } ||
    fail "repository: $status $output"
  mac_runners 2
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner --runners 1
  { [ "$status" -eq 1 ] && contains "$output" "could not mint a removal token for https://github.com/example-owner, to unregister the runners past 1"; } ||
    fail "removal: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "--runners 3 sets up three runners and waits for every one of them" {
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-2|mac-one-3" laptop_setup mac https://github.com/example-owner --runners 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 3 ] && [ "$(record token)" = passed ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  local index
  for index in 1 2 3; do
    contains "$output" "runner   mac-one-$index  online" || fail "summary: $output"
  done
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-3" laptop_setup mac https://github.com/example-owner --runners 3
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "runner   mac-one-2  not found" || fail "summary: $output"
  contains "$output" "::warning::mac-one-2 not online on https://github.com/example-owner after 0s" || fail "output: $output"
}

@test "without --runners the Mac keeps its count, and fewer than it has mints a removal token alone" {
  mac_runners 3
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-2|mac-one-3" laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 3 ] || fail "count: $(record count)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  laptop_setup mac https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 1 ] && [ "$(record removal)" = passed ] && [ "$(record token)" = unset ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/remove-token --jq .token' || fail "gh: $(stub_calls gh)"
  [ ! -e "$MAC_HOME/actions-runners/2" ] || fail "the fake host-setup kept runner 2"
}

@test "the tokens reach the Mac only as the LC_ variables ssh sends, never in an argument" {
  mac_runners 2
  rm "$MAC_HOME/actions-runners/1/.runner"
  laptop_setup mac https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record token)" = passed ] && [ "$(record removal)" = passed ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ ! -e "$BASE/token-in-arguments" ] || fail "a token was an argument to ssh: $(cat "$BASE/token-in-arguments")"
  grep -q -- "-o SendEnv=LC_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_MACOS_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_RUNNER_REMOVAL_TOKEN -o SendEnv=LC_MACOS_RUNNER_REMOVAL_TOKEN -t mac" "$SSH_LOG" ||
    fail "ssh: $(cat "$SSH_LOG")"
  # Not exported to the rest of the run: only the one ssh carries them.
  ! grep -q "SendEnv" <(grep -v -- "-t mac" "$SSH_LOG") || fail "another ssh sent a token: $(cat "$SSH_LOG")"
  laptop_setup mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record removal)" = passed ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ ! -e "$BASE/token-in-arguments" ] || fail "a token was an argument to ssh: $(cat "$BASE/token-in-arguments")"
}

@test "the tokens are in no file and not on stdout" {
  mac_runners 2
  rm "$MAC_HOME/actions-runners/1/.runner"
  laptop_setup mac https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record token)" = passed ] && [ "$(record removal)" = passed ] || fail "the tokens did not reach host-setup"
  not_contains "$output" "$FAKE_TOKEN" || fail "a token is in the output"
  local files
  files="$(grep -rl -- "$FAKE_TOKEN" "$BATS_TEST_TMPDIR" 2>/dev/null || true)"
  [ -z "$files" ] || fail "a token is in: $files"
}

@test "values with spaces, quotes and dollar signs reach host-setup as they were" {
  export FAKE_RUNNER_NAMES="mac one's-1"
  RUNNER_HOME="my runners" laptop_setup mac https://github.com/example-owner \
    --name "mac one's" --labels 'macos "big",arm $HOME' --group 'group `x` $(y)'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record name)" = "mac one's" ] || fail "name: $(record name)"
  [ "$(record labels)" = 'macos "big",arm $HOME' ] || fail "labels: $(record labels)"
  [ "$(record group)" = 'group `x` $(y)' ] || fail "group: $(record group)"
  [ "$(record home)" = "$MAC_HOME/my runners" ] || fail "home: $(record home)"
  contains "$output" "runner   mac one's-1  online" || fail "summary: $output"
  # A second run reads .runner from that directory, so it mints nothing.
  : >"$(stub_log gh)"
  RUNNER_HOME="my runners" laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  not_contains "$(stub_calls gh)" registration-token || fail "minted a token: $(stub_calls gh)"
}

@test "an absolute RUNNER_HOME and a nested REMOTE_RUNNER_HOME are used as given" {
  mkdir -p "$MAC_HOME/work"
  RUNNER_HOME="$MAC_HOME/elsewhere" REMOTE_RUNNER_HOME=work/runner laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(readlink "$MAC_HOME/work/runner/current")" = "$(laptop_version)" ] || fail "no runner files in work/runner"
  [ "$(record home)" = "$MAC_HOME/elsewhere" ] || fail "home: $(record home)"
  [ -f "$MAC_HOME/elsewhere/1/.runner" ] || fail "no runner in the absolute RUNNER_HOME"
}

@test "another mode than the one the Mac is set up in is refused before host-setup runs" {
  mac_runners 1 tart
  laptop_setup mac https://github.com/example-owner --mode host
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "mac is set up in tart mode; remove it first (remote-setup.sh mac https://github.com/example-owner --remove), then set up host" ||
    fail "output: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "tart mode mints no token, passes its settings on, verifies the slots and without a gh login skips GitHub" {
  export FAKE_GH_LOGGED_OUT=1
  RUNNER_XCODE_XIP=/Users/Shared/Xcode_26.1.xip RUNNER_IMAGE=macos-runner-26.1 RUNNER_APP_ID=12 RUNNER_APP_INSTALLATION_ID=34 \
    laptop_setup mac https://github.com/example-owner --mode tart --runners 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record mode)" = tart ] && [ "$(record count)" = 2 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record token)" = unset ] && [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record xip)" = /Users/Shared/Xcode_26.1.xip ] || fail "xip: $(record xip)"
  [ "$(record image)" = macos-runner-26.1 ] && [ "$(record app)" = 12 ] && [ "$(record installation)" = 34 ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" paginate || fail "looked for runners on GitHub: $(stub_calls gh)"
  { contains "$output" "mode     tart" && contains "$output" "remote-setup.sh mac --status"; } || fail "summary: $output"
  local slot
  for slot in 1 2; do
    contains "$output" "slot     $slot  registered at " || fail "slot $slot: $output"
  done
  contains "$output" "waiting for a job or running one" || fail "summary: $output"
  contains "$output" "github   check skipped: no gh login (tart mode does not need one)" || fail "no skip line: $output"
  traced "$output" "Verify the slots" || fail "the verification was not timed: $output"
  # The Mac now records tart, so a run without --mode stays in it.
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record mode)" = tart ] && [ "$(record count)" = "<unset>" ] && [ "$(record xip)" = "<unset>" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
}

@test "no temporary directory on the laptop stops the run before anything is shipped" {
  stub_cmd mktemp '[ "$*" != "-d" ] || exit 1
exec /usr/bin/mktemp "$@"'
  laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create a temporary directory" || fail "output: $output"
  [ -z "$(stub_calls scp)" ] || fail "scp ran: $(stub_calls scp)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "tart mode stops when the size of the Xcode archive cannot be read" {
  local xip="$BASE/Xcode_26.1.xip"
  printf 'an Xcode archive\n' >"$xip"
  stub_cmd wc 'exit 1'
  RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the size of $xip" || fail "output: $output"
  [ ! -e "$MAC_HOME/macos-runner/xcode/Xcode_26.1.xip" ] || fail "the archive was copied"
}

@test "tart mode copies an Xcode archive on the laptop to the Mac once, and stops when it cannot" {
  local xip="$BASE/Xcode_26.1.xip"
  printf 'an Xcode archive\n' >"$xip"
  RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  cmp -s "$xip" "$MAC_HOME/macos-runner/xcode/Xcode_26.1.xip" || fail "the archive was not copied"
  [ "$(record xip)" = "$MAC_HOME/macos-runner/xcode/Xcode_26.1.xip" ] || fail "xip: $(record xip)"
  traced "$output" "Copy the Xcode archive to mac" || fail "the copy was not timed: $output"
  : >"$(stub_log scp)"
  RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$(stub_calls scp)" Xcode || fail "copied again: $(stub_calls scp)"
  contains "$output" "not copying it again" || fail "output: $output"
  /bin/rm -rf "$MAC_HOME/macos-runner/xcode"
  FAKE_SCP_FAIL_ON=xcode/ RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not copy $xip to mac" || fail "output: $output"
  FAKE_SSH_FAIL_ON=mkdir RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create ~/macos-runner/xcode on mac" || fail "output: $output"
  FAKE_SSH_FAIL_ON=" size " RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not ask mac about ~/macos-runner/xcode/Xcode_26.1.xip" || fail "output: $output"
}

@test "host-setup failing propagates its exit status" {
  FAKE_HOST_SETUP_STATUS=3 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 3 ] || fail "exited $status: $output"
  contains "$output" "the setup on mac failed above (exit 3)" || fail "output: $output"
  not_contains "$output" "Verify the runners" || fail "verified anyway: $output"
}

@test "packing, scp or ssh failing while shipping stops the run" {
  stub_cmd tar 'exit 1'
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not pack runner/, lib/ and setup/ of $LAPTOP/scripts"; } || fail "tar: $status $output"
  rm "$BATS_TEST_TMPDIR/stub-bin/tar"
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not copy the runner files to mac"; } || fail "scp: $status $output"
  FAKE_SSH_FAIL_ON=" ship " laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not unpack the runner files into ~/macos-runner/"; } || fail "ssh: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "a service outside the GUI session is a warning with the fix, and exits 0" {
  FAKE_NO_GUI=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the service of mac-one-1 (actions.runner.example.mac-one-1) is not running in the logged-in screen session on mac" ||
    fail "no warning: $output"
  { contains "$output" "Reboot the Mac" && contains "$output" "cd ~/actions-runners/1 && ./svc.sh stop && ./svc.sh start"; } ||
    fail "no fix: $output"
}

@test "a runner whose .runner repeats agentName on thousands of lines is still named from the first" {
  mac_runners 1
  awk 'BEGIN { for (i = 0; i < 20000; i++) print "{\"agentName\":\"mac-one-1\"}" }' >"$MAC_HOME/actions-runners/1/.runner"
  FAKE_NO_GUI=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the service of mac-one-1 (actions.runner.example.mac-one-1) is not running in the logged-in screen session on mac" ||
    fail "no warning naming the runner: $output"
}

@test "a runner that comes online after a poll is found" {
  FAKE_ONLINE_AT_POLL=2 REMOTE_SETUP_WAIT_SECONDS=5 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" = 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "mac-one-1  online" || fail "summary: $output"
}

@test "a runner that never comes online exits 1 after the wait, pointing at the logs" {
  # Three seconds, not one: the first poll alone can cross a one-second
  # deadline on a loaded machine, and then there is no second.
  FAKE_RUNNER_STATUS=offline REMOTE_SETUP_WAIT_SECONDS=3 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" -ge 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "runner   mac-one-1  offline" || fail "summary: $output"
  { contains "$output" "mac-one-1 not online on https://github.com/example-owner after 3s" &&
    contains "$output" "~/Library/Logs/actions.runner.*/ on mac"; } || fail "no hint: $output"
  FAKE_RUNNER_STATUS=absent laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "runner   mac-one-1  not found"; } || fail "absent: $status $output"
  stub_cmd gh 'case "$*" in "auth status") exit 0 ;; *) exit 1 ;; esac'
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "the runners not online"; } || fail "no listing: $status $output"
}

@test "a runner with no name in .runner after setup is fatal" {
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
mkdir -p "$HOME/actions-runners/1" && echo '{}' >"$HOME/actions-runners/1/.runner"
EOF
  git -C "$LAPTOP" commit -q -am "host-setup that registers nothing"
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "no agentName in actions-runners/1/.runner on mac; host-setup.sh did not register runner 1"; } ||
    fail "$status $output"
}

@test "the local temporary directory is removed, on success and on failure" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind: $(ls -A "$TMPDIR")"
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind after a failure: $(ls -A "$TMPDIR")"
}

@test "--status prints the active version and what host-setup.sh --status prints, with no gh needed" {
  shipped
  RUNNER_HOME="my runners" run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "version:  1.2.3" || fail "version: $output"
  contains "$output" "the status host-setup printed" || fail "status: $output"
  [ "$(record args)" = --status ] && [ "$(record home)" = "$MAC_HOME/my runners" ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" "api" || fail "gh was called: $(stub_calls gh)"
  run bash "$SCRIPT" mac --status
  [ "$(record home)" = "<unset>" ] || fail "home: $(record home)"
  local path
  path="$(no_gh)" || fail "could not take gh off PATH"
  PATH="$path" run bash "$SCRIPT" mac --status
  { [ "$status" -eq 0 ] && contains "$output" "the status host-setup printed"; } || fail "without gh: $status $output"
}

@test "--status on a Mac with nothing set up says so, and exits 0" {
  run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "no runner files at $MAC_HOME/macos-runner/current" || fail "version: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "--status fails only when ssh does" {
  FAKE_SSH_FAIL=1 run bash "$SCRIPT" mac --status
  { [ "$status" -eq 1 ] && contains "$output" "could not read the runners' state on mac over ssh"; } || fail "$status $output"
}

@test "--remove in host mode passes a removal token to host-setup.sh --remove, in a terminal" {
  shipped
  mac_runners 2
  RUNNER_HOME="$MAC_HOME/actions-runners" run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/remove-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  [ "$(record args)" = --remove ] && [ "$(record removal)" = passed ] && [ "$(record home)" = "$MAC_HOME/actions-runners" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q '^-o SendEnv=LC_RUNNER_REMOVAL_TOKEN -o SendEnv=LC_MACOS_RUNNER_REMOVAL_TOKEN -t mac ' "$SSH_LOG" || fail "no terminal: $(cat "$SSH_LOG")"
  contains "$output" "Removed the runners of https://github.com/example-owner from mac." || fail "output: $output"
  contains "$output" "The runner files (~/macos-runner) and the toolchain stay on the Mac." || fail "output: $output"
  not_contains "$output" "$FAKE_TOKEN" || fail "the token is in the output"
}

@test "--remove reaches a Mac still on the previous runner files, whose host-setup.sh reads only LC_MACOS_RUNNER_*" {
  shipped
  mac_runners 1
  # As the runner files before the platform layer read the token: only under
  # its old name. --remove ships nothing, so this is the host-setup.sh it runs.
  cat >"$MAC_HOME/macos-runner/1.2.3/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
if [ "${LC_MACOS_RUNNER_REMOVAL_TOKEN:-}" = "$FAKE_TOKEN" ]; then echo passed; else echo unset; fi >"$HOME/old-removal.record"
rm -rf "$HOME/actions-runners" "$HOME/.macos-runner"
EOF
  run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$MAC_HOME/old-removal.record")" = passed ] || fail "the old host-setup.sh got no token: $(cat "$SSH_LOG")"
  [ ! -e "$BASE/token-in-arguments" ] || fail "a token was an argument to ssh: $(cat "$BASE/token-in-arguments")"
}

@test "--remove in tart mode mints no token" {
  shipped
  mac_runners 0 tart
  run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
}

@test "--remove in host mode with no runner registered mints no token and needs no gh login" {
  shipped
  mkdir -p "$MAC_HOME/actions-runners/1" "$MAC_HOME/.macos-runner"
  echo host >"$MAC_HOME/.macos-runner/mode"
  FAKE_GH_LOGGED_OUT=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh 2>/dev/null || true)" token || fail "minted a token: $(stub_calls gh)"
}

@test "--remove fails with host-setup.sh's status" {
  shipped
  FAKE_HOST_SETUP_STATUS=4 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 4 ] || fail "exited $status: $output"
  contains "$output" "removing the runners on mac failed above (exit 4)" || fail "output: $output"
}

@test "--remove stops when the removal token cannot be minted or gh is not logged in" {
  shipped
  mac_runners 1
  FAKE_MINT_FAIL=1 run bash "$SCRIPT" mac https://github.com/example-owner/example-repository --remove
  { [ "$status" -eq 1 ] && contains "$output" "could not mint a removal token" &&
    contains "$output" "admin rights on the repository example-owner/example-repository"; } || fail "mint: $status $output"
  FAKE_GH_LOGGED_OUT=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  { [ "$status" -eq 1 ] && contains "$output" "run gh auth login"; } || fail "login: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "tart setup and --remove succeed with no gh on PATH at all" {
  local path
  path="$(no_gh)" || fail "could not take gh off PATH"
  PATH="$path" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "setup exited $status: $output"
  { contains "$output" "slot     1  registered at " && contains "$output" "github   check skipped: no gh login"; } ||
    fail "summary: $output"
  [ "$(record mode)" = tart ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  PATH="$path" run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "remove exited $status: $output"
  [ "$(record args)" = --remove ] && [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  contains "$output" "Removed the runners of https://github.com/example-owner from mac." || fail "output: $output"
}

# A slot clones, boots, connects to and mounts its virtual machine before it
# counts, which a 60-second wait sized for a registration alone cut short.
@test "tart mode waits 300 seconds for the slots by default, and REMOTE_SETUP_WAIT_SECONDS overrides it" {
  unset REMOTE_SETUP_WAIT_SECONDS
  laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "waiting up to 300s for every slot to register and start its virtual machine (REMOTE_SETUP_WAIT_SECONDS)" ||
    fail "not the tart default: $output"
  REMOTE_SETUP_WAIT_SECONDS=7 laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "waiting up to 7s for every slot" || fail "the override was not used: $output"
}

@test "a slot registration that failed during the setup fails it with the slot's error line" {
  FAKE_REGISTER="failed 2999-01-01T00:00:00Z minting the App token failed: HTTP 401: Bad credentials" \
    REMOTE_SETUP_WAIT_SECONDS=30 laptop_setup mac https://github.com/example-owner --mode tart --runners 2
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::slot 1: minting the App token failed: HTTP 401: Bad credentials" || fail "slot 1: $output"
  contains "$output" "::error::slot 2: minting the App token failed: HTTP 401: Bad credentials" || fail "slot 2: $output"
  contains "$output" "slot     1  registration failed at 2999-01-01T00:00:00Z: minting the App token failed" || fail "summary: $output"
  contains "$output" "Check the GitHub App identifiers and its key" || fail "no fix: $output"
  # It stopped at the first look, without waiting the 30 seconds out.
  [ "$(cat "$BATS_TEST_TMPDIR/slot-looks")" = 2 ] || fail "looked $(cat "$BATS_TEST_TMPDIR/slot-looks") times"
  not_contains "$output" "github   " || fail "checked GitHub after a failure: $output"
}

@test "a failure from before the setup is waited out, and fails only when no new registration replaces it" {
  FAKE_REGISTER="failed 2000-01-01T00:00:00Z minting the App token failed: HTTP 404" REMOTE_SETUP_WAIT_SECONDS=3 \
    laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/slot-looks")" -ge 2 ] || fail "looked $(cat "$BATS_TEST_TMPDIR/slot-looks") times"
  contains "$output" "slot     1  registration failed at 2000-01-01T00:00:00Z: minting the App token failed: HTTP 404" ||
    fail "summary: $output"
  contains "$output" "::warning::not every slot registered and started its runner on mac after 3s; look at ~/Library/Logs/macos-runner/slot<i>.log there" ||
    fail "no warning: $output"
  not_contains "$output" "::error::slot 1" || fail "an old failure counted as this setup's: $output"
}

@test "a slot not loaded or not registered yet is polled until it is, or fails after the wait" {
  FAKE_SLOTS_LOADED_AT=2 REMOTE_SETUP_WAIT_SECONDS=10 laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/slot-looks")" = 2 ] || fail "looked $(cat "$BATS_TEST_TMPDIR/slot-looks") times"
  contains "$output" "slot     1  registered at " || fail "summary: $output"
  FAKE_SLOTS_UNLOADED=1 laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "slot     1  not loaded; registered at "; } || fail "unloaded: $status $output"
  FAKE_REGISTER=none FAKE_SLOT_WAITING="low disk: 40 GB free" laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "slot     1  not registered yet (waiting: low disk: 40 GB free)"; } ||
    fail "unregistered: $status $output"
  contains "$output" "not every slot registered and started its runner on mac after 0s" || fail "no warning: $output"
}

# The bug this was written for: a slot registered, then every job exited in
# the virtual machine before run.sh, and the setup reported success. The
# verification now waits for the runner to start, and a slot's failure after
# its registration is reported with the slot's own error line.
@test "a slot that registered but failed to start its runner during the setup fails it with the slot's recorded error" {
  FAKE_READY=none FAKE_LAST="failed 2999-01-01T00:00:00Z slot 1: the shared cache is not usable in slot1-1 (status 3): /opt/runner-cache/pnpm-store is missing in the virtual machine" \
    REMOTE_SETUP_WAIT_SECONDS=30 laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::slot 1: the shared cache is not usable in slot1-1 (status 3): /opt/runner-cache/pnpm-store is missing in the virtual machine" ||
    fail "no error line: $output"
  contains "$output" "slot     1  registered at " && contains "$output" "starting its virtual machine; failed at 2999-01-01T00:00:00Z" ||
    fail "summary: $output"
  contains "$output" "could not start it, and takes no job until that is fixed" || fail "no explanation: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/slot-looks")" = 1 ] || fail "looked $(cat "$BATS_TEST_TMPDIR/slot-looks") times"
  not_contains "$output" "github   " || fail "checked GitHub after a failure: $output"
}

@test "a registered slot whose runner has not started is waited for; a start older than the registration does not count" {
  FAKE_READY=none REMOTE_SETUP_WAIT_SECONDS=0 laptop_setup mac https://github.com/example-owner --mode tart --runners 2
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "starting its virtual machine" || fail "summary: $output"
  # Named for what it is: registered, and still booting when the wait ended.
  contains "$output" "::warning::slot 1 2 registered its runner but was still starting its virtual machine on mac after 0s (the clone, the boot, ssh and the cache mount); it may yet come up: see with remote-setup.sh mac --status, or give it longer with REMOTE_SETUP_WAIT_SECONDS" ||
    fail "no starting warning: $output"
  not_contains "$output" "not every slot registered" || fail "a starting slot was reported as not registered: $output"
  # A starting slot whose agent is not loaded is not only starting.
  FAKE_READY=none FAKE_SLOTS_UNLOADED=1 laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "not every slot registered and started its runner on mac after 0s"; } ||
    fail "unloaded and starting: $status $output"
  not_contains "$output" "still starting its virtual machine" || fail "an unloaded slot was called starting: $output"
  FAKE_READY="ready 2000-01-01T00:00:00Z slot1-1" laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "starting its virtual machine"; } || fail "an old start counted: $status $output"
  # A failure from before the setup, followed by a start, is history.
  FAKE_LAST="failed 2000-01-01T00:00:00Z slot 1: the job ended with status 3" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "an old failure failed the setup: $output"
  contains "$output" "its runner started at " || fail "summary: $output"
  not_contains "$output" "::error::" || fail "an error: $output"
}

@test "a Mac without runner.env, or ssh failing while the slots are read, fails the verification" {
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
mkdir -p "$HOME/.macos-runner" && echo "$RUNNER_MODE" >"$HOME/.macos-runner/mode"
EOF
  git -C "$LAPTOP" commit -q -am "host-setup that writes no runner.env"
  laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "slot     ?  no runner.env in macos-runner/tart on mac"; } || fail "no runner.env: $status $output"
  FAKE_SSH_FAIL_ON=" slots " laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "slot     ?  could not read the slots' state on mac over ssh"; } || fail "ssh: $status $output"
}

@test "with a gh login, the GitHub check finds a slot runner by name or label, and finding none is a warning" {
  FAKE_RUNNER_NAMES="mac-one-slot1-1765000000-4242-1" laptop_setup mac https://github.com/example-owner/example-repository --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -q '^api --paginate repos/example-owner/example-repository/actions/runners ' || fail "gh: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  contains "$output" "github   mac-one-slot1-1765000000-4242-1 online macos-runner,self-hosted" || fail "by name: $output"
  FAKE_RUNNER_NAMES="elsewhere-1" laptop_setup mac https://github.com/example-owner --labels macos-runner,self-hosted
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "github   elsewhere-1 online macos-runner,self-hosted" || fail "by label: $output"
  FAKE_RUNNER_STATUS=absent laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "github   no runner named mac-one-slot* or labelled macos-runner listed on https://github.com/example-owner" ||
    fail "summary: $output"
  contains "$output" "::warning::no slot runner is listed on https://github.com/example-owner; a just-in-time runner is listed only while its registration or job is live, so between jobs this can be normal" ||
    fail "no warning: $output"
  stub_cmd gh 'case "$*" in "auth status") exit 0 ;; *) exit 1 ;; esac'
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 0 ] && contains "$output" "::warning::no slot runner is listed"; } || fail "listing failed: $status $output"
}

# Each require_cmd of remote-setup.sh, one case each: it names the command the
# laptop lacks before anything reaches the Mac.

@test "--status without ssh on the laptop is refused, naming it" {
  local path
  path="$(no_command ssh)" || fail "could not take ssh off PATH"
  PATH="$path" run bash "$SCRIPT" mac --status
  { [ "$status" -eq 1 ] && contains "$output" "missing command: ssh"; } || fail "$status $output"
}

@test "--remove without ssh on the laptop is refused, naming it" {
  local path
  path="$(no_command ssh)" || fail "could not take ssh off PATH"
  PATH="$path" run bash "$SCRIPT" mac https://github.com/example-owner --remove
  { [ "$status" -eq 1 ] && contains "$output" "missing command: ssh"; } || fail "$status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "a setup without scp on the laptop is refused before anything is shipped" {
  local path
  path="$(no_command scp)" || fail "could not take scp off PATH"
  PATH="$path" laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "missing command: scp"; } || fail "$status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "a setup from a checkout without git on the laptop is refused before anything is shipped" {
  local path
  path="$(no_command git)" || fail "could not take git off PATH"
  PATH="$path" laptop_setup mac https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "missing command: git"; } || fail "$status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}
# The platform: REMOTE_SETUP_PLATFORM, set by setup-macos-runner and
# setup-linux-runner, against what the machine's uname says, read before
# anything is shipped.

@test "REMOTE_SETUP_PLATFORM=linux at a Darwin machine is refused before shipping, naming setup-macos-runner, and the converse" {
  REMOTE_SETUP_PLATFORM=linux laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "mac is a Mac; set it up with setup-macos-runner (REMOTE_SETUP_PLATFORM=macos)"; } ||
    fail "linux at a Mac: $status $output"
  FAKE_UNAME_S=Linux laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "mac runs Linux; set it up with setup-linux-runner (REMOTE_SETUP_PLATFORM=linux)"; } ||
    fail "macos at a Linux machine: $status $output"
  mac_runners 1
  REMOTE_SETUP_PLATFORM=linux run bash "$SCRIPT" mac https://github.com/example-owner --remove
  { [ "$status" -eq 1 ] && contains "$output" "set it up with setup-macos-runner"; } || fail "remove: $status $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "a machine that is neither macOS nor Linux, or whose uname fails, is refused before shipping" {
  FAKE_UNAME_S=FreeBSD laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "mac runs FreeBSD; the runners are set up on macOS (setup-macos-runner) and Linux (setup-linux-runner) only"; } ||
    fail "FreeBSD: $status $output"
  FAKE_UNAME_FAIL=1 laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not read the operating system of mac (uname -s)"; } ||
    fail "no uname: $status $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  : >"$SSH_LOG"
  REMOTE_SETUP_PLATFORM=windows run bash "$SCRIPT" mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_SETUP_PLATFORM must be macos or linux (got 'windows')"; } ||
    fail "platform: $status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "Linux: an aarch64 machine is refused before shipping" {
  linux_machine
  FAKE_UNAME_M=aarch64 laptop_setup box https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "an x86_64 machine is needed for Android E2E; this one is aarch64" || fail "reason: $output"
  contains "$output" "--no-android-e2e" || fail "no way past it: $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "Linux: a machine without /dev/kvm is refused before shipping, naming nested virtualisation" {
  linux_machine
  rm "$PLATFORM_KVM_DEVICE"
  laptop_setup box https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no /dev/kvm on box: hardware virtualisation is off in the firmware, or this is a cloud machine without nested virtualisation" ||
    fail "reason: $output"
  contains "$output" "--no-android-e2e" || fail "no way past it: $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "Linux: a /dev/kvm without KVM in the kernel is refused, naming the kernel or firmware" {
  linux_machine
  # Without KVM in the kernel it opens for nobody, whatever its mode.
  rmdir "$PLATFORM_SYS_DIR/module/kvm"
  laptop_setup box https://github.com/example-owner
  { [ "$status" -eq 1 ] &&
    contains "$output" "/dev/kvm exists on box but KVM is not enabled in its kernel or firmware (no /sys/module/kvm)" &&
    contains "$output" "--no-android-e2e"; } || fail "no KVM: $status $output"
  not_contains "$output" "modprobe" || fail "suggests a module: $output"
  [ -z "$(stub_calls scp)" ] || fail "shipped: $(stub_calls scp)"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
  # One the user cannot open but root can (sudo -n) passes: the setup on the
  # machine adds the user to its group.
  chmod 000 "$PLATFORM_KVM_DEVICE"
  mkdir "$PLATFORM_SYS_DIR/module/kvm"
  laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "opened by root: $status $output"
  stub_calls sudo | grep -qx -- "-n test -r $PLATFORM_KVM_DEVICE" || fail "sudo: $(stub_calls sudo)"
}

# A fresh Ubuntu machine: /dev/kvm is 0660 root:kvm, the user is not in the
# kvm group yet, and sudo asks for a password, so neither opens it from here.
# The setup on the machine adds the user to the group, so it ships.
@test "Linux: a /dev/kvm only its group can open ships, for the setup to add the user to the group" {
  linux_machine
  chmod 000 "$PLATFORM_KVM_DEVICE"
  FAKE_SUDO_FAIL=1 laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(readlink "$MAC_HOME/linux-runner/current")" = "$(laptop_version)" ] || fail "not shipped: $(ls -A "$MAC_HOME")"
  [ "$(record no_android_e2e)" = "<unset>" ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  contains "$output" "/dev/kvm on box opens only for its group; the setup there adds the runners' user to it" || fail "no note: $output"
}

@test "Linux: --no-android-e2e ships anyway and passes RUNNER_NO_ANDROID_E2E=1" {
  linux_machine
  rm "$PLATFORM_KVM_DEVICE"
  FAKE_UNAME_M=aarch64 laptop_setup box https://github.com/example-owner --no-android-e2e
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record no_android_e2e)" = 1 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(readlink "$MAC_HOME/linux-runner/current")" = "$(laptop_version)" ] || fail "not shipped: $(ls -A "$MAC_HOME")"
  contains "$output" "point no Android E2E job at them" || fail "no note: $output"
  # A machine that can run the emulator, set up without it, gets no such variable.
  : >"$PLATFORM_KVM_DEVICE"
  laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ "$(record no_android_e2e)" = "<unset>" ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
}

@test "--no-android-e2e is refused on macOS, and with --status or --remove" {
  laptop_setup mac https://github.com/example-owner --no-android-e2e
  { [ "$status" -eq 1 ] && contains "$output" "--no-android-e2e is for a Linux machine (setup-linux-runner)"; } ||
    fail "macOS: $status $output"
  linux_machine
  run bash "$SCRIPT" box --status --no-android-e2e
  { [ "$status" -eq 1 ] && contains "$output" "--no-android-e2e goes with a setup, not with --status"; } || fail "status: $status $output"
  run bash "$SCRIPT" box https://github.com/example-owner --remove --no-android-e2e
  { [ "$status" -eq 1 ] && contains "$output" "--no-android-e2e goes with a setup, not with --remove"; } || fail "remove: $status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "the tokens travel as LC_RUNNER_*, and as LC_MACOS_RUNNER_* for a Mac on the previous runner files" {
  linux_machine
  mac_runners 2
  rm "$MAC_HOME/actions-runners/1/.runner"
  laptop_setup box https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record token)" = passed ] && [ "$(record removal)" = passed ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q -- "^-o SendEnv=LC_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_MACOS_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_RUNNER_REMOVAL_TOKEN -o SendEnv=LC_MACOS_RUNNER_REMOVAL_TOKEN -t box " "$SSH_LOG" ||
    fail "ssh: $(cat "$SSH_LOG")"
  [ ! -e "$BASE/token-in-arguments" ] || fail "a token was an argument to ssh: $(cat "$BASE/token-in-arguments")"
}

@test "the ship directory and default label follow the platform" {
  linux_machine
  FAKE_RUNNER_STATUS=absent REMOTE_SETUP_COMMAND=setup-linux-runner laptop_setup box https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "Linux exited $status: $output"
  [ "$(readlink "$MAC_HOME/linux-runner/current")" = "$(laptop_version)" ] || fail "not in linux-runner: $(ls -A "$MAC_HOME")"
  [ ! -e "$MAC_HOME/macos-runner" ] || fail "shipped to macos-runner"
  contains "$output" "Shipped $(laptop_version) to box:~/linux-runner/" || fail "ship line: $output"
  grep -q '^-o SendEnv=LC_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_MACOS_RUNNER_REGISTRATION_TOKEN -t box cd "$HOME"/linux-runner/current && ' "$SSH_LOG" ||
    fail "ssh: $(cat "$SSH_LOG")"
  { contains "$output" "runner   mac-one-1  not found  linux-runner" &&
    contains "$output" "journalctl -u 'actions.runner.*' on box"; } || fail "summary: $output"
  not_contains "$output" "~/Library/Logs" || fail "a Mac log path: $output"
  run bash "$SCRIPT" box --status
  { [ "$status" -eq 0 ] && contains "$output" "version:  $(laptop_version)"; } || fail "status: $status $output"
  run bash "$SCRIPT" box https://github.com/example-owner --remove
  { [ "$status" -eq 0 ] && contains "$output" "The runner files (~/linux-runner) and the toolchain stay on the machine."; } ||
    fail "remove: $status $output"
  REMOTE_RUNNER_HOME=/opt/runner run bash "$SCRIPT" box https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_RUNNER_HOME must be a path relative to the machine's home"; } ||
    fail "absolute: $status $output"
  # The same on a Mac: macos-runner, both as the directory and as the label.
  unset REMOTE_SETUP_PLATFORM FAKE_UNAME_S FAKE_UNAME_M
  FAKE_RUNNER_STATUS=absent laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "macOS exited $status: $output"
  { contains "$output" "runner   mac-one-1  not found  macos-runner" &&
    [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$(laptop_version)" ]; } || fail "macOS: $output"
}

@test "Linux: the usage names --no-android-e2e and host mode alone, and --mode tart is refused" {
  linux_machine
  REMOTE_SETUP_COMMAND=setup-linux-runner run bash "$SCRIPT"
  { [ "$status" -eq 1 ] && contains "$output" "setup-linux-runner HOST URL [--mode M]" &&
    contains "$output" "[--no-android-e2e] [--yes]" && contains "$output" "(M: host;" &&
    not_contains "$output" "--vm-cpus"; } || fail "usage: $status $output"
  run bash "$SCRIPT" box https://github.com/example-owner --mode tart
  { [ "$status" -eq 1 ] && contains "$output" "--mode must be host (got 'tart')"; } || fail "tart: $status $output"
  REMOTE_SETUP_PLATFORM=macos run bash "$SCRIPT"
  not_contains "$output" "--no-android-e2e" || fail "macOS usage: $output"
}

@test "Linux: the services are read through the shipped platform layer, and one not running is a warning with the fix" {
  linux_machine
  laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$output" "is not running" || fail "warned: $output"
  [ -z "$(stub_calls launchctl)" ] || fail "launchctl ran: $(stub_calls launchctl)"
  FAKE_LINUX_SERVICE_STATE=absent laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the service of mac-one-1 (actions.runner.runners-1.service) is not running on box" ||
    fail "no warning: $output"
  contains "$output" "Start it there: sudo systemctl start actions.runner.runners-1.service" || fail "no fix: $output"
  not_contains "$output" "svc.sh" || fail "names svc.sh, which runs from a directory the jobs can write: $output"
  not_contains "$output" "Reboot the Mac" || fail "a Mac fix: $output"
  # Shipped without a platform layer, the runners cannot be read.
  rm "$LAPTOP/scripts/runner/platform/linux.sh"
  laptop_setup box https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "no platform layer at ~/linux-runner/current/runner/platform/linux.sh" &&
    contains "$output" "could not read the runners' state on box over ssh"; } || fail "no layer: $status $output"
}

@test "Linux: host mode's runners are read from /opt/actions-runners unless RUNNER_HOME names another" {
  linux_machine
  unset RUNNER_HOME
  laptop_setup box https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "no agentName in /opt/actions-runners/1/.runner on box"; } ||
    fail "not read from /opt/actions-runners: $status $output"
  [ "$(record home)" = "<unset>" ] || fail "RUNNER_HOME was sent: $(record home)"
  RUNNER_HOME="$MAC_HOME/actions-runners" laptop_setup box https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "with RUNNER_HOME: $status $output"
}
