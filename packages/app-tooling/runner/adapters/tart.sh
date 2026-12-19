# The tart mode of scripts/runner/host-setup.sh: ephemeral Tart virtual
# machines, one fresh machine per job, at most two at once. Sourced by
# host-setup.sh, never run; it defines adapter_check, adapter_setup,
# adapter_status and adapter_remove, and prints only through ok, step, info,
# warn and die. docs/runners-tart.md is the runbook.
#
# Inputs, from host-setup.sh's environment: RUNNER_URL, RUNNER_COUNT (1 or 2),
# RUNNER_NAME, RUNNER_LABELS, RUNNER_GROUP, RUNNER_MIN_FREE_GB,
# RUNNER_PNPM_STORE_CAP_GB, RUNNER_COCOAPODS_CAP_GB and RUNNER_HOME (default
# ~/macos-runner/tart). The mode's own:
#   RUNNER_APP_ID, RUNNER_APP_INSTALLATION_ID  the GitHub App that registers each
#       runner just in time; kept in RUNNER_HOME/runner.env once given
#   RUNNER_XCODE_XIP  Apple's Xcode_<version>.xip on this Mac, needed only when
#       the image has to be built
#   RUNNER_VM_CPU, RUNNER_VM_MEMORY_GB  each virtual machine's CPUs and GB of
#       memory (remote-setup.sh's --vm-cpus, --vm-memory-gb); kept in runner.env
#       once given, and on the first setup computed from the Mac (tart_size_vms)
# The GitHub App's private key goes into the login keychain, by a command
# adapter_check prints; it is never in a file.
#
# What it makes, all under the logged-in user:
#   /Applications/tart.app, linked as /usr/local/bin/tart   the pinned Tart
#   RUNNER_HOME/runner.env        the configuration every slot reads again per job
#   RUNNER_HOME/.mise.toml        node and Packer, through mise
#   RUNNER_HOME/scripts/          the slot, cleaner and GitHub App scripts launchd runs
#   RUNNER_HOME/cache, state, ssh the shared cache, the slots' state, the image's key
#   ~/Library/LaunchAgents/macos-runner.tart.slot<i>.plist and .disk-clean.plist
#   /etc/newsyslog.d/macos-runner-tart.conf   rotation of ~/Library/Logs/macos-runner
#   the Tart image macos-runner-<Xcode>-<date>-<inputs>
#
# Overrides, for the tests (defaults in brackets):
#   RUNNER_APPLICATIONS_DIR   where tart.app goes [/Applications]
#   RUNNER_BIN_DIR            where the tart link goes [/usr/local/bin]
#   RUNNER_LAUNCH_AGENTS_DIR  where the slot plists go [~/Library/LaunchAgents]
#   RUNNER_NEWSYSLOG_DIR      where log rotation goes [/etc/newsyslog.d]
#   RUNNER_MISE_DIRS          where to look for mise [~/.local/bin /opt/homebrew/bin /usr/local/bin]
#   RUNNER_SLOT_STOP_SECONDS  how long to wait for slot VMs to stop on unload [180]
# shellcheck shell=bash

# The platforms this mode runs on, which host-setup.sh reads from this line
# before it sources the adapter: Tart runs macOS virtual machines on a Mac.
# shellcheck disable=SC2034 # read by host-setup.sh
ADAPTER_PLATFORMS="macos"

tart_adapter_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tart_scripts_source="$tart_adapter_dir/../tart"
# The runner files this was shipped in (scripts/ in a checkout, the package's
# root once installed), and the ones under it that launchd runs, from copies.
tart_payload_root="$(cd "$tart_adapter_dir/../.." && pwd)"
tart_agent_scripts="runner/tart/lib.sh runner/tart/slot.sh runner/tart/disk-clean.sh runner/github-app.sh runner/lib.sh runner/platform/macos.sh lib/common.sh"
# shellcheck source=scripts/runner/lib.sh
. "$tart_adapter_dir/../lib.sh"
# shellcheck source=scripts/runner/tart/lib.sh
. "$tart_scripts_source/lib.sh"

RUNNER_HOME="${RUNNER_HOME:-$HOME/macos-runner/tart}"
tart_max_slots=2
tart_keychain_item=macos-runner-github-app
tart_label_prefix=macos-runner.tart
tart_applications_dir="${RUNNER_APPLICATIONS_DIR:-/Applications}"
tart_bin_dir="${RUNNER_BIN_DIR:-/usr/local/bin}"
tart_agents_dir="${RUNNER_LAUNCH_AGENTS_DIR:-$HOME/Library/LaunchAgents}"
tart_newsyslog_dir="${RUNNER_NEWSYSLOG_DIR:-/etc/newsyslog.d}"
tart_log_dir="$HOME/Library/Logs/macos-runner"
# The Tart this installs is called by name: over a non-login ssh its directory
# need not be on PATH.
case ":$PATH:" in *":$tart_bin_dir:"*) ;; *) PATH="$PATH:$tart_bin_dir" && export PATH ;; esac
tart_changed=0
# Set once the scripts launchd runs have changed, so every agent is reloaded.
tart_reload=0
# The image adapter_setup has just built, until runner.env names it.
tart_built_image=""
# Where mise installs itself, for a PATH without it: the setup runs over a
# non-login ssh, whose PATH is the system's alone.
tart_mise_dirs="${RUNNER_MISE_DIRS:-$HOME/.local/bin /opt/homebrew/bin /usr/local/bin}"

# tart_find_mise - 0 when mise is on PATH, or in one of tart_mise_dirs, which
# is then put on PATH; 1 when it is in neither.
tart_find_mise() {
  local dir
  command -v mise > /dev/null 2>&1 && return 0
  for dir in $tart_mise_dirs; do
    if [ -x "$dir/mise" ]; then
      PATH="$dir:$PATH"
      export PATH
      return 0
    fi
  done
  return 1
}
tart_vm_cpus=""
tart_vm_memory_gb=""

# tart_config_value KEY - KEY's value in RUNNER_HOME/runner.env; empty when
# the file or the key is missing.
tart_config_value() {
  [ -f "$RUNNER_HOME/runner.env" ] || return 0
  sed -n "s/^$1=//p" "$RUNNER_HOME/runner.env" | tail -n 1
}

# tart_setting KEY DEFAULT - KEY from the environment, else from runner.env,
# else DEFAULT.
tart_setting() {
  local value="${!1:-}"
  [ -n "$value" ] || value="$(tart_config_value "$1")"
  printf '%s\n' "${value:-$2}"
}

# tart_write FILE MODE [CONTENT] - write FILE, from CONTENT or else stdin,
# only when it differs, by a rename, so a script running from FILE keeps
# reading the old one (runner_write_if_changed).
tart_write() {
  local file="$1" mode="$2" status=0
  if [ "$#" -ge 3 ]; then
    printf '%s' "$3" | runner_write_if_changed "$file" "$mode" || status=$?
  else
    runner_write_if_changed "$file" "$mode" || status=$?
  fi
  case "$status" in
    0)
      tart_changed=1
      ok "wrote $file"
      ;;
    1) ok "$file" ;;
    2) die "cannot create the directory of $file" ;;
    3) die "could not create a temporary file beside $file" ;;
    *) die "could not write $file" ;;
  esac
}

tart_installed_version() {
  [ -x "$tart_bin_dir/tart" ] || return 0
  "$tart_bin_dir/tart" --version 2> /dev/null || true
}

tart_image_present() {
  local image="$1" names
  [ -n "$image" ] && [ -x "$tart_bin_dir/tart" ] || return 1
  names="$(tart_vm_names all)" || return 1
  printf '%s\n' "$names" | grep -qxF "$image"
}

# tart_size_vms - set tart_vm_cpus and tart_vm_memory_gb, the CPUs and GB of
# memory each slot's virtual machine gets: RUNNER_VM_CPU and
# RUNNER_VM_MEMORY_GB as passed in (remote-setup.sh's --vm-cpus and
# --vm-memory-gb), else as runner.env keeps them, else from this Mac: its
# cores less 2, and its memory less 8 GB, shared between the slots, at least 1
# each. Dies when the slots together want more than the Mac has (every core,
# and its memory less 4 GB for macOS), naming what fits; warns below 4 CPUs or
# 8 GB, where an iOS build is slow. Computed once, outside any $(...), so its
# die stops the setup.
tart_size_vms() {
  local count cores bytes memory_gb sizing default_cpus default_memory cpu_fit memory_fit
  [ -z "$tart_vm_cpus" ] || return 0
  count="${RUNNER_COUNT:-1}"
  cores="$(sysctl -n hw.ncpu 2> /dev/null)" || cores=""
  bytes="$(sysctl -n hw.memsize 2> /dev/null)" || bytes=""
  case "$cores" in '' | *[!0-9]*) die "could not read the number of cores (sysctl -n hw.ncpu) to size the virtual machines" ;; esac
  case "$bytes" in '' | *[!0-9]*) die "could not read the memory size (sysctl -n hw.memsize) to size the virtual machines" ;; esac
  memory_gb=$((bytes / 1073741824))
  # The defaults by the rule every mode shares (runner_size_slots). It fails
  # only when even 1 CPU or 1 GB each is too much for this Mac; then every
  # size is too much, and the checks below say what fits.
  sizing="$(runner_size_slots "$count" "$cores" "$memory_gb" 2> /dev/null)" || sizing="1 1"
  default_cpus="${sizing% *}"
  default_memory="${sizing#* }"
  tart_vm_cpus="$(tart_setting RUNNER_VM_CPU "$default_cpus")"
  tart_vm_memory_gb="$(tart_setting RUNNER_VM_MEMORY_GB "$default_memory")"
  RUNNER_VM_CPU="$tart_vm_cpus" RUNNER_VM_MEMORY_GB="$tart_vm_memory_gb" require_uint RUNNER_VM_CPU RUNNER_VM_MEMORY_GB
  [ "$tart_vm_cpus" -ge 1 ] && [ "$tart_vm_memory_gb" -ge 1 ] ||
    die "each virtual machine needs at least 1 CPU and 1 GB (got $tart_vm_cpus CPUs, $tart_vm_memory_gb GB)"
  cpu_fit=$((cores / count))
  memory_fit=$(((memory_gb - 4) / count))
  [ $((count * tart_vm_cpus)) -le "$cores" ] ||
    die "$count virtual machines of $tart_vm_cpus CPUs want $((count * tart_vm_cpus)), and this Mac has $cores cores: at most $cpu_fit each fit (--vm-cpus $cpu_fit)"
  [ $((count * tart_vm_memory_gb)) -le $((memory_gb - 4)) ] ||
    die "$count virtual machines of $tart_vm_memory_gb GB want $((count * tart_vm_memory_gb)) GB, and this Mac has $memory_gb GB, 4 of them for macOS: at most $memory_fit GB each fit (--vm-memory-gb $memory_fit)"
  [ "$tart_vm_cpus" -ge 4 ] && [ "$tart_vm_memory_gb" -ge 8 ] ||
    warn "each virtual machine gets $tart_vm_cpus CPUs and $tart_vm_memory_gb GB, under 4 CPUs or 8 GB: iOS builds will be slow"
  ok "each of $count virtual machines gets $tart_vm_cpus CPUs and $tart_vm_memory_gb GB ($cores cores, $memory_gb GB on this Mac)"
}

tart_agent_label() { printf '%s.%s\n' "$tart_label_prefix" "$1"; }

adapter_check() {
  local count app_id installation_id image
  count="${RUNNER_COUNT:-1}"
  [ "$count" -le "$tart_max_slots" ] ||
    die "the tart mode runs at most $tart_max_slots virtual machines, not $count: Apple's macOS licence allows two macOS virtual machines per Mac, and the Virtualization framework refuses a third"
  tart_find_mise ||
    die "mise is not on PATH nor in any of $tart_mise_dirs; it brings node and Packer here. Install it (brew install mise, or curl https://mise.run | sh), then re-run"
  app_id="$(tart_setting RUNNER_APP_ID "")"
  installation_id="$(tart_setting RUNNER_APP_INSTALLATION_ID "")"
  if [ -z "$app_id" ] || [ -z "$installation_id" ]; then
    printf '  the runners register just in time through a GitHub App. Pass its identifiers\n'
    printf '  once, and they are kept in %s:\n\n' "$RUNNER_HOME/runner.env"
    printf '    RUNNER_APP_ID=<App identifier> RUNNER_APP_INSTALLATION_ID=<installation identifier>\n\n'
    die "no GitHub App identifiers (RUNNER_APP_ID and RUNNER_APP_INSTALLATION_ID); docs/runners-tart.md has how to make the App"
  fi
  RUNNER_APP_ID="$app_id" RUNNER_APP_INSTALLATION_ID="$installation_id" require_uint RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID
  if ! security find-generic-password -s "$tart_keychain_item" -a "$app_id" > /dev/null 2>&1; then
    printf '  the App'\''s private key goes into the login keychain, never a file. Run this\n'
    printf '  here, at the Mac or over ssh, then delete the .pem and re-run:\n\n'
    # shellcheck disable=SC2016 # a command for the user to run
    printf '    security add-generic-password -U -s %s -a "%s" -w "$(base64 -i <key.pem>)"\n\n' "$tart_keychain_item" "$app_id"
    printf '  The key, in base64, is in security'\''s arguments while it runs, for a moment, where\n'
    printf '  another process on the Mac could read it from the process list: run it while no\n'
    printf '  one else is logged in. (security'\''s own prompt, -w with no value, cuts a value as\n'
    printf '  long as a key short.)\n\n'

    die "no $tart_keychain_item key for App $app_id in the login keychain"
  fi
  ok "GitHub App $app_id (installation $installation_id), its key is in the keychain"
  tart_size_vms
  image="$(tart_setting RUNNER_IMAGE "")"
  if tart_image_present "$image"; then
    ok "image $image"
  else
    tart_require_xip "$image"
    ok "image to build from $tart_xip"
  fi
  if [ "$(tart_installed_version)" = "$TART_VERSION" ]; then
    ok "Tart $TART_VERSION"
  else
    ok "Tart $TART_VERSION to install"
  fi
}

tart_install() {
  local download url
  download="$(mktemp -d)" || die "could not create a temporary directory for the Tart download"
  url="https://github.com/cirruslabs/tart/releases/download/$TART_VERSION/tart.tar.gz"
  retry 3 curl -fsSL -o "$download/tart.tar.gz" "$url" || die "could not download $url"
  sha_ok 256 "$TART_SHA256" "$download/tart.tar.gz" ||
    die "refusing an unverified Tart download: tart.tar.gz does not match TART_SHA256"
  tar -xzf "$download/tart.tar.gz" -C "$download" || die "could not unpack the Tart tarball"
  [ -x "$download/tart.app/Contents/MacOS/tart" ] || die "the Tart tarball holds no tart.app/Contents/MacOS/tart"
  sudo mkdir -p "$tart_applications_dir" "$tart_bin_dir"
  sudo rm -rf "${tart_applications_dir:?}/tart.app"
  sudo mv "$download/tart.app" "$tart_applications_dir/tart.app"
  sudo ln -sf "$tart_applications_dir/tart.app/Contents/MacOS/tart" "$tart_bin_dir/tart"
  rm -rf "$download"
}

# The configuration every slot reads: the values host-setup.sh passed, the
# kept App identifiers and image, and the virtual machine's size.
tart_config() {
  local key value
  for key in RUNNER_URL RUNNER_NAME RUNNER_LABELS RUNNER_GROUP RUNNER_COUNT RUNNER_IMAGE RUNNER_APP_ID \
    RUNNER_APP_INSTALLATION_ID RUNNER_MIN_FREE_GB RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB \
    RUNNER_VM_CPU RUNNER_VM_MEMORY_GB RUNNER_RETRY_SECONDS; do
    case "$key" in
      RUNNER_IMAGE) value="${tart_built_image:-$(tart_setting RUNNER_IMAGE "")}" ;;
      RUNNER_GROUP) value="${RUNNER_GROUP:-}" ;;
      RUNNER_VM_CPU) value="$tart_vm_cpus" ;;
      RUNNER_VM_MEMORY_GB) value="$tart_vm_memory_gb" ;;
      RUNNER_RETRY_SECONDS) value="$(tart_setting "$key" 300)" ;;
      RUNNER_COUNT) value="${RUNNER_COUNT:-1}" ;;
      *) value="$(tart_setting "$key" "")" ;;
    esac
    printf '%s=%s\n' "$key" "$value"
  done
}

# tart_require_xip IMAGE: the Xcode archive IMAGE is to be built from, in
# tart_xip; a die naming RUNNER_XCODE_XIP when it is unset or no file, and
# one naming the pin when it is not the pinned Xcode's.
tart_require_xip() {
  local image="$1"
  tart_xip="${RUNNER_XCODE_XIP:-}"
  [ -n "$tart_xip" ] && [ -f "$tart_xip" ] ||
    die "the runner image${image:+ $image} is not built, and building it needs Xcode: download Xcode_<version>.xip from https://developer.apple.com/download/all/ and pass its path on this Mac as RUNNER_XCODE_XIP${tart_xip:+ (no file at $tart_xip)}"
  [ "${tart_xip##*/}" = "Xcode_$IOS_XCODE_VERSION.xip" ] ||
    die "$tart_xip is not Xcode_$IOS_XCODE_VERSION.xip: the iOS jobs select Xcode $IOS_XCODE_VERSION, the pinned one (ios.xcode in packages/app-tooling/versions.json), and the image installs the archive's; download that one from https://developer.apple.com/download/all/"
}

# Runs image-build.sh under mise, so its packer is the pinned one, and records
# the image it names in runner.env. Its output is kept in build.log.
tart_build_image() {
  local work output="$RUNNER_HOME/build.log" image
  work="$RUNNER_HOME/build/$(date +%Y%m%d%H%M%S)"
  mkdir -p "$RUNNER_HOME/build"
  (cd "$RUNNER_HOME" && mise exec -- bash "$TART_SCRIPTS_DIR/image-build.sh" \
    --xip "$tart_xip" --host-key "$RUNNER_HOME/ssh/id_ed25519.pub" --work "$work") | tee "$output" ||
    die "the image build failed; its output is in $output"
  image="$(sed -n 's/^RUNNER_IMAGE=//p' "$output" | tail -n 1)"
  [ -n "$image" ] || die "the image build printed no RUNNER_IMAGE line; its output is in $output"
  tart_built_image="$image"
  tart_write "$RUNNER_HOME/runner.env" 600 "$(tart_config)"$'\n'
}

tart_plist() {
  local label="$1" program="$2" arguments="$3" schedule="$4" log="$5" argument
  printf '<?xml version="1.0" encoding="UTF-8"?>\n'
  printf '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
  printf '<plist version="1.0">\n<dict>\n'
  printf '  <key>Label</key>\n  <string>%s</string>\n' "$label"
  printf '  <key>ProgramArguments</key>\n  <array>\n    <string>/bin/bash</string>\n    <string>%s</string>\n' "$program"
  for argument in $arguments; do printf '    <string>%s</string>\n' "$argument"; done
  printf '  </array>\n'
  # In RUNNER_HOME, so mise's shims find node through its .mise.toml.
  printf '  <key>WorkingDirectory</key>\n  <string>%s</string>\n' "$RUNNER_HOME"
  printf '  <key>EnvironmentVariables</key>\n  <dict>\n    <key>PATH</key>\n'
  printf '    <string>%s/.local/share/mise/shims:%s:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>\n  </dict>\n' "$HOME" "$tart_bin_dir"
  printf '%s' "$schedule"
  printf '  <key>StandardOutPath</key>\n  <string>%s</string>\n' "$log"
  printf '  <key>StandardErrorPath</key>\n  <string>%s</string>\n' "$log"
  printf '</dict>\n</plist>\n'
}

# tart_load_agent NAME CONTENT - install the agent NAME's plist, and load it
# again when the plist or a script changed, or when it is not loaded.
tart_load_agent() {
  local label plist uid
  label="$(tart_agent_label "$1")"
  plist="$tart_agents_dir/$label.plist"
  uid="$(id -u)"
  tart_changed=0
  tart_write "$plist" 644 "$2"
  if [ "$tart_changed" = 0 ] && [ "$tart_reload" = 0 ] && launchctl print "gui/$uid/$label" > /dev/null 2>&1; then
    ok "$label is loaded"
    return 0
  fi
  launchctl bootout "gui/$uid/$label" 2> /dev/null || true
  retry 3 launchctl bootstrap "gui/$uid" "$plist" || die "could not load $label from $plist"
  ok "loaded $label"
}

tart_unload_agent() {
  local label plist
  label="$(tart_agent_label "$1")"
  plist="$tart_agents_dir/$label.plist"
  [ -f "$plist" ] || return 0
  launchctl bootout "gui/$(id -u)/$label" 2> /dev/null || true
  rm -f "$plist"
  ok "unloaded and removed $label"
}

tart_newsyslog() {
  local slot
  printf '# Rotation of the Tart runner'\''s logs (newsyslog.conf(5)), written by\n'
  printf '# scripts/runner/adapters/tart.sh. Each slot reopens slot<i>.log at every\n'
  printf '# iteration, and launchd opens disk-clean.log at each hourly run.\n'
  printf '# logfilename  [owner:group]  mode  count  size(KB)  when  flags\n'
  for slot in 1 2; do
    printf '%s/slot%s.log  %s:staff  644  7  10240  *  J\n' "$tart_log_dir" "$slot" "$(id -un)"
  done
  printf '%s/disk-clean.log  %s:staff  644  7  10240  *  J\n' "$tart_log_dir" "$(id -un)"
}

# tart_slots_stopped - 0 when no slot machine runs; tart_running_slots holds
# the ones that do.
tart_running_slots=""
tart_slots_stopped() {
  tart_running_slots="$(tart_vm_names running-slots)" || return 1
  [ -z "$tart_running_slots" ]
}

# tart_stop_slots - unload every slot agent, and wait for the slots to delete
# their machines (each has ExitTimeOut, 120 s, to do so).
tart_stop_slots() {
  local slot
  for slot in $(seq 1 "$tart_max_slots"); do tart_unload_agent "slot$slot"; done
  tart_vm_names running-slots > /dev/null || die "tart list failed, so the slot machines cannot be waited for"
  wait_until "${RUNNER_SLOT_STOP_SECONDS:-180}" 2 tart_slots_stopped ||
    die "slot machines still run ${RUNNER_SLOT_STOP_SECONDS:-180}s after their agents were unloaded (${tart_running_slots:-tart list failed}); stop them with tart stop, then re-run"
  ok "no slot machine runs"
}

# tart_agents_installed - 0 when a slot or cleaner agent's plist is in place.
tart_agents_installed() {
  local agent
  for agent in slot1 slot2 disk-clean; do
    [ ! -f "$tart_agents_dir/$(tart_agent_label "$agent").plist" ] || return 0
  done
  return 1
}

adapter_setup() {
  local installed scripts_home file script differs slot count newsyslog_target content
  count="${RUNNER_COUNT:-1}"

  step "Tart $TART_VERSION"
  installed="$(tart_installed_version)"
  if [ "$installed" = "$TART_VERSION" ]; then
    ok "tart $installed"
  else
    consent "Install Tart $TART_VERSION into $tart_applications_dir (sudo)"
    tart_install
    ok "tart $TART_VERSION installed, linked in $tart_bin_dir"
  fi

  step "directories and the image's key"
  mkdir -p "$RUNNER_HOME/state" "$RUNNER_HOME/ssh" "$tart_log_dir"
  # Writable by everyone: virtiofs shows the host's owners in the virtual
  # machine, whose admin user is not this one.
  mkdir -p "$RUNNER_HOME/cache/pnpm-store" "$RUNNER_HOME/cache/cocoapods"
  chmod 777 "$RUNNER_HOME/cache" "$RUNNER_HOME/cache/pnpm-store" "$RUNNER_HOME/cache/cocoapods"
  ok "$RUNNER_HOME"
  if [ -f "$RUNNER_HOME/ssh/id_ed25519" ]; then
    ok "$RUNNER_HOME/ssh/id_ed25519"
  else
    ssh-keygen -q -t ed25519 -N "" -C "macos-runner@$(id -un)" -f "$RUNNER_HOME/ssh/id_ed25519" ||
      die "ssh-keygen could not make $RUNNER_HOME/ssh/id_ed25519"
    ok "made $RUNNER_HOME/ssh/id_ed25519"
  fi

  step "configuration"
  tart_size_vms
  tart_write "$RUNNER_HOME/runner.env" 600 "$(tart_config)"$'\n'

  step "node and Packer (mise)"
  tart_write "$RUNNER_HOME/.mise.toml" 644 \
    "$(printf '# Written by scripts/runner/adapters/tart.sh from the pins of lib/versions.sh.\n[tools]\nnode = "%s"\npacker = "%s"' \
      "$RUNNER_NODE_VERSION" "$PACKER_VERSION")"$'\n'
  mise trust --quiet "$RUNNER_HOME/.mise.toml" || die "mise would not trust $RUNNER_HOME/.mise.toml"
  if [ -z "$(cd "$RUNNER_HOME" && mise ls --missing 2> /dev/null)" ]; then
    ok "node $RUNNER_NODE_VERSION and packer $PACKER_VERSION"
  else
    (cd "$RUNNER_HOME" && retry 3 mise install --yes) || die "mise could not install node and Packer"
    ok "installed node $RUNNER_NODE_VERSION and packer $PACKER_VERSION"
  fi

  step "scripts launchd runs"
  # Copies, so the agents keep running when the files they were shipped in
  # are replaced or pruned. Every one is checked before any is written: a
  # missing or empty one (a partial ship) would become an empty slot.sh that
  # every agent runs and leaves at once. A change reloads every agent below,
  # which cancels a running job, so it is asked about while one is installed.
  scripts_home="$RUNNER_HOME/scripts"
  differs=0
  for file in $tart_agent_scripts; do
    script="$tart_payload_root/$file"
    [ -r "$script" ] && [ -s "$script" ] ||
      die "cannot read $script, a script the agents run: the runner files on this Mac are incomplete; ship them again"
    cmp -s "$script" "$scripts_home/$file" || differs=1
  done
  if [ "$differs" = 1 ] && tart_agents_installed; then
    consent "Replace the scripts the slots run and reload every agent; a job running now is cancelled"
  fi
  tart_changed=0
  for file in $tart_agent_scripts; do
    tart_write "$scripts_home/$file" 644 < "$tart_payload_root/$file"
  done
  tart_reload="$tart_changed"

  step "runner image"
  if tart_image_present "$(tart_config_value RUNNER_IMAGE)"; then
    ok "$(tart_config_value RUNNER_IMAGE)"
  else
    # The check found the image or the archive; either may have gone since.
    tart_require_xip "$(tart_config_value RUNNER_IMAGE)"
    consent "Build the runner image from $tart_xip (an hour or more, and about 100 GB); the slots are stopped for it, and a job running now is cancelled"
    # The build boots a virtual machine of its own, and each loaded slot keeps
    # one running while it waits for a job: with two, the build's would be a
    # third, which the Virtualization framework refuses. The LaunchAgents step
    # below loads the slots again.
    tart_stop_slots
    # No group here: image-build.sh opens its own, and groups do not nest.
    tart_build_image
    ok "built $(tart_config_value RUNNER_IMAGE)"
  fi

  step "log rotation"
  newsyslog_target="$tart_newsyslog_dir/macos-runner-tart.conf"
  content="$(tart_newsyslog)"
  if [ -f "$newsyslog_target" ] && [ "$(cat "$newsyslog_target")" = "$content" ]; then
    ok "$newsyslog_target"
  else
    consent "Install $newsyslog_target (sudo)"
    printf '%s\n' "$content" | sudo tee "$newsyslog_target" > /dev/null || die "could not write $newsyslog_target"
    ok "installed $newsyslog_target"
  fi

  step "LaunchAgents"
  mkdir -p "$tart_agents_dir"
  for slot in $(seq 1 "$tart_max_slots"); do
    if [ "$slot" -le "$count" ]; then
      tart_load_agent "slot$slot" "$(tart_plist "$(tart_agent_label "slot$slot")" "$scripts_home/runner/tart/slot.sh" \
        "$slot --config $RUNNER_HOME/runner.env" \
        "$(printf '  <key>KeepAlive</key>\n  <true/>\n  <key>RunAtLoad</key>\n  <true/>\n  <key>ExitTimeOut</key>\n  <integer>120</integer>\n  <key>ProcessType</key>\n  <string>Interactive</string>\n')" \
        "$tart_log_dir/slot$slot.launchd.log")"
    else
      tart_unload_agent "slot$slot"
    fi
  done
  tart_load_agent disk-clean "$(tart_plist "$(tart_agent_label disk-clean)" "$scripts_home/runner/tart/disk-clean.sh" \
    "--config $RUNNER_HOME/runner.env" \
    "$(printf '  <key>StartInterval</key>\n  <integer>3600</integer>\n  <key>RunAtLoad</key>\n  <false/>\n  <key>ProcessType</key>\n  <string>Background</string>\n')" \
    "$tart_log_dir/disk-clean.log")"
}

adapter_status() {
  local slot label state vm uid names last registration loaded image
  tart_find_mise || true
  uid="$(id -u)"
  if [ ! -f "$RUNNER_HOME/runner.env" ]; then
    info "no tart runner in $RUNNER_HOME"
    return 0
  fi
  tart_load_config "$RUNNER_HOME/runner.env"
  names="$(tart_vm_names all 2> /dev/null)" || names=""
  for slot in $(seq 1 "$tart_max_slots"); do
    label="$(tart_agent_label "slot$slot")"
    loaded="not loaded"
    ! launchctl print "gui/$uid/$label" > /dev/null 2>&1 || loaded=loaded
    state="$RUNNER_STATE_DIR/slot$slot"
    vm=""
    [ ! -f "$state" ] || vm="$(sed -n 's/.* vm=\(.*\)$/\1/p' "$state")"
    if [ -n "$vm" ] && printf '%s\n' "$names" | grep -qxF "$vm"; then
      state="running $vm"
    elif [ -f "$state.waiting" ]; then
      state="waiting: $(cat "$state.waiting")"
    else
      state=idle
    fi
    last="none yet"
    [ ! -f "$RUNNER_STATE_DIR/slot$slot.last" ] || last="$(cat "$RUNNER_STATE_DIR/slot$slot.last")"
    registration="none yet"
    [ ! -f "$RUNNER_STATE_DIR/slot$slot.last-register" ] ||
      registration="$(cat "$RUNNER_STATE_DIR/slot$slot.last-register")"
    printf '  slot %s  %s CPUs, %s GB; %s, %s; last job: %s; last registration: %s\n' "$slot" "$RUNNER_VM_CPU" \
      "$RUNNER_VM_MEMORY_GB" "$loaded" "$state" "$last" "$registration"
  done
  image="$RUNNER_IMAGE"
  printf '%s\n' "$names" | grep -qxF "$image" || image="$image (missing)"
  printf '  image   %s\n' "$image"
  printf '  cache   pnpm store %s GB of %s, CocoaPods %s GB of %s\n' \
    "$(tart_used_gb "$RUNNER_CACHE_DIR/pnpm-store" || echo '?')" "$RUNNER_PNPM_STORE_CAP_GB" \
    "$(tart_used_gb "$RUNNER_CACHE_DIR/cocoapods" || echo '?')" "$RUNNER_COCOAPODS_CAP_GB"
  printf '  free    %s GB on /, a slot waits below %s\n' "$(tart_free_gb / 2> /dev/null || echo '?')" "$RUNNER_MIN_FREE_GB"
}

adapter_remove() {
  local slot names name config="$RUNNER_HOME/runner.env" newsyslog_target="$tart_newsyslog_dir/macos-runner-tart.conf"
  tart_find_mise || true
  step "LaunchAgents"
  for slot in $(seq 1 "$tart_max_slots"); do tart_unload_agent "slot$slot"; done
  tart_unload_agent disk-clean

  step "virtual machines and images"
  if [ -x "$tart_bin_dir/tart" ]; then
    names="$(tart_vm_names slots)" || die "tart list failed; nothing more is removed"
    names="$names $(tart_vm_names images)" || die "tart list failed; nothing more is removed"
    for name in $names; do
      tart stop "$name" > /dev/null 2>&1 || true
      tart delete "$name" || die "could not delete $name"
      ok "deleted $name"
    done
    tart prune --entries caches --space-budget 0 || warn "could not empty Tart's pull cache"
    ok "no runner virtual machine or image is left"
  else
    ok "Tart is not installed"
  fi

  step "GitHub"
  if [ -f "$config" ]; then
    local prefix
    prefix="$(tart_config_value RUNNER_NAME)-slot"
    if tart_with_mise bash "$RUNNER_SHARED_SCRIPTS_DIR/github-app.sh" --config "$config" remove "$prefix"; then
      ok "no runner named $prefix* is registered"
    else
      warn "could not unregister the runners named $prefix*; remove them on the Runners page of $(tart_config_value RUNNER_URL)"
    fi
  else
    ok "no configuration, so no runner to unregister"
  fi

  step "log rotation"
  if [ -f "$newsyslog_target" ]; then
    consent "Remove $newsyslog_target (sudo)"
    sudo rm -f "$newsyslog_target"
    ok "removed $newsyslog_target"
  else
    ok "no $newsyslog_target"
  fi

  step "$RUNNER_HOME"
  local home="$RUNNER_HOME"
  rm -rf "${home:?}"
  ok "removed $RUNNER_HOME"
  info "Tart stays in $tart_applications_dir, and the App's key in the keychain; to remove the key too:"
  info "security delete-generic-password -s $tart_keychain_item"
}
