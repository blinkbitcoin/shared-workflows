#!/usr/bin/env bash
# Select the Xcode an iOS job builds and tests with, before anything reads
# xcodebuild's version: the one the caller asked for (WORKFLOWS_XCODE_VERSION, the
# xcode-version input), else the one versions.json pins (IOS_XCODE_VERSION),
# never the runner image's default. The pin is applied here and not as the
# input's default because a caller passes `${{ vars.XCODE_VERSION }}`, and an
# unset repository variable is the empty string, which beats any default.
#
# Writes DEVELOPER_DIR to $GITHUB_ENV, so every later step (pod, xcodebuild,
# simctl) uses that Xcode, and `version` to $GITHUB_OUTPUT, which the native
# cache key folds in. Fails naming the runner label that has it when this
# runner has no such Xcode, and warns when the caller asked for one older than
# the pin: verify-ios fails a release build made with it.
#
# Usage: select-xcode.sh
# Env:   WORKFLOWS_XCODE_VERSION    the xcode-version input (optional)
#        WORKFLOWS_APPLICATIONS_DIR where the Xcodes are (default /Applications)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
# shellcheck source=scripts/lib/versions.sh
source "$(dirname "$0")/../lib/versions.sh"

version="${WORKFLOWS_XCODE_VERSION:-$IOS_XCODE_VERSION}"
applications="${WORKFLOWS_APPLICATIONS_DIR:-/Applications}"
developer_dir="$applications/Xcode_$version.app/Contents/Developer"

if [ ! -d "$developer_dir" ]; then
  installed=''
  for app in "$applications"/Xcode_*.app; do
    [ -d "$app" ] || continue
    app="${app##*/Xcode_}"
    installed="${installed:+$installed, }${app%.app}"
  done
  die "Xcode $version is not on this runner (it has: ${installed:-none}). The iOS jobs run on $IOS_RUNNER, whose image has Xcode $IOS_XCODE_VERSION: set the macos-runner input to $IOS_RUNNER (in a caller, the fallback after vars.WORKFLOWS_MACOS_RUNNER), and leave xcode-version empty to take the pinned Xcode."
fi

status=0
version_at_least "$version" "$IOS_XCODE_VERSION" || status=$?
case "$status" in
  0) ;;
  1) warn "xcode-version $version is older than the pinned Xcode $IOS_XCODE_VERSION: fine for a test, but verify-ios fails a release build made with it" ;;
  *) die "xcode-version '$version' is not a version number such as $IOS_XCODE_VERSION" ;;
esac

gh_env DEVELOPER_DIR "$developer_dir"
gh_output version "$version"
log "Xcode $version ($developer_dir)"
