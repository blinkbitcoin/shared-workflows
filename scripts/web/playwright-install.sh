#!/usr/bin/env bash
# Install the Playwright browsers (plus their operating-system dependencies) the consumer's e2e
# suite needs. PLAYWRIGHT_BROWSERS is deliberately word-split below: it is a
# space-separated list of browser names (e.g. "chromium firefox"), the same
# way a shell caller would type them as separate playwright CLI arguments.
# On a self-hosted runner (RUNNER_ENVIRONMENT=self-hosted) only the browsers
# are installed: --with-deps runs sudo apt-get, which a self-hosted runner's
# jobs may not do, and its setup has installed the system packages already.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
require_cmd pnpm

browsers="${PLAYWRIGHT_BROWSERS:-chromium}"
root="$(consumer_root)"
cd "$root"

deps=(--with-deps)
if [ "${RUNNER_ENVIRONMENT:-}" = "self-hosted" ]; then
  log "playwright-install: a self-hosted runner has the browsers' system packages already; installing the browsers only"
  deps=()
fi

group "Install Playwright browsers ($browsers)"
# shellcheck disable=SC2086 # PLAYWRIGHT_BROWSERS is a space-separated name list, word-splitting is intended
pnpm exec playwright install $browsers ${deps[@]+"${deps[@]}"}
endgroup
