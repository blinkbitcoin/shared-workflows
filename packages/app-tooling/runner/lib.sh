# The helpers the runner setup's parts share: the host and tart adapters, the
# job hooks (job-cleanup.sh) and the platform layer (platform/<name>.sh).
# Sourced, never run, after scripts/lib/common.sh (log); prints only where a
# function says so.
#
#   runner_write_if_changed FILE MODE   FILE holds stdin, written only when it
#                                       differs
#   runner_env_set FILE KEY VALUE       KEY=VALUE in an .env, its other lines kept
#   runner_env_unset FILE KEY           KEY's line dropped from an .env
#   runner_env_get FILE KEY             KEY's value in an .env
#   runner_take_lock DIR MAX_WAIT_SECONDS, runner_release_lock DIR
#                                       the lock directory, with stale take-over
#   runner_size_slots COUNT CORES MEMORY_GB
#                                       the CPUs and memory each slot gets
#   runner_github_api URL               the REST path of URL, orgs/<org> or repos/<owner>/<repo>
#   runner_busy I                       runner I is running a job, by its busy mark
#   runner_busy_clear [I]               runner I's busy mark deleted, or every one
#
# The lock and the busy marks judge their age against the last boot, by the
# caller's platform_boot_time (the platform layer's: seconds since the epoch,
# or a non-zero status when it cannot tell); runner_busy finds the marks in
# its PLATFORM_STATE_DIR.
# shellcheck shell=bash

# runner_write_if_changed FILE MODE: FILE holds stdin, written only when it
# differs, by a rename from a temporary file beside it, so a script running
# from FILE keeps reading the old one. Prints nothing. Returns 0 when it wrote
# FILE, 1 when FILE already held it, 2 when FILE's directory cannot be made, 3
# when no temporary file can be made beside it, and 4 when the write or the
# rename failed; no temporary file is left behind.
runner_write_if_changed() {
  local file="$1" mode="$2" staging
  mkdir -p "$(dirname "$file")" || return 2
  staging="$(mktemp "$file.XXXXXX")" || return 3
  if ! cat >"$staging"; then
    rm -f "$staging"
    return 4
  fi
  if cmp -s "$staging" "$file"; then
    rm -f "$staging"
    return 1
  fi
  if ! { chmod "$mode" "$staging" && mv -f "$staging" "$file"; }; then
    rm -f "$staging"
    return 4
  fi
}

# runner_env_set FILE KEY VALUE: KEY=VALUE in FILE, an .env, keeping its other
# lines; KEY's line moves to the end when its value changes. Returns 0 when it
# changed FILE, 1 when FILE already held the line, and a failed write's status
# (runner_write_if_changed) otherwise.
runner_env_set() {
  local file="$1" key="$2" value="$3" kept
  if grep -qxF "$key=$value" "$file" 2>/dev/null; then
    return 1
  fi
  kept="$(grep -v "^$key=" "$file" 2>/dev/null || true)"
  printf '%s' "${kept:+$kept$'\n'}$key=$value"$'\n' | runner_write_if_changed "$file" 644
}

# runner_env_unset FILE KEY: KEY's line dropped from FILE, an .env. Returns 0
# when it removed it, 1 when FILE has no such line (or is missing), and a
# failed write's status otherwise.
runner_env_unset() {
  local file="$1" key="$2" kept
  grep -q "^$key=" "$file" 2>/dev/null || return 1
  kept="$(grep -v "^$key=" "$file" || true)"
  printf '%s' "${kept:+$kept$'\n'}" | runner_write_if_changed "$file" 644
}

# runner_env_get FILE KEY: KEY's first value in FILE, an .env; nothing when the
# key or the file is missing.
runner_env_get() {
  sed -n "s/^$2=//p" "$1" 2>/dev/null | sed -n 1p || true
}

# runner_github_api URL - the REST path the runners of URL hang off:
# orgs/<organisation> or repos/<owner>/<repository>.
runner_github_api() {
  local url="${1:-}" pattern='^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]*)(/([A-Za-z0-9._-]+))?/?$'
  [[ "$url" =~ $pattern ]] ||
    die "RUNNER_URL must be https://github.com/<organisation> or https://github.com/<owner>/<repository>, got '$url'"
  if [ -n "${BASH_REMATCH[3]}" ]; then
    printf 'repos/%s/%s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[3]}"
  else
    printf 'orgs/%s\n' "${BASH_REMATCH[1]}"
  fi
}

# runner_modified PATH: when PATH last changed, in seconds since the epoch;
# nothing when it cannot be read.
runner_modified() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || true; }

# runner_older_than PATH MINUTES: PATH was last changed more than MINUTES ago.
# find reads the age the same way on macOS and Linux, with nothing written to
# read.
runner_older_than() {
  local found
  found="$(find "$1" -maxdepth 0 -mmin "+$2" 2>/dev/null)" || found=""
  [ -n "$found" ]
}

# runner_lock_stale DIR: the lock at DIR was left by a process that is gone:
# it has exited, the lock is older than the last boot (a process id is reused
# after one), or it holds no process id a minute after it was made. The
# process id it holds is in runner_lock_holder, the reason in
# runner_lock_reason.
runner_lock_stale() {
  local booted made
  runner_lock_holder="$(cat "$1/pid" 2>/dev/null || true)"
  made="$(runner_modified "$1")"
  booted="$(platform_boot_time)" || booted=""
  if [ -n "$booted" ] && [ -n "$made" ] && [ "$made" -lt "$booted" ]; then
    runner_lock_reason="it is older than the last boot"
    return 0
  fi
  if [ -n "$runner_lock_holder" ]; then
    kill -0 "$runner_lock_holder" 2>/dev/null && return 1
    runner_lock_reason="its hook, process $runner_lock_holder, has exited"
    return 0
  fi
  runner_older_than "$1" 1 || return 1
  runner_lock_reason="it holds no process id"
}

# runner_lock_take_over DIR: remove the lock at DIR when it is stale, and only
# that one; 1 when there is none to take. Judging the lock and moving it aside
# are two steps, and in between another waiter may take the stale lock over
# and make its own, which the move would then carry off. So the lock moved
# aside is judged again: when it no longer names the stale holder, or is no
# longer stale, it is another process's live lock, and it is given back and
# waited on.
runner_lock_take_over() {
  local lock="$1" stale_holder aside="$1.stale.$$"
  runner_lock_stale "$lock" || return 1
  stale_holder="$runner_lock_holder"
  mv "$lock" "$aside" 2>/dev/null || return 1
  if runner_lock_stale "$aside" && [ "$runner_lock_holder" = "$stale_holder" ]; then
    log "took over $lock: $runner_lock_reason"
    rm -rf "$aside"
    return 0
  fi
  if [ ! -e "$lock" ] && mv "$aside" "$lock" 2>/dev/null; then
    log "gave $lock back: another hook took the stale lock over first"
  else
    log "could not give $lock back to the hook that took it over first; it is left at $aside"
  fi
  return 1
}

# runner_make_lock DIR: make the lock DIR, holding this shell's process id; 1
# when another process has it. The process id decides, in a file the shell opens
# only if it is new: uutils' mkdir, which Ubuntu 26.04 ships, can tell two
# processes that each made the same directory.
runner_make_lock() {
  mkdir "$1" 2>/dev/null && (set -C && echo "$$" >"$1/pid") 2>/dev/null
}

# runner_take_lock DIR MAX_WAIT_SECONDS: hold the lock DIR, a directory
# holding this shell's process id (runner_make_lock). Waits up
# to MAX_WAIT_SECONDS for its holder to let it go, and takes over a stale one
# (runner_lock_take_over): of two waiters taking it over at once, only one
# removes it. Returns 1 when the wait ran out, 2 when there is no place for
# the lock at all.
runner_take_lock() {
  local lock="$1" wait="$2" waited=0
  mkdir -p "$(dirname "$lock")" 2>/dev/null || return 2
  while ! runner_make_lock "$lock"; do
    runner_lock_take_over "$lock" && continue
    [ "$waited" -lt "$wait" ] || return 1
    sleep 1
    waited=$((waited + 1))
  done
}

# runner_release_lock DIR: let the lock DIR go, only when it still holds this
# shell's process id: never another's.
runner_release_lock() {
  if [ "$(cat "$1/pid" 2>/dev/null || true)" = "$$" ]; then
    unlink "$1/pid" 2>/dev/null || true
    rmdir "$1" 2>/dev/null || true
  fi
}

# runner_size_slots COUNT CORES MEMORY_GB: prints `cpus memory_gb`, what each
# of COUNT slots gets on a machine of CORES cores and MEMORY_GB GB: its cores
# less 2, and its memory less 8 GB, shared between the slots, at least 1 each.
# Fails, naming the machine, when the slots together want more than it has
# (every core, and its memory less 4 GB for the system), and on an input that
# is not a whole number or a count of 0.
runner_size_slots() {
  local count="$1" cores="$2" memory_gb="$3" cpus memory valid=1 value
  for value in "$count" "$cores" "$memory_gb"; do
    case "$value" in '' | *[!0-9]*) valid=0 ;; esac
  done
  [ "$valid" = 0 ] || [ "$count" -ge 1 ] || valid=0
  if [ "$valid" = 0 ]; then
    printf "runner_size_slots: the slot count must be at least 1, and it, the cores and the memory whole numbers (got '%s', '%s', '%s')\n" \
      "$count" "$cores" "$memory_gb" >&2
    return 1
  fi
  cpus=$(((cores - 2) / count))
  [ "$cpus" -ge 1 ] || cpus=1
  memory=$(((memory_gb - 8) / count))
  [ "$memory" -ge 1 ] || memory=1
  if [ $((count * cpus)) -gt "$cores" ] || [ $((count * memory)) -gt $((memory_gb - 4)) ]; then
    printf '%s slots of %s CPUs and %s GB do not fit in %s cores and %s GB, 4 of them kept for the system\n' \
      "$count" "$cpus" "$memory" "$cores" "$memory_gb" >&2
    return 1
  fi
  printf '%s %s\n' "$cpus" "$memory"
}

# runner_busy I: 0 while runner I's busy mark, which its job-started hook
# writes in PLATFORM_STATE_DIR/busy and its job-completed hook removes, is
# under a day old and newer than the last boot, which ended any job that wrote
# it (as job-cleanup.sh judges it).
runner_busy() {
  local mark="$PLATFORM_STATE_DIR/busy/$1" booted made
  [ -f "$mark" ] && [ -n "$(find "$mark" -mmin -1440 2>/dev/null)" ] || return 1
  booted="$(platform_boot_time)" || booted=""
  made="$(runner_modified "$mark")"
  [ -z "$booted" ] || [ -z "$made" ] || [ "$made" -ge "$booted" ]
}

# runner_busy_clear [I]: runner I's busy mark deleted, for a runner that is
# removed; without I, every mark, the busy directory with them.
runner_busy_clear() {
  if [ "$#" -gt 0 ]; then
    rm -f "$PLATFORM_STATE_DIR/busy/$1"
  else
    rm -rf "$PLATFORM_STATE_DIR/busy"
  fi
}
