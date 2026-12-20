#!/usr/bin/env bash
# Give back the disk the Tart runner uses: launchd runs it hourly (the agent
# macos-runner.tart.disk-clean), and a slot runs it before it clones when the
# free space is below RUNNER_MIN_FREE_GB or a shared cache is over its cap.
#
#   disk-clean.sh --config FILE
#
# Each cleaner runs in its own group, and one that fails does not stop the
# rest: they are named in a warning at the end, then the free space is printed.
#   Orphan VMs     a slot machine no live slot owns (a crash, kill -9, a reboot)
#   Images         every runner image but RUNNER_IMAGE and the newest other one
#   Tart cache     Tart's pull cache, to a space budget
#   Shared cache   a cache directory over its cap is emptied, only while no slot
#                  holds a machine, behind the cache-cleaning marker the slots wait on:
#                  the marker is written before the look for a busy slot, and a
#                  slot claims its machine before it looks for the marker, so of
#                  the two one always sees the other. While a slot is busy the
#                  marker stays up, so the slots drain: each waits once its job
#                  ends, and the last one's Gate runs this again
#                  (clean_shared_cache)
#   Build leftovers  what a killed image build left in RUNNER_HOME/build
#   Homebrew       brew cleanup, when Homebrew is installed
#   Snapshots      APFS local snapshots, which keep a deleted machine's blocks
#
# One run at a time: the hourly one and a slot's low-disk one would otherwise
# delete the same machines and race on the marker. A run that finds another
# one's lock (RUNNER_HOME/state/disk-clean.lock, holding its process id) says
# so and exits 0; a lock whose process is gone is a killed run's and is taken
# over, by one run only when two try at once.
set -euo pipefail
# shellcheck source=scripts/runner/tart/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

config=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --config)
      [ "$#" -ge 2 ] || die "--config needs a file"
      config="$2"
      shift 2
      ;;
    *) die "unknown argument: $1 (usage: disk-clean.sh --config FILE)" ;;
  esac
done
[ -n "$config" ] || die "no --config (usage: disk-clean.sh --config FILE)"
tart_load_config "$config"
cleaning_marker="$RUNNER_STATE_DIR/cache-cleaning"
lock="$RUNNER_STATE_DIR/disk-clean.lock"
# Tart's pull cache keeps the base image a build starts from: one is enough.
tart_cache_budget_gb=150

# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_orphan_vms() {
  local names name live kept=" " status=0
  names="$(tart_vm_names stopped-slots)" || return 1
  live="$(tart_state_live_vms)" || return 1
  for name in $live; do kept="$kept$name "; done
  for name in $names; do
    case "$kept" in *" $name "*) echo "keeping $name: its slot's process is alive"; continue ;; esac
    echo "deleting orphan $name"
    tart delete "$name" || { warn "could not delete $name"; status=1; }
  done
  return "$status"
}

# Keeps RUNNER_IMAGE and the most recently used other image, to go back to.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_images() {
  local json doomed image
  json="$(tart_vms_json)" || return 1
  doomed="$(printf '%s' "$json" | node -e '
    const vms = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const [current, prefix] = process.argv.slice(1);
    if (!vms.some((vm) => vm.Name === current)) process.exit(3);
    // A missing or unparsable Accessed counts as the oldest.
    const when = (vm) => { const t = Date.parse(vm.Accessed); return Number.isNaN(t) ? -Infinity : t; };
    const others = vms.filter((vm) => vm.Name.startsWith(prefix) && vm.Name !== current)
      .sort((a, b) => when(a) - when(b) || 0);
    others.pop();
    for (const vm of others) if (vm.Running !== true) console.log(vm.Name);
  ' "$RUNNER_IMAGE" "$tart_image_prefix")" || {
    warn "the current image $RUNNER_IMAGE (RUNNER_IMAGE in $config) is not among the local images, so none is deleted"
    return 1
  }
  for image in $doomed; do
    echo "deleting image $image"
    tart delete "$image" || return 1
  done
}

# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_tart_cache() { tart prune --entries caches --space-budget "$tart_cache_budget_gb"; }

# slots_idle WHAT - 0 when no slot holds a machine; 1 when one does, which
# says WHAT waits for it; 2 when it cannot tell, a warning.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
slots_idle() {
  local status=0
  tart_any_slot_busy || status=$?
  case "$status" in
    0) echo "$1 deferred: a job is running; the slots take no new job until it is emptied"; return 1 ;;
    1) return 0 ;;
    *) warn "cannot tell whether a job is running, $1 deferred"; undecided=1; return 2 ;;
  esac
}

# A cache over its cap while a slot is busy keeps the marker up: each slot
# holds its claim while it waits in its machine for a job, so one is nearly
# always busy, and a marker taken down again would leave the cap to chance.
# Kept up, it holds every slot at its claim once its job ends; the slot that
# ends the last one runs this again from its Gate and finds them all idle. A
# marker an hour old no longer holds a slot (slot.sh, cache_cleaning).
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_shared_cache() {
  local pair name cap used undecided=0 idle cache_dir="$RUNNER_CACHE_DIR"
  for pair in "pnpm-store:$RUNNER_PNPM_STORE_CAP_GB" "cocoapods:$RUNNER_COCOAPODS_CAP_GB"; do
    name="${pair%%:*}"
    cap="${pair#*:}"
    used="$(tart_used_gb "$RUNNER_CACHE_DIR/$name")" || return 1
    [ "$used" -gt "$cap" ] || { echo "$name: $used GB, cap $cap GB"; continue; }
    mkdir -p "$RUNNER_STATE_DIR" && : > "$cleaning_marker" || return 1
    idle=0
    slots_idle "$name over its cap of $cap GB," || idle=$?
    if [ "$idle" -eq 1 ]; then
      continue
    elif [ "$idle" -ne 0 ]; then
      rm -f "$cleaning_marker"
      continue
    fi
    echo "$name: $used GB, over its cap of $cap GB: emptying it"
    if ! { rm -rf "${cache_dir:?}/$name" && mkdir -m 777 "$cache_dir/$name"; }; then
      rm -f "$cleaning_marker"
      return 1
    fi
    rm -f "$cleaning_marker"
  done
  [ "$undecided" -eq 0 ]
}

# image-build.sh removes its own directory when it ends; one older than a day
# was left by a build that was killed, and no build runs that long.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_build_leftovers() {
  [ -d "$RUNNER_HOME/build" ] || return 0
  find "$RUNNER_HOME/build" -mindepth 1 -maxdepth 1 -mtime +1 -print -exec rm -rf {} +
}

# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_homebrew() {
  command -v brew > /dev/null || { echo "no Homebrew, skipping"; return 0; }
  brew cleanup --prune=all
}

# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
clean_snapshots() {
  local remaining
  tmutil thinlocalsnapshots / 999999999999 4 || return 1
  remaining="$(tmutil listlocalsnapshots /)" || return 1
  [ -z "$remaining" ] || warn "local snapshots remain: $remaining"
}

# lock_gone DIRECTORY - the lock at DIRECTORY is a run's that is gone: the
# process it names has exited, or it names none a minute after it was made (an
# empty one younger than that is a run that has made the lock and not yet
# written it). The process id it names is in lock_holder.
lock_gone() {
  lock_holder="$(cat "$1/pid" 2> /dev/null || true)"
  if [ -n "$lock_holder" ]; then
    if kill -0 "$lock_holder" 2> /dev/null; then return 1; fi
    return 0
  fi
  [ -z "$(find "$1" -maxdepth 0 -mmin -1 2> /dev/null)" ]
}

# take_lock - 0 once this run holds the lock; 1 while another live run does.
# A lock that is gone is moved aside and judged again: between the first look
# and the move, another run may have taken it over and made its own, which the
# move carries off. A moved lock that no longer names the gone run, or is no
# longer gone, is that run's live lock: it is given back and the disk left to it.
take_lock() {
  local gone_holder aside="$lock.stale.$$"
  mkdir -p "$RUNNER_STATE_DIR" || die "cannot create $RUNNER_STATE_DIR"
  if ! mkdir "$lock" 2> /dev/null; then
    if ! lock_gone "$lock"; then
      if [ -n "$lock_holder" ]; then
        echo "another disk-clean.sh (process $lock_holder) is running; leaving the disk to it"
      else
        echo "another disk-clean.sh is starting; leaving the disk to it"
      fi
      return 1
    fi
    gone_holder="$lock_holder"
    echo "taking over the lock of a disk-clean.sh that is gone${gone_holder:+ (process $gone_holder)}"
    mv "$lock" "$aside" 2> /dev/null || return 1
    if ! lock_gone "$aside" || [ "$lock_holder" != "$gone_holder" ]; then
      if [ ! -e "$lock" ] && mv "$aside" "$lock" 2> /dev/null; then
        echo "another disk-clean.sh took the lock over first; gave it back and left the disk to it"
      else
        echo "another disk-clean.sh took the lock over first; could not give it back, it is left at $aside"
      fi
      return 1
    fi
    rm -rf "$aside"
    mkdir "$lock" 2> /dev/null || return 1
  fi
  echo "$$" > "$lock/pid"
  # shellcheck disable=SC2016 # at_exit runs it later, as a trap would
  at_exit 'rm -rf "$lock"'
}
take_lock || exit 0

failed=()
run_cleaner() {
  group "$1"
  if ! "$2"; then
    warn "$1 cleaner failed"
    failed+=("$1")
  fi
  endgroup
}

run_cleaner "Orphan VMs" clean_orphan_vms
run_cleaner "Images" clean_images
run_cleaner "Tart cache" clean_tart_cache
run_cleaner "Shared cache" clean_shared_cache
run_cleaner "Build leftovers" clean_build_leftovers
run_cleaner "Homebrew" clean_homebrew
run_cleaner "Snapshots" clean_snapshots

if [ "${#failed[@]}" -gt 0 ]; then
  list="$(printf '%s, ' "${failed[@]}")"
  warn "failed: ${list%, }"
fi
free="$(tart_free_gb /)" || die "could not read the free space"
echo "free: $free GB"
exit
