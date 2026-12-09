#!/usr/bin/env bash
# Turn a dedicated Apple Silicon Mac into self-hosted GitHub Actions runners
# for iOS simulator E2E. remote-setup.sh (the app-tooling package's
# setup-macos-runner) ships it to the Mac with runner/, lib/ and setup/ beside
# it and runs it there; on the Mac itself, run it from such a tree (a
# checkout's scripts/ is one), as the user the runners will run as, logged in
# at the Mac's own screen:
#
#   RUNNER_URL=https://github.com/<organisation> \
#   RUNNER_REGISTRATION_TOKEN=<token> \
#     bash scripts/runner/host-setup.sh [--yes]     set up or update
#   bash scripts/runner/host-setup.sh --status      show each runner, change nothing
#   RUNNER_REMOVAL_TOKEN=<token> \
#     bash scripts/runner/host-setup.sh --remove    stop, uninstall, unregister
#
# This script does the work every mode shares: it checks the Mac (Apple
# Silicon, disk, automatic login, a GUI session), keeps it awake and turns off
# automatic macOS updates. The runners themselves are a plug-in adapter's,
# chosen with RUNNER_MODE: scripts/runner/adapters/<mode>.sh, sourced, which
# defines adapter_check, adapter_setup, adapter_status and adapter_remove.
#   host  (the default) RUNNER_COUNT runners directly on the Mac, under this
#         user, each with its own directory, service, simulator and ports
#   tart  one fresh Tart virtual machine per job, at most two at once
# The active mode is recorded in ~/.macos-runner/mode; setting up another mode
# while one is installed is refused until --remove has run.
#
# Idempotent: every step checks before it changes anything, so a second run on
# a ready Mac prints only "ok" lines. Without --yes each change is asked about
# first; with it, the changes are made without asking. Automatic login is only
# ever checked, never changed, because setting it needs the user's password.
#
# Inputs, from the environment:
#   RUNNER_MODE                host (default) or tart
#   RUNNER_URL                 the organisation or repository URL (required to set up)
#   RUNNER_COUNT               how many runners, default 1; at least 1. Host mode
#                              warns past a quarter of the cores or one per 8 GB
#                              of memory; tart mode allows at most 2
#   RUNNER_REGISTRATION_TOKEN  needed only while a runner is not registered;
#                              read from the environment, never written anywhere
#   RUNNER_REMOVAL_TOKEN       needed to unregister a runner: by --remove, and
#                              when RUNNER_COUNT drops
#                              Each token may come as LC_MACOS_RUNNER_<the same
#                              name without RUNNER_> instead, which is how
#                              remote-setup.sh sends it over ssh; either way it
#                              is taken out of the environment at once, so no
#                              program this script starts inherits it.
#   RUNNER_NAME                the name prefix, runner i is <RUNNER_NAME>-<i>;
#                              default: hostname -s
#   RUNNER_LABELS              default: macos-runner (comma-separated for more)
#   RUNNER_GROUP               optional: an organisation's runner group
#   RUNNER_HOME                where the adapter keeps its runners, an absolute
#                              path other than / and $HOME; default
#                              $HOME/actions-runners (host), $HOME/macos-runner/tart (tart)
#   RUNNER_MIN_FREE_GB         default: 60, the free disk the job-started hook
#                              demands before every job
#   RUNNER_PNPM_STORE_CAP_GB, RUNNER_COCOAPODS_CAP_GB, RUNNER_DERIVED_DATA_CAP_GB
#                              defaults: 20, 10 and 30, the sizes past which the
#                              job hooks empty the cache they name
# For the tests: HOST_SETUP_SCRIPTS, the directory holding toolchain.sh and
# ios.sh, which the host adapter runs (default: scripts/setup beside runner/).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=scripts/lib/common.sh
. "$here/../lib/common.sh"
# Sourced second: its die, warn, step, ok, info and consent are the ones used
# below, so the output reads like the other machine setup scripts.
# shellcheck source=scripts/setup/lib.sh
. "$here/../setup/lib.sh"

action=setup
for arg in "$@"; do
  case "$arg" in
    --yes | -y) SETUP_YES=1 ;;
    --status | --remove)
      [ "$action" = setup ] || die "--status and --remove do not go together"
      action="${arg#--}"
      ;;
    *) die "unknown argument: $arg (known: --yes, --status, --remove)" ;;
  esac
done
export SETUP_YES="${SETUP_YES:-0}"

# The tokens, from RUNNER_<KIND>_TOKEN or LC_MACOS_RUNNER_<KIND>_TOKEN, kept as
# plain shell variables: unset first, so the assignment does not export them
# to every program the setup runs (config.sh is given its token itself).
for variable in RUNNER_REGISTRATION_TOKEN RUNNER_REMOVAL_TOKEN; do
  sent="LC_MACOS_$variable"
  token="${!variable:-${!sent:-}}"
  unset "$variable" "$sent"
  [ -z "$token" ] || printf -v "$variable" '%s' "$token"
done
unset token sent

state="$HOME/.macos-runner"
mode_file="$state/mode"
recorded_mode=""
if [ -f "$mode_file" ]; then
  recorded_mode="$(cat "$mode_file")"
fi
if [ -n "${RUNNER_MODE:-}" ] && [ -n "$recorded_mode" ] && [ "$RUNNER_MODE" != "$recorded_mode" ]; then
  die "this Mac's runners are set up in $recorded_mode mode; run --remove first (it unregisters them), then set up $RUNNER_MODE"
fi
RUNNER_MODE="${RUNNER_MODE:-${recorded_mode:-host}}"

# The known modes are the adapters beside this script.
known_modes=""
for adapter in "$here"/adapters/*.sh; do
  [ -f "$adapter" ] || continue
  adapter="${adapter##*/}"
  known_modes="${known_modes:+$known_modes, }${adapter%.sh}"
done

case "$RUNNER_MODE" in
  host) default_home="$HOME/actions-runners" ;;
  tart) default_home="$HOME/macos-runner/tart" ;;
  *) default_home="$HOME/macos-runner/$RUNNER_MODE" ;;
esac
RUNNER_HOME="${RUNNER_HOME:-$default_home}"
# The adapters delete under RUNNER_HOME: a relative path would depend on where
# this runs, and / or the home itself is never theirs.
case "$RUNNER_HOME" in
  /*) ;;
  *) die "RUNNER_HOME must be an absolute path (got $RUNNER_HOME), such as $default_home" ;;
esac
RUNNER_HOME="${RUNNER_HOME%/}"
case "$RUNNER_HOME" in
  "" | "${HOME%/}") die "RUNNER_HOME must be a directory of its own, not ${RUNNER_HOME:-/} (default: $default_home)" ;;
esac
RUNNER_LABELS="${RUNNER_LABELS:-macos-runner}"
RUNNER_GROUP="${RUNNER_GROUP:-}"
# A tart re-run without a count keeps the one in runner.env, as remote-setup.sh
# keeps the host runners' count from the runners on the Mac.
if [ -z "${RUNNER_COUNT:-}" ] && [ "$RUNNER_MODE" = tart ] && [ -f "$RUNNER_HOME/runner.env" ]; then
  RUNNER_COUNT="$(sed -n 's/^RUNNER_COUNT=//p' "$RUNNER_HOME/runner.env" | tail -n 1)"
fi
# A host re-run without a count keeps the runners there are: the highest
# runner directory's index, never 1 and the others removed.
if [ -z "${RUNNER_COUNT:-}" ] && [ "$RUNNER_MODE" = host ]; then
  for entry in "$RUNNER_HOME"/*/config.sh; do
    [ -f "$entry" ] || continue
    entry="${entry%/config.sh}"
    entry="${entry##*/}"
    case "$entry" in '' | *[!0-9]* | 0*) continue ;; esac
    [ "$entry" -le "${RUNNER_COUNT:-0}" ] || RUNNER_COUNT="$entry"
  done
fi
RUNNER_COUNT="${RUNNER_COUNT:-1}"
RUNNER_MIN_FREE_GB="${RUNNER_MIN_FREE_GB:-60}"
RUNNER_PNPM_STORE_CAP_GB="${RUNNER_PNPM_STORE_CAP_GB:-20}"
RUNNER_COCOAPODS_CAP_GB="${RUNNER_COCOAPODS_CAP_GB:-10}"
RUNNER_DERIVED_DATA_CAP_GB="${RUNNER_DERIVED_DATA_CAP_GB:-30}"
if [ -z "${RUNNER_NAME:-}" ]; then
  RUNNER_NAME="$(hostname -s)"
fi
export RUNNER_MODE RUNNER_HOME RUNNER_LABELS RUNNER_GROUP RUNNER_COUNT RUNNER_NAME RUNNER_MIN_FREE_GB \
  RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB
first_setup_free_gb=150

if [ "$action" = setup ]; then
  require_env RUNNER_URL:"the organisation or repository URL, such as https://github.com/<organisation>"
  require_uint RUNNER_COUNT:"how many runners" RUNNER_MIN_FREE_GB RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB \
    RUNNER_DERIVED_DATA_CAP_GB
  [ "$RUNNER_COUNT" -ge 1 ] || die "RUNNER_COUNT must be at least 1 (got $RUNNER_COUNT); to remove every runner, run --remove"
  if [ "$RUNNER_MODE" = tart ] && [ "$RUNNER_COUNT" -gt 2 ]; then
    die "tart mode runs at most 2 virtual machines (got RUNNER_COUNT=$RUNNER_COUNT): Apple's macOS licence allows two macOS virtual machines per Mac, and the Virtualization framework refuses a third"
  fi
  if [ "$RUNNER_MODE" = host ]; then
    # An iOS E2E job wants about four cores and 8 GB of memory: Xcode, the
    # simulator and Metro together. More runners than that is allowed, but
    # their jobs slow each other down and time out.
    cores="$(sysctl -n hw.ncpu 2>/dev/null)" || cores=""
    memory="$(sysctl -n hw.memsize 2>/dev/null)" || memory=""
    case "$cores" in
      '' | *[!0-9]*) warn "could not read the number of cores (sysctl -n hw.ncpu)" ;;
      *) [ "$RUNNER_COUNT" -le "$((cores / 4))" ] ||
        warn "$RUNNER_COUNT runners on $cores cores: more than one per 4 cores ($((cores / 4))), so their jobs will slow each other down" ;;
    esac
    case "$memory" in
      '' | *[!0-9]*) warn "could not read the memory size (sysctl -n hw.memsize)" ;;
      *) [ "$RUNNER_COUNT" -le "$((memory / 8589934592))" ] ||
        warn "$RUNNER_COUNT runners in $((memory / 1073741824)) GB of memory: more than one per 8 GB ($((memory / 8589934592))), so their jobs will slow each other down" ;;
    esac
  fi
fi

# free_gb PATH: whole gigabytes free on PATH's volume; the adapters use it too.
free_gb() {
  local kilobytes
  kilobytes="$(df -k "$1" | awk 'NR == 2 { print $4 }')" || return 1
  case "$kilobytes" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s\n' "$((kilobytes / 1048576))"
}

adapter="$here/adapters/$RUNNER_MODE.sh"
[ -f "$adapter" ] || die "unknown runner mode '$RUNNER_MODE' (known: ${known_modes:-none})"
# shellcheck source=scripts/runner/adapters/host.sh
. "$adapter"

case "$action" in
  status)
    if [ -n "$recorded_mode" ]; then
      printf 'mode:     %s\n' "$RUNNER_MODE"
    else
      printf 'mode:     %s (nothing set up yet)\n' "$RUNNER_MODE"
    fi
    adapter_status
    exit 0
    ;;
  remove)
    adapter_remove
    rm -f "$mode_file"
    ok "removed the $RUNNER_MODE runners"
    exit 0
    ;;
esac

step "Apple Silicon and disk"
architecture="$(uname -m)"
[ "$architecture" = arm64 ] || die "this Mac is $architecture; the runner needs Apple Silicon (arm64)"
free="$(free_gb /)" || die "could not read the free disk space on / from df"
if [ -z "$recorded_mode" ] && [ "$free" -lt "$first_setup_free_gb" ]; then
  die "only $free GB free on /; a new runner needs at least $first_setup_free_gb GB (Xcode, simulator runtimes, builds)"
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

step "$RUNNER_MODE mode"
adapter_check

power_ready() {
  local settings pair key want
  settings="$(pmset -g)" || return 1
  for pair in sleep:0 disksleep:0 displaysleep:0; do
    key="${pair%%:*}"
    want="${pair##*:}"
    [ "$(printf '%s\n' "$settings" | awk -v k="$key" '$1 == k { print $2; exit }')" = "$want" ] || return 1
  done
}
step "keep the Mac awake"
if power_ready; then
  ok "sleep, disk sleep and display sleep are off"
else
  consent "Turn off sleep, disk sleep and display sleep (sudo pmset)"
  sudo pmset -a sleep 0 disksleep 0 displaysleep 0
  ok "sleep, disk sleep and display sleep turned off"
fi

software_update=/Library/Preferences/com.apple.SoftwareUpdate
update_keys="AutomaticCheckEnabled AutomaticDownload AutomaticallyInstallMacOSUpdates"
updates_off() {
  local key
  for key in $update_keys; do
    [ "$(defaults read "$software_update" "$key" 2>/dev/null || true)" = 0 ] || return 1
  done
}
step "automatic macOS updates"
if updates_off; then
  ok "automatic macOS updates are off"
else
  consent "Turn off automatic macOS updates (sudo softwareupdate, sudo defaults write)"
  sudo softwareupdate --schedule off >/dev/null
  for key in $update_keys; do
    sudo defaults write "$software_update" "$key" -bool false
  done
  ok "automatic macOS updates turned off"
fi

if [ "$recorded_mode" != "$RUNNER_MODE" ]; then
  mkdir -p "$state"
  printf '%s\n' "$RUNNER_MODE" >"$mode_file"
  ok "recorded $RUNNER_MODE mode in $mode_file"
fi
adapter_setup
