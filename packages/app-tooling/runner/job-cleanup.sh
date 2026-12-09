#!/usr/bin/env bash
# The job hooks of a self-hosted macOS runner (scripts/runner/adapters/host.sh
# installs them): each job starts on a machine as clean as a hosted runner,
# keeping the installed toolchain, Xcode, the simulator runtimes, and three
# caches that make the next job faster, each under a size cap.
#
#   bash job-cleanup.sh started|completed
#
# The runner calls a hook with no arguments, so the host adapter points
# ACTIONS_RUNNER_HOOK_JOB_STARTED and ACTIONS_RUNNER_HOOK_JOB_COMPLETED at two
# wrappers in RUNNER_DIR/hooks, each passing its phase here.
#
# started    shut the simulators down and clean; then, if / has less than
#            RUNNER_MIN_FREE_GB (default 60) free, empty the three caches too,
#            and if it is still short, fail the job before it starts, which
#            reads better than a build dying halfway with a full disk.
# completed  the same cleaning, plus the job's RUNNER_TEMP and GITHUB_WORKSPACE;
#            always exits 0, so a cleanup problem never turns a passed job red.
#
# Cleaned every job: the simulators (shut down and erased), the CoreSimulator
# caches, Maestro's test output, and TMPDIR entries more than a day old.
#
# Several runners on one Mac, under one user (scripts/runner/adapters/host.sh),
# share $HOME, so the hooks keep out of each other's way:
#   - each runner's .env names its own simulator, WORKFLOWS_SIM_NAME, and only
#     that one is shut down and erased (unset: every simulator, the single
#     runner's way);
#   - each runner marks itself busy at start, in
#     ~/.macos-runner/busy/<RUNNER_INDEX> (default 1), holding its process id
#     and the time, and clears the mark at completion; a mark older than 24
#     hours is stale and ignored;
#   - what the runners share (the CoreSimulator caches, Maestro's test output
#     and the three kept caches) is emptied only while this hook holds
#     ~/.macos-runner/cache-lock (a directory: mkdir either makes it or fails)
#     and no other runner is busy. A cap overrun is then skipped, with a log
#     line, until a later hook finds the Mac idle; the low-disk gate at start
#     fails the job, naming the free space, when it cannot empty them. The busy
#     mark is written under the same lock, so no job starts while a cache is
#     being emptied. A hook waits up to RUNNER_CACHE_LOCK_WAIT_SECONDS (default
#     600) for the lock, and takes over one older than an hour, which a hook
#     that died left behind.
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
# The cleaning deletes only inside $HOME and RUNNER_DIR/_work, and in $TMPDIR
# only entries this user owns that are more than a day old. RUNNER_DIR defaults
# to two levels above this script, where the host adapter puts it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=scripts/lib/common.sh
. "$here/../lib/common.sh"

phase="${1:-}"
case "$phase" in
  started | completed) ;;
  *) die "usage: job-cleanup.sh started|completed (got '$phase')" ;;
esac

# The state the runners of this Mac share: busy marks and the cache lock.
state="$HOME/.macos-runner"
busy_dir="$state/busy"
lock="$state/cache-lock"
lock_held=0
# How old, in minutes, a busy mark and the lock are when they count as stale.
busy_stale_minutes=1440
lock_stale_minutes=60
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

on_exit() {
  local status=$?
  [ "$lock_held" = 0 ] || rmdir "$lock" 2>/dev/null || true
  # A start that fails runs no job, so this runner is not busy after all.
  if [ "$phase" = started ] && [ "$status" -ne 0 ]; then rm -f "$mark"; fi
  if [ "$phase" = completed ]; then
    # Whatever stops this script early, the job's own result stands.
    [ "$status" -eq 0 ] || warn "the job-completed cleanup stopped with status $status; the job result is unchanged"
    exit 0
  fi
}
trap on_exit EXIT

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
minimum="" pnpm_cap="" cocoapods_cap="" derived_data_cap=""
[ "$phase" = completed ] || whole_number minimum RUNNER_MIN_FREE_GB 60
whole_number pnpm_cap RUNNER_PNPM_STORE_CAP_GB 20
whole_number cocoapods_cap RUNNER_COCOAPODS_CAP_GB 10
whole_number derived_data_cap RUNNER_DERIVED_DATA_CAP_GB 30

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

# older_than PATH MINUTES: PATH was last changed more than MINUTES ago. find
# reads the age the same way on macOS and Linux, with nothing written to read.
older_than() {
  local found
  found="$(find "$1" -maxdepth 0 -mmin "+$2" 2>/dev/null)" || found=""
  [ -n "$found" ]
}

# take_lock: hold the cache lock, waiting up to lock_wait seconds for another
# hook to let it go, and taking over one an hour old, which a hook that died
# left behind. The lock is the directory itself: mkdir makes it or fails.
take_lock() {
  local waited=0
  mkdir -p "$state" 2>/dev/null || return 1
  while ! mkdir "$lock" 2>/dev/null; do
    if older_than "$lock" "$lock_stale_minutes"; then
      log "taking over $lock: it is more than an hour old"
      rmdir "$lock" 2>/dev/null || return 1
      continue
    fi
    [ "$waited" -lt "$lock_wait" ] || return 1
    sleep 1
    waited=$((waited + 1))
  done
  lock_held=1
}

# other_busy: the other runners' fresh busy marks, in busy_others; a stale one
# is named in the log and passed over.
other_busy() {
  local file entry
  busy_others=""
  for file in "$busy_dir"/*; do
    [ -f "$file" ] || continue
    entry="${file##*/}"
    [ "$entry" != "$index" ] || continue
    if older_than "$file" "$busy_stale_minutes"; then
      log "passing over runner $entry's busy mark: it is more than 24 hours old ($file)"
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
take_lock || problem "could not take $lock; leaving the shared caches alone"
if [ "$phase" = started ]; then
  { mkdir -p "$busy_dir" && printf '%s %s\n' "$PPID" "$now" >"$mark"; } || problem "could not mark runner $index busy in $mark"
else
  rm -f "$mark"
fi
shared_blocked

before="$(free_kilobytes)"
log "free on / before: $((${before:-0} / 1048576)) GB"

sim_name="${WORKFLOWS_SIM_NAME:-}"
if command -v xcrun >/dev/null 2>&1; then
  # Keeps the runtimes and the device definitions; wipes the apps and their data.
  if [ -n "$sim_name" ]; then
    # Shutting down a device that is already down fails; erase says whether
    # it is down now.
    xcrun simctl shutdown "$sim_name" >/dev/null 2>&1 || true
    xcrun simctl erase "$sim_name" >/dev/null 2>&1 || problem "xcrun simctl erase $sim_name failed"
    log "shut down and erased this runner's simulator, $sim_name"
  else
    xcrun simctl shutdown all >/dev/null 2>&1 || problem "xcrun simctl shutdown all failed"
    xcrun simctl erase all >/dev/null 2>&1 || problem "xcrun simctl erase all failed"
    log "shut down and erased every simulator"
  fi
fi

if [ -z "$blocked" ]; then
  remove_contents "$HOME/Library/Developer/CoreSimulator/Caches" "$home"
  remove_contents "$HOME/.maestro/tests" "$home"
else
  log "left the CoreSimulator caches and Maestro's test output alone: $blocked"
fi

# The three kept caches, as parallel lists: a name, a directory and a cap.
# Xcode keeps one DerivedData directory per project path, and each runner
# checks its projects out under its own work directory, so two runners never
# build into the same one.
cache_names=("Xcode DerivedData" "CocoaPods cache")
cache_paths=("$HOME/Library/Developer/Xcode/DerivedData" "$HOME/Library/Caches/CocoaPods")
cache_caps=("$derived_data_cap" "$cocoapods_cap")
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
for index in "${!cache_names[@]}"; do
  cap_cache "${cache_names[index]}" "${cache_paths[index]}" "${cache_caps[index]}"
done

if [ "$phase" = completed ]; then
  # _runner_file_commands holds this very step's GITHUB_ENV and GITHUB_OUTPUT
  # files, which the runner reads after the hook ends.
  remove_contents "${RUNNER_TEMP:-}" "$work" _runner_file_commands
  remove_contents "${GITHUB_WORKSPACE:-}" "$work"
fi

# Metro's and Jest's haste caches, and whatever else a job left in the
# per-user temporary directory, once it is a day old.
tmp="${TMPDIR:-}"
if [ -n "$tmp" ] && [ -d "$tmp" ]; then
  tmp_real="$(cd "$tmp" && pwd -P)"
  if [ "$tmp_real" = / ]; then
    problem "not cleaning TMPDIR: it is /"
  else
    user="$(id -un)"
    find "$tmp_real" -mindepth 1 -maxdepth 1 -user "$user" -mtime +0 -exec rm -rf {} + ||
      problem "could not remove the old entries of $tmp"
    log "removed this user's entries older than a day from $tmp"
  fi
fi

after="$(free_kilobytes)"
# Before a job, the kept caches give way to the free space the job needs.
emptied_note="after cleaning and emptying the caches"
if [ "$phase" = started ] && [ -n "$after" ] && [ "$((after / 1048576))" -lt "$minimum" ] && [ -n "$blocked" ]; then
  log "only $((after / 1048576)) GB free on /, under the $minimum GB a job needs, and the kept caches cannot be emptied: $blocked"
  emptied_note="after cleaning, with the kept caches left alone ($blocked)"
elif [ "$phase" = started ] && [ -n "$after" ] && [ "$((after / 1048576))" -lt "$minimum" ]; then
  log "only $((after / 1048576)) GB free on /, under the $minimum GB a job needs: emptying every kept cache"
  for index in "${!cache_names[@]}"; do
    if [ -d "${cache_paths[index]}" ]; then
      remove_contents "${cache_paths[index]}" "$home"
      log "emptied the ${cache_names[index]} for the free space"
    fi
  done
  after="$(free_kilobytes)"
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
    die "only $free_gb GB free on / $emptied_note; this runner needs $minimum GB (RUNNER_MIN_FREE_GB) before a job. Remove Xcode versions no job uses (/Applications/Xcode_*.app), unused simulator runtimes (xcrun simctl runtime list, then xcrun simctl runtime delete), and large files in $HOME"
  fi
  log "$free_gb GB free on /, at least the $minimum GB a job needs"
fi
