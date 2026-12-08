#!/usr/bin/env bash
# The job hooks of a self-hosted macOS runner (scripts/runner/host-setup.sh
# installs them): each job starts on a machine as clean as a hosted runner,
# keeping the installed toolchain, Xcode, the simulator runtimes, and three
# caches that make the next job faster, each under a size cap.
#
#   bash job-cleanup.sh started|completed
#
# The runner calls a hook with no arguments, so host-setup.sh points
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
# to two levels above this script, where host-setup.sh puts it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=scripts/lib/common.sh
. "$here/../lib/common.sh"

phase="${1:-}"
case "$phase" in
  started | completed) ;;
  *) die "usage: job-cleanup.sh started|completed (got '$phase')" ;;
esac
if [ "$phase" = completed ]; then
  # Whatever stops this script early, the job's own result stands.
  trap 'status=$?; [ "$status" -eq 0 ] || warn "the job-completed cleanup stopped with status $status; the job result is unchanged"; exit 0' EXIT
fi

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

group "Clean the runner (job $phase)"
before="$(free_kilobytes)"
log "free on / before: $((${before:-0} / 1048576)) GB"

if command -v xcrun >/dev/null 2>&1; then
  # Keeps the runtimes and the device definitions; wipes the apps and their data.
  xcrun simctl shutdown all >/dev/null 2>&1 || problem "xcrun simctl shutdown all failed"
  xcrun simctl erase all >/dev/null 2>&1 || problem "xcrun simctl erase all failed"
  log "shut down and erased every simulator"
fi

remove_contents "$HOME/Library/Developer/CoreSimulator/Caches" "$home"
remove_contents "$HOME/.maestro/tests" "$home"

# The three kept caches, as parallel lists: a name, a directory and a cap.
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
if [ "$phase" = started ] && [ -n "$after" ] && [ "$((after / 1048576))" -lt "$minimum" ]; then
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
    die "only $free_gb GB free on / after cleaning and emptying the caches; this runner needs $minimum GB (RUNNER_MIN_FREE_GB) before a job. Remove Xcode versions no job uses (/Applications/Xcode_*.app), unused simulator runtimes (xcrun simctl runtime list, then xcrun simctl runtime delete), and large files in $HOME"
  fi
  log "$free_gb GB free on /, at least the $minimum GB a job needs"
fi
