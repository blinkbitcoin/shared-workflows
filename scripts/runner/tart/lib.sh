# The Tart runner's shared helpers: its configuration file, the free space, the
# slot virtual machines and each slot's state file. Sourced by the scripts
# beside it, never run.
#
# The configuration is RUNNER_HOME/runner.env, KEY=value lines only (no
# quotes, no export, no shell), which scripts/runner/adapters/tart.sh writes
# and the slots read again at the top of every iteration. Its directory is
# RUNNER_HOME, and everything the runner keeps lives under it:
#   cache/   the shared host cache, mounted into every virtual machine
#   state/   each slot's state, last result, last registration and waiting reason
#   ssh/     the key the image trusts, which the slots log in with
# shellcheck shell=bash
tart_lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TART_SCRIPTS_DIR="${TART_SCRIPTS_DIR:-$tart_lib_dir}"
export TART_SCRIPTS_DIR

# Only when nothing sourced it yet: scripts/runner/adapters/tart.sh sources
# this into host-setup.sh, whose die and warn (scripts/setup/lib.sh's) stay.
if ! declare -F require_env > /dev/null; then
  # shellcheck source=scripts/lib/common.sh
  source "$tart_lib_dir/../../lib/common.sh"
fi

# The prefix of every image the runner builds, and of every slot's virtual
# machine: `slot<i>-<when>-<process>-<iteration>`.
tart_image_prefix=macos-runner-
tart_required_keys="RUNNER_URL RUNNER_NAME RUNNER_LABELS RUNNER_IMAGE RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID"
tart_default_keys="RUNNER_GROUP= RUNNER_COUNT=2 RUNNER_MIN_FREE_GB=100 RUNNER_PNPM_STORE_CAP_GB=20 RUNNER_COCOAPODS_CAP_GB=10 RUNNER_VM_CPU=6 RUNNER_VM_MEMORY_GB=24 RUNNER_RETRY_SECONDS=300"

# tart_load_config FILE - export every key of FILE, the defaults for the keys
# it leaves out, and the directories under it (RUNNER_HOME, RUNNER_CACHE_DIR,
# RUNNER_STATE_DIR, RUNNER_HOST_KEY). Takes nothing from the environment or an
# earlier load, so a value removed from the file is gone at the next load.
tart_load_config() {
  local file="${1:-}" line key value known default
  [ -n "$file" ] || die "tart_load_config: no configuration file given"
  [ -f "$file" ] || die "tart_load_config: cannot read $file (missing or not a regular file)"
  known=" $tart_required_keys"
  for default in $tart_default_keys; do known="$known ${default%%=*}"; done
  known="$known "
  # shellcheck disable=SC2086 # one name per word
  unset $known
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || die "$file: not a KEY=value line: $line"
    key="${line%%=*}"
    value="${line#*=}"
    case "$known" in *" $key "*) ;; *) die "$file: unknown key $key" ;; esac
    export "$key=$value"
  done < "$file"
  for default in $tart_default_keys; do
    key="${default%%=*}"
    [ -n "${!key:-}" ] || export "$key=${default#*=}"
  done
  # shellcheck disable=SC2086 # one name per word
  require_env $tart_required_keys
  require_uint RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID RUNNER_COUNT RUNNER_MIN_FREE_GB \
    RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_VM_CPU RUNNER_VM_MEMORY_GB RUNNER_RETRY_SECONDS
  RUNNER_HOME="$(cd "$(dirname "$file")" && pwd)"
  export RUNNER_HOME RUNNER_CACHE_DIR="$RUNNER_HOME/cache" RUNNER_STATE_DIR="$RUNNER_HOME/state" \
    RUNNER_HOST_KEY="$RUNNER_HOME/ssh/id_ed25519"
}

# tart_github_api URL - the REST path the runners of URL hang off:
# orgs/<organisation> or repos/<owner>/<repository>.
tart_github_api() {
  local url="${1:-}" pattern='^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]*)(/([A-Za-z0-9._-]+))?/?$'
  [[ "$url" =~ $pattern ]] ||
    die "RUNNER_URL must be https://github.com/<organisation> or https://github.com/<owner>/<repository>, got '$url'"
  if [ -n "${BASH_REMATCH[3]}" ]; then
    printf 'repos/%s/%s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[3]}"
  else
    printf 'orgs/%s\n' "${BASH_REMATCH[1]}"
  fi
}

# tart_free_gb PATH - the whole gigabytes free on PATH's volume.
tart_free_gb() {
  local path="${1:-}" report kilobytes
  [ -n "$path" ] || die "tart_free_gb: no path given"
  report="$(df -kP "$path")" || die "tart_free_gb: df failed on $path"
  kilobytes="$(printf '%s\n' "$report" | awk 'END { print $4 }')"
  case "$kilobytes" in '' | *[!0-9]*) die "tart_free_gb: no free space figure for $path (df printed '$kilobytes')" ;; esac
  printf '%s\n' "$((kilobytes / 1048576))"
}

# tart_used_gb PATH - the whole gigabytes PATH holds; 0 when it is missing.
tart_used_gb() {
  local path="${1:-}" kibibytes
  [ -e "$path" ] || { echo 0; return 0; }
  kibibytes="$(du -sk "$path" | awk '{ print $1 }')" || return 1
  case "$kibibytes" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s\n' "$((kibibytes / 1048576))"
}

tart_vms_json() { tart list --format json --source local; }

# tart_with_mise COMMAND [ARGUMENT...] - run COMMAND with the tools RUNNER_HOME's
# .mise.toml pins (node) on its PATH, through `mise exec -C RUNNER_HOME`, when
# there is one and mise is found; otherwise as it is. The setup runs over a
# non-login ssh, whose PATH has no node, and mise's shims resolve a version
# only inside RUNNER_HOME; under launchd the same call finds node either way.
tart_with_mise() {
  if [ -n "${RUNNER_HOME:-}" ] && [ -f "$RUNNER_HOME/.mise.toml" ] && command -v mise > /dev/null 2>&1; then
    mise exec -C "$RUNNER_HOME" -- "$@"
  else
    "$@"
  fi
}

# tart_vm_names [FILTER] - the local virtual machines' names, one per line:
# all, `slot<i>` (that slot's), `slots` (every slot's), `stopped-slots`,
# `images` (the runner images) or `running-slots`.
tart_vm_names() {
  local filter="${1:-all}" json
  json="$(tart_vms_json)" || return 1
  printf '%s' "$json" | tart_with_mise node -e '
    let vms;
    try { vms = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch { process.exit(2); }
    const [filter, images] = process.argv.slice(1);
    const slot = (vm) => /^slot[0-9]+-/.test(vm.Name);
    const keep = {
      all: () => true,
      slots: slot,
      "stopped-slots": (vm) => slot(vm) && vm.Running !== true,
      "running-slots": (vm) => slot(vm) && vm.Running === true,
      images: (vm) => vm.Name.startsWith(images),
    }[filter] || ((vm) => vm.Name.startsWith(filter + "-"));
    for (const vm of vms) if (keep(vm)) console.log(vm.Name);
  ' "$filter" "$tart_image_prefix"
}

# tart_state_live_vms - the virtual machines a live slot process owns.
tart_state_live_vms() {
  local file pid vm
  require_env RUNNER_STATE_DIR
  for file in "$RUNNER_STATE_DIR"/slot[0-9]; do
    [ -f "$file" ] || continue
    pid="$(sed -n 's/^pid=\([0-9]*\) .*/\1/p' "$file")"
    vm="$(sed -n 's/.* vm=\(.*\)$/\1/p' "$file")"
    if [ -n "$pid" ] && kill -0 "$pid" 2> /dev/null; then printf '%s\n' "$vm"; fi
  done
}

# tart_any_slot_busy - 0 when a slot holds a virtual machine, 1 when none does,
# 2 when it cannot tell.
tart_any_slot_busy() {
  local live running
  live="$(tart_state_live_vms)" || return 2
  [ -z "$live" ] || return 0
  running="$(tart_vm_names running-slots)" || return 2
  [ -n "$running" ] || return 1
}

tart_state_write() {
  local slot="${1:-}" vm="${2:-}"
  tart_require_slot "$slot"
  [ -n "$vm" ] || die "tart_state_write: no virtual machine name given"
  require_env RUNNER_STATE_DIR
  mkdir -p "$RUNNER_STATE_DIR" || die "tart_state_write: cannot create $RUNNER_STATE_DIR"
  printf 'pid=%s vm=%s\n' "$$" "$vm" > "$RUNNER_STATE_DIR/slot$slot" ||
    die "tart_state_write: cannot write $RUNNER_STATE_DIR/slot$slot"
}

tart_state_clear() {
  local slot="${1:-}"
  tart_require_slot "$slot"
  require_env RUNNER_STATE_DIR
  rm -f "$RUNNER_STATE_DIR/slot$slot"
}

# tart_vm_name SLOT ITERATION - a name no other iteration, process or second
# has used, so a virtual machine a crash left behind never blocks the next.
tart_vm_name() {
  local slot="${1:-}" iteration="${2:-0}"
  tart_require_slot "$slot"
  case "$iteration" in '' | *[!0-9]*) die "tart_vm_name: ITERATION must be a whole number, got '$iteration'" ;; esac
  printf 'slot%s-%s-%s-%s\n' "$slot" "$(date +%s)" "$$" "$iteration"
}

tart_require_slot() {
  case "${1:-}" in 1 | 2) ;; *) die "slot must be 1 or 2, got '${1:-}'" ;; esac
}
