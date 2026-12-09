#!/usr/bin/env bash
# Give back the disk the Tart runner uses: launchd runs it hourly (the agent
# macos-runner.tart.disk-clean), and a slot runs it before it clones when the
# free space is below RUNNER_MIN_FREE_GB.
#
#   disk-clean.sh --config FILE
#
# Each cleaner runs in its own group, and one that fails does not stop the
# rest: they are named in a warning at the end, then the free space is printed.
#   Orphan VMs     a slot machine no live slot owns (a crash, kill -9, a reboot)
#   Images         every runner image but RUNNER_IMAGE and the newest other one
#   Tart cache     Tart's pull cache, to a space budget
#   Shared cache   a cache directory over its cap is emptied, only while no slot
#                  holds a machine, behind the cache-cleaning marker the slots wait on
#   Build leftovers  what a killed image build left in RUNNER_HOME/build
#   Homebrew       brew cleanup, when Homebrew is installed
#   Snapshots      APFS local snapshots, which keep a deleted machine's blocks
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
# Tart's pull cache keeps the base image a build starts from: one is enough.
tart_cache_budget_gb=150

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

clean_tart_cache() { tart prune --entries caches --space-budget "$tart_cache_budget_gb"; }

# slots_idle WHAT - 0 when no slot holds a machine; otherwise says WHAT waits.
slots_idle() {
  local status=0
  tart_any_slot_busy || status=$?
  case "$status" in
    0) echo "$1 deferred: a job is running"; return 1 ;;
    1) return 0 ;;
    *) warn "cannot tell whether a job is running, $1 deferred"; undecided=1; return 1 ;;
  esac
}

clean_shared_cache() {
  local pair name cap used undecided=0 cache_dir="$RUNNER_CACHE_DIR"
  for pair in "pnpm-store:$RUNNER_PNPM_STORE_CAP_GB" "cocoapods:$RUNNER_COCOAPODS_CAP_GB"; do
    name="${pair%%:*}"
    cap="${pair#*:}"
    used="$(tart_used_gb "$RUNNER_CACHE_DIR/$name")" || return 1
    [ "$used" -gt "$cap" ] || { echo "$name: $used GB, cap $cap GB"; continue; }
    slots_idle "$name over its cap of $cap GB," || continue
    echo "$name: $used GB, over its cap of $cap GB: emptying it"
    mkdir -p "$RUNNER_STATE_DIR" && : > "$cleaning_marker" || return 1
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
clean_build_leftovers() {
  [ -d "$RUNNER_HOME/build" ] || return 0
  find "$RUNNER_HOME/build" -mindepth 1 -maxdepth 1 -mtime +1 -print -exec rm -rf {} +
}

clean_homebrew() {
  command -v brew > /dev/null || { echo "no Homebrew, skipping"; return 0; }
  brew cleanup --prune=all
}

clean_snapshots() {
  local remaining
  tmutil thinlocalsnapshots / 999999999999 4 || return 1
  remaining="$(tmutil listlocalsnapshots /)" || return 1
  [ -z "$remaining" ] || warn "local snapshots remain: $remaining"
}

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
