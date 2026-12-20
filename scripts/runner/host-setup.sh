#!/usr/bin/env bash
# Turn a dedicated machine into self-hosted GitHub Actions runners: an Apple
# Silicon Mac for iOS simulator E2E, or an x86_64 Ubuntu machine for Android
# E2E. remote-setup.sh (the app-tooling package's setup-macos-runner or
# setup-linux-runner) ships it to the machine with runner/, lib/ and setup/
# beside it and runs it there; on the machine itself, run it from such a tree
# (a checkout's scripts/ is one), as the user the runners will run as (on a
# Mac, logged in at its own screen; on Linux, a user with sudo, by default
# github-runner):
#
#   RUNNER_URL=https://github.com/<organisation> \
#   RUNNER_REGISTRATION_TOKEN=<token> \
#     bash scripts/runner/host-setup.sh [--yes]     set up or update
#   bash scripts/runner/host-setup.sh --status      show each runner, change nothing
#   RUNNER_REMOVAL_TOKEN=<token> \
#     bash scripts/runner/host-setup.sh --remove    stop, uninstall, unregister
#
# This script does the work every mode shares: it checks the machine (on a
# Mac: Apple Silicon, disk, automatic login, a GUI session, kept awake, with
# automatic macOS updates off; on Linux: x86_64, KVM, disk, with sleep masked
# and automatic reboots off). What it does differently per operating system is
# the platform layer's, scripts/runner/platform/<platform>.sh, sourced first
# by `uname -s` (Darwin: macos, Linux: linux; any other is refused). The
# runners themselves are a plug-in adapter's, chosen with RUNNER_MODE:
# scripts/runner/adapters/<mode>.sh, sourced next, which defines
# adapter_check, adapter_setup, adapter_status and adapter_remove, and names
# the platforms it runs on in a line of its own, ADAPTER_PLATFORMS="...",
# read before it is sourced: a mode the platform has not is refused before
# anything changes, naming the modes it has.
#   host  (the default) RUNNER_COUNT runners directly on the Mac, under this
#         user, each with its own directory, service, simulator and ports
#   tart  one fresh Tart virtual machine per job, at most two at once
# The active mode is recorded in the platform's state directory
# (~/.macos-runner/mode on a Mac); setting up another mode while one is
# installed is refused until --remove has run.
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
#                              Each token may come as LC_RUNNER_<the same name
#                              without RUNNER_> instead, which is how
#                              remote-setup.sh sends it over ssh; either way it
#                              is taken out of the environment at once, so no
#                              program this script starts inherits it.
#   RUNNER_NAME                the name prefix, runner i is <RUNNER_NAME>-<i>;
#                              default: hostname -s
#   RUNNER_LABELS              default: the platform's, macos-runner on a Mac
#                              (comma-separated for more)
#   RUNNER_GROUP               optional: an organisation's runner group
#   RUNNER_HOME                where the adapter keeps its runners, an absolute
#                              path other than / and $HOME; default in host mode
#                              the platform's PLATFORM_HOST_HOME ($HOME/actions-runners
#                              on a Mac, /opt/actions-runners on Linux, where the
#                              runners' own user owns it), and for another mode
#                              its name in the platform's ship directory
#                              ($HOME/macos-runner/tart on a Mac)
#   RUNNER_USER                Linux: the runners' user, default github-runner,
#                              made by the setup with no sudo rights
#   RUNNER_MIN_FREE_GB         default: 60, the free disk the job-started hook
#                              demands before every job
#   RUNNER_PNPM_STORE_CAP_GB   default 20, and each kept cache's cap the platform
#                              names (platform_caches): on a Mac
#                              RUNNER_COCOAPODS_CAP_GB and RUNNER_DERIVED_DATA_CAP_GB,
#                              10 and 30; on Linux RUNNER_GRADLE_CAP_GB and
#                              RUNNER_ANDROID_CACHE_CAP_GB, 20 and 10: the sizes
#                              past which the job hooks empty the cache they name
# For the tests: HOST_SETUP_SCRIPTS, the directory holding toolchain.sh and
# ios.sh, which the host adapter and the macOS platform layer run (default:
# scripts/setup beside runner/).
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

# The tokens, from RUNNER_<KIND>_TOKEN or LC_RUNNER_<KIND>_TOKEN, kept as
# plain shell variables: unset first, so the assignment does not export them
# to every program the setup runs (config.sh is given its token itself).
# remote-setup.sh also sends each under its previous name,
# LC_MACOS_RUNNER_<KIND>_TOKEN, for a Mac still on the previous runner files;
# not read here, it is dropped all the same.
for variable in RUNNER_REGISTRATION_TOKEN RUNNER_REMOVAL_TOKEN; do
  sent="LC_$variable"
  token="${!variable:-${!sent:-}}"
  unset "$variable" "$sent" "LC_MACOS_$variable"
  [ -z "$token" ] || printf -v "$variable" '%s' "$token"
done
unset token sent

# The platform layer of the operating system this runs on.
system="$(uname -s)" || die "could not read the operating system (uname -s)"
case "$system" in
  Darwin) PLATFORM=macos ;;
  Linux) PLATFORM=linux ;;
  *) die "this machine runs $system; the runners are set up on macOS (Darwin) and Linux only" ;;
esac
platform_layer="$here/platform/$PLATFORM.sh"
[ -f "$platform_layer" ] ||
  die "no platform layer for $PLATFORM ($platform_layer): these runner files cannot set runners up on $PLATFORM; ship a version that can"
# shellcheck source=scripts/runner/platform/macos.sh
. "$platform_layer"

state="$PLATFORM_STATE_DIR"
mode_file="$state/mode"
recorded_mode=""
if [ -f "$mode_file" ]; then
  recorded_mode="$(cat "$mode_file")"
fi
if [ -n "${RUNNER_MODE:-}" ] && [ -n "$recorded_mode" ] && [ "$RUNNER_MODE" != "$recorded_mode" ]; then
  die "this $PLATFORM_MACHINE_WORD's runners are set up in $recorded_mode mode; run --remove first (it unregisters them), then set up $RUNNER_MODE"
fi
RUNNER_MODE="${RUNNER_MODE:-${recorded_mode:-host}}"

# adapter_platforms ADAPTER: the platforms ADAPTER runs on, from its
# ADAPTER_PLATFORMS="..." line, read without sourcing it.
adapter_platforms() { sed -n 's/^ADAPTER_PLATFORMS="\(.*\)"$/\1/p' "$1" | sed -n 1p; }

# The modes this platform has: the adapters beside this script that name it.
known_modes=""
for adapter in "$here"/adapters/*.sh; do
  [ -f "$adapter" ] || continue
  platforms="$(adapter_platforms "$adapter")"
  case " $platforms " in *" $PLATFORM "*) ;; *) continue ;; esac
  adapter="${adapter##*/}"
  known_modes="${known_modes:+$known_modes, }${adapter%.sh}"
done
# Refused before anything else, so a mode this platform has not never
# changes it.
adapter="$here/adapters/$RUNNER_MODE.sh"
[ -f "$adapter" ] || die "unknown runner mode '$RUNNER_MODE' (known: ${known_modes:-none})"
platforms="$(adapter_platforms "$adapter")"
[ -n "$platforms" ] ||
  die "the $RUNNER_MODE adapter ($adapter) declares no ADAPTER_PLATFORMS line, so the platforms it runs on are unknown"
case " $platforms " in
  *" $PLATFORM "*) ;;
  *) die "$RUNNER_MODE mode runs on $platforms, not on $PLATFORM; the modes on $PLATFORM are: ${known_modes:-none}" ;;
esac

case "$RUNNER_MODE" in
  host) default_home="$PLATFORM_HOST_HOME" ;;
  *) default_home="$PLATFORM_SHIP_DIR/$RUNNER_MODE" ;;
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
RUNNER_LABELS="${RUNNER_LABELS:-$PLATFORM_DEFAULT_LABEL}"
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
# Each kept cache's cap the platform names, its default when unset; listed on
# a line of their own, then looped over.
cache_variables=()
platform_cache_lines="$(platform_caches)" || die "the platform layer could not list its kept caches"
while IFS='|' read -r _ _ cache_variable cache_default _; do
  [ -n "$cache_variable" ] || continue
  printf -v "$cache_variable" '%s' "${!cache_variable:-$cache_default}"
  export "${cache_variable?}"
  cache_variables+=("$cache_variable")
done <<<"$platform_cache_lines"
if [ -z "${RUNNER_NAME:-}" ]; then
  RUNNER_NAME="$(hostname -s)"
fi
export RUNNER_MODE RUNNER_HOME RUNNER_LABELS RUNNER_GROUP RUNNER_COUNT RUNNER_NAME RUNNER_MIN_FREE_GB \
  RUNNER_PNPM_STORE_CAP_GB

if [ "$action" = setup ]; then
  require_env RUNNER_URL:"the organisation or repository URL, such as https://github.com/<organisation>"
  require_uint RUNNER_COUNT:"how many runners" RUNNER_MIN_FREE_GB RUNNER_PNPM_STORE_CAP_GB ${cache_variables[@]+"${cache_variables[@]}"}
  [ "$RUNNER_COUNT" -ge 1 ] || die "RUNNER_COUNT must be at least 1 (got $RUNNER_COUNT); to remove every runner, run --remove"
  if [ "$RUNNER_MODE" = tart ] && [ "$RUNNER_COUNT" -gt 2 ]; then
    die "tart mode runs at most 2 virtual machines (got RUNNER_COUNT=$RUNNER_COUNT): Apple's macOS licence allows two macOS virtual machines per Mac, and the Virtualization framework refuses a third"
  fi
  if [ "$RUNNER_MODE" = host ]; then
    # An iOS E2E job wants about four cores and 8 GB of memory: Xcode, the
    # simulator and Metro together. More runners than that is allowed, but
    # their jobs slow each other down and time out. An unreadable size is
    # the platform layer's warning, and no check.
    if cores="$(platform_cores)"; then
      [ "$RUNNER_COUNT" -le "$((cores / 4))" ] ||
        warn "$RUNNER_COUNT runners on $cores cores: more than one per 4 cores ($((cores / 4))), so their jobs will slow each other down"
    fi
    if memory_gb="$(platform_memory_gb)"; then
      [ "$RUNNER_COUNT" -le "$((memory_gb / 8))" ] ||
        warn "$RUNNER_COUNT runners in $memory_gb GB of memory: more than one per 8 GB ($((memory_gb / 8))), so their jobs will slow each other down"
    fi
  fi
fi

# free_gb PATH: whole gigabytes free on PATH's volume; the platform layer's
# platform_check and the adapters use it too.
free_gb() {
  local kilobytes
  kilobytes="$(df -k "$1" | awk 'NR == 2 { print $4 }')" || return 1
  case "$kilobytes" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s\n' "$((kilobytes / 1048576))"
}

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

platform_check

step "$RUNNER_MODE mode"
adapter_check

platform_keep_awake
platform_updates

if [ "$recorded_mode" != "$RUNNER_MODE" ]; then
  mkdir -p "$state"
  printf '%s\n' "$RUNNER_MODE" >"$mode_file"
  ok "recorded $RUNNER_MODE mode in $mode_file"
fi
adapter_setup
exit
