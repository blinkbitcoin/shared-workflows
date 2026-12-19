#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/vm-provision.sh: Xcode from the archive, Homebrew, the
# toolchain (brew's environment first, then toolchain.sh and ios.sh), the
# Actions runner, its environment and PATH, and the host's key, with every
# place it writes moved under $BATS_TEST_TMPDIR (the VM_* variables) and fakes
# of xip, defaults, sudo, xcode-select, xcodebuild, curl, shasum, installer,
# tar, xcrun and zsh on PATH.

load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/tart/vm-provision.sh"
  W="$BATS_TEST_TMPDIR"
  mkdir -p "$W/home" "$W/applications" "$W/etc" "$W/setup" "$W/brew"
  export VM_HOME="$W/home" VM_APPLICATIONS="$W/applications" VM_ETC="$W/etc" VM_BREW="$W/brew/brew" \
    VM_SETUP_SCRIPTS="$W/setup" MISE_DATA_DIR="$W/mise" WORKFLOWS_RETRY_DELAY_SECONDS=0
  export XCODE_XIP="$W/home/Xcode.xip" XCODE_VERSION=26.1 IMAGE_NAME=macos-runner-26.1-20261209-abcdef0 \
    HOST_SSH_PUBKEY="ssh-ed25519 AAAA host" ORDER="$W/order.log"
  echo archive > "$XCODE_XIP"
  : > "$ORDER"
  # The fake Homebrew: shellenv puts a directory on PATH the toolchain check reads.
  printf '#!/bin/bash\necho "brew $*" >> "%s"\n[ "$1" != shellenv ] || [ -z "${BREW_FAIL:-}" ] || exit 1\n[ "$1" != shellenv ] || echo "export HOMEBREW_PREFIX=%s/brew"\n' "$ORDER" "$W" > "$VM_BREW"
  as_fakes "$VM_BREW"
  printf 'echo "toolchain.sh $* in $PWD, HOMEBREW_PREFIX=${HOMEBREW_PREFIX:-}" >> "%s"\nexit "${TOOLCHAIN_STATUS:-0}"\n' "$ORDER" > "$W/setup/toolchain.sh"
  printf 'echo "ios.sh $* in $PWD" >> "%s"\nexit "${IOS_STATUS:-0}"\n' "$ORDER" > "$W/setup/ios.sh"
  stub_cmd xip '[ -n "${XIP_FAILS:-}" ] && exit 1; [ -n "${XIP_EMPTY:-}" ] || mkdir -p Xcode.app/Contents'
  stub_cmd defaults '[ -z "${DEFAULTS_FAIL:-}" ] || exit 1; echo "${APP_VERSION:-26.1}"'
  # SUDO_FAIL: fail the call that starts with it ("mv", "xcodebuild -license", "tee").
  stub_cmd sudo 'echo "sudo $*" >> "$ORDER"; case "$* " in "${SUDO_FAIL:-no such call} "*) exit 1 ;; esac; case "$1" in xcode-select|xcodebuild|installer) exit 0 ;; esac; exec "$@"'
  stub_cmd xcodebuild 'echo "xcodebuild $*" >> "$ORDER"; exit "${PLATFORM_STATUS:-0}"'
  # CURL_FAIL_FOR: fail only the download whose address holds it.
  stub_cmd curl '[ -z "${CURL_FAIL_FOR:-}" ] || case "$*" in *"$CURL_FAIL_FOR"*) exit 1 ;; esac
while [ $# -gt 0 ]; do case "$1" in -o) : > "$2"; shift ;; esac; shift; done; exit "${CURL_STATUS:-0}"'
  stub_cmd shasum - << 'BODY'
case "$3" in
  *.pkg) printf '%s  %s\n' "${BREW_SHA:-$HOMEBREW_PKG_SHA256}" "$3" ;;
  *) printf '%s  %s\n' "${RUNNER_SHA:-$ACTIONS_RUNNER_SHA256}" "$3" ;;
esac
BODY
  stub_cmd tar 'echo "tar $*" >> "$ORDER"; exit "${TAR_STATUS:-0}"'
  stub_cmd xcrun 'echo "xcrun $*" >> "$ORDER"'
  stub_cmd zsh '[ -z "${ZSH_FAIL:-}" ] || exit 1
printf %s "${LOGIN_PATH-/opt/homebrew/bin:/usr/bin:/bin}"'
}

# provision - one run, from a fresh archive and no Xcode yet, as Packer would.
provision() {
  [ -e "$XCODE_XIP" ] || echo archive > "$XCODE_XIP"
  rm -rf "$W/applications/Xcode_26.1.app"
  run bash "$SCRIPT"
}
order() { cat "$ORDER"; }

@test "the whole image: Xcode, Homebrew, the toolchain, the runner, its environment and the host's key" {
  provision
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ -d "$W/applications/Xcode_26.1.app" ] || fail "Xcode not moved into place"
  [ ! -e "$XCODE_XIP" ] || fail "the archive stayed in the image"
  steps="$(grep -E '^(sudo xcode-select|sudo xcodebuild|xcodebuild -downloadPlatform|sudo installer|brew shellenv|toolchain.sh|ios.sh|tar)' "$ORDER" | cut -d' ' -f1-2 | paste -sd, -)"
  [ "$steps" = "sudo xcode-select,sudo xcodebuild,sudo xcodebuild,xcodebuild -downloadPlatform,sudo installer,brew shellenv,toolchain.sh --yes,ios.sh --yes,tar -xzf" ] ||
    fail "wrong order: $steps"
  grep -q "^sudo xcode-select -s $W/applications/Xcode_26.1.app/Contents/Developer$" "$ORDER" || fail "wrong select: $(order)"
  grep -q '^sudo xcodebuild -license accept$' "$ORDER" && grep -q '^sudo xcodebuild -runFirstLaunch$' "$ORDER" || fail "licence or first launch: $(order)"
  grep -q "toolchain.sh --yes in $W/home/toolchain, HOMEBREW_PREFIX=$W/brew" "$ORDER" || fail "toolchain.sh ran before brew's environment: $(order)"
  grep -q '^ios.sh --yes --boot in ' "$ORDER" || fail "ios.sh not booted: $(order)"
  source "$REPO_ROOT/scripts/lib/versions.sh"
  [ "$(cat "$W/home/toolchain/.mise.toml")" = "# Written by scripts/runner/tart/vm-provision.sh from the pins of lib/versions.sh.
[tools]
node = \"$RUNNER_NODE_VERSION\"
pnpm = \"$RUNNER_PNPM_VERSION\"
ruby = \"$RUNNER_RUBY_VERSION\"" ] || fail "wrong toolchain: $(cat "$W/home/toolchain/.mise.toml")"
  contains "$(stub_calls curl)" "https://github.com/Homebrew/brew/releases/download/$HOMEBREW_VERSION/Homebrew.pkg" || fail "wrong Homebrew: $(stub_calls curl)"
  contains "$(stub_calls curl)" "/v$ACTIONS_RUNNER_VERSION/actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz" || fail "wrong runner: $(stub_calls curl)"
  [ "$(cat "$W/home/actions-runner/.path")" = "$W/mise/shims:/opt/homebrew/bin:/usr/bin:/bin" ] || fail "wrong .path: $(cat "$W/home/actions-runner/.path")"
  grep -qx "ACTIONS_RUNNER_HOOK_JOB_STARTED=$W/home/actions-runner/job-started.sh" "$W/home/actions-runner/.env" &&
    grep -qx 'pnpm_config_store_dir=/opt/runner-cache/pnpm-store' "$W/home/actions-runner/.env" &&
    grep -qx 'CP_CACHE_DIR=/opt/runner-cache/cocoapods' "$W/home/actions-runner/.env" &&
    grep -qx "MACOS_RUNNER_IMAGE=$IMAGE_NAME" "$W/home/actions-runner/.env" || fail "wrong .env: $(cat "$W/home/actions-runner/.env")"
  grep -qx "$HOST_SSH_PUBKEY" "$W/home/.ssh/authorized_keys" || fail "key not trusted"
  [ "$(cat "$W/etc/ssh/sshd_config.d/100-macos-runner.conf")" = $'PasswordAuthentication no\nKbdInteractiveAuthentication no' ] || fail "password ssh not off"
  for phase in "Install Xcode 26.1" "Install Homebrew $HOMEBREW_VERSION" "Install the toolchain" \
    "Install the Actions runner $ACTIONS_RUNNER_VERSION" "Write the runner environment" "Trust the host's key and turn off password ssh"; do
    traced "$output" "$phase" || fail "phase $phase not traced: $output"
  done
  run env MACOS_RUNNER_IMAGE=x bash "$W/home/actions-runner/job-started.sh"
  contains "$output" "image: x" || fail "the hook does not name the image: $output"
}

@test "the shims already on the login PATH are not added twice" {
  LOGIN_PATH="$W/mise/shims:/usr/bin" provision
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$(cat "$W/home/actions-runner/.path")" = "$W/mise/shims:/usr/bin" ] || fail "wrong .path: $(cat "$W/home/actions-runner/.path")"
}

@test "an archive of another Xcode version dies naming both and the fix" {
  APP_VERSION=26.2 provision
  [ "$status" -ne 0 ] && contains "$output" "holds Xcode 26.2, not the 26.1 its name says; rename it Xcode_26.2.xip" || fail "message: $output"
}

@test "an archive that expands to thousands of Xcode apps is read to the end, and the first one is used" {
  stub_cmd xip 'mkdir -p Xcode.app/Contents; awk "BEGIN { for (i = 0; i < 6000; i++) printf \"Xcode_%05d_with_a_long_name_to_fill_the_pipe_buffer.app\\n\", i }" | xargs mkdir -p'
  provision
  [ "$status" -eq 0 ] || fail "provision failed: $output"
}

@test "a missing archive, a failing xip and an archive without Xcode die" {
  rm "$XCODE_XIP"
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] && contains "$output" "no Xcode archive at $XCODE_XIP" || fail "missing: $output"
  XIP_FAILS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "xip could not expand" || fail "xip: $output"
  XIP_EMPTY=1 provision
  [ "$status" -ne 0 ] && contains "$output" "held no Xcode*.app" || fail "empty: $output"
}

@test "an unverified Homebrew or runner download is refused" {
  BREW_SHA=0000 provision
  [ "$status" -ne 0 ] && contains "$output" "refusing an unverified Homebrew download" || fail "Homebrew: $output"
  RUNNER_SHA=0000 provision
  [ "$status" -ne 0 ] && contains "$output" "refusing an unverified Actions runner download" || fail "runner: $output"
}

@test "each failing step dies naming it" {
  PLATFORM_STATUS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "could not download the iOS platform" || fail "platform: $output"
  CURL_STATUS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "could not download Homebrew" || fail "curl: $output"
  TOOLCHAIN_STATUS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "toolchain.sh failed" || fail "toolchain: $output"
  IOS_STATUS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "ios.sh failed" || fail "ios: $output"
  TAR_STATUS=1 provision
  [ "$status" -ne 0 ] && contains "$output" "did not unpack" || fail "tar: $output"
  LOGIN_PATH="" provision
  [ "$status" -ne 0 ] && contains "$output" "a login zsh printed an empty PATH" || fail "empty PATH: $output"
  rm "$VM_BREW"
  provision
  [ "$status" -ne 0 ] && contains "$output" "no Homebrew at $VM_BREW" || fail "no brew: $output"
}

# Each of these steps fails alone, and the run stops there naming it.
@test "a failing Xcode step dies naming it, and the later steps never run" {
  DEFAULTS_FAIL=1 provision
  [ "$status" -ne 0 ] && contains "$output" "cannot read the version of " || fail "defaults: $output"
  SUDO_FAIL="mv" provision
  [ "$status" -ne 0 ] && contains "$output" "could not move Xcode to $W/applications/Xcode_26.1.app" || fail "mv: $output"
  SUDO_FAIL="xcode-select" provision
  [ "$status" -ne 0 ] && contains "$output" "xcode-select could not select $W/applications/Xcode_26.1.app" || fail "xcode-select: $output"
  [ -z "$(grep '^sudo xcodebuild' "$ORDER")" ] || fail "went on past xcode-select: $(order)"
  : > "$ORDER"
  SUDO_FAIL="xcodebuild -license" provision
  [ "$status" -ne 0 ] && contains "$output" "could not accept the Xcode licence" || fail "licence: $output"
  ! grep -q 'runFirstLaunch' "$ORDER" || fail "went on past the licence: $(order)"
  SUDO_FAIL="xcodebuild -runFirstLaunch" provision
  [ "$status" -ne 0 ] && contains "$output" "Xcode's first launch failed" || fail "first launch: $output"
}

@test "a failing Homebrew installer or shellenv dies naming it" {
  SUDO_FAIL="installer" provision
  [ "$status" -ne 0 ] && contains "$output" "the Homebrew installer failed" || fail "installer: $output"
  BREW_FAIL=1 provision
  [ "$status" -ne 0 ] && contains "$output" "$VM_BREW shellenv failed" || fail "shellenv: $output"
  ! grep -q '^toolchain.sh' "$ORDER" || fail "the toolchain ran after shellenv failed"
}

@test "a failing Actions runner download dies naming it, though Homebrew downloaded" {
  source "$REPO_ROOT/scripts/lib/versions.sh"
  CURL_FAIL_FOR="actions-runner" provision
  [ "$status" -ne 0 ] && contains "$output" "could not download the Actions runner from https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/" || fail "runner: $output"
  contains "$(stub_calls curl)" "Homebrew.pkg" || fail "Homebrew was not downloaded first: $(stub_calls curl)"
  ! grep -q '^tar ' "$ORDER" || fail "unpacked after a failed download"
}

@test "a login zsh that fails dies naming it" {
  ZSH_FAIL=1 provision
  [ "$status" -ne 0 ] && contains "$output" "a login zsh could not print its PATH" || fail "zsh: $output"
}

@test "an sshd configuration that cannot be written dies naming the file" {
  SUDO_FAIL="tee" provision
  [ "$status" -ne 0 ] && contains "$output" "could not write $W/etc/ssh/sshd_config.d/100-macos-runner.conf" || fail "sshd: $output"
}

@test "missing template variables are all named at once" {
  run env -u XCODE_XIP -u HOST_SSH_PUBKEY bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "passed"
  contains "$output" "XCODE_XIP" && contains "$output" "HOST_SSH_PUBKEY" || fail "not named: $output"
}
