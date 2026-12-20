#!/usr/bin/env bash
# One runner slot: forever, clone the runner image into a fresh virtual
# machine, register it with GitHub just in time, run one job in it, and delete
# it. launchd runs one per slot (the agent macos-runner.tart.slot<i>, which
# scripts/runner/adapters/tart.sh installs) and starts it again if it ends.
#
#   slot.sh SLOT --config FILE [--once]
#
# SLOT is 1 or 2. --once runs a single iteration and exits with its status.
# Each iteration reads FILE again and reopens its log, so a changed image or
# setting reaches the next job without a restart, and newsyslog can rotate the
# log under it.
#
# Environment (for tests and debugging; launchd sets none of them):
#   RUNNER_LOG_DIR               where slot<i>.log goes; empty keeps stdout
#                                (default ~/Library/Logs/macos-runner)
#   RUNNER_SLEEP_SECONDS         pause between successful jobs (default 5)
#   RUNNER_SSH_READY_SECONDS     how long a booted machine has to answer ssh (default 120)
#   RUNNER_STOP_TIMEOUT_SECONDS  how long `tart run` has to end after a stop (default 60)
#   RUNNER_CACHE_WAIT_SECONDS    pause between looks while the cache is emptied (default 10)
set -euo pipefail
# shellcheck source=scripts/runner/tart/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage="usage: slot.sh 1|2 --config FILE [--once]"
slot="${1:-}"
[ "$#" -eq 0 ] || shift
case "$slot" in 1 | 2) ;; *) die "slot must be 1 or 2, got '$slot' - $usage" ;; esac
config=""
once=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --once)
      once=1
      shift
      ;;
    --config)
      [ "$#" -ge 2 ] || die "--config needs a file - $usage"
      config="$2"
      shift 2
      ;;
    *) die "unknown argument $1 - $usage" ;;
  esac
done
[ -n "$config" ] || die "no --config - $usage"

RUNNER_SLEEP_SECONDS="${RUNNER_SLEEP_SECONDS:-5}"
RUNNER_SSH_READY_SECONDS="${RUNNER_SSH_READY_SECONDS:-120}"
RUNNER_STOP_TIMEOUT_SECONDS="${RUNNER_STOP_TIMEOUT_SECONDS:-60}"
RUNNER_CACHE_WAIT_SECONDS="${RUNNER_CACHE_WAIT_SECONDS:-10}"
require_uint RUNNER_SLEEP_SECONDS RUNNER_SSH_READY_SECONDS RUNNER_STOP_TIMEOUT_SECONDS RUNNER_CACHE_WAIT_SECONDS
log_dir="${RUNNER_LOG_DIR-$HOME/Library/Logs/macos-runner}"

# What runs in the virtual machine, as its admin user, in two ssh calls.
#
# First the shared cache is mounted, and has to hold both caches, writable:
# virtiofs shows the host's owners, and the guest's admin is not the host's
# user. `tart run --dir PATH:tag=runner-cache` shares the one unnamed directory
# under that tag, so it is mounted as is: the guest's /opt/runner-cache is the
# host's cache directory. (A named share, NAME:PATH, would be a directory
# NAME under the mount point instead: Tart's Run.swift makes a
# VZMultipleDirectoryShare of every share that has a name.) Its failure is
# recorded in slot<i>.last, and the setup's verification reports it.
# shellcheck disable=SC2016 # expanded in the virtual machine
remote_mount='set -eu
sudo mkdir -p /opt/runner-cache
sudo mount_virtiofs runner-cache /opt/runner-cache
for dir in /opt/runner-cache/pnpm-store /opt/runner-cache/cocoapods; do
  if [ ! -d "$dir" ]; then
    echo "::error::$dir is missing in the virtual machine, which holds: $(ls -A /opt/runner-cache | tr "\n" " ")- the host cache directory is not what is mounted there" >&2
    exit 3
  fi
  if ! touch "$dir/.writable" 2>/dev/null; then
    echo "::error::$dir is not writable in the virtual machine: run chmod -R a+rwX on the host cache directory" >&2
    exit 3
  fi
done'
# Then the runner: `bash -s` reads this from ssh's stdin after a first line,
# `read -r jit`, that reads the just-in-time configuration from the line below
# it, so it is never in an argument.
# shellcheck disable=SC2016 # expanded in the virtual machine
remote_job='cd ~/actions-runner
exec ./run.sh --jitconfig "$jit"'

work="$(mktemp -d)"
current_vm=""
run_pid=""
ip_pid=""
job_pid=""
iteration_status=0
iteration=0
waiting_file=""
last_file=""
register_file=""
ready_file=""
claimed=""
ssh_options=()

runner_sleep() {
  [ "$1" -gt 0 ] || return 0
  sleep "$1" &
  wait "$!" || true
}

end_process() {
  kill "$1" 2> /dev/null || true
  wait "$1" 2> /dev/null || true
}

end_vm_process() {
  local deadline=$((SECONDS + RUNNER_STOP_TIMEOUT_SECONDS))
  while kill -0 "$1" 2> /dev/null && [ "$SECONDS" -lt "$deadline" ]; do
    sleep 0.2
  done
  if kill -0 "$1" 2> /dev/null; then
    warn "slot $slot: tart run did not exit within ${RUNNER_STOP_TIMEOUT_SECONDS}s of the stop; killing it"
    kill -KILL "$1" 2> /dev/null || true
  fi
  wait "$1" 2> /dev/null || true
}

# A signal during the cleanup is held until the cleanup ends: run from the
# trap, it would stop and delete the same machine a second time.
slot_cleaning=0
slot_stop_status=""
slot_cleanup() {
  slot_cleaning=1
  slot_cleanup_machine
  slot_cleaning=0
  [ -z "$slot_stop_status" ] || exit "$slot_stop_status"
}
# shellcheck disable=SC2329 # the INT and TERM traps run it
slot_signal() {
  if [ "$slot_cleaning" = 1 ]; then
    slot_stop_status="$1"
    return 0
  fi
  slot_cleanup
  exit "$1"
}
slot_cleanup_machine() {
  if [ -n "$job_pid" ]; then
    end_process "$job_pid"
    job_pid=""
  fi
  if [ -n "$ip_pid" ]; then
    end_process "$ip_pid"
    ip_pid=""
  fi
  if [ -z "$current_vm" ]; then
    # Claimed but never cloned: only the state file to take back.
    [ -z "$claimed" ] || tart_state_clear "$slot"
    claimed=""
    return 0
  fi
  if ! tart stop "$current_vm" && [ -n "$run_pid" ]; then
    kill "$run_pid" 2> /dev/null || true
  fi
  if [ -n "$run_pid" ]; then
    end_vm_process "$run_pid"
    run_pid=""
  fi
  if tart delete "$current_vm"; then
    tart_state_clear "$slot"
  else
    warn "slot $slot: could not delete $current_vm; the next iteration retries"
  fi
  # Either way the claim is settled: cleared, or kept for the next Recover.
  claimed=""
  current_vm=""
}
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'slot_cleanup; rm -rf "$work"'
trap 'slot_signal 130' INT
trap 'slot_signal 143' TERM

slot_open_log() {
  [ -n "$log_dir" ] || return 0
  mkdir -p "$log_dir" || die "slot $slot: cannot create $log_dir"
  exec >> "$log_dir/slot$slot.log" 2>&1
}

slot_load_config() {
  tart_load_config "$config"
  waiting_file="$RUNNER_STATE_DIR/slot$slot.waiting"
  last_file="$RUNNER_STATE_DIR/slot$slot.last"
  register_file="$RUNNER_STATE_DIR/slot$slot.last-register"
  ready_file="$RUNNER_STATE_DIR/slot$slot.ready"
  mkdir -p "$RUNNER_STATE_DIR" || die "slot $slot: cannot create $RUNNER_STATE_DIR"
  ssh_options=(-i "$RUNNER_HOST_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes
    -o ConnectTimeout=10 -o ServerAliveInterval=30 -o ServerAliveCountMax=6)
}

# The shared cache is being emptied by disk-clean.sh; a marker older than an
# hour is a killed run's leftover and does not count.
cache_cleaning() {
  [ -n "$(find "$RUNNER_STATE_DIR/cache-cleaning" -mmin -60 2> /dev/null)" ]
}

# caches_over_cap - 0 when a shared cache directory is over its cap. A du that
# fails counts as under it: the hourly cleaner names that failure.
caches_over_cap() {
  local used
  used="$(tart_used_gb "$RUNNER_CACHE_DIR/pnpm-store")" && [ "$used" -gt "$RUNNER_PNPM_STORE_CAP_GB" ] && return 0
  used="$(tart_used_gb "$RUNNER_CACHE_DIR/cocoapods")" && [ "$used" -gt "$RUNNER_COCOAPODS_CAP_GB" ]
}

# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
ssh_ready() { ssh "${ssh_options[@]}" "admin@$1" true < /dev/null; }

utc_now() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }

# slot_failed MESSAGE - warn, and record `failed TIME MESSAGE` in slot<i>.last
# (TIME in UTC, as in the registration record), which --status shows and the
# setup's verification reports when it is newer than the slot's last start.
slot_failed() {
  warn "$*"
  printf 'failed %s %s\n' "$(utc_now)" "$*" > "$last_file"
  iteration_status=1
}

# slot_registered ok | failed MESSAGE - record the latest just-in-time
# registration in slot<i>.last-register, which remote-setup.sh reads after a
# setup: `ok TIME` or `failed TIME MESSAGE`, TIME in UTC (2026-12-09T10:00:00Z).
# MESSAGE is github-app.sh's last line on stderr; the configuration it mints
# goes to its stdout, so it is never part of the record.
slot_registered() {
  local when
  when="$(utc_now)"
  if [ "$1" = ok ]; then
    printf 'ok %s\n' "$when" > "$register_file"
  else
    printf 'failed %s %s\n' "$when" "$2" > "$register_file"
  fi
}

# last_error FILE WHO - the last non-empty line of FILE, without its
# annotation prefix, on one line of at most 300 characters; "WHO printed no
# error" when there is none.
last_error() {
  local line
  line="$(sed -e 's/^::error:://' -e '/^[[:space:]]*$/d' "$1" | tail -n 1 | cut -c 1-300)"
  printf '%s\n' "${line:-$2 printed no error}"
}

# slot_claim VM - the state file, written before the slot looks at the
# cache-cleaning marker: disk-clean.sh writes that marker before it looks for a
# busy slot, so of a slot and a cleaner that start together, one always sees
# the other.
slot_claim() {
  tart_state_write "$slot" "$1"
  claimed=1
}

slot_iteration() {
  local leftovers leftover free vm jit ip job_status register_status message mount_status

  group Recover
  leftovers="$(tart_vm_names "slot$slot")" || { slot_failed "slot $slot: could not list its virtual machines"; return 0; }
  for leftover in $leftovers; do
    echo "deleting leftover $leftover"
    tart stop "$leftover" || true
    tart delete "$leftover" || { slot_failed "slot $slot: could not delete $leftover"; return 0; }
  done
  tart_state_clear "$slot"
  rm -f "$waiting_file"
  endgroup

  group Gate
  free="$(tart_free_gb /)" || { slot_failed "slot $slot: could not read the free space"; return 0; }
  endgroup
  if [ "$free" -lt "$RUNNER_MIN_FREE_GB" ]; then
    bash "$TART_SCRIPTS_DIR/disk-clean.sh" --config "$config" || warn "slot $slot: disk-clean.sh failed"
    group "Gate after cleaning"
    free="$(tart_free_gb /)" || { slot_failed "slot $slot: could not read the free space"; return 0; }
    if [ "$free" -lt "$RUNNER_MIN_FREE_GB" ]; then
      printf '::error::slot %s: %s GB free, below %s: not taking a job\n' "$slot" "$free" "$RUNNER_MIN_FREE_GB" >&2
      echo "low disk: $free GB free" > "$waiting_file"
      iteration_status=1
      return 0
    fi
    endgroup
  elif caches_over_cap; then
    # A slot holds its claim from the clone until its job ends, waiting for
    # the job inside its machine, so the hourly cleaner nearly always finds
    # one busy. Here, between jobs and unclaimed, the slot asks for the caps:
    # disk-clean.sh empties the cache when no slot is busy, and otherwise
    # leaves the cache-cleaning marker up, so each slot waits at its claim
    # below once its job ends, until the last one's run finds them all idle.
    echo "a shared cache is over its cap: disk-clean.sh empties it once no slot holds a machine"
    bash "$TART_SCRIPTS_DIR/disk-clean.sh" --config "$config" || warn "slot $slot: disk-clean.sh failed"
  fi
  # The slot claims its machine first and only then looks for the marker, so a
  # cleaner that wrote it before this claim is waited for, and one that writes
  # it after sees the claim and leaves the cache alone.
  vm="$(tart_vm_name "$slot" "$iteration")"
  group "Shared cache"
  slot_claim "$vm"
  if cache_cleaning; then
    echo "the shared cache is being emptied: waiting before taking a job"
    while :; do
      tart_state_clear "$slot"
      claimed=""
      echo "cache being emptied" > "$waiting_file"
      while cache_cleaning; do runner_sleep "$RUNNER_CACHE_WAIT_SECONDS"; done
      slot_claim "$vm"
      cache_cleaning || break
    done
    rm -f "$waiting_file"
  fi
  endgroup

  group Register
  register_status=0
  # shellcheck disable=SC2153 # tart_load_config exports RUNNER_NAME
  jit="$(bash "$RUNNER_SHARED_SCRIPTS_DIR/github-app.sh" --config "$config" jit "$RUNNER_NAME-$vm" 2> "$work/register-error")" ||
    register_status=$?
  cat "$work/register-error" >&2
  if [ "$register_status" -ne 0 ]; then
    message="$(last_error "$work/register-error" github-app.sh)"
    slot_registered failed "$message"
    slot_failed "slot $slot: could not mint a just-in-time runner configuration"
    return 0
  fi
  slot_registered ok
  endgroup

  group Clone
  # The state file is already written (the claim): a crash during the clone
  # still leaves the name for the next Recover and for disk-clean.sh to find.
  current_vm="$vm"
  tart clone "$RUNNER_IMAGE" "$vm" || { slot_failed "slot $slot: could not clone $RUNNER_IMAGE"; return 0; }
  tart set "$vm" --cpu "$RUNNER_VM_CPU" --memory "$((RUNNER_VM_MEMORY_GB * 1024))" ||
    { slot_failed "slot $slot: could not size $vm"; return 0; }
  endgroup

  group Boot
  tart run "$vm" --no-graphics --dir "$RUNNER_CACHE_DIR:tag=runner-cache" &
  run_pid=$!
  tart ip "$vm" --wait 180 > "$work/ip" &
  ip_pid=$!
  wait "$ip_pid" || { ip_pid=""; slot_failed "slot $slot: $vm did not boot"; return 0; }
  ip_pid=""
  ip="$(cat "$work/ip")"
  [ -n "$ip" ] || { slot_failed "slot $slot: $vm did not boot: no IP address"; return 0; }
  if ! wait_until "$RUNNER_SSH_READY_SECONDS" 1 ssh_ready "$ip"; then
    slot_failed "slot $slot: $vm did not answer ssh within ${RUNNER_SSH_READY_SECONDS}s"
    return 0
  fi
  endgroup

  group Mount
  ssh "${ssh_options[@]}" "admin@$ip" 'bash -s' <<< "$remote_mount" 2> "$work/mount-error" &
  job_pid=$!
  mount_status=0
  wait "$job_pid" || mount_status=$?
  job_pid=""
  cat "$work/mount-error" >&2
  if [ "$mount_status" -ne 0 ]; then
    slot_failed "slot $slot: the shared cache is not usable in $vm (status $mount_status): $(last_error "$work/mount-error" "the mount")"
    return 0
  fi
  printf 'ready %s %s\n' "$(utc_now)" "$vm" > "$ready_file"
  endgroup

  group Job
  printf 'read -r jit\n%s\n%s\n' "$jit" "$remote_job" | ssh "${ssh_options[@]}" "admin@$ip" 'bash -s' &
  job_pid=$!
  jit=""
  job_status=0
  wait "$job_pid" || job_status=$?
  job_pid=""
  [ "$job_status" -eq 0 ] || { slot_failed "slot $slot: the job ended with status $job_status"; return 0; }
  printf 'succeeded %s %s\n' "$(utc_now)" "$vm" > "$last_file"
  endgroup
}

while :; do
  iteration=$((iteration + 1))
  iteration_status=0
  slot_open_log
  slot_load_config
  slot_iteration
  group Cleanup
  slot_cleanup
  endgroup
  [ -z "$once" ] || exit "$iteration_status"
  if [ "$iteration_status" -eq 0 ]; then
    runner_sleep "$RUNNER_SLEEP_SECONDS"
  else
    runner_sleep "$RUNNER_RETRY_SECONDS"
  fi
done
exit
