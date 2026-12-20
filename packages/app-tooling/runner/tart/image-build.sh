#!/usr/bin/env bash
# Build the Tart runner image with Packer, from the pinned base image and the
# Xcode of a .xip the user supplies, and print its name on the last line as
# RUNNER_IMAGE=<name>. scripts/runner/adapters/tart.sh runs it when the image
# its configuration names is missing; it can also be run by hand.
#
#   image-build.sh --xip FILE --host-key PUBLIC_KEY_FILE --work DIR
#
# FILE is Apple's Xcode_<version>.xip, downloaded from developer.apple.com by
# the user: nothing here signs in with an Apple ID. Its version, read from the
# file name, must be the pinned IOS_XCODE_VERSION, and goes into the image
# name, macos-runner-<Xcode>-<date>-<inputs>, where <inputs> is the start of a
# SHA-256 over every file the image is built from, so two builds from the same
# files share it. PUBLIC_KEY_FILE is the
# host's key the image trusts. DIR is where Packer runs; it is removed after.
# packer must be on PATH (the adapter runs this under mise).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/common.sh
. "$here/../../lib/common.sh"
# shellcheck source=scripts/lib/versions.sh
. "$here/../../lib/versions.sh"

usage="usage: image-build.sh --xip FILE --host-key PUBLIC_KEY_FILE --work DIR"
xip="" host_key="" work=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --xip | --host-key | --work)
      [ "$#" -ge 2 ] && [ -n "$2" ] || die "$1 needs a value - $usage"
      case "$1" in
        --xip) xip="$2" ;;
        --host-key) host_key="$2" ;;
        --work) work="$2" ;;
      esac
      shift 2
      ;;
    *) die "unknown argument: $1 - $usage" ;;
  esac
done
[ -n "$xip" ] && [ -n "$host_key" ] && [ -n "$work" ] || die "--xip, --host-key and --work are all required - $usage"

require_env RUNNER_BASE_IMAGE:scripts/lib/versions.sh RUNNER_BASE_IMAGE_SHA256:scripts/lib/versions.sh \
  PACKER_TART_PLUGIN_VERSION:scripts/lib/versions.sh
[ -f "$xip" ] || die "no Xcode archive at $xip: download Xcode_<version>.xip from https://developer.apple.com/download/all/ and pass its path"
xcode_pattern='^Xcode_([0-9]+(\.[0-9]+)*)\.xip$'
[[ "${xip##*/}" =~ $xcode_pattern ]] ||
  die "cannot read the Xcode version from ${xip##*/}: keep Apple's file name, Xcode_<version>.xip (such as Xcode_$IOS_XCODE_VERSION.xip, the pinned one)"
xcode_version="${BASH_REMATCH[1]}"
# Every iOS job selects /Applications/Xcode_<pin>.app (scripts/native/select-xcode.sh),
# so an image of another Xcode is hours of work no job can use.
[ "$xcode_version" = "$IOS_XCODE_VERSION" ] ||
  die "${xip##*/} is Xcode $xcode_version, and the iOS jobs select Xcode $IOS_XCODE_VERSION, the pinned one (ios.xcode in packages/app-tooling/versions.json): build from Xcode_$IOS_XCODE_VERSION.xip"
xip="$(cd "$(dirname "$xip")" && pwd)/${xip##*/}"
[ -f "$host_key" ] || die "no host public key at $host_key"
host_ssh_pubkey="$(cat "$host_key")"
[ -n "$host_ssh_pubkey" ] || die "the host public key $host_key is empty"

scripts="$(cd "$here/../.." && pwd)"
template="$here/runner.pkr.hcl"
inputs="$(cat "$template" "$here/vm-provision.sh" "$scripts/lib/common.sh" "$scripts/lib/versions.sh" "$scripts"/setup/*.sh |
  shasum -a 256 | cut -c1-7)" || die "could not hash the image's input files"
today="$(date +%Y%m%d)"
name="macos-runner-$xcode_version-$today-$inputs"

mkdir -p "$work" || die "cannot create $work"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'
cd "$work"

group "Packer plugin"
packer plugins install github.com/cirruslabs/tart "$PACKER_TART_PLUGIN_VERSION" ||
  die "could not install the Packer Tart plugin $PACKER_TART_PLUGIN_VERSION"
endgroup

group "Build image $name"
packer build \
  -var "base_image=$RUNNER_BASE_IMAGE@sha256:$RUNNER_BASE_IMAGE_SHA256" \
  -var "vm_name=$name" \
  -var "scripts=$scripts" \
  -var "xcode_xip=$xip" \
  -var "xcode_version=$xcode_version" \
  -var "host_ssh_pubkey=$host_ssh_pubkey" \
  "$template" || die "packer build failed for $name"
endgroup

printf 'RUNNER_IMAGE=%s\n' "$name"
exit
