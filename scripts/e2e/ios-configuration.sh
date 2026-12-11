#!/usr/bin/env bash
# The Xcode configuration of the iOS E2E app, chosen once in test-e2e.yml's
# build-ios job and handed to every step after it (WORKFLOWS_IOS_CONFIGURATION)
# and to the iOS job (the step's `configuration` output).
#
#   - The `ios-configuration` input, when it is not empty, as given: Debug,
#     Release, or a bare app's own configuration name.
#   - Otherwise by the app's native stack (scripts/lib/native-stack.sh):
#       expo  Release. Expo's dev client gives its manifest request to Metro 10
#             seconds, and Expo's server fingerprints the project before it
#             answers each one, which a hosted macOS runner does not do in
#             time; a Release build needs neither (decision 0029).
#       bare  Debug. A bare app has no dev client and loads its bundle from
#             Metro directly, with no such limit, and keeps the __DEV__ code
#             its E2E may rely on.
#
# Needs: WORKFLOWS_IOS_CONFIGURATION_INPUT (may be empty); the consumer checkout
# and node for the stack, as native-keys.sh does.
# Usage: ios-configuration.sh
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

requested="${WORKFLOWS_IOS_CONFIGURATION_INPUT:-}"
if [ -n "$requested" ]; then
  configuration="$requested"
  reason="the ios-configuration input"
else
  stack="$(bash "$(dirname "$0")/../lib/native-stack.sh")" ||
    die "could not resolve the app's native stack, which chooses the iOS E2E configuration when ios-configuration is empty - pass ios-configuration: Debug or Release"
  case "$stack" in
    expo)
      configuration=Release
      reason="an Expo app: a Release build needs no dev client, whose manifest request a hosted runner does not answer within 10 seconds (decision 0029)"
      ;;
    *)
      configuration=Debug
      reason="a bare app: it has no dev client and loads its bundle from Metro directly"
      ;;
  esac
fi
log "iOS E2E configuration: $configuration ($reason)"
gh_output configuration "$configuration"
gh_env WORKFLOWS_IOS_CONFIGURATION "$configuration"
