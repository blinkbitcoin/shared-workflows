#!/usr/bin/env bash
# The job hooks of a self-hosted host-mode runner (scripts/runner/adapters/host.sh
# installs them): each job starts on a machine as clean as a hosted runner,
# keeping the installed toolchain, the platform's tools (on a Mac Xcode and
# the simulator runtimes), and the kept caches that make the next job faster,
# each under a size cap.
#
#   RUNNER_PLATFORM=<platform> bash job-cleanup.sh started|completed
#
# The runner calls a hook with no arguments, so the host adapter points
# ACTIONS_RUNNER_HOOK_JOB_STARTED and ACTIONS_RUNNER_HOOK_JOB_COMPLETED at two
# wrappers in RUNNER_DIR/hooks, each naming the platform (RUNNER_PLATFORM) and
# passing its phase here. What differs by platform (the boot time, the device
# erased, the kept caches besides the pnpm store, the state directory) comes
# from the platform layer, platform/<RUNNER_PLATFORM>.sh beside this script,
# where the host adapter copies it with lib.sh.
#
# What follows describes a Mac (platform/macos.sh) first and then Linux
# (platform/linux.sh); the state directory is PLATFORM_STATE_DIR, ~/.macos-runner
# on a Mac and ~/.linux-runner on Linux, and the busy marks and the cache lock
# below live in it.
#
# started    shut the simulators down and clean; then, if / has less than
#            RUNNER_MIN_FREE_GB (default 60) free, empty the three caches too,
#            and if it is still short, fail the job before it starts, which
#            reads better than a build dying halfway with a full disk.
# completed  the same cleaning, plus the job's RUNNER_TEMP and GITHUB_WORKSPACE;
#            always exits 0, so a cleanup problem never turns a passed job red.
#
# Cleaned every job: the simulators (shut down and erased), the CoreSimulator
# caches, Maestro's test output, and TMPDIR entries more than a day old (the
# last three shared by every runner of the Mac, below). On Linux
# (platform/linux.sh): the locks a stopped emulator left in this runner's
# virtual device, which is kept warm with its snapshot, Maestro's test output
# and /tmp's day-old entries of this user; the kept caches are Gradle's and
# the Android SDK manager's downloads, and the disk hint names Android's.
#
# Several runners on one Mac, under one user (scripts/runner/adapters/host.sh),
# share $HOME, so the hooks keep out of each other's way:
#   - each runner's .env names its own simulator, WORKFLOWS_SIM_NAME, and only
#     that one is shut down and erased, by the identifier of the available
#     device of that name (unset: every simulator, the single runner's way);
#   - each runner marks itself busy at start, in
#     ~/.macos-runner/busy/<RUNNER_INDEX> (default 1), holding its process id
#     and the time, and clears the mark at completion; a mark older than 24
#     hours is stale and ignored;
#   - what the runners share (the CoreSimulator caches, Maestro's test
#     output, TMPDIR's old entries and the three kept caches) is emptied only
#     while this hook holds ~/.macos-runner/cache-lock (a directory: mkdir
#     either makes it or fails, holding the holder's process id) and no other
#     runner is busy. The lock
#     is held only for the busy mark's write and for those shared deletions,
#     never for this runner's own cleaning. A cap overrun is skipped, with a
#     log line, until a later hook finds the Mac idle; the low-disk gate at
#     start fails the job, naming the free space, when it cannot empty them.
#     The busy mark is written under the same lock, so no job starts while a
#     cache is being emptied: a start hook that cannot have the lock within
#     RUNNER_CACHE_LOCK_WAIT_SECONDS (default 600) fails the job rather than
#     start it beside the emptying (a completion hook leaves the shared caches
#     alone instead). A lock whose process has exited, or that is older than
#     the last boot, is a hook's that died, and is taken over: moved aside,
#     and judged again once aside, so that of two waiters taking it over at
#     once only one removes it, and the other gives back the live lock it
#     moved. A hook lets go only of a lock that still holds its process id.
# Kept between jobs, each measured with du -sk and emptied, alone, once it
# grows past its cap (whole gigabytes, from the runner's .env):
#   the pnpm store      RUNNER_PNPM_STORE_CAP_GB    default 20
#   CocoaPods' cache    RUNNER_COCOAPODS_CAP_GB     default 10
#   Xcode DerivedData   RUNNER_DERIVED_DATA_CAP_GB  default 30
# The workflows skip their actions/cache steps for the pnpm store and CocoaPods
# on a self-hosted runner, so these local caches are never uploaded.
# A malformed cap or minimum fails the job at start; at completion it is a
# warning, and that cache is left alone.
#
# The cleaning deletes only inside $HOME and RUNNER_DIR/_work, and in the
# platform's temporary directory (platform_tmp_dir: on a Mac TMPDIR, and none
# when it is unset) only entries this user owns that are more than a day old.
# RUNNER_DIR defaults to two levels above this script, where the host adapter
# puts it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=scripts/lib/common.sh
. "$here/../lib/common.sh"
# The lock and the file ages, shared with the runner setup; beside this script
# in the runner's hooks, where the host adapter copies both.
# shellcheck source=scripts/runner/lib.sh
. "$here/lib.sh"

phase="${1:-}"
case "$phase" in
  started | completed) ;;
  *) die "usage: job-cleanup.sh started|completed (got '$phase')" ;;
esac

# The platform layer the hook wrapper names, beside this script.
require_env RUNNER_PLATFORM:"the platform the job hook wrappers name (hooks/job-started.sh and hooks/job-completed.sh); run the runner setup again to write them"
case "$RUNNER_PLATFORM" in
  *[!a-z0-9]*) die "RUNNER_PLATFORM must name a platform layer, such as macos (got '$RUNNER_PLATFORM')" ;;
esac
platform_layer="$here/platform/$RUNNER_PLATFORM.sh"
[ -f "$platform_layer" ] ||
  die "no platform layer for $RUNNER_PLATFORM ($platform_layer); run the runner setup again to install it beside this hook"
# shellcheck source=scripts/runner/platform/macos.sh
. "$platform_layer"

# The state the runners of this machine share: busy marks and the cache lock.
state="$PLATFORM_STATE_DIR"
busy_dir="$state/busy"
lock="$state/cache-lock"
lock_held=0
# How old, in minutes, a busy mark is when it counts as stale.
busy_stale_minutes=1440
index="${RUNNER_INDEX:-1}"
case "$index" in
  '' | *[!0-9]*) die "RUNNER_INDEX must be a whole number (got '$index'); fix it in the runner's .env" ;;
esac
mark="$busy_dir/$index"
lock_wait="${RUNNER_CACHE_LOCK_WAIT_SECONDS:-600}"
case "$lock_wait" in
  '' | *[!0-9]*) die "RUNNER_CACHE_LOCK_WAIT_SECONDS must be a whole number of seconds (got '$lock_wait')" ;;
esac
now="$(date +%s)"

# release_lock: let the cache lock go, when this hook holds it; only a lock
# that is still this hook's, never another hook's (runner_release_lock).
release_lock() {
  [ "$lock_held" = 1 ] || return 0
  runner_release_lock "$lock"
  lock_held=0
}

# shellcheck disable=SC2329 # at_exit runs it
on_exit() {
  local status=$?
  release_lock
  # A start that fails runs no job, so this runner is not busy after all.
  if [ "$phase" = started ] && [ "$status" -ne 0 ]; then rm -f "$mark"; fi
  if [ "$phase" = completed ]; then
    # Whatever stops this script early, the job's own result stands.
    [ "$status" -eq 0 ] || warn "the job-completed cleanup stopped with status $status; the job result is unchanged"
    exit 0
  fi
}
at_exit on_exit

runner_dir="${RUNNER_DIR:-$(cd "$here/../.." && pwd -P)}"
home="$(cd "$HOME" && pwd -P)"
work=""
if [ -d "$runner_dir/_work" ]; then
  work="$(cd "$runner_dir/_work" && pwd -P)"
fi
problems=0

problem() {
  warn "$*"
  problems=$((problems + 1))
}

# whole_number RESULT NAME DEFAULT: RESULT gets NAME's value, or DEFAULT when it
# is unset or empty, when that is a whole number. Otherwise: die at start, and
# at completion a problem, with RESULT left empty. Not called through $(...),
# so a die ends the script and a problem is counted.
whole_number() {
  local value="${!2:-$3}"
  printf -v "$1" '%s' ""
  case "$value" in
    '' | *[!0-9]*)
      [ "$phase" = completed ] || die "$2 must be a whole number of gigabytes (got '$value'); fix it in the runner's .env"
      problem "$2 must be a whole number of gigabytes (got '$value'); fix it in the runner's .env"
      return 0
      ;;
  esac
  printf -v "$1" '%s' "$value"
}
minimum="" pnpm_cap=""
[ "$phase" = completed ] || whole_number minimum RUNNER_MIN_FREE_GB 60
whole_number pnpm_cap RUNNER_PNPM_STORE_CAP_GB 20
# The platform's kept caches, as parallel lists: a name, a directory and a
# cap, each cap read here, before any cleaning, so a malformed one stops a
# start first. Listed on a line of their own, then looped over: a failure
# inside a loop's input would go unnoticed.
cache_names=() cache_paths=() cache_caps=() cache_cap=""
platform_cache_lines="$(platform_caches)"
while IFS='|' read -r cache_name cache_path cache_variable cache_default _; do
  [ -n "$cache_name" ] || continue
  whole_number cache_cap "$cache_variable" "$cache_default"
  cache_names+=("$cache_name")
  cache_paths+=("$cache_path")
  cache_caps+=("$cache_cap")
done <<<"$platform_cache_lines"

# free_kilobytes: kilobytes free on /, or nothing when df gives no number.
free_kilobytes() {
  local kilobytes
  kilobytes="$(df -k / 2>/dev/null | awk 'NR == 2 { print $4 }')" || true
  case "$kilobytes" in '' | *[!0-9]*) return 0 ;; esac
  printf '%s\n' "$kilobytes"
}

# inside PATH ROOT: PATH, already resolved, lies strictly under ROOT.
inside() {
  [ -n "$2" ] || return 1
  case "$1/" in
    "$2"/?*) return 0 ;;
    *) return 1 ;;
  esac
}

# remove_contents DIRECTORY ROOT [KEEP]: delete what DIRECTORY holds, except an
# entry named KEEP, when DIRECTORY resolves to somewhere under ROOT. A missing
# directory is nothing to do.
remove_contents() {
  local directory="$1" root="$2" keep="${3:-}" real
  [ -n "$directory" ] && [ -d "$directory" ] || return 0
  real="$(cd "$directory" && pwd -P)" || { problem "could not enter $directory"; return 0; }
  if ! inside "$real" "$root"; then
    problem "not cleaning $directory: it is not inside ${root:-a known root}"
    return 0
  fi
  if [ -n "$keep" ]; then
    find "${real:?}" -mindepth 1 -maxdepth 1 ! -name "$keep" -exec rm -rf {} + || problem "could not empty $directory"
  else
    find "${real:?}" -mindepth 1 -maxdepth 1 -exec rm -rf {} + || problem "could not empty $directory"
  fi
  log "emptied $directory"
}

# The lock (runner_take_lock) and the busy marks judge their age by the
# platform layer's platform_boot_time.

# take_lock: hold the cache lock (runner_take_lock), waiting up to lock_wait
# seconds for another hook to let it go, and taking over a stale one: one
# whose hook has exited, that is older than the last boot, or that holds no
# process id a minute after it was made. 1 when the wait ran out, 2 when there
# is no place for the lock at all.
take_lock() {
  [ "$lock_held" = 0 ] || return 0
  runner_take_lock "$lock" "$lock_wait" || return
  lock_held=1
}

# other_busy: the other runners' fresh busy marks, in busy_others; a stale one
# (over a day old, or older than the last boot, which ended its job) is named
# in the log and passed over.
other_busy() {
  local file entry booted made
  busy_others=""
  booted="$(platform_boot_time)" || booted=""
  for file in "$busy_dir"/*; do
    [ -f "$file" ] || continue
    entry="${file##*/}"
    [ "$entry" != "$index" ] || continue
    if runner_older_than "$file" "$busy_stale_minutes"; then
      log "passing over runner $entry's busy mark: it is more than 24 hours old ($file)"
      continue
    fi
    made="$(runner_modified "$file")"
    if [ -n "$booted" ] && [ -n "$made" ] && [ "$made" -lt "$booted" ]; then
      log "passing over runner $entry's busy mark: it is older than the last boot ($file)"
      continue
    fi
    busy_others="${busy_others:+$busy_others, }$entry"
  done
}

# shared_blocked: why the shared caches cannot be emptied now, or nothing when
# they can: this hook holds the lock and no other runner is busy.
shared_blocked() {
  if [ "$lock_held" = 0 ]; then
    blocked="another runner's hook held $lock for over $lock_wait seconds"
    return 0
  fi
  other_busy
  blocked=""
  [ -z "$busy_others" ] || blocked="runner $busy_others is running a job"
}

group "Clean the runner (job $phase)"
# This runner's own device first, outside the lock; each failure is a problem.
platform_device_erase "$index"

if [ "$phase" = started ]; then
  # Under the lock: a hook emptying a shared cache holds it, so this job
  # does not start until that is done.
  lock_status=0
  take_lock || lock_status=$?
  case "$lock_status" in
    0) ;;
    2) problem "could not take $lock; leaving the shared caches alone" ;;
    *) die "another runner's hook held $lock for over $lock_wait seconds, emptying a cache this job would use; the job is not started beside it. Re-run the job" ;;
  esac
  { mkdir -p "$busy_dir" && printf '%s %s\n' "$PPID" "$now" >"$mark"; } || problem "could not mark runner $index busy in $mark"
else
  rm -f "$mark"
  take_lock || problem "could not take $lock; leaving the shared caches alone"
fi
shared_blocked

before="$(free_kilobytes)"
log "free on / before: $((${before:-0} / 1048576)) GB"

# What the platform empties every job (on a Mac the CoreSimulator caches and
# Maestro's test output), listed on a line of its own, then looped over.
scratch="$(platform_job_scratch)"
if [ -z "$blocked" ]; then
  while IFS= read -r scratch_dir; do
    [ -z "$scratch_dir" ] || remove_contents "$scratch_dir" "$home"
  done <<<"$scratch"
else
  log "left $PLATFORM_JOB_SCRATCH_WORDS alone: $blocked"
fi

# The kept caches: the platform's, read above, and the pnpm store. Every one
# is shared by the runners of the machine (DerivedData is one directory every
# runner builds into), so emptied only when no other runner is busy.
if command -v pnpm >/dev/null 2>&1; then
  store="$(cd "$home" && pnpm store path 2>/dev/null)" || store=""
  if [ -n "$store" ]; then
    cache_names+=("pnpm store")
    cache_paths+=("$store")
    cache_caps+=("$pnpm_cap")
  else
    problem "pnpm store path printed no store"
  fi
fi

# cap_cache NAME DIRECTORY CAP_GB: empty DIRECTORY when du measures it over
# CAP_GB. A missing directory, or no cap (a malformed one), is left alone; so
# is a directory du cannot measure, which is a problem.
cap_cache() {
  local name="$1" directory="$2" cap="$3" kilobytes
  [ -d "$directory" ] && [ -n "$cap" ] || return 0
  kilobytes="$(du -sk "$directory" 2>/dev/null | awk 'NR == 1 { print $1 }')" || kilobytes=""
  case "$kilobytes" in
    '' | *[!0-9]*)
      problem "could not measure the $name ($directory) with du; left it alone"
      return 0
      ;;
  esac
  log "$name: $((kilobytes / 1048576)) GB of its $cap GB cap ($directory)"
  if [ "$kilobytes" -gt "$((cap * 1048576))" ]; then
    if [ -n "$blocked" ]; then
      log "skipped emptying the $name, over its $cap GB cap: $blocked"
      return 0
    fi
    remove_contents "$directory" "$home"
    log "emptied the $name: it was over its $cap GB cap"
  fi
}
for cache_index in "${!cache_names[@]}"; do
  cap_cache "${cache_names[cache_index]}" "${cache_paths[cache_index]}" "${cache_caps[cache_index]}"
done

# Metro's and Jest's haste caches, and whatever else a job left in the
# per-user temporary directory, once it is a day old. Which directory that is
# when TMPDIR is unset is the platform's to say (platform_tmp_dir): none on a
# Mac, so nothing is pruned there. Every runner on the machine runs as this
# user, so it is shared too: a metro-cache keeps the time it was made while
# another runner's Metro uses it, so it is pruned only under the lock and while
# no other runner is busy.
tmp="$(platform_tmp_dir)" || tmp=""
if [ -n "$tmp" ] && [ -d "$tmp" ]; then
  tmp_real="$(cd "$tmp" && pwd -P)"
  if [ "$tmp_real" = / ]; then
    problem "not cleaning TMPDIR: it is /"
  elif [ -n "$blocked" ]; then
    log "left TMPDIR's old entries alone: $blocked"
  else
    user="$(id -un)"
    find "$tmp_real" -mindepth 1 -maxdepth 1 -user "$user" -mtime +0 -exec rm -rf {} + ||
      problem "could not remove the old entries of $tmp"
    log "removed this user's entries older than a day from $tmp"
  fi
fi
# The rest is this runner's own: no lock needed.
release_lock

if [ "$phase" = completed ]; then
  # _runner_file_commands holds this very step's GITHUB_ENV and GITHUB_OUTPUT
  # files, which the runner reads after the hook ends.
  remove_contents "${RUNNER_TEMP:-}" "$work" _runner_file_commands
  remove_contents "${GITHUB_WORKSPACE:-}" "$work"
fi


after="$(free_kilobytes)"
# Before a job, the kept caches give way to the free space the job needs: under
# the lock again, and only while no other runner is busy.
emptied_note="after cleaning and emptying the caches"
if [ "$phase" = started ] && [ -n "$after" ] && [ "$((after / 1048576))" -lt "$minimum" ]; then
  if take_lock; then
    shared_blocked
  else
    blocked="another runner's hook held $lock for over $lock_wait seconds"
  fi
  if [ -n "$blocked" ]; then
    release_lock
    log "only $((after / 1048576)) GB free on /, under the $minimum GB a job needs, and the kept caches cannot be emptied: $blocked"
    emptied_note="after cleaning, with the kept caches left alone ($blocked)"
  else
    log "only $((after / 1048576)) GB free on /, under the $minimum GB a job needs: emptying every kept cache"
    for cache_index in "${!cache_names[@]}"; do
      if [ -d "${cache_paths[cache_index]}" ]; then
        remove_contents "${cache_paths[cache_index]}" "$home"
        log "emptied the ${cache_names[cache_index]} for the free space"
      fi
    done
    release_lock
    after="$(free_kilobytes)"
  fi
fi
if [ -n "$before" ] && [ -n "$after" ]; then
  log "free on / after: $((after / 1048576)) GB (freed $(((after - before) / 1024)) MB)"
else
  problem "df gave no free space for /"
fi
endgroup

[ "$problems" -eq 0 ] || warn "$problems cleanup steps had a problem (above); the next job starts on a less clean machine"

if [ "$phase" = started ]; then
  [ -n "$after" ] || die "could not read the free space on / from df, so the disk check cannot pass"
  free_gb=$((after / 1048576))
  if [ "$free_gb" -lt "$minimum" ]; then
    die "only $free_gb GB free on / $emptied_note; this runner needs $minimum GB (RUNNER_MIN_FREE_GB) before a job. $PLATFORM_DISK_HINT"
  fi
  log "$free_gb GB free on /, at least the $minimum GB a job needs"
fi
exit
