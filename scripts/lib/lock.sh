# A lock held by a running process, for state that two runs can reach at once
# (the integration harness's run lock and its mirrors in the shared cache).
# Source it after common.sh; do not execute.
# shellcheck shell=bash
#
# A lock is a file holding its holder's pid, `$$` of the process that took it.
# The pid is written to LOCK.<pid> first and hard-linked into place, so the
# lock never exists empty: a process reading it always finds a pid, and an
# empty lock is never mistaken for one whose holder has not written it yet.
#
# A lock whose holder is no longer running is stale (a run was killed). Two
# processes can find the same stale lock at once, so only the one that makes
# LOCK.takeover-<holder> clears it (a file the shell opens only if it is new,
# never a directory: uutils' mkdir, which Ubuntu 26.04 ships, can tell two
# processes that each made the same one), and only while the lock still holds that pid: one that read the lock before
# another replaced it finds the new holder there and leaves the lock alone.
# Whichever process then links its own pid into place holds the lock. A
# takeover file still there after the wait is one a process killed while
# clearing left behind; the caller names it, with its fix.
#
#   lock_acquire LOCK WAIT_SECONDS LABEL
#     Take LOCK, waiting WAIT_SECONDS (0: try once, fail at once) while a
#     running process holds it or another is clearing it. LABEL prefixes the
#     lines it writes on stderr: one when it starts waiting, one when it clears
#     a stale lock. Returns, setting lock_holder, lock_takeover and lock_error
#     for the caller's message:
#       0  taken; release it with lock_release, or with lock_release_all from
#          the caller's EXIT trap
#       1  still held after the wait, by the running pid lock_holder
#       2  still being cleared after the wait: the takeover file
#          lock_takeover, of the stale pid lock_holder, is in the way
#       3  cannot be taken at all: lock_error says why (its directory cannot
#          be made or written, or LOCK is a directory)
#   lock_release LOCK - remove LOCK if it is still this process's.
#   lock_release_all  - release every lock this process took and still holds.

# shellcheck disable=SC2034 # read by the scripts that source this file
lock_holder=""
# shellcheck disable=SC2034 # read by the scripts that source this file
lock_takeover=""
# shellcheck disable=SC2034 # read by the scripts that source this file
lock_error=""
# The locks this process holds, one per line.
lock_held=""

# lock_link LOCK - link a file holding this process's pid into place as LOCK.
# 0 linked; 1 LOCK exists; 3 it cannot be made (lock_error says why).
lock_link() {
  local lock="$1" mine="$1.$$" _
  if [ -d "$lock" ]; then
    lock_error="the lock $lock is a directory (an older run's lock?) - remove it with rm -rf $lock if no run is using it"
    return 3
  fi
  if ! printf '%s\n' "$$" 2> /dev/null > "$mine"; then
    lock_error="could not write $mine to take the lock $lock"
    return 3
  fi
  # A lock removed between the failed link and the look at it is tried again.
  for _ in 1 2 3; do
    if ln "$mine" "$lock" 2> /dev/null; then
      rm -f "$mine"
      return 0
    fi
    if [ -e "$lock" ]; then
      rm -f "$mine"
      return 1
    fi
  done
  rm -f "$mine"
  lock_error="could not link $mine to $lock - can this file system make hard links?"
  return 3
}

lock_acquire() {
  local lock="$1" seconds="$2" label="$3" deadline holder current takeover said="" status taken
  lock_holder=""
  lock_takeover=""
  lock_error=""
  if ! [[ "$seconds" =~ ^[0-9]+$ ]]; then
    lock_error="lock_acquire: the wait for $lock is no whole number of seconds: $seconds"
    return 3
  fi
  if ! mkdir -p "${lock%/*}" 2> /dev/null; then
    lock_error="could not create ${lock%/*} for the lock $lock"
    return 3
  fi
  # SECONDS counts whole seconds of the clock: a wait that starts just before
  # one ends is a second older at once. One more keeps the wait at least as
  # long as asked for.
  deadline=$((SECONDS + seconds))
  [ "$seconds" -eq 0 ] || deadline=$((deadline + 1))
  while :; do
    status=0
    lock_link "$lock" || status=$?
    case "$status" in
      0)
        lock_held="$lock_held$lock"$'\n'
        return 0
        ;;
      3) return 3 ;;
    esac
    holder="$(cat "$lock" 2> /dev/null)" || holder=""
    if [ -n "$holder" ] && kill -0 "$holder" 2> /dev/null; then
      lock_holder="$holder"
      lock_takeover=""
      if [ -z "$said" ] && [ "$seconds" -gt 0 ]; then
        log "$label: waiting for the lock $lock, held by pid $holder"
        said=1
      fi
      [ "$SECONDS" -lt "$deadline" ] || return 1
      sleep 0.2
      continue
    fi
    # Released between the link and the read: take it now.
    [ -e "$lock" ] || continue
    takeover="$lock.takeover-${holder:-unknown}"
    if (set -C && : > "$takeover") 2> /dev/null; then
      current="$(cat "$lock" 2> /dev/null)" || current=""
      if [ -e "$lock" ] && [ "$current" = "$holder" ]; then
        log "$label: clearing the stale lock $lock of pid ${holder:-unknown}, which is no longer running"
        if ! rm -f "$lock" 2> /dev/null; then
          rm -f "$takeover" 2> /dev/null || true
          lock_error="could not remove the stale lock $lock of pid ${holder:-unknown} - remove it by hand"
          return 3
        fi
      fi
      taken=0
      lock_link "$lock" && taken=1
      rm -f "$takeover" 2> /dev/null || warn "could not remove $takeover - remove it by hand"
      if [ "$taken" = 1 ]; then
        lock_held="$lock_held$lock"$'\n'
        return 0
      fi
      # Another process linked its pid first: the next pass reads it.
      continue
    fi
    lock_holder="${holder:-unknown}"
    lock_takeover="$takeover"
    [ "$SECONDS" -lt "$deadline" ] || return 2
    sleep 0.2
  done
}

lock_release() {
  local lock="$1" holder rest="" line
  holder="$(cat "$lock" 2> /dev/null)" || holder=""
  [ "$holder" != "$$" ] || rm -f "$lock"
  while IFS= read -r line; do
    [ -z "$line" ] || [ "$line" = "$lock" ] || rest="$rest$line"$'\n'
  done <<< "$lock_held"
  lock_held="$rest"
}

lock_release_all() {
  local lock
  while IFS= read -r lock; do
    [ -z "$lock" ] || lock_release "$lock"
  done <<< "$lock_held"
}
