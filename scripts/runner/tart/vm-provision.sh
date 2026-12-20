#!/usr/bin/env bash
# Provision the Tart runner image, inside the virtual machine Packer builds it
# in (scripts/runner/tart/runner.pkr.hcl), as the base image's admin user:
# Xcode from the uploaded .xip, Homebrew, the toolchain, an iOS simulator
# runtime, the GitHub Actions runner and the host's key.
#
# Environment, from the template:
#   XCODE_XIP        the uploaded Xcode_<version>.xip, deleted once Xcode is out
#   XCODE_VERSION    the version its name carries, checked against the app
#   IMAGE_NAME       the image's name, which every job prints
#   HOST_SSH_PUBKEY  the host's public key, the only way in once this is done
# The VM_* variables move each place it writes, for the tests.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$here/../../lib/common.sh"
# shellcheck source=scripts/lib/versions.sh
source "$here/../../lib/versions.sh"

require_env \
  XCODE_XIP:"the uploaded Xcode archive (Packer variable xcode_xip)" \
  XCODE_VERSION:"the Xcode version of that archive (Packer variable xcode_version)" \
  IMAGE_NAME:"the image's name (Packer variable vm_name)" \
  HOST_SSH_PUBKEY:"the host's public SSH key (Packer variable host_ssh_pubkey)"

home="${VM_HOME:-$HOME}"
applications="${VM_APPLICATIONS:-/Applications}"
etc="${VM_ETC:-/etc}"
brew="${VM_BREW:-/opt/homebrew/bin/brew}"
setup_scripts="${VM_SETUP_SCRIPTS:-$here/../../setup}"
runner_dir="$home/actions-runner"
toolchain="$home/toolchain"
xcode="$applications/Xcode_$XCODE_VERSION.app"
work="$(mktemp -d)"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'

group "Install Xcode $XCODE_VERSION"
[ -f "$XCODE_XIP" ] || die "no Xcode archive at $XCODE_XIP: the template uploads it there"
(cd "$work" && xip --expand "$XCODE_XIP") || die "xip could not expand $XCODE_XIP"
expanded="$(compgen -G "$work/Xcode*.app" | sed -n 1p || true)"
[ -n "$expanded" ] || die "$XCODE_XIP held no Xcode*.app"
version="$(defaults read "$expanded/Contents/Info" CFBundleShortVersionString)" ||
  die "cannot read the version of $expanded"
[ "$version" = "$XCODE_VERSION" ] ||
  die "$XCODE_XIP holds Xcode $version, not the $XCODE_VERSION its name says; rename it Xcode_$version.xip"
sudo mv "$expanded" "$xcode" || die "could not move Xcode to $xcode"
rm -f "$XCODE_XIP"
sudo xcode-select -s "$xcode/Contents/Developer" || die "xcode-select could not select $xcode"
sudo xcodebuild -license accept || die "could not accept the Xcode licence"
sudo xcodebuild -runFirstLaunch || die "Xcode's first launch failed"
retry_command 3 30 -- xcodebuild -downloadPlatform iOS || die "could not download the iOS platform"
endgroup

group "Install Homebrew $HOMEBREW_VERSION"
package="$work/Homebrew-$HOMEBREW_VERSION.pkg"
url="https://github.com/Homebrew/brew/releases/download/$HOMEBREW_VERSION/Homebrew.pkg"
retry_command 3 5 -- curl -fsSL -o "$package" "$url" || die "could not download Homebrew from $url"
actual="$(shasum -a 256 "$package" | cut -d' ' -f1)"
[ "$actual" = "$HOMEBREW_PKG_SHA256" ] ||
  die "refusing an unverified Homebrew download: sha256 $actual, expected $HOMEBREW_PKG_SHA256"
sudo installer -pkg "$package" -target / || die "the Homebrew installer failed"
endgroup

group "Install the toolchain"
# Homebrew's environment before anything else, so mise, its shims and the
# tools brew installs resolve; then the toolchain's .mise.toml, which
# toolchain.sh trusts before mise installs from it.
[ -x "$brew" ] || die "no Homebrew at $brew after its installer ran"
brew_environment="$("$brew" shellenv)" || die "$brew shellenv failed"
eval "$brew_environment"
mkdir -p "$toolchain"
printf '# Written by scripts/runner/tart/vm-provision.sh from the pins of lib/versions.sh.\n[tools]\nnode = "%s"\npnpm = "%s"\nruby = "%s"\n' \
  "$RUNNER_NODE_VERSION" "$RUNNER_PNPM_VERSION" "$RUNNER_RUBY_VERSION" > "$toolchain/.mise.toml"
# shellcheck disable=SC2016 # a Makefile, not shell
printf '# toolchain.sh runs `make install` when there is one; the image has no dependencies of its own.\ninstall:\n\t@true\n' \
  > "$toolchain/Makefile"
(cd "$toolchain" && bash "$setup_scripts/toolchain.sh" --yes) || die "toolchain.sh failed"
shims="${MISE_DATA_DIR:-$home/.local/share/mise}/shims"
export PATH="$shims:$PATH"
(cd "$toolchain" && bash "$setup_scripts/ios.sh" --yes --boot) || die "ios.sh failed"
xcrun simctl shutdown all
endgroup

group "Install the Actions runner $ACTIONS_RUNNER_VERSION"
archive="actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz"
url="https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/$archive"
retry_command 3 5 -- curl -fsSL -o "$work/$archive" "$url" || die "could not download the Actions runner from $url"
actual="$(shasum -a 256 "$work/$archive" | cut -d' ' -f1)"
[ "$actual" = "$ACTIONS_RUNNER_SHA256" ] ||
  die "refusing an unverified Actions runner download: sha256 $actual, expected $ACTIONS_RUNNER_SHA256"
mkdir -p "$runner_dir"
tar -xzf "$work/$archive" -C "$runner_dir" || die "the Actions runner archive did not unpack into $runner_dir"
endgroup

group "Write the runner environment"
# A just-in-time runner never runs config.sh, which would write .path, so the
# image writes it from a login shell's PATH, with mise's shims on it.
login_path="$(zsh -lc 'printf %s "$PATH"')" || die "a login zsh could not print its PATH"
[ -n "$login_path" ] || die "a login zsh printed an empty PATH"
case ":$login_path:" in
  *":$shims:"*) ;;
  *) login_path="$shims:$login_path" ;;
esac
printf '%s' "$login_path" > "$runner_dir/.path"
{
  printf 'ACTIONS_RUNNER_HOOK_JOB_STARTED=%s\n' "$runner_dir/job-started.sh"
  printf 'npm_config_store_dir=%s\n' /opt/runner-cache/pnpm-store
  printf 'pnpm_config_store_dir=%s\n' /opt/runner-cache/pnpm-store
  printf 'CP_CACHE_DIR=%s\n' /opt/runner-cache/cocoapods
  printf 'MACOS_RUNNER_IMAGE=%s\n' "$IMAGE_NAME"
} > "$runner_dir/.env"
# The job's first lines: which image it ran on, and the disk it has.
# shellcheck disable=SC2016 # expanded when the hook runs
printf '#!/bin/bash\necho "image: ${MACOS_RUNNER_IMAGE:-unknown}"\ndf -h / /opt/runner-cache || true\n' > "$runner_dir/job-started.sh"
chmod +x "$runner_dir/job-started.sh"
endgroup

group "Trust the host's key and turn off password ssh"
mkdir -p "$home/.ssh"
chmod 700 "$home/.ssh"
printf '%s\n' "$HOST_SSH_PUBKEY" >> "$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"
sudo mkdir -p "$etc/ssh/sshd_config.d"
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' |
  sudo tee "$etc/ssh/sshd_config.d/100-macos-runner.conf" > /dev/null ||
  die "could not write $etc/ssh/sshd_config.d/100-macos-runner.conf"
endgroup
exit
