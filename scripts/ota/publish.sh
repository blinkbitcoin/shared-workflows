#!/usr/bin/env bash
# Export and publish an OTA update to a channel, with eoas, at a rollout
# percentage.
#
# Usage: publish.sh CHANNEL ROLLOUT
# Env: OTA_CLI_VERSION (required - the pinned eoas version), OTA_ENABLED,
#      OTA_PUBLISH_TOKEN.
#
# OTA_ENABLED is checked here as well as at the workflow level. The workflow
# guard (`if: inputs.ota-enabled`) is the one that normally applies; this one
# catches a hand-run of the script and a caller that wired the input to the
# wrong job.
#
# eoas 3.x runs `expo export` itself (dist/commands/publish.js in the package)
# and has no flag to publish an export made beforehand, so the export happens
# here, inside the publish, after the fingerprint gate. Its output directory is
# $WORKFLOWS_OTA_DIR, which the workflow uploads afterwards with the source maps
# eoas writes there by default; `--emitMetadata` adds xprem-update-metadata.json,
# the update id published per platform, which the manifest smoke check reads.
#
# The flags, as eoas 3.2.8 defines them:
#   --nonInteractive          no prompt can hang the job.
#   --disableRepositoryCheck  with --nonInteractive a dirty tree aborts, and the
#                             job writes .workflows/ into the checkout.
#   --outputDir               taken relative to the project (path.join), so the
#                             absolute $WORKFLOWS_OTA_DIR is passed as a path
#                             relative to the consumer root.
#   --packageRunner           "pnpm exec", not npx: with CI set npx assumes --yes,
#                             and an app whose expo is not resolvable would get
#                             whatever expo the registry serves today.
#   --rollout-percentage      1-99 only. A full rollout is the flag left out, so
#                             ROLLOUT is 1-100 and 100 passes no flag; 0 means
#                             nothing to eoas and is refused here.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/release-env.sh"
# npx only fetches eoas at OTA_CLI_VERSION; the package runner eoas hands the
# export to is pnpm exec (--packageRunner above).
require_cmd npx node

channel="${1:?usage: publish.sh CHANNEL ROLLOUT}"
rollout="${2:?usage: publish.sh CHANNEL ROLLOUT}"
require_env "OTA_CLI_VERSION:the pinned eoas version - never publish from an unpinned CLI"

if [ "${OTA_ENABLED:-false}" != "true" ]; then
  log "OTA_ENABLED is not 'true' - skipping publish to $channel"
  exit 0
fi

# 10# so a leading zero is not read as octal (08 would be an error).
case "$rollout" in
  '' | *[!0-9]*) bad_rollout=true ;;
  *) [ "$((10#$rollout))" -ge 1 ] && [ "$((10#$rollout))" -le 100 ] && bad_rollout=false || bad_rollout=true ;;
esac
if [ "$bad_rollout" = true ]; then
  die_fix "rollout must be an integer from 1 to 100 (got '$rollout')" \
    "pass rollout: 100 for every device, or 1-99 for a staged rollout. 0 no longer means anything: eoas 3 takes 1-99, and a full rollout is no percentage at all" \
    "publish-otayml"
fi
rollout="$((10#$rollout))"

root="$(consumer_root)"
cd "$root"

# Physical paths on both sides, or the relative path is computed between a
# symlinked and a resolved spelling of the same directory (macOS's /var).
mkdir -p "$WORKFLOWS_OTA_DIR"
ota_dir="$(cd "$WORKFLOWS_OTA_DIR" && pwd -P)"
output_dir="$(node -e 'process.stdout.write(require("node:path").relative(process.argv[1], process.argv[2]))' "$root" "$ota_dir")"
[ -n "$output_dir" ] || die "WORKFLOWS_OTA_DIR ($ota_dir) is the consumer root itself - eoas empties its output directory before exporting"

# The token is exported under the name the CLI reads, not under the name the
# workflow passes it in as: OTA_PUBLISH_TOKEN is this family's contract, and
# mapping it here is what makes the workflow's `env:` entry actually do
# something. EXPO_TOKEN is the stateless server's mode (eoas dist/lib/auth.js);
# unset means "whatever credentials the runner already has".
if [ -n "${OTA_PUBLISH_TOKEN:-}" ]; then
  export EXPO_TOKEN="$OTA_PUBLISH_TOKEN"
  log "publishing with the token from OTA_PUBLISH_TOKEN"
else
  log "OTA_PUBLISH_TOKEN is not set - publishing with whatever credentials the environment carries"
fi

args=(publish --branch "$channel" --nonInteractive --disableRepositoryCheck
  --outputDir "$output_dir" --packageRunner "pnpm exec" --emitMetadata)
if [ "$rollout" -lt 100 ]; then
  args+=(--rollout-percentage "$rollout")
fi

log "publishing to $channel at ${rollout}%"
group "Publish OTA update"
CI=1 npx --yes "eoas@$OTA_CLI_VERSION" "${args[@]}"
endgroup
