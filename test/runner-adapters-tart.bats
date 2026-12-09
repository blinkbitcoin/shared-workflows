#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/adapters/tart.sh, sourced the way host-setup.sh sources it
# (after scripts/lib/common.sh and scripts/setup/lib.sh), against fakes of
# tart, mise, security, launchctl, ssh-keygen, sudo and curl on PATH and stub
# image-build.sh and github-app.sh in TART_SCRIPTS_DIR, with every fixed path
# moved under $BATS_TEST_TMPDIR.
#
# Covers adapter_check (the slot limit, mise, the App identifiers and key, the
# image, passed in or kept, or its Xcode archive), adapter_setup (a fresh Mac, a ready one that
# prints only ok lines, a lowered count, changed scripts, a bad Tart download,
# a failed build), adapter_status and adapter_remove, and the size of each
# virtual machine (tart_size_vms) against a fake sysctl: the defaults on a
# 12-core 32 GB Mac (the fake's default) and an 8-core 16 GB one, with one and
# two slots, a size passed in overriding a kept one and the kept one surviving
# a re-run, sizes too large for the Mac, the warning below 4 CPUs or 8 GB, and
# an unreadable sysctl or kept value.

load test_helper

setup() {
  ADAPTER="$REPO_ROOT/scripts/runner/adapters/tart.sh"
  W="$BATS_TEST_TMPDIR"
  export HOME="$W/user" RUNNER_HOME="$W/user/macos-runner/tart"
  mkdir -p "$HOME" "$W/apps" "$W/agents" "$W/newsyslog" "$W/scripts" "$W/downloads"
  export RUNNER_URL=https://github.com/example RUNNER_COUNT=2 RUNNER_NAME=mini RUNNER_LABELS=macos-runner RUNNER_GROUP="" \
    RUNNER_MIN_FREE_GB=60 RUNNER_PNPM_STORE_CAP_GB=20 RUNNER_COCOAPODS_CAP_GB=10 \
    RUNNER_APP_ID=4242 RUNNER_APP_INSTALLATION_ID=7 RUNNER_XCODE_XIP="$W/downloads/Xcode_26.1.xip" \
    RUNNER_APPLICATIONS_DIR="$W/apps" RUNNER_BIN_DIR="$W/stub-bin" RUNNER_LAUNCH_AGENTS_DIR="$W/agents" \
    RUNNER_NEWSYSLOG_DIR="$W/newsyslog" TART_SCRIPTS_DIR="$W/scripts" SETUP_YES=1 SETUP_RETRY_DELAY=0
  echo archive > "$RUNNER_XCODE_XIP"
  export ORDER="$W/order.log" VMS_JSON="$W/vms.json"
  : > "$ORDER"
  printf '[]' > "$VMS_JSON"
  source "$REPO_ROOT/scripts/lib/versions.sh"
  export FAKE_TART_VERSION="$TART_VERSION"
  stub_cmd tart - << 'BODY'
case "$1" in
  --version) echo "$FAKE_TART_VERSION" ;;
  list) [ -z "${LIST_FAILS:-}" ] || exit 1; cat "$VMS_JSON" ;;
  *) echo "tart $*" >> "$ORDER"; [ "$1 $2" != "delete ${DELETE_FAILS:-}" ] || exit 1 ;;
esac
BODY
  stub_cmd mise - << 'BODY'
case "$1" in
  exec) echo "mise exec in $PWD: ${*:3}" >> "$ORDER"; [ -z "${BUILD_FAILS:-}" ] || exit 1
        echo "::group::Build image"; [ -n "${BUILD_SILENT:-}" ] || echo "RUNNER_IMAGE=macos-runner-built" ;;
  ls) [ -z "${MISE_MISSING:-}" ] || echo "packer 1" ;;
  *) echo "mise $*" >> "$ORDER" ;;
esac
BODY
  stub_cmd security 'exit "${KEY_MISSING:-0}"'
  # sysctl -n hw.ncpu / hw.memsize: FAKE_CORES (12) and FAKE_MEMORY_GB (32), or
  # FAKE_MEMSIZE as printed.
  stub_cmd sysctl 'case "$2" in
  hw.ncpu) printf "%s\n" "${FAKE_CORES-12}" ;;
  hw.memsize) printf "%s\n" "${FAKE_MEMSIZE-$((${FAKE_MEMORY_GB:-32} * 1073741824))}" ;;
esac'
  stub_cmd launchctl 'echo "launchctl $*" >> "$ORDER"; [ "$1" != print ] || exit "${NOT_LOADED:-0}"'
  stub_cmd ssh-keygen 'while [ $# -gt 1 ]; do shift; done; echo key > "$1"; echo "ssh-ed25519 AAAA" > "$1.pub"'
  stub_cmd sudo 'echo "sudo $*" >> "$ORDER"; exec "$@"'
  stub_cmd curl 'while [ $# -gt 0 ]; do case "$1" in -o) cp "$BATS_TEST_TMPDIR/tart.tar.gz" "$2"; shift ;; esac; shift; done'
  printf 'echo "github-app $*" >> "$ORDER"\nexit "${UNREGISTER_STATUS:-0}"\n' > "$W/scripts/github-app.sh"
}

# in_adapter BODY - run BODY in a fresh bash with the adapter sourced as
# host-setup.sh sources it.
in_adapter() {
  run bash -c ": ; set -euo pipefail; source '$REPO_ROOT/scripts/lib/common.sh'; source '$REPO_ROOT/scripts/setup/lib.sh'; source '$ADAPTER'; $1" < /dev/null
}

# A Tart release tarball holding tart.app, and its checksum.
tart_tarball() {
  mkdir -p "$W/tarball/tart.app/Contents/MacOS"
  printf '#!/bin/sh\necho %s\n' "$TART_VERSION" > "$W/tarball/tart.app/Contents/MacOS/tart"
  chmod +x "$W/tarball/tart.app/Contents/MacOS/tart"
  (cd "$W/tarball" && tar -czf "$W/tart.tar.gz" tart.app)
  shasum -a 256 "$W/tart.tar.gz" | cut -d' ' -f1
}

# set_up_once - a whole adapter_setup on a Mac that already has Tart.
set_up_once() {
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "setup failed: $output"
  printf '[{"Name":"macos-runner-built","Running":false}]' > "$VMS_JSON"
  : > "$ORDER"
}

@test "check: more than two slots dies explaining the licence" {
  RUNNER_COUNT=3 in_adapter adapter_check
  [ "$status" -ne 0 ] && contains "$output" "at most 2 virtual machines, not 3: Apple's macOS licence allows two" || fail "message: $output"
}

@test "check: without mise it dies naming how to install it" {
  in_adapter "PATH='$W/stub-bin:/usr/bin:/bin'; rm '$W/stub-bin/mise'; adapter_check"
  [ "$status" -ne 0 ] && contains "$output" "mise is not installed" || fail "message: $output"
}

@test "check: no App identifiers dies with the fix; ones kept in runner.env are enough" {
  unset RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID
  in_adapter adapter_check
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_APP_ID=<App identifier> RUNNER_APP_INSTALLATION_ID=<installation identifier>" ||
    fail "message: $output"
  mkdir -p "$RUNNER_HOME"
  printf 'RUNNER_APP_ID=11\nRUNNER_APP_INSTALLATION_ID=22\n' > "$RUNNER_HOME/runner.env"
  in_adapter adapter_check
  [ "$status" -eq 0 ] && contains "$output" "GitHub App 11 (installation 22)" || fail "kept identifiers not read: $output"
  RUNNER_APP_ID=abc in_adapter adapter_check
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_APP_ID must be a non-negative integer" || fail "not a number: $output"
}

@test "check: a key missing from the keychain prints the command to store it and dies" {
  KEY_MISSING=44 in_adapter adapter_check
  [ "$status" -ne 0 ] || fail "passed"
  contains "$output" 'security add-generic-password -U -s macos-runner-github-app -a "4242" -w "$(base64 -i <key.pem>)"' || fail "no command: $output"
}

@test "check: a missing image needs the Xcode archive; a present image does not" {
  unset RUNNER_XCODE_XIP
  in_adapter adapter_check
  [ "$status" -ne 0 ] && contains "$output" "download Xcode_<version>.xip" || fail "no archive: $output"
  RUNNER_XCODE_XIP="$W/none.xip" in_adapter adapter_check
  [ "$status" -ne 0 ] && contains "$output" "(no file at $W/none.xip)" || fail "missing archive: $output"
  mkdir -p "$RUNNER_HOME"
  echo RUNNER_IMAGE=macos-runner-built > "$RUNNER_HOME/runner.env"
  printf '[{"Name":"macos-runner-built","Running":false}]' > "$VMS_JSON"
  in_adapter adapter_check
  [ "$status" -eq 0 ] && contains "$output" "image macos-runner-built" && contains "$output" "ok    Tart $TART_VERSION" ||
    fail "present image: $output"
}

@test "check and setup: a RUNNER_IMAGE passed in, as remote-setup.sh passes it, is used and kept in runner.env" {
  unset RUNNER_XCODE_XIP
  printf '[{"Name":"macos-runner-passed","Running":false}]' > "$VMS_JSON"
  RUNNER_IMAGE=macos-runner-passed in_adapter adapter_check
  [ "$status" -eq 0 ] && contains "$output" "image macos-runner-passed" || fail "the passed image was not used: $output"
  RUNNER_IMAGE=macos-runner-passed in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -qx RUNNER_IMAGE=macos-runner-passed "$RUNNER_HOME/runner.env" || fail "runner.env: $(cat "$RUNNER_HOME/runner.env")"
  not_contains "$(cat "$ORDER")" "mise exec" || fail "built an image although the passed one exists: $(cat "$ORDER")"
  in_adapter adapter_check
  [ "$status" -eq 0 ] && contains "$output" "image macos-runner-passed" || fail "the kept image was not read again: $output"
}

@test "setup on a fresh Mac installs Tart, writes everything, builds the image and loads the agents" {
  sha="$(tart_tarball)"
  # No Tart yet: the one it installs answers only --version, so the image is
  # missing and gets built.
  rm "$W/stub-bin/tart"
  MISE_MISSING=1 RUNNER_BIN_DIR="$W/bin" in_adapter "TART_SHA256=$sha; adapter_setup"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ -x "$W/apps/tart.app/Contents/MacOS/tart" ] && [ -L "$W/bin/tart" ] || fail "Tart not installed and linked"
  for dir in cache cache/pnpm-store cache/cocoapods; do
    [ "$(stat -f %Lp "$RUNNER_HOME/$dir" 2> /dev/null || stat -c %a "$RUNNER_HOME/$dir")" = 777 ] || fail "$dir is not writable by the guest"
  done
  [ -f "$RUNNER_HOME/ssh/id_ed25519.pub" ] || fail "no key"
  config="$(cat "$RUNNER_HOME/runner.env")"
  [ "$config" = "RUNNER_URL=https://github.com/example
RUNNER_NAME=mini
RUNNER_LABELS=macos-runner
RUNNER_GROUP=
RUNNER_COUNT=2
RUNNER_IMAGE=macos-runner-built
RUNNER_APP_ID=4242
RUNNER_APP_INSTALLATION_ID=7
RUNNER_MIN_FREE_GB=60
RUNNER_PNPM_STORE_CAP_GB=20
RUNNER_COCOAPODS_CAP_GB=10
RUNNER_VM_CPU=5
RUNNER_VM_MEMORY_GB=12
RUNNER_RETRY_SECONDS=300" ] || fail "wrong configuration: $config"
  contains "$(cat "$RUNNER_HOME/.mise.toml")" "packer = \"$PACKER_VERSION\"" || fail "no Packer pin"
  grep -q "^mise install --yes$" "$ORDER" || fail "tools not installed: $(cat "$ORDER")"
  grep -q "^mise exec in $RUNNER_HOME: bash $W/scripts/image-build.sh --xip $RUNNER_XCODE_XIP --host-key $RUNNER_HOME/ssh/id_ed25519.pub --work $RUNNER_HOME/build/" "$ORDER" ||
    fail "no build: $(cat "$ORDER")"
  for file in runner/tart/lib.sh runner/tart/slot.sh runner/tart/disk-clean.sh runner/tart/github-app.sh lib/common.sh; do
    cmp -s "$RUNNER_HOME/scripts/$file" "$REPO_ROOT/scripts/$file" || fail "$file not copied"
  done
  grep -q "$HOME/Library/Logs/macos-runner/slot2.log" "$W/newsyslog/macos-runner-tart.conf" || fail "no log rotation"
  for agent in slot1 slot2 disk-clean; do
    plist="$W/agents/macos-runner.tart.$agent.plist"
    [ -f "$plist" ] || fail "no $agent plist"
    grep -q "launchctl bootstrap gui/$(id -u) $plist" "$ORDER" || fail "$agent not loaded: $(cat "$ORDER")"
    grep -q "<string>$RUNNER_HOME</string>" "$plist" || fail "$agent has no WorkingDirectory"
    ! command -v plutil > /dev/null || plutil -lint "$plist" > /dev/null || fail "$agent plist is not valid"
  done
  slot2="$(cat "$W/agents/macos-runner.tart.slot2.plist")"
  contains "$slot2" "<string>$RUNNER_HOME/scripts/runner/tart/slot.sh</string>
    <string>2</string>
    <string>--config</string>
    <string>$RUNNER_HOME/runner.env</string>" || fail "wrong slot arguments: $slot2"
  contains "$slot2" "<key>ExitTimeOut</key>" && contains "$slot2" "<key>KeepAlive</key>" || fail "slot is not kept alive: $slot2"
  contains "$(cat "$W/agents/macos-runner.tart.disk-clean.plist")" "<integer>3600</integer>" || fail "cleaner not hourly"
}

@test "setup on a ready Mac prints only ok lines and changes nothing" {
  set_up_once
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  lines="$(printf '%s\n' "$output" | grep -v '^==> \|^  ok    \|^$' || true)"
  [ -z "$lines" ] || fail "not only ok lines: $lines"
  not_contains "$(cat "$ORDER")" "bootstrap" && not_contains "$(cat "$ORDER")" "sudo" && not_contains "$(cat "$ORDER")" "mise exec" ||
    fail "changed something: $(cat "$ORDER")"
}

@test "an agent that is not loaded is loaded again; changed scripts reload every agent" {
  set_up_once
  NOT_LOADED=1 in_adapter adapter_setup
  [ "$(grep -c 'launchctl bootstrap' "$ORDER")" -eq 3 ] || fail "not reloaded: $(cat "$ORDER")"
  : > "$ORDER"
  echo "# old" >> "$RUNNER_HOME/scripts/runner/tart/slot.sh"
  in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$(grep -c 'launchctl bootstrap' "$ORDER")" -eq 3 ] || fail "a changed script did not reload every agent: $(cat "$ORDER")"
}

@test "lowering the count to one unloads and removes slot 2" {
  set_up_once
  RUNNER_COUNT=1 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ ! -e "$W/agents/macos-runner.tart.slot2.plist" ] || fail "slot 2 plist left"
  grep -q "launchctl bootout gui/$(id -u)/macos-runner.tart.slot2" "$ORDER" || fail "slot 2 not unloaded: $(cat "$ORDER")"
  grep -q '^RUNNER_COUNT=1$' "$RUNNER_HOME/runner.env" || fail "count not recorded"
}

@test "an unverified Tart download is refused and nothing is installed" {
  tart_tarball > /dev/null
  rm "$W/stub-bin/tart"
  RUNNER_BIN_DIR="$W/bin" in_adapter "TART_SHA256=0000; adapter_setup"
  [ "$status" -ne 0 ] && contains "$output" "refusing an unverified Tart download" || fail "message: $output"
  [ ! -e "$W/apps/tart.app" ] || fail "installed anyway"
}

@test "a failed build, or one that names no image, dies pointing at its log" {
  BUILD_FAILS=1 in_adapter adapter_setup
  [ "$status" -ne 0 ] && contains "$output" "the image build failed; its output is in $RUNNER_HOME/build.log" || fail "failed build: $output"
  BUILD_SILENT=1 in_adapter adapter_setup
  [ "$status" -ne 0 ] && contains "$output" "printed no RUNNER_IMAGE line" || fail "silent build: $output"
}

@test "status says when there is nothing, and otherwise shows each slot, the image, the caches and the free space" {
  in_adapter adapter_status
  [ "$status" -eq 0 ] && contains "$output" "no tart runner in $RUNNER_HOME" || fail "nothing: $output"
  set_up_once
  printf 'pid=1 vm=slot1-9\n' > "$RUNNER_HOME/state/slot1"
  echo "succeeded 2026-12-09 10:00: slot1-8" > "$RUNNER_HOME/state/slot1.last"
  echo "low disk: 40 GB free" > "$RUNNER_HOME/state/slot2.waiting"
  echo "failed 2026-12-09T10:00:00Z minting the App token failed: HTTP 401" > "$RUNNER_HOME/state/slot2.last-register"
  echo "ok 2026-12-09T09:59:00Z" > "$RUNNER_HOME/state/slot1.last-register"
  printf '[{"Name":"slot1-9","Running":true}]' > "$VMS_JSON"
  stub_cmd du 'printf "%s\t%s\n" "$((2 * 1048576))" "$2"'
  stub_cmd df 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n" "$((321 * 1048576))"'
  NOT_LOADED=1 in_adapter adapter_status
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$output" = "  slot 1  5 CPUs, 12 GB; not loaded, running slot1-9; last job: succeeded 2026-12-09 10:00: slot1-8; last registration: ok 2026-12-09T09:59:00Z
  slot 2  5 CPUs, 12 GB; not loaded, waiting: low disk: 40 GB free; last job: none yet; last registration: failed 2026-12-09T10:00:00Z minting the App token failed: HTTP 401
  image   macos-runner-built (missing)
  cache   pnpm store 2 GB of 20, CocoaPods 2 GB of 10
  free    321 GB on /, a slot waits below 60" ] || fail "wrong status: $output"
  rm "$RUNNER_HOME/state/slot2.waiting" "$RUNNER_HOME/state/slot2.last-register"
  in_adapter adapter_status
  contains "$output" "slot 2  5 CPUs, 12 GB; loaded, idle; last job: none yet; last registration: none yet" || fail "idle slot: $output"
  [ -z "$(grep -v '^launchctl print' "$ORDER")" ] || fail "status changed something: $(cat "$ORDER")"
}

# sizes - the CPUs and GB tart_size_vms settles on, as "CPUS GB".
sizes() {
  in_adapter 'tart_size_vms; echo "sizes $tart_vm_cpus $tart_vm_memory_gb"'
  [ "$status" -eq 0 ] || fail "sizing failed: $output"
  printf '%s\n' "$output" | sed -n 's/^sizes //p'
}

@test "size: a 12-core 32 GB Mac gives two slots 5 CPUs and 12 GB each, and one slot 10 and 24" {
  [ "$(sizes)" = "5 12" ] || fail "two slots: $(sizes)"
  [ "$(RUNNER_COUNT=1 sizes)" = "10 24" ] || fail "one slot: $(RUNNER_COUNT=1 sizes)"
  in_adapter adapter_check
  [ "$status" -eq 0 ] && contains "$output" "each of 2 virtual machines gets 5 CPUs and 12 GB (12 cores, 32 GB on this Mac)" ||
    fail "check: $output"
  not_contains "$output" "slow" || fail "warned: $output"
}

@test "size: an 8-core 16 GB Mac gives two slots 3 CPUs and 4 GB with a warning, and one slot 6 and 8 without" {
  export FAKE_CORES=8 FAKE_MEMORY_GB=16
  in_adapter 'tart_size_vms; echo "sizes $tart_vm_cpus $tart_vm_memory_gb"'
  [ "$status" -eq 0 ] && contains "$output" "sizes 3 4" || fail "two slots: $output"
  contains "$output" "warn  each virtual machine gets 3 CPUs and 4 GB, under 4 CPUs or 8 GB: iOS builds will be slow" ||
    fail "no warning: $output"
  RUNNER_COUNT=1 in_adapter 'tart_size_vms; echo "sizes $tart_vm_cpus $tart_vm_memory_gb"'
  [ "$status" -eq 0 ] && contains "$output" "sizes 6 8" || fail "one slot: $output"
  not_contains "$output" "slow" || fail "warned for one slot: $output"
  RUNNER_VM_CPU=3 RUNNER_COUNT=1 in_adapter tart_size_vms
  [ "$status" -eq 0 ] && contains "$output" "gets 3 CPUs and 8 GB, under 4 CPUs or 8 GB: iOS builds will be slow" ||
    fail "few CPUs alone did not warn: $output"
}

@test "size: sizes passed in are written to runner.env, override kept ones, and are kept on a re-run without them" {
  set_up_once
  grep -qx RUNNER_VM_CPU=5 "$RUNNER_HOME/runner.env" && grep -qx RUNNER_VM_MEMORY_GB=12 "$RUNNER_HOME/runner.env" ||
    fail "defaults not written: $(cat "$RUNNER_HOME/runner.env")"
  RUNNER_VM_CPU=4 RUNNER_VM_MEMORY_GB=10 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -qx RUNNER_VM_CPU=4 "$RUNNER_HOME/runner.env" && grep -qx RUNNER_VM_MEMORY_GB=10 "$RUNNER_HOME/runner.env" ||
    fail "passed sizes not written: $(cat "$RUNNER_HOME/runner.env")"
  # On a Mac whose defaults now differ, the kept sizes still win.
  FAKE_CORES=16 FAKE_MEMORY_GB=64 in_adapter adapter_setup
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -qx RUNNER_VM_CPU=4 "$RUNNER_HOME/runner.env" && grep -qx RUNNER_VM_MEMORY_GB=10 "$RUNNER_HOME/runner.env" ||
    fail "kept sizes not kept: $(cat "$RUNNER_HOME/runner.env")"
  contains "$output" "each of 2 virtual machines gets 4 CPUs and 10 GB (16 cores, 64 GB on this Mac)" || fail "output: $output"
}

@test "size: more CPUs or memory than the Mac has dies naming what fits, before anything is written" {
  RUNNER_VM_CPU=7 in_adapter adapter_check
  [ "$status" -ne 0 ] || fail "7 CPUs twice passed: $output"
  contains "$output" "2 virtual machines of 7 CPUs want 14, and this Mac has 12 cores: at most 6 each fit (--vm-cpus 6)" ||
    fail "CPUs: $output"
  RUNNER_VM_MEMORY_GB=15 in_adapter adapter_setup
  [ "$status" -ne 0 ] || fail "15 GB twice passed: $output"
  contains "$output" "2 virtual machines of 15 GB want 30 GB, and this Mac has 32 GB, 4 of them for macOS: at most 14 GB each fit (--vm-memory-gb 14)" ||
    fail "memory: $output"
  [ ! -e "$RUNNER_HOME/runner.env" ] || fail "runner.env written: $(cat "$RUNNER_HOME/runner.env")"
  # A size kept for one slot is too large for two.
  mkdir -p "$RUNNER_HOME"
  printf 'RUNNER_VM_CPU=10\nRUNNER_VM_MEMORY_GB=24\n' > "$RUNNER_HOME/runner.env"
  in_adapter tart_size_vms
  [ "$status" -ne 0 ] && contains "$output" "at most 6 each fit (--vm-cpus 6)" || fail "kept size: $output"
  [ "$(RUNNER_VM_CPU=6 RUNNER_VM_MEMORY_GB=14 sizes)" = "6 14" ] || fail "the largest that fits was refused"
}

@test "size: an unreadable sysctl, or a kept size that is not a whole number of at least 1, dies" {
  FAKE_CORES="" in_adapter tart_size_vms
  [ "$status" -ne 0 ] && contains "$output" "could not read the number of cores (sysctl -n hw.ncpu)" || fail "cores: $output"
  FAKE_MEMSIZE=lots in_adapter tart_size_vms
  [ "$status" -ne 0 ] && contains "$output" "could not read the memory size (sysctl -n hw.memsize)" || fail "memory: $output"
  mkdir -p "$RUNNER_HOME"
  echo RUNNER_VM_CPU=six > "$RUNNER_HOME/runner.env"
  in_adapter tart_size_vms
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_VM_CPU must be a non-negative integer (got 'six')" || fail "six: $output"
  echo RUNNER_VM_MEMORY_GB=0 > "$RUNNER_HOME/runner.env"
  in_adapter tart_size_vms
  [ "$status" -ne 0 ] && contains "$output" "each virtual machine needs at least 1 CPU and 1 GB (got 5 CPUs, 0 GB)" ||
    fail "zero: $output"
}

@test "remove unloads the agents, deletes the machines and images, unregisters, and removes the files" {
  set_up_once
  printf '[{"Name":"slot1-9","Running":true},{"Name":"macos-runner-built"},{"Name":"other"}]' > "$VMS_JSON"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] || fail "failed: $output"
  order="$(cat "$ORDER")"
  for agent in slot1 slot2 disk-clean; do
    contains "$order" "launchctl bootout gui/$(id -u)/macos-runner.tart.$agent" || fail "$agent not unloaded: $order"
    [ ! -e "$W/agents/macos-runner.tart.$agent.plist" ] || fail "$agent plist left"
  done
  contains "$order" "tart delete slot1-9" && contains "$order" "tart delete macos-runner-built" || fail "not deleted: $order"
  not_contains "$order" "delete other" || fail "deleted a machine that is not the runner's: $order"
  contains "$order" "tart prune --entries caches --space-budget 0" || fail "cache not emptied: $order"
  contains "$order" "github-app --config $RUNNER_HOME/runner.env remove mini-slot" || fail "not unregistered: $order"
  [ ! -e "$W/newsyslog/macos-runner-tart.conf" ] && [ ! -e "$RUNNER_HOME" ] || fail "files left"
  contains "$output" "security delete-generic-password -s macos-runner-github-app" || fail "no word on the key: $output"
}

@test "remove warns when unregistering fails and still removes the rest; with nothing there it succeeds" {
  set_up_once
  UNREGISTER_STATUS=1 in_adapter adapter_remove
  [ "$status" -eq 0 ] && contains "$output" "could not unregister the runners named mini-slot*" || fail "no warning: $output"
  [ ! -e "$RUNNER_HOME" ] || fail "files left"
  rm "$W/stub-bin/tart"
  in_adapter adapter_remove
  [ "$status" -eq 0 ] && contains "$output" "Tart is not installed" && contains "$output" "no configuration, so no runner to unregister" ||
    fail "empty remove: $output"
}

@test "remove stops when tart cannot list or delete, before deleting the files" {
  set_up_once
  LIST_FAILS=1 in_adapter adapter_remove
  [ "$status" -ne 0 ] && contains "$output" "tart list failed" || fail "list: $output"
  [ -e "$RUNNER_HOME/runner.env" ] || fail "files removed anyway"
  DELETE_FAILS=macos-runner-built in_adapter adapter_remove
  [ "$status" -ne 0 ] && contains "$output" "could not delete macos-runner-built" || fail "delete: $output"
}
