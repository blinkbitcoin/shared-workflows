#!/usr/bin/env bash
# The ports an E2E job's host-side services listen on. Part of the env
# contract scripts/lib/e2e-env.sh assembles (through e2e-metro.sh). Source it
# after common.sh.
#
# Each port is a base plus WORKFLOWS_PORT_OFFSET. The bases are
# WORKFLOWS_METRO_PORT (default 8081) and WORKFLOWS_MOCK_API_PORT (default 8082,
# empty turns the mock API off), which test-e2e.yml sets at job level from its
# inputs. The offset, a whole number defaulting to 0, comes from a self-hosted
# runner's own .env (scripts/runner/adapters/host.sh gives runner i 100 * (i - 1)),
# and no workflow sets it, so job-level env never overrides it: several runners
# on one Mac, whose simulators share its network, each get their own ports.
# Nothing bakes a port into the app: the app is told them when it is launched
# (scripts/e2e/app-launch.sh, scripts/e2e/maestro-suite.sh), because the build
# and the test job can run on different runners.
# shellcheck shell=bash

# workflows_resolve_ports - add WORKFLOWS_PORT_OFFSET to WORKFLOWS_METRO_PORT
# and WORKFLOWS_MOCK_API_PORT (an empty mock API port stays empty) and export
# both. Once per job step: the result is exported with the marker
# WORKFLOWS_PORTS_RESOLVED=1, so sourcing this again in the same process, or in
# a script that process runs, keeps the resolved ports instead of adding the
# offset a second time. Nothing publishes the marker or the ports to
# $GITHUB_ENV, so every step starts again from the job's bases. Dies on an
# offset or base that is not a whole number, or a port past 65535.
workflows_resolve_ports() {
  [ -z "${WORKFLOWS_PORTS_RESOLVED:-}" ] || return 0
  local offset="${WORKFLOWS_PORT_OFFSET:-0}" metro="${WORKFLOWS_METRO_PORT:-8081}" mock="${WORKFLOWS_MOCK_API_PORT-8082}"
  case "$offset" in
    '' | *[!0-9]*)
      die_fix "WORKFLOWS_PORT_OFFSET must be a whole number (got '$offset')" \
        "WORKFLOWS_PORT_OFFSET comes from a self-hosted runner's .env, which scripts/runner/adapters/host.sh writes as 100 * (i - 1) for runner i; rerun the runner setup, or remove the line to use offset 0" \
        e2e-workflow-test-e2eyml
      ;;
  esac
  case "$metro" in
    *[!0-9]*) die "WORKFLOWS_METRO_PORT must be a port number (got '$metro')" ;;
  esac
  case "$mock" in
    *[!0-9]*) die_fix "WORKFLOWS_MOCK_API_PORT must be a port number or empty (got '$mock')" \
      "set test-e2e.yml's mock-api-port input to a port number, or to '' to turn the mock API off" \
      e2e-workflow-test-e2eyml ;;
  esac
  WORKFLOWS_METRO_PORT="$((10#$metro + 10#$offset))"
  [ -z "$mock" ] || mock="$((10#$mock + 10#$offset))"
  WORKFLOWS_MOCK_API_PORT="$mock"
  if [ "$WORKFLOWS_METRO_PORT" -gt 65535 ] || [ "${mock:-0}" -gt 65535 ]; then
    die "WORKFLOWS_PORT_OFFSET $offset takes a port past 65535 (Metro $WORKFLOWS_METRO_PORT, mock API ${mock:-none})"
  fi
  WORKFLOWS_PORTS_RESOLVED=1
  export WORKFLOWS_METRO_PORT WORKFLOWS_MOCK_API_PORT WORKFLOWS_PORTS_RESOLVED
}
