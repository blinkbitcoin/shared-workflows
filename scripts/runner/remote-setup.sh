#!/usr/bin/env bash
# Set up, update, inspect or remove the self-hosted runners on a Mac or a Linux
# machine over ssh, from a laptop. An app runs it as `pnpm exec
# setup-macos-runner` (or setup-linux-runner), from the app-tooling package it
# has installed; a contributor runs scripts/runner/remote-setup.sh from a
# checkout of this repository, which is the same thing. The command sets
# REMOTE_SETUP_PLATFORM, and the machine's `uname -s`, read before anything is
# shipped, must match it: a Mac set up with setup-linux-runner, or the other
# way round, is refused, naming the right command. The rest of this comment
# speaks of a Mac; on Linux the files go to ~/linux-runner instead.
#
# It packs the runner files from the tree it sits in (runner/, lib/ and setup/:
# the package's root, or a checkout's scripts/, as they are on disk) into a
# tarball, copies it to the Mac with scp, unpacks it into
# ~/macos-runner/<version> and points ~/macos-runner/current at it, so the Mac
# needs no access to GitHub for it. <version> is the package's version, or in a
# checkout `git describe --always --dirty` (a tag and commit count when there
# is a tag, then the short commit, and -dirty for uncommitted changes, which
# are shipped too). It runs runner/host-setup.sh from ~/macos-runner/current
# in a terminal, keeps the newest two versions there and deletes older ones,
# and checks the runners.
#
# Only host mode needs `gh`, logged in: it mints the registration and removal
# tokens with your own login, and checks that the runners came online on
# GitHub. Tart mode needs no gh login, and --status never uses gh: each slot
# registers its own runner just in time with a GitHub App. After a tart setup
# it reads each slot's state on the Mac over ssh until every slot is loaded and
# its latest registration succeeded (the runner then waits for a job), and
# exits 1 with the slot's error line when one failed during this setup, such as
# a wrong App identifier, installation identifier or key. When gh is installed
# and logged in, it also looks for a slot's runner on GitHub; not finding one
# is only a warning, since a just-in-time runner is listed only while its
# registration or job is live.
#
#   remote-setup.sh HOST URL [--mode M] [--runners N] [--labels L] [--name N] [--group G]
#                   [--vm-cpus N] [--vm-memory-gb N] [--no-android-e2e] [--yes]
#                                         set up or update the runners
#   remote-setup.sh HOST --status         show their state
#   remote-setup.sh HOST URL --remove     stop, uninstall, unregister
#
# HOST is anything ssh accepts: an alias from ~/.ssh/config, or user@host.
# URL is https://github.com/<owner> for an organisation runner, or
# https://github.com/<owner>/<repository> for a repository runner.
# --mode picks the adapter (host-setup.sh's RUNNER_MODE): host, the runners
# directly on the Mac, or tart, a fresh virtual machine per job. Without it,
# the mode the Mac is set up in, or host on a new Mac. --runners is how many
# (RUNNER_COUNT): in host mode, without it, as many as the Mac has, or 1;
# fewer than it has removes the rest. In host mode the registration token is
# minted when a runner is not registered yet, and a removal token when one is
# to go; tart mode registers each job's runner itself, with a GitHub App.
# --labels, --name and --group apply when a runner registers (host-setup.sh's
# RUNNER_LABELS, RUNNER_NAME, the prefix of each runner's name, and
# RUNNER_GROUP); --yes makes the changes host-setup.sh would otherwise ask
# about. --vm-cpus and --vm-memory-gb, tart mode only, size each slot's
# virtual machine (RUNNER_VM_CPU and RUNNER_VM_MEMORY_GB in its runner.env);
# without them the Mac keeps the sizes runner.env holds, or on the first setup
# divides its own cores and memory between the slots (docs/runners-tart.md).
#
# On Linux only host mode is offered, and the machine must be able to run the
# Android emulator. Before anything is shipped it must be x86_64, and its
# /dev/kvm must exist, open for reading and writing (as its user, or as root
# through sudo -n) and have the kvm module loaded; each failure stops the setup
# with the reason and the fix. --no-android-e2e, Linux only, sets up a machine
# that cannot (one meant for checks, unit tests and builds) anyway, passing
# RUNNER_NO_ANDROID_E2E=1 to host-setup.sh, which labels its runners
# no-android-e2e.
#
# Environment:
#   REMOTE_SETUP_PLATFORM      macos (the default) or linux: what the machine
#                              must be, and so its ship and state directories
#                              and default label; the package's commands set it
#   REMOTE_RUNNER_HOME         where the runner files are unpacked on the Mac,
#                              relative to its home (default macos-runner, on
#                              Linux linux-runner)
#   RUNNER_HOME                where the adapter keeps its runners on the Mac,
#                              relative to its home or absolute (default
#                              actions-runners in host mode, macos-runner/tart in tart mode;
#                              on Linux /opt/actions-runners)
#   REMOTE_SETUP_WAIT_SECONDS  how long to wait for the runners to show as online
#                              on GitHub (default 60), or in tart mode for every
#                              slot to register and start its virtual machine
#                              (default 300: a clone, a boot, ssh and the mount)
#   REMOTE_SETUP_COMMAND       the name the usage shows (default remote-setup.sh);
#                              the package's setup-macos-runner sets it
# and for tart mode, passed on to the Mac when set:
#   RUNNER_XCODE_XIP           the Xcode .xip the image is built with: a file on
#                              this laptop is copied to ~/<REMOTE_RUNNER_HOME>/xcode/
#                              on the Mac first (once: a copy of the same size
#                              is kept); anything else is taken as a path on the Mac
#   RUNNER_IMAGE, RUNNER_APP_ID, RUNNER_APP_INSTALLATION_ID
#                              as docs/runners-tart.md describes them
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
. "$here/../lib/common.sh"

command_name="${REMOTE_SETUP_COMMAND:-remote-setup.sh}"
# What differs per platform before its layer is shipped: the ship directory,
# the state directory the recorded mode is in, the runners' default label, the
# modes, and the words for the machine. platform/<name>.sh holds the same
# values for the machine's side.
platform="${REMOTE_SETUP_PLATFORM:-macos}"
case "$platform" in
  macos)
    default_ship=macos-runner state_dir=.macos-runner default_label=macos-runner
    default_host_home=actions-runners
    modes="host tart" modes_words="host or tart" machine="the Mac"
    ;;
  linux)
    default_ship=linux-runner state_dir=.linux-runner default_label=linux-runner
    # Outside the homes, which Ubuntu keeps private: the runners' own user owns
    # it, and this one reads it (platform/linux.sh's PLATFORM_HOST_HOME).
    default_host_home=/opt/actions-runners
    modes="host" modes_words="host" machine="the machine"
    ;;
  *) die "REMOTE_SETUP_PLATFORM must be macos or linux (got '$platform'); setup-macos-runner and setup-linux-runner set it" ;;
esac
usage() {
  printf 'usage:\n' >&2
  printf '  %s HOST URL [--mode M] [--runners N] [--labels L] [--name N] [--group G]\n' "$command_name" >&2
  if [ "$platform" = linux ]; then
    printf '      [--no-android-e2e] [--yes]\n' >&2
    printf '      set up or update the runners (M: %s; --no-android-e2e for a machine that runs no Android E2E)\n' "$modes_words" >&2
  else
    printf '      [--vm-cpus N] [--vm-memory-gb N] [--yes]\n' >&2
    printf '      set up or update the runners (M: host or tart; the --vm- sizes are for tart only)\n' >&2
  fi
  printf '  %s HOST --status         show their state\n' "$command_name" >&2
  printf '  %s HOST URL --remove     stop, uninstall, unregister\n' "$command_name" >&2
  die "$1"
}

action=setup host="" url="" labels="" name="" runner_group="" yes=0 mode="" runners="" vm_cpus="" vm_memory_gb=""
no_android_e2e=0
positionals=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --status | --remove)
      [ "$action" = setup ] || usage "--status and --remove do not go together"
      action="${1#--}"
      ;;
    --labels | --name | --group | --mode | --runners | --vm-cpus | --vm-memory-gb)
      [ "$#" -ge 2 ] && [ -n "$2" ] || usage "$1 needs a value"
      case "$1" in
        --labels) labels="$2" ;;
        --name) name="$2" ;;
        --group) runner_group="$2" ;;
        --mode) mode="$2" ;;
        --runners) runners="$2" ;;
        --vm-cpus) vm_cpus="$2" ;;
        --vm-memory-gb) vm_memory_gb="$2" ;;
      esac
      shift
      ;;
    --yes | -y) yes=1 ;;
    --no-android-e2e) no_android_e2e=1 ;;
    -*) usage "unknown argument: $1" ;;
    *) positionals+=("$1") ;;
  esac
  shift
done
[ "${#positionals[@]}" -le 2 ] || usage "too many arguments: ${positionals[*]}"
host="${positionals[0]:-}"
url="${positionals[1]:-}"
[ -n "$host" ] || usage "no HOST given"
if [ "$action" != status ]; then
  [ -n "$url" ] || usage "no URL given"
fi
case " $modes " in
  *" ${mode:-host} "*) ;;
  *) usage "--mode must be $modes_words (got '$mode')" ;;
esac
case "$runners" in
  '') ;;
  *[!0-9]* | 0*) usage "--runners must be a whole number, at least 1 (got '$runners')" ;;
esac
case "$vm_cpus" in
  *[!0-9]* | 0*) usage "--vm-cpus must be a whole number, at least 1 (got '$vm_cpus')" ;;
esac
case "$vm_memory_gb" in
  *[!0-9]* | 0*) usage "--vm-memory-gb must be a whole number of GB, at least 1 (got '$vm_memory_gb')" ;;
esac
if [ -n "$vm_cpus$vm_memory_gb" ] && [ "$action" != setup ]; then
  usage "--vm-cpus and --vm-memory-gb size the tart virtual machines at setup, not with --$action"
fi
if [ "$no_android_e2e" = 1 ]; then
  [ "$platform" = linux ] ||
    usage "--no-android-e2e is for a Linux machine (setup-linux-runner); a Mac has no emulator check to skip"
  [ "$action" = setup ] || usage "--no-android-e2e goes with a setup, not with --$action"
fi

runner_home="${REMOTE_RUNNER_HOME:-$default_ship}"
# The wait's default depends on the mode, known once the Mac is asked.
wait_seconds="${REMOTE_SETUP_WAIT_SECONDS:-}"
[ -z "$wait_seconds" ] ||
  require_uint REMOTE_SETUP_WAIT_SECONDS:"seconds to wait for the runners to show as online, or the slots to start"
case "$runner_home" in
  '' | /*) die "REMOTE_RUNNER_HOME must be a path relative to $machine's home (got '$runner_home')" ;;
esac
# How many unpacked versions stay on the Mac after a successful setup: the
# active one and the one before it, to go back to.
kept_versions=2

# The owner, and the repository when the URL names one; api is the REST path
# both the tokens and the runner list hang off.
owner="" repository="" api=""
if [ -n "$url" ]; then
  pattern='^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]*)(/([A-Za-z0-9._-]+))?/?$'
  [[ "$url" =~ $pattern ]] ||
    usage "URL must be https://github.com/<owner> (an organisation) or https://github.com/<owner>/<repository> (got '$url')"
  owner="${BASH_REMATCH[1]}"
  repository="${BASH_REMATCH[3]}"
  if [ -n "$repository" ]; then
    api="repos/$owner/$repository"
    url="https://github.com/$owner/$repository"
  else
    api="orgs/$owner"
    url="https://github.com/$owner"
  fi
fi

# The commands run on the Mac, one script for every read, the unpacking and the pruning,
# chosen by its first argument. It is sent on ssh's stdin (`bash -s`), so no
# quoting is nested: its arguments are quoted once, with printf %q.
# shellcheck disable=SC2016 # expanded on the Mac, not here
remote_script='set -euo pipefail
action="$1"
under_home() { case "$1" in /*) printf "%s\n" "$1" ;; *) printf "%s\n" "$HOME/$1" ;; esac; }
# Whether the Android emulator can use KVM here: missing without the device;
# closed when the kernel has no KVM (no /sys/module/kvm, which is there whether
# KVM is a loaded module or built in), so the device opens for nobody; ok when
# the device opens for reading and writing, as this user or as root (sudo -n);
# group otherwise: only its group opens it, this user is not in it yet, and
# sudo asks for a password, as on a fresh Ubuntu machine. The setup on the
# machine adds the user to the group and checks the device opens, with sudo
# in its terminal. PLATFORM_KVM_DEVICE and PLATFORM_SYS_DIR are for the tests.
kvm_state() {
  local device="${PLATFORM_KVM_DEVICE:-/dev/kvm}" sys="${PLATFORM_SYS_DIR:-/sys}"
  if [ ! -e "$device" ]; then
    echo missing
  elif [ ! -d "$sys/module/kvm" ]; then
    echo closed
  elif { [ -r "$device" ] && [ -w "$device" ]; } ||
    { sudo -n test -r "$device" && sudo -n test -w "$device"; } 2>/dev/null; then
    echo ok
  else
    echo group
  fi
}
case "$action" in
  ship)
    # Unpacked beside the versions first, then moved into place, so a failed
    # unpack leaves current and every version as they were.
    home="$HOME/$2" version="$3" archive="$HOME/$2.tar.gz" staging=""
    at_exit "rm -f \"$archive\"; [ -z \"\$staging\" ] || rm -rf \"\$staging\""
    mkdir -p "$home"
    staging="$(mktemp -d "$home/.unpack.XXXXXX")"
    tar -xzf "$archive" -C "$staging"
    rm -rf "${home:?}/$version"
    mv "$staging" "$home/$version"
    staging=""
    ln -sfn "$version" "$home/current"
    ;;
  prune)
    # Keeps the active version and the newest others up to the count, by when
    # each was unpacked; deletes the rest and names each one. Only a version
    # holds runner/host-setup.sh: what else lives here (the tart runners, the
    # Xcode archive) is never touched.
    home="$HOME/$2" keep="$3"
    active="$(readlink "$home/current" 2>/dev/null || true)"
    kept=0
    [ -z "$active" ] || kept=1
    entries="$(ls -t "$home")"
    while IFS= read -r entry; do
      case "$entry" in "" | current | "$active") continue ;; esac
      [ -d "$home/$entry" ] && [ ! -L "$home/$entry" ] && [ -f "$home/$entry/runner/host-setup.sh" ] || continue
      if [ "$kept" -lt "$keep" ]; then
        kept=$((kept + 1))
      else
        rm -rf "${home:?}/$entry"
        printf "removed %s\n" "$entry"
      fi
    done <<<"$entries"
    ;;
  facts)
    # The operating system and architecture, and on Linux whether KVM works,
    # all read without a platform layer, since they are asked before anything
    # is shipped; the mode recorded in the state directory (relative to the
    # home); then one line per runner directory of a host-mode RUNNER_HOME:
    # its index, whether it is registered, its name, and, when a platform
    # layer is named (relative to the home: the shipped one, after a setup),
    # its service and whether that is loaded where it runs, asked of that
    # layer; separated by the unit separator.
    dir="$(under_home "$2")" layer="$4"
    system="$(uname -s 2>/dev/null)" || system=""
    architecture="$(uname -m 2>/dev/null)" || architecture=""
    printf "platform=%s\narch=%s\n" "$system" "$architecture"
    if [ "$system" = Linux ]; then
      kvm="$(kvm_state)"
      printf "kvm=%s\n" "$kvm"
    fi
    if [ -n "$layer" ]; then
      [ -f "$HOME/$layer" ] || { echo "no platform layer at ~/$layer" >&2; exit 1; }
      . "$HOME/$layer"
    fi
    printf "mode=%s\n" "$(cat "$HOME/$3/mode" 2>/dev/null || true)"
    printf "now=%s\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    for entry in "$dir"/*; do
      index="${entry##*/}"
      case "$index" in "" | *[!0-9]* | 0*) continue ;; esac
      [ -d "$entry" ] || continue
      registered=no
      [ ! -f "$entry/.runner" ] || registered=yes
      # agentName from the JSON in .runner; a byte order mark before it is
      # passed over by the leading .*
      runner="$(sed -n "s/.*\"agentName\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$entry/.runner" 2>/dev/null | sed -n 1p)" || runner=""
      service="" loaded=""
      if [ -n "$layer" ]; then
        service="$(platform_service_name "$entry")" || service=""
        state="$(platform_service_state "$entry")" || state=absent
        loaded=no
        [ "$state" = absent ] || loaded=yes
      fi
      printf "runner=%s\037%s\037%s\037%s\037%s\n" "$index" "$registered" "$runner" "$service" "$loaded"
    done
    ;;
  slots)
    dir="$(under_home "$2")"
    [ -f "$dir/runner.env" ] || exit 0
    for key in RUNNER_COUNT RUNNER_NAME RUNNER_LABELS; do
      printf "%s=%s\n" "$key" "$(sed -n "s/^$key=//p" "$dir/runner.env" | tail -n 1)"
    done
    count="$(sed -n "s/^RUNNER_COUNT=//p" "$dir/runner.env" | tail -n 1)"
    case "$count" in "" | *[!0-9]*) count=1 ;; esac
    for ((slot = 1; slot <= count; slot++)); do
      loaded=no
      if launchctl print "gui/$(id -u)/macos-runner.tart.slot$slot" >/dev/null 2>&1; then loaded=yes; fi
      record="$(cat "$dir/state/slot$slot.last-register" 2>/dev/null || true)"
      waiting="$(cat "$dir/state/slot$slot.waiting" 2>/dev/null || true)"
      last="$(cat "$dir/state/slot$slot.last" 2>/dev/null || true)"
      ready="$(cat "$dir/state/slot$slot.ready" 2>/dev/null || true)"
      printf "slot=%s\037%s\037%s\037%s\037%s\037%s\n" "$slot" "$loaded" "$record" "$waiting" "$last" "$ready"
    done
    ;;
  size)
    # The size in bytes of a file under the home, or nothing.
    if [ -f "$HOME/$2" ]; then wc -c <"$HOME/$2" | tr -d " "; fi
    ;;
  status)
    home="$HOME/$2"
    printf "version:  %s\n" "$(readlink "$home/current" 2>/dev/null || echo "no runner files at $home/current")"
    [ -d "$home/current" ] || exit 0
    if [ -n "$3" ]; then export RUNNER_HOME="$(under_home "$3")"; fi
    cd "$home/current" && bash runner/host-setup.sh --status
    ;;
esac
exit'

# remote ACTION [ARGUMENT...] - run remote_script on the Mac with these arguments.
remote() {
  local words="" argument helpers
  for argument in "$@"; do words+=" $(printf '%q' "$argument")"; done
  # The Mac has no common.sh: at_exit goes with the script, ahead of it.
  helpers="$(declare -f at_exit at_exit_tracks_exit at_exit_run at_exit_return)" || die "could not read at_exit from common.sh"
  # shellcheck disable=SC2029 # the arguments are quoted here to expand there
  ssh "$host" "bash -s --$words" <<<"$helpers
$remote_script"
}

# home_word PATH - PATH as a word for a command the Mac's login shell reads: a
# relative one under its home, spelled "$HOME", so it expands there, not here.
home_word() {
  # shellcheck disable=SC2016 # "$HOME" is for the Mac's shell
  case "$1" in
    /*) printf '%q\n' "$1" ;;
    *) printf '"$HOME"/%q\n' "$1" ;;
  esac
}

# mint_token KIND - a registration or removal token from GitHub, on stdout only.
# Called through $(...), so a failure returns and the caller dies.
mint_token() {
  local kind="$1" token
  token="$(gh api -X POST "$api/actions/runners/$kind" --jq .token)" || return 1
  [ -n "$token" ] && [ "$token" != null ] || return 1
  printf '%s\n' "$token"
}
token_permission() {
  if [ -n "$repository" ]; then
    printf 'admin rights on the repository %s/%s\n' "$owner" "$repository"
  else
    printf 'an owner of the organisation %s, and a gh login with the admin:org scope (gh auth refresh -h github.com -s admin:org)\n' "$owner"
  fi
}

# The minted tokens, empty until minted.
registration_token="" removal_token=""

# ssh_with_tokens ARGUMENT...: ssh, with each minted token sent as an
# LC_RUNNER_* environment variable (SendEnv: macOS's sshd accepts LC_*
# by default) rather than in an argument, so it is in neither this machine's
# process list nor the remote command line. Exported only in this subshell.
#
# Each token goes under its previous name too, LC_MACOS_RUNNER_*: --remove
# ships nothing, so a Mac still on the runner files from before the platform
# layer runs its own host-setup.sh, which reads only that name. AcceptEnv LC_*
# lets both through, and host-setup.sh now reads LC_RUNNER_* and drops both.
# The old name can go once no Mac is left on those files.
ssh_with_tokens() {
  (
    send=()
    if [ -n "$registration_token" ]; then
      export LC_RUNNER_REGISTRATION_TOKEN="$registration_token"
      export LC_MACOS_RUNNER_REGISTRATION_TOKEN="$registration_token"
      send+=(-o SendEnv=LC_RUNNER_REGISTRATION_TOKEN -o SendEnv=LC_MACOS_RUNNER_REGISTRATION_TOKEN)
    fi
    if [ -n "$removal_token" ]; then
      export LC_RUNNER_REMOVAL_TOKEN="$removal_token"
      export LC_MACOS_RUNNER_REMOVAL_TOKEN="$removal_token"
      send+=(-o SendEnv=LC_RUNNER_REMOVAL_TOKEN -o SendEnv=LC_MACOS_RUNNER_REMOVAL_TOKEN)
    fi
    exec ssh ${send[@]+"${send[@]}"} "$@"
  )
}

# Host mode only: its tokens and its online check go through your gh login.
require_gh_login() {
  require_cmd gh
  gh auth status >/dev/null 2>&1 || die "gh is not logged in to GitHub; run gh auth login, then re-run"
}

# read_facts HOME [LAYER] - the Mac's recorded mode in recorded_mode, and its
# host-mode runners under HOME in runner_lines, one per line, its fields
# separated by the unit separator (octal 037), which no field holds and which,
# unlike a tab, read does not merge when a field is empty; the highest index
# in highest. Each runner's service and whether it is loaded only with LAYER,
# the shipped platform layer, relative to the home. Its architecture and KVM
# state in machine_arch and machine_kvm. Dies when the machine is not the
# platform this was run for.
read_facts() {
  local facts line index system
  facts="$(remote facts "$1" "$state_dir" "${2:-}")" || die "could not read the runners' state on $host over ssh"
  system="$(printf '%s\n' "$facts" | sed -n 's/^platform=//p')"
  case "$system" in
    Darwin) system=macos ;;
    Linux) system=linux ;;
    '') die "could not read the operating system of $host (uname -s)" ;;
    *) die "$host runs $system; the runners are set up on macOS (setup-macos-runner) and Linux (setup-linux-runner) only" ;;
  esac
  if [ "$system" != "$platform" ]; then
    case "$system" in
      macos) die "$host is a Mac; set it up with setup-macos-runner (REMOTE_SETUP_PLATFORM=macos)" ;;
      *) die "$host runs Linux; set it up with setup-linux-runner (REMOTE_SETUP_PLATFORM=linux)" ;;
    esac
  fi
  machine_arch="$(printf '%s\n' "$facts" | sed -n 's/^arch=//p')"
  machine_kvm="$(printf '%s\n' "$facts" | sed -n 's/^kvm=//p')"
  recorded_mode="$(printf '%s\n' "$facts" | sed -n 's/^mode=//p')"
  mac_now="$(printf '%s\n' "$facts" | sed -n 's/^now=//p')"
  runner_lines="$(printf '%s\n' "$facts" | sed -n 's/^runner=//p')"
  highest=0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    index="${line%%$'\037'*}"
    [ "$index" -le "$highest" ] || highest="$index"
  done <<<"$runner_lines"
}

if [ "$action" = status ]; then
  require_cmd ssh
  remote status "$runner_home" "${RUNNER_HOME:-}" || die "could not read the runners' state on $host over ssh"
  exit 0
fi

# The runners' directory on the machine in host mode, for the facts read here;
# its host-setup.sh has the same default. As a reader finds it there:
# relative to the home, or absolute.
host_home="${RUNNER_HOME:-$default_host_home}"
# shellcheck disable=SC2088 # shown to a reader, not expanded
case "$host_home" in
  /*) host_home_shown="$host_home" ;;
  *) host_home_shown="~/$host_home" ;;
esac

if [ "$action" = remove ]; then
  require_cmd ssh
  read_facts "$host_home"
  assignments=()
  # A removal token only when a runner is registered: none is needed to
  # delete runners that never were.
  if [ "${recorded_mode:-host}" = host ] && printf '%s\n' "$runner_lines" | grep -q $'\037yes\037'; then
    require_gh_login
    removal_token="$(mint_token remove-token)" ||
      die "could not mint a removal token for $url; it needs $(token_permission)"
  fi
  [ -z "${RUNNER_HOME:-}" ] || assignments+=("RUNNER_HOME=$(home_word "$RUNNER_HOME")")
  # The token goes as an environment variable (ssh_with_tokens), out of every
  # command line, config.sh's too (it reads ACTIONS_RUNNER_INPUT_TOKEN). The Mac's own user can still read it in the
  # setup's starting environment (ps -E) while it runs; it lasts an hour.
  status=0
  ssh_with_tokens -t "$host" "cd \"\$HOME\"/$(printf '%q' "$runner_home/current") && env ${assignments[*]+"${assignments[*]}"} bash runner/host-setup.sh --remove" ||
    status=$?
  if [ "$status" != 0 ]; then
    printf '::error::removing the runners on %s failed above (exit %s)\n' "$host" "$status" >&2
    exit "$status"
  fi
  printf 'Removed the runners of %s from %s.\n' "$url" "$host"
  printf 'The runner files (~/%s) and the toolchain stay on %s.\n' "$runner_home" "$machine"
  exit 0
fi

# Setup.
require_cmd ssh scp tar
payload_root="$(cd "$here/.." && pwd -P)"

# payload_version - the name of the version directory on the Mac: the version
# in package.json when this runs from the installed package, which has one
# beside runner/; in a checkout, `git describe --always --dirty`. Called
# through $(...), so a failure returns and the caller dies.
payload_version() {
  local version
  if [ -f "$payload_root/package.json" ]; then
    version="$(sed -nE 's/^  "version": *"([^"]+)".*/\1/p' "$payload_root/package.json")" || return 1
  else
    version="$(git -C "$payload_root" describe --always --dirty 2>/dev/null)" || return 1
  fi
  [[ "$version" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]] || return 1
  printf '%s\n' "$version"
}
if [ -f "$payload_root/package.json" ]; then
  version="$(payload_version)" || die "no version in $payload_root/package.json to name the runner files by"
else
  require_cmd git
  version="$(payload_version)" ||
    die "git describe could not name a version for $payload_root; run this from a git checkout, or from the app-tooling package"
  log "shipping the runner files in $payload_root as they are on disk, uncommitted changes included"
fi

# The mode first, from the Mac, so that only host mode asks for a gh login and
# a mode change is refused before anything is shipped. now= is the Mac's clock
# before the setup: a slot's failed registration from before it may be one this
# setup fixes.
read_facts "$host_home"
setup_started="$mac_now"
# On Linux, whether the machine can run the Android emulator, unless it is set
# up without Android E2E.
if [ "$platform" = linux ]; then
  if [ "$no_android_e2e" = 1 ]; then
    log "--no-android-e2e: the runners on $host get the label no-android-e2e; point no Android E2E job at them"
  else
    past_it="or, for a machine that runs no Android E2E (checks, unit tests and builds), set it up with --no-android-e2e"
    [ "$machine_arch" = x86_64 ] ||
      die "an x86_64 machine is needed for Android E2E; this one is ${machine_arch:-of an unknown architecture} (the workflows run an x86_64 Android system image). Use an x86_64 machine, $past_it"
    case "$machine_kvm" in
      ok) ;;
      # Opens only for its group: the setup on the machine adds the runners' user (RUNNER_USER) to it.
      group) log "/dev/kvm on $host opens only for its group; the setup there adds the runners' user to it" ;;
      missing)
        die "no /dev/kvm on $host: hardware virtualisation is off in the firmware, or this is a cloud machine without nested virtualisation. Turn it on (VT-x or AMD-V in the firmware, or the provider's nested virtualisation), $past_it"
        ;;
      *)
        die "/dev/kvm exists on $host but KVM is not enabled in its kernel or firmware (no /sys/module/kvm), so the device opens for nobody. Use a kernel with KVM and turn on VT-x or AMD-V in the firmware, $past_it"
        ;;
    esac
  fi
fi
mode="${mode:-${recorded_mode:-host}}"
if [ -n "$recorded_mode" ] && [ "$mode" != "$recorded_mode" ]; then
  die "$host is set up in $recorded_mode mode; remove it first ($command_name $host $url --remove), then set up $mode"
fi
# Host mode waits for a runner to show as online; tart mode for each slot to
# register, clone, boot two macOS guests at once, connect and mount, which on
# a first setup, after an image build or after the agents reload takes minutes.
if [ -z "$wait_seconds" ]; then
  if [ "$mode" = tart ]; then wait_seconds=300; else wait_seconds=60; fi
fi
if [ -n "$vm_cpus$vm_memory_gb" ] && [ "$mode" != tart ]; then
  usage "--vm-cpus and --vm-memory-gb size the tart virtual machines; they go with --mode tart, not $mode mode"
fi
[ "$mode" != host ] || require_gh_login

work="$(mktemp -d)" || die "could not create a temporary directory"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'

group "Ship the runner files"
# COPYFILE_DISABLE keeps macOS tar from adding a ._ file of extended
# attributes beside each file.
env COPYFILE_DISABLE=1 tar -czf "$work/runner.tar.gz" -C "$payload_root" runner lib setup ||
  die "could not pack runner/, lib/ and setup/ of $payload_root"
scp -q "$work/runner.tar.gz" "$host:$runner_home.tar.gz" || die "could not copy the runner files to $host"
remote ship "$runner_home" "$version" || die "could not unpack the runner files into ~/$runner_home/$version on $host"
endgroup
printf 'Shipped %s to %s:~/%s/%s\n' "$version" "$host" "$runner_home" "$version"

assignments=("RUNNER_URL=$(printf '%q' "$url")" "RUNNER_MODE=$mode")
count="$runners"

if [ "$mode" = host ]; then
  if [ -z "$count" ]; then
    count="$highest"
    [ "$count" -ge 1 ] || count=1
  fi
  need_registration=0 need_removal=0
  for ((index = 1; index <= count; index++)); do
    printf '%s\n' "$runner_lines" | grep -q "^$index"$'\037'"yes"$'\037' || need_registration=1
  done
  while IFS=$'\037' read -r index registered _; do
    [ -n "$index" ] || continue
    if [ "$index" -gt "$count" ] && [ "$registered" = yes ]; then need_removal=1; fi
  done <<<"$runner_lines"
  if [ "$need_registration" = 1 ]; then
    registration_token="$(mint_token registration-token)" ||
      die "could not mint a registration token for $url; it needs $(token_permission)"
  fi
  if [ "$need_removal" = 1 ]; then
    removal_token="$(mint_token remove-token)" ||
      die "could not mint a removal token for $url, to unregister the runners past $count; it needs $(token_permission)"
  fi
fi
[ -z "$count" ] || assignments+=("RUNNER_COUNT=$count")
[ -z "$name" ] || assignments+=("RUNNER_NAME=$(printf '%q' "$name")")
[ -z "$labels" ] || assignments+=("RUNNER_LABELS=$(printf '%q' "$labels")")
[ -z "$runner_group" ] || assignments+=("RUNNER_GROUP=$(printf '%q' "$runner_group")")
[ -z "${RUNNER_HOME:-}" ] || assignments+=("RUNNER_HOME=$(home_word "$RUNNER_HOME")")
[ "$no_android_e2e" != 1 ] || assignments+=("RUNNER_NO_ANDROID_E2E=1")

if [ "$mode" = tart ]; then
  if [ -n "${RUNNER_XCODE_XIP:-}" ] && [ -f "$RUNNER_XCODE_XIP" ]; then
    xip="$runner_home/xcode/${RUNNER_XCODE_XIP##*/}"
    local_size="$(wc -c <"$RUNNER_XCODE_XIP" | tr -d ' ')" || die "could not read the size of $RUNNER_XCODE_XIP"
    remote_size="$(remote size "$xip")" || die "could not ask $host about ~/$xip"
    if [ "$remote_size" = "$local_size" ]; then
      log "the Mac already has $xip, the size of $RUNNER_XCODE_XIP, in its home; not copying it again"
    else
      group "Copy the Xcode archive to $host"
      # shellcheck disable=SC2029 # quoted here to expand there
      ssh "$host" "mkdir -p \"\$HOME\"/$(printf '%q' "${xip%/*}")" || die "could not create ~/${xip%/*} on $host"
      scp -q "$RUNNER_XCODE_XIP" "$host:$xip" || die "could not copy $RUNNER_XCODE_XIP to $host"
      endgroup
    fi
    assignments+=("RUNNER_XCODE_XIP=$(home_word "$xip")")
  elif [ -n "${RUNNER_XCODE_XIP:-}" ]; then
    assignments+=("RUNNER_XCODE_XIP=$(printf '%q' "$RUNNER_XCODE_XIP")")
  fi
  for variable in RUNNER_IMAGE RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID; do
    [ -z "${!variable:-}" ] || assignments+=("$variable=$(printf '%q' "${!variable}")")
  done
  [ -z "$vm_cpus" ] || assignments+=("RUNNER_VM_CPU=$vm_cpus")
  [ -z "$vm_memory_gb" ] || assignments+=("RUNNER_VM_MEMORY_GB=$vm_memory_gb")
fi
yes_flag=""
[ "$yes" != 1 ] || yes_flag=" --yes"

group "Set up the runners on $host"
# ssh -t gives host-setup.sh a terminal, so its questions reach you. The
# tokens go as environment variables (ssh_with_tokens), out of every command
# line, config.sh's too (it reads ACTIONS_RUNNER_INPUT_TOKEN). The Mac's own user can still read them in the setup's
# starting environment (ps -E) while it runs; they last an hour.
status=0
ssh_with_tokens -t "$host" "cd \"\$HOME\"/$(printf '%q' "$runner_home/current") && env ${assignments[*]+"${assignments[*]}"} bash runner/host-setup.sh$yes_flag" ||
  status=$?
endgroup
if [ "$status" != 0 ]; then
  printf '::error::the setup on %s failed above (exit %s)\n' "$host" "$status" >&2
  exit "$status"
fi
remote prune "$runner_home" "$kept_versions" ||
  warn "could not delete the runner files older than the newest $kept_versions versions in ~/$runner_home on $host"

tart_home="${RUNNER_HOME:-macos-runner/tart}"
slot_states=() slot_failures=() start_failures=() slot_name="" slot_labels=""
# slots_registered - 0 once every slot is loaded, registered and has started
# its runner in its virtual machine (slot<i>.ready, written once the shared
# cache is mounted and writable there, newer than the registration), or as
# soon as one failed during this setup: its registration (slot_failures), or
# what came after it, the clone, the boot or the mount (start_failures, from
# slot<i>.last, when it is newer than the slot's last start); 1 while one is
# still to come. slot_states holds each slot's line. Every time is UTC in one
# fixed format, so lexical order is time order.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
slots_registered() {
  local listing lines slot loaded record waiting last ready state rest when message registered_at ready_at starting all=0
  slot_states=() slot_failures=() start_failures=() slots_starting=() slots_pending=0
  if ! listing="$(remote slots "$tart_home")"; then
    slot_states=("?"$'\037'"could not read the slots' state on $host over ssh")
    return 1
  fi
  slot_name="$(printf '%s\n' "$listing" | sed -n 's/^RUNNER_NAME=//p')"
  slot_labels="$(printf '%s\n' "$listing" | sed -n 's/^RUNNER_LABELS=//p')"
  lines="$(printf '%s\n' "$listing" | sed -n 's/^slot=//p')"
  if [ -z "$lines" ]; then
    slot_states=("?"$'\037'"no runner.env in $tart_home on $host")
    return 1
  fi
  while IFS=$'\037' read -r slot loaded record waiting last ready; do
    [ -n "$slot" ] || continue
    ready_at="" starting=0
    case "$ready" in "ready "*) rest="${ready#ready }" && ready_at="${rest%% *}" ;; esac
    case "$record" in
      "ok "*)
        registered_at="${record#ok }"
        if [ -n "$ready_at" ] && [[ ! "$ready_at" < "$registered_at" ]]; then
          state="registered at $registered_at, its runner started at $ready_at, waiting for a job or running one"
        else
          state="registered at $registered_at, starting its virtual machine"
          starting=1
        fi
        ;;
      "failed "*)
        rest="${record#failed }"
        when="${rest%% *}"
        message="${rest#* }"
        state="registration failed at $when: $message"
        all=1 slots_pending=1
        [[ "$when" < "$setup_started" ]] || slot_failures+=("slot $slot: $message")
        ;;
      *)
        state="not registered yet${waiting:+ (waiting: $waiting)}"
        all=1 slots_pending=1
        ;;
    esac
    case "$last" in
      "failed "*)
        rest="${last#failed }"
        when="${rest%% *}"
        message="${rest#* }"
        # A failure after the slot's last start that this setup saw happen.
        if [[ ! "$when" < "$setup_started" ]] && [[ "$when" > "$ready_at" ]]; then
          state="$state; failed at $when: $message"
          start_failures+=("$message")
          starting=0
        fi
        ;;
    esac
    if [ "$loaded" != yes ]; then
      state="not loaded; $state"
      all=1 slots_pending=1
    fi
    # A slot that is only still starting is named apart from one not there yet.
    if [ "$starting" = 1 ]; then
      all=1
      [ "$loaded" != yes ] || slots_starting+=("$slot")
    fi
    slot_states+=("$slot"$'\037'"$state")
  done <<<"$lines"
  [ "${#slot_failures[@]}" -eq 0 ] && [ "${#start_failures[@]}" -eq 0 ] || return 0
  return "$all"
}
listed_runner=""
# slot_runner_listed - 0 when GitHub lists a runner named <name>-slot..., or
# one with every label the slots register with; listed_runner holds it.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
slot_runner_listed() {
  local listing
  listing="$(gh api --paginate "$api/actions/runners" \
    --jq '.runners[] | [.name, .status, ([.labels[].name] | join(","))] | @tsv')" || return 1
  listed_runner="$(printf '%s\n' "$listing" | awk -F '\t' -v prefix="$slot_name-slot" -v labels="$slot_labels" '
    $1 == "" { next }
    index($1, prefix) == 1 { print; exit }
    labels != "" {
      n = split(labels, wanted, ","); have = "," $3 ","; found = 1
      for (i = 1; i <= n; i++) if (index(have, "," wanted[i] ",") == 0) found = 0
      if (found) { print; exit }
    }')"
  [ -n "$listed_runner" ]
}

if [ "$mode" = tart ]; then
  group "Verify the slots"
  echo "waiting up to ${wait_seconds}s for every slot to register and start its virtual machine (REMOTE_SETUP_WAIT_SECONDS)"
  registered=0
  if wait_until "$wait_seconds" 2 slots_registered; then registered=1; fi
  waited="$wait_until_elapsed"
  github=""
  if [ "$registered" = 1 ] && [ "${#slot_failures[@]}" -eq 0 ] && [ "${#start_failures[@]}" -eq 0 ]; then
    if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
      remaining=$((wait_seconds - waited))
      [ "$remaining" -ge 0 ] || remaining=0
      if wait_until "$remaining" 5 slot_runner_listed; then
        github="$(printf '%s' "$listed_runner" | tr '\t' ' ')"
      else
        github=missing
      fi
    else
      github=skipped
    fi
  fi
  endgroup

  printf '\nhost     %s\nmode     tart\nversion  %s\n' "$host" "$version"
  for line in "${slot_states[@]+"${slot_states[@]}"}"; do
    printf 'slot     %s  %s\n' "${line%%$'\037'*}" "${line#*$'\037'}"
  done
  if [ "${#slot_failures[@]}" -gt 0 ]; then
    for line in "${slot_failures[@]}"; do printf '::error::%s\n' "$line" >&2; done
    printf 'A slot could not register its runner. Check the GitHub App identifiers and its key\n'
    printf '(docs/runners-tart.md), then re-run; each slot logs to ~/Library/Logs/macos-runner/slot<i>.log on %s.\n' "$host"
    exit 1
  fi
  if [ "${#start_failures[@]}" -gt 0 ]; then
    for line in "${start_failures[@]}"; do printf '::error::%s\n' "$line" >&2; done
    printf 'A slot registered its runner but could not start it, and takes no job until that is fixed;\n'
    printf 'each slot logs to ~/Library/Logs/macos-runner/slot<i>.log on %s (docs/runners-tart.md, "How a slot runs a job").\n' "$host"
    exit 1
  fi
  if [ "$registered" != 1 ]; then
    if [ "${#slots_starting[@]}" -gt 0 ]; then
      warn "slot ${slots_starting[*]} registered its runner but was still starting its virtual machine on $host after ${wait_seconds}s (the clone, the boot, ssh and the cache mount); it may yet come up: see with $command_name $host --status, or give it longer with REMOTE_SETUP_WAIT_SECONDS"
    fi
    # Any other slot, or no state read at all, is named by the general warning.
    [ "$slots_pending" = 0 ] && [ "${#slots_starting[@]}" -gt 0 ] ||
      warn "not every slot registered and started its runner on $host after ${wait_seconds}s; look at ~/Library/Logs/macos-runner/slot<i>.log there"
    exit 1
  fi
  case "$github" in
    skipped) printf 'github   check skipped: no gh login (tart mode does not need one)\n' ;;
    missing)
      printf 'github   no runner named %s-slot* or labelled %s listed on %s\n' "$slot_name" "$slot_labels" "$url"
      warn "no slot runner is listed on $url; a just-in-time runner is listed only while its registration or job is live, so between jobs this can be normal"
      ;;
    *) printf 'github   %s\n' "$github" ;;
  esac
  printf 'See the slots with: %s %s --status\n' "$command_name" "$host"
  exit 0
fi

group "Verify the runners"
# Each runner's service through the platform layer just shipped.
read_facts "$host_home" "$runner_home/current/runner/platform/$platform.sh"
names=()
for ((index = 1; index <= count; index++)); do
  line="$(printf '%s\n' "$runner_lines" | grep "^$index"$'\037' || true)"
  IFS=$'\037' read -r _ _ runner_name service loaded <<<"$line"
  [ -n "$runner_name" ] || die "no agentName in $host_home/$index/.runner on $host; host-setup.sh did not register runner $index"
  names+=("$runner_name")
  [ "$loaded" != yes ] || continue
  if [ "$platform" = macos ]; then
    warn "the service of $runner_name${service:+ ($service)} is not running in the logged-in screen session on $host, where the simulator works"
    printf '  Reboot the Mac: automatic login starts the service in that session. Or log in\n'
    printf '  at its screen and run from Terminal: cd %s/%s && ./svc.sh stop && ./svc.sh start\n' "$host_home_shown" "$index"
  else
    warn "the service of $runner_name${service:+ ($service)} is not running on $host"
    printf '  Start it there: sudo systemctl start %s\n' "${service:-<its unit>}"
  fi
done

# runners_online - whether GitHub lists every one of names as online; it
# records the status and labels it saw for each in states, for the summary.
states=()
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
runners_online() {
  local listing line runner all=0
  listing="$(gh api --paginate "$api/actions/runners" \
    --jq '.runners[] | [.name, .status, ([.labels[].name] | join(","))] | @tsv')" || return 1
  states=()
  for runner in "${names[@]}"; do
    line="$(printf '%s\n' "$listing" | awk -F '\t' -v name="$runner" '$1 == name { print; exit }')"
    if [ -z "$line" ]; then
      states+=("$runner"$'\037'"not found"$'\037'"${labels:-$default_label}")
      all=1
      continue
    fi
    states+=("$(printf '%s' "$line" | tr '\t' '\037')")
    [ "$(printf '%s\n' "$line" | cut -f2)" = online ] || all=1
  done
  return "$all"
}
online=0
if wait_until "$wait_seconds" 5 runners_online; then online=1; fi
endgroup

printf '\nhost     %s\nmode     host\nversion  %s\n' "$host" "$version"
offline=""
for line in "${states[@]+"${states[@]}"}"; do
  IFS=$'\037' read -r runner_name runner_status runner_labels <<<"$line"
  printf 'runner   %s  %s  %s\n' "$runner_name" "$runner_status" "$runner_labels"
  [ "$runner_status" = online ] || offline="${offline:+$offline, }$runner_name"
done
if [ "$online" != 1 ]; then
  if [ "$platform" = macos ]; then
    warn "${offline:-the runners} not online on $url after ${wait_seconds}s; look at ~/Library/Logs/actions.runner.*/ on $host"
  else
    warn "${offline:-the runners} not online on $url after ${wait_seconds}s; look at journalctl -u 'actions.runner.*' on $host"
  fi
  exit 1
fi
exit
